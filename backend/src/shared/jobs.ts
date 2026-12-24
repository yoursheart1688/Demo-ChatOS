// Durable Postgres-backed jobs. The API process only enqueues; a separately deployable worker claims
// jobs with SKIP LOCKED, leases them, retries with exponential backoff and dead-letters after max_attempts.
import { randomUUID } from 'node:crypto';
import { query, transaction } from '../db.js';

export type Job = {
  id: number; queue: string; job_type: string; payload: Record<string, any>;
  attempts: number; max_attempts: number; organization_id?: string | null;
};
export type JobHandler = (job: Job) => Promise<void>;
export type OutboxEvent = {
  id: number; organization_id?: string | null; property_id?: string | null;
  aggregate_type: string; aggregate_id: string; event_type: string; payload: Record<string, any>;
  attempts: number; max_attempts: number;
};
const handlers = new Map<string, JobHandler>();

export function registerJobHandler(type: string, handler: JobHandler) {
  handlers.set(type, handler);
}
export function getJobHandler(type: string) { return handlers.get(type); }

export async function enqueueJob(data: {
  type: string; payload?: Record<string, any>; organizationId?: string | null;
  queue?: string; runAt?: Date; idempotencyKey?: string | null; maxAttempts?: number;
}) {
  const result = await query<any>(
    `insert into svc_platform.jobs(organization_id,queue,job_type,payload,idempotency_key,run_at,max_attempts)
     values($1,$2,$3,$4::jsonb,$5,coalesce($6,now()),$7)
     on conflict (idempotency_key) do nothing returning id`,
    [data.organizationId || null, data.queue || 'default', data.type, JSON.stringify(data.payload || {}),
      data.idempotencyKey || null, data.runAt || null, data.maxAttempts || 8],
  );
  return result.rows[0]?.id ?? null;
}

export async function claimJobs(workerId: string, limit = 5, leaseMs = 60_000): Promise<Job[]> {
  const safeLimit = Math.max(1, Math.min(25, Math.floor(limit)));
  return transaction(async (run) => {
    // If the last outbound-delivery lease expires while the message is still queued/sending,
    // the worker may have crashed before or after the provider accepted it. Never leave the
    // message stuck in those states: queued becomes failed (no further automatic attempt),
    // sending becomes unknown (manual reconciliation; never blindly resend).
    await run(
      `with changed as (
         update svc_inbox.messages m
            set delivery_status=case when m.delivery_status='sending' then 'unknown' else 'failed' end,
                error=case when m.delivery_status='sending'
                  then 'Final delivery worker lease expired; provider acceptance is unknown. Manual reconciliation required.'
                  else 'Delivery job exhausted its retry budget before the message was sent.' end
           from svc_platform.jobs j
          where j.status='processing' and j.attempts>=j.max_attempts
            and (j.locked_until is null or j.locked_until<now())
            and j.job_type='inbox.deliver-outbound'
            and m.id::text=j.payload->>'messageId'
            and m.delivery_status in ('queued','sending')
          returning m.id,m.conversation_id,m.delivery_status,m.error
       )
       insert into svc_platform.realtime_events(event_key,organization_id,property_id,event_name,payload)
       select 'outbound-lease-expired:'||j.id,j.organization_id,c.property_id,'message.updated',
              jsonb_build_object('id',changed.id,'conversation_id',changed.conversation_id,
                                 'delivery_status',changed.delivery_status,'error',changed.error)
         from changed
         join svc_platform.jobs j on j.job_type='inbox.deliver-outbound' and j.payload->>'messageId'=changed.id::text
         join svc_inbox.conversations c on c.id=changed.conversation_id
       on conflict(event_key) do nothing`,
    );
    await run(
      `update svc_platform.jobs
          set status='dead',completed_at=now(),locked_until=null,locked_by=null,
              last_error=coalesce(last_error,'Job lease expired after the retry budget was exhausted.')
        where status='processing' and attempts>=max_attempts
          and (locked_until is null or locked_until<now())`,
    );
    const rows = await run<any>(
      `with picked as (
         select j.id from svc_platform.jobs j
          where ((j.status='queued' and j.run_at<=now() and j.attempts<j.max_attempts)
             or (j.status='processing' and j.locked_until<now() and j.attempts<j.max_attempts))
            and (j.job_type not in ('channel.accept-inbound','inbox.process-inbound','inbox.deliver-outbound') or not exists (
              select 1 from svc_platform.jobs earlier
               where earlier.id<j.id and earlier.status in ('queued','processing','dead')
                 and (
                   (j.job_type in ('inbox.process-inbound','inbox.deliver-outbound')
                     and earlier.job_type in ('inbox.process-inbound','inbox.deliver-outbound')
                     and earlier.payload->>'conversationId'=j.payload->>'conversationId')
                   or (j.job_type='channel.accept-inbound' and earlier.job_type='channel.accept-inbound'
                     and earlier.payload->>'conversationKey'=j.payload->>'conversationKey')
                 )
            ))
          order by j.run_at,j.id for update of j skip locked limit $1
       )
       update svc_platform.jobs j set status='processing',attempts=j.attempts+1,
              locked_by=$2,locked_until=now()+($3::text||' milliseconds')::interval
         from picked where j.id=picked.id
       returning j.id,j.queue,j.job_type,j.payload,j.attempts,j.max_attempts,j.organization_id`,
      [safeLimit, workerId, leaseMs],
    );
    return rows.rows as Job[];
  });
}

export async function renewJobLease(id: number, workerId: string, leaseMs = 60_000) {
  const safeLeaseMs = Math.max(5_000, Math.min(300_000, Math.floor(leaseMs)));
  const result = await query(
    `update svc_platform.jobs set locked_until=now()+($3::text||' milliseconds')::interval
      where id=$1 and status='processing' and locked_by=$2 returning id`, [id, workerId, safeLeaseMs]
  );
  return result.rowCount > 0;
}

export async function completeJob(id: number, workerId: string) {
  await query(
    `update svc_platform.jobs set status='succeeded',completed_at=now(),locked_until=null,locked_by=null,last_error=null
      where id=$1 and status='processing' and locked_by=$2`, [id, workerId]
  );
}

export async function failJob(job: Job, workerId: string, error: unknown) {
  const message = String(error instanceof Error ? error.message : error).slice(0, 2000);
  const dead = job.attempts >= job.max_attempts;
  const delaySeconds = Math.min(3600, Math.max(2, 2 ** Math.min(job.attempts, 10)));
  await query(
    `update svc_platform.jobs set status=$3,run_at=now()+($4::text||' seconds')::interval,
            locked_until=null,locked_by=null,last_error=$5,completed_at=case when $3='dead' then now() else null end
      where id=$1 and status='processing' and locked_by=$2`,
    [job.id, workerId, dead ? 'dead' : 'queued', delaySeconds, message],
  );
}

export async function writeOutboxEvent(data: {
  propertyId?: string | null; aggregateType: string; aggregateId: string; eventType: string;
  payload: Record<string, any>; idempotencyKey?: string | null;
}) {
  const organizationId = data.propertyId
    ? (await query<any>('select organization_id from svc_tenant.organization_properties where property_id=$1', [data.propertyId])).rows[0]?.organization_id
    : null;
  await query(
    `insert into svc_platform.outbox_events(organization_id,property_id,aggregate_type,aggregate_id,event_type,payload,idempotency_key)
     values($1,$2,$3,$4,$5,$6::jsonb,$7) on conflict (idempotency_key) do nothing`,
    [organizationId || null, data.propertyId || null, data.aggregateType, data.aggregateId, data.eventType, JSON.stringify(data.payload), data.idempotencyKey || null],
  );
}

export async function claimOutbox(workerId: string, limit = 20): Promise<OutboxEvent[]> {
  return transaction(async (run) => {
    // A worker can crash after claiming its final attempt. Move expired final-attempt leases to
    // dead-letter before selecting new work so those rows cannot remain pending forever.
    await run(
      `update svc_platform.outbox_events
          set dead_at=now(),locked_until=null,
              last_error=coalesce(last_error,'Outbox delivery exhausted its retry budget.')
        where published_at is null and dead_at is null and attempts>=max_attempts
          and (locked_until is null or locked_until<now())`,
    );
    const rows = await run<any>(
      `with picked as (
         select e.id from svc_platform.outbox_events e
          where e.published_at is null and e.dead_at is null and e.attempts<e.max_attempts
            and e.available_at<=now() and (e.locked_until is null or e.locked_until<now())
            -- Never dispatch a later event for the same aggregate while an earlier event is
            -- unpublished (including dead-letter). An operator must replay/resolve the blocker.
            and not exists (
              select 1 from svc_platform.outbox_events earlier
               where earlier.id<e.id
                 and earlier.aggregate_type=e.aggregate_type
                 and earlier.aggregate_id=e.aggregate_id
                 and earlier.published_at is null
            )
          order by e.id for update of e skip locked limit $1
       )
       update svc_platform.outbox_events e set locked_by=$2,locked_until=now()+interval '60 seconds',attempts=e.attempts+1
         from picked where e.id=picked.id
       returning e.id,e.organization_id,e.property_id,e.aggregate_type,e.aggregate_id,e.event_type,e.payload,e.attempts,e.max_attempts`,
      [Math.max(1, Math.min(100, limit)), workerId],
    );
    return rows.rows as OutboxEvent[];
  });
}

export async function renewOutboxLease(id: number, workerId: string, leaseMs = 60_000) {
  const safeLeaseMs = Math.max(5_000, Math.min(300_000, Math.floor(leaseMs)));
  const result = await query(
    `update svc_platform.outbox_events set locked_until=now()+($3::text||' milliseconds')::interval
      where id=$1 and locked_by=$2 and published_at is null and dead_at is null returning id`, [id, workerId, safeLeaseMs]
  );
  return result.rowCount > 0;
}

export async function markOutboxPublished(id: number, workerId: string) {
  await query(
    `update svc_platform.outbox_events set published_at=now(),locked_until=null,locked_by=null,last_error=null
      where id=$1 and locked_by=$2 and published_at is null`, [id, workerId]
  );
}
export async function retryOutbox(id: number, attempts: number, error: unknown, workerId: string) {
  const message = String(error instanceof Error ? error.message : error).slice(0, 2000);
  const delay = Math.min(3600, 2 ** Math.min(attempts, 10));
  await query(
    `update svc_platform.outbox_events
        set locked_until=null,
            available_at=case when attempts >= max_attempts then available_at else now()+($2::text||' seconds')::interval end,
            dead_at=case when attempts >= max_attempts then now() else null end,
            last_error=$3,locked_by=null
      where id=$1 and locked_by=$4 and published_at is null`,
    [id, delay, message, workerId],
  );
}

export function workerId() { return `${process.pid}-${randomUUID().slice(0, 8)}`; }
