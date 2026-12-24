// Independent worker entry point. Run as a separate process/service: npm run worker.
import { initDb, closeDb, query } from './db.js';
import {
  claimJobs, claimOutbox, completeJob, failJob, markOutboxPublished, retryOutbox,
  renewJobLease, renewOutboxLease, workerId, registerJobHandler, getJobHandler, enqueueJob,
} from './shared/jobs.js';
import { dispatchDomainEvent, onDomainEvent } from './shared/domain-events.js';
import { persistRealtimeEvent } from './shared/events.js';
import { runWithTenantContext } from './shared/request-context.js';
import {
  processInbound,
  processStoredInbound,
  deliverOutbound,
  failOutboundPermanently,
  applyGuestReaction,
  purgeExpiredMedia,
  translateMessageInBackground,
} from './svc/inbox/index.js';

try { process.loadEnvFile(); } catch { /* .env is optional in hosted environments */ }
if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL)
  throw new Error('DATABASE_URL is required for the production worker.');

const id = workerId();
let stopping = false;
let scheduledDay = '';

registerJobHandler('system.cleanup', async () => {
  await query("delete from svc_tenant.invitations where expires_at < now()-interval '30 days' and (accepted_at is not null or revoked_at is not null)");
  await query("delete from svc_platform.jobs where status='succeeded' and coalesce(completed_at,created_at)<now()-interval '60 days'");
  await query("delete from svc_platform.outbox_events where published_at<now()-interval '90 days'");
  await query("delete from svc_platform.rate_limit_buckets where expires_at < now() - interval '1 day'");
  await query("delete from svc_platform.realtime_events where created_at < now() - interval '7 days'");
  await runWithTenantContext({ source: 'system' }, () => purgeExpiredMedia(500));
  await query(`update svc_platform.ai_usage_events
                  set status='unknown',settled_at=now(),
                      metadata=metadata || jsonb_build_object('settlement_note','Reservation expired during cleanup; provider outcome requires reconciliation.')
                where status='reserved' and created_at<now()-interval '10 minutes'`);
});
registerJobHandler('channel.accept-inbound', async (job) => {
  const event = job.payload?.event;
  if (!event?.propertyId || !event?.channel || !event?.externalUserId || typeof event.text !== 'string')
    throw new Error('Invalid channel.accept-inbound payload');
  const createdAt = event.createdAt ? new Date(event.createdAt) : undefined;
  if (createdAt && !Number.isFinite(createdAt.getTime())) throw new Error('Invalid inbound event timestamp');
  // Preserve the exact pre-0049 dedupe identity for jobs already in the queue during deploy.
  // A legacy worker may have committed the message but died before completing its job; using
  // the job ID here would create a second message instead of finding that earlier row.
  const legacyInboundIdentity = event.externalMessageId
    ? ['provider-message', event.propertyId, event.channel, event.channelAccountId || '', event.externalUserId, event.externalMessageId].join('|')
    : JSON.stringify({
        propertyId: event.propertyId, channel: event.channel, channelAccountId: event.channelAccountId,
        externalUserId: event.externalUserId, text: event.text, attachments: event.attachments || [],
        createdAt: createdAt || null,
      });
  const inboundMessageKey = String(job.payload?.inboundMessageKey || legacyInboundIdentity);
  await runWithTenantContext({
    propertyId: event.propertyId, organizationId: job.organization_id || undefined, source: 'worker',
  }, () => processInbound({ ...event, createdAt }, { deferAi: true, inboundMessageKey }));
});
registerJobHandler('inbox.apply-reaction', async (job) => {
  const reaction = job.payload?.reaction;
  if (!reaction?.propertyId || !reaction?.externalMessageId || !reaction?.externalUserId) throw new Error('Invalid inbox.apply-reaction payload');
  await runWithTenantContext({ propertyId: reaction.propertyId, organizationId: job.organization_id || undefined, source: 'worker' }, () => applyGuestReaction(reaction));
});
registerJobHandler('billing.expire-trials', async () => {
  await query("update svc_platform.subscriptions set status='expired',updated_at=now() where status='trialing' and trial_ends_at is not null and trial_ends_at<now()");
});
registerJobHandler('outbox.dispatch', async () => { await dispatchOutbox(); });
onDomainEvent('inbox.message.received', async (event) => {
  const { propertyId, conversationId, messageId } = event.payload || {};
  if (!propertyId || !conversationId || !messageId) throw new Error('Invalid inbox.message.received event');
  const tenantContext = event.organization_id
    ? { propertyId, organizationId: event.organization_id, source: 'worker' as const }
    : { source: 'system' as const };
  await runWithTenantContext(tenantContext, async () => {
    const rows = await query<any>(
      `select m.id as message_id,m.conversation_id,m.role,m.content,m.direction,m.external_message_id,
              m.delivery_status,m.attachments,m.sender_name,m.created_at,
              c.id as c_id,c.property_id,c.channel,c.channel_account_id,c.external_user_id,c.mode,
              c.guest_display_name,c.guest_avatar_url,c.unread_count,c.last_message_preview,c.last_message_at
         from svc_inbox.messages m join svc_inbox.conversations c on c.id=m.conversation_id
        where m.id=$1 and c.id=$2 and c.property_id=$3 and m.direction='in' and m.role='guest'`,
      [messageId,conversationId,propertyId],
    );
    const row = rows.rows[0];
    if (!row) throw new Error('Inbound message not found for outbox event');
    const message = {
      id: row.message_id, conversation_id: row.conversation_id, role: row.role, content: row.content,
      direction: row.direction, external_message_id: row.external_message_id, delivery_status: row.delivery_status,
      attachments: row.attachments, sender_name: row.sender_name, created_at: row.created_at,
    };
    const conversation = {
      id: row.c_id, property_id: row.property_id, channel: row.channel, channel_account_id: row.channel_account_id,
      external_user_id: row.external_user_id, mode: row.mode, guest_display_name: row.guest_display_name,
      guest_avatar_url: row.guest_avatar_url, unread_count: row.unread_count,
      last_message_preview: row.last_message_preview, last_message_at: row.last_message_at,
    };
    // Stable keys make the event projection idempotent if the outbox consumer crashes midway.
    await persistRealtimeEvent('message.created', message, propertyId, `outbox:${event.id}:message.created`, event.organization_id);
    await persistRealtimeEvent('conversation.updated', conversation, propertyId, `outbox:${event.id}:conversation.updated`, event.organization_id);
    await enqueueJob({
      type: 'inbox.process-inbound', queue: 'inbox', organizationId: event.organization_id || null,
      payload: { propertyId, conversationId, messageId }, idempotencyKey: `inbox.process-inbound:${propertyId}:${messageId}`, maxAttempts: 8,
    });
  });
});
registerJobHandler('inbox.process-inbound', async (job) => {
  const { propertyId, conversationId, messageId } = job.payload || {};
  if (!propertyId || !conversationId || !messageId) throw new Error('Invalid inbox.process-inbound payload');
  await runWithTenantContext({ propertyId, organizationId: job.organization_id || undefined, source: 'worker' }, () =>
    processStoredInbound({ propertyId, conversationId, messageId, organizationId: job.organization_id || null }),
  );
});
registerJobHandler('inbox.translate-message', async (job) => {
  const { propertyId, conversationId, messageId, language } = job.payload || {};
  if (!propertyId || !conversationId || !messageId || !language) throw new Error('Invalid inbox.translate-message payload');
  await runWithTenantContext({ propertyId, organizationId: job.organization_id || undefined, source: 'worker' }, async () => {
    const message = (await query<any>(
      `select id,conversation_id,content,transcript,attachments,created_at,edited_at from svc_inbox.messages
        where id=$1 and conversation_id=$2 and direction in ('in','out') and recalled_at is null and hidden_at is null`,
      [messageId, conversationId],
    )).rows[0];
    if (message) await translateMessageInBackground(message, String(language));
  });
});
registerJobHandler('inbox.deliver-outbound', async (job) => {
  const { propertyId, conversationId, messageId, attachment, onSent } = job.payload || {};
  if (!propertyId || !conversationId || !messageId) throw new Error('Invalid inbox.deliver-outbound payload');
  await runWithTenantContext({ propertyId, organizationId: job.organization_id || undefined, source: 'worker' }, () =>
    deliverOutbound({ propertyId, conversationId, messageId, attachment: !!attachment, onSent }),
  );
});

async function withLeaseHeartbeat<T>(label: string, renew: () => Promise<boolean>, work: () => Promise<T>): Promise<T> {
  const timer = setInterval(() => {
    void renew().then((owned) => {
      if (!owned) console.warn(`[worker:${id}] lease no longer owned: ${label}`);
    }).catch((error) => console.error(`[worker:${id}] lease renewal failed: ${label}`, error));
  }, 20_000);
  timer.unref?.();
  try { return await work(); }
  finally { clearInterval(timer); }
}

async function dispatchOutbox() {
  // The shared Postgres pool is intentionally small. Claim one event so every lease heartbeat
  // starts immediately; horizontal worker replicas provide throughput without pre-leasing work.
  const events = await claimOutbox(id, 1);
  for (const event of events) {
    try {
      await withLeaseHeartbeat(`outbox:${event.id}`, () => renewOutboxLease(event.id, id), async () => {
        await dispatchDomainEvent(event);
        await markOutboxPublished(event.id, id);
      });
    } catch (error) {
      await retryOutbox(event.id, event.attempts, error, id);
    }
  }
  return events.length;
}

async function runJobs() {
  // Match the small DB pool and 60-second lease: never pre-claim a batch that this process
  // then processes serially while later jobs' leases expire before their handlers start.
  const jobs = await claimJobs(id, 1, 60_000);
  for (const job of jobs) {
    try {
      await withLeaseHeartbeat(`job:${job.id}`, () => renewJobLease(job.id, id), async () => {
        const handler = getJobHandler(job.job_type);
        if (!handler) throw new Error(`No handler registered for job type: ${job.job_type}`);
        await handler(job);
        await completeJob(job.id, id);
      });
    } catch (error) {
      await failJob(job, id, error);
      if (job.job_type === 'inbox.deliver-outbound' && job.attempts >= job.max_attempts) {
        const messageId = Number(job.payload?.messageId);
        if (Number.isSafeInteger(messageId)) await failOutboundPermanently(messageId, error).catch(() => {});
      }
      console.error(`[worker:${id}] job ${job.id} ${job.job_type} failed`, error);
    }
  }
  return jobs.length;
}

async function scheduleDaily() {
  const day = new Date().toISOString().slice(0, 10);
  if (day === scheduledDay) return;
  scheduledDay = day;
  await enqueueJob({ type: 'system.cleanup', idempotencyKey: `system.cleanup:${day}` });
  await enqueueJob({ type: 'billing.expire-trials', idempotencyKey: `billing.expire-trials:${day}` });
}

async function main() {
  await initDb();
  console.info(`[worker:${id}] started`);
  while (!stopping) {
    await runWithTenantContext({ source: 'system' }, () => scheduleDaily());
    const [jobCount, outboxCount] = await runWithTenantContext({ source: 'system' }, () =>
      Promise.all([runJobs(), dispatchOutbox()]),
    );
    if (!jobCount && !outboxCount) await new Promise((resolve) => setTimeout(resolve, 1200));
  }
}

process.on('SIGINT', () => { stopping = true; });
process.on('SIGTERM', () => { stopping = true; });
main().catch(async (error) => {
  console.error(`[worker:${id}] fatal`, error);
  await closeDb().catch(() => {});
  process.exitCode = 1;
}).finally(async () => {
  await closeDb().catch(() => {});
});
