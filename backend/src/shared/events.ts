// Inbox events are persisted so separate API/worker processes and SSE replicas observe the same stream.
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { query, isDbInitialized } from '../db.js';
import { currentTenantContext, runWithTenantContext } from './request-context.js';
export type InboxEventName =
  | 'message.created' | 'message.updated' | 'message.deleted' | 'conversation.updated'
  | 'conversation.deleted' | 'profile.updated' | 'summary.updated' | 'order.updated' | 'booking.updated';
export type InboxEvent = { name: InboxEventName; data: any; propertyId: string; eventKey: string };
export const inboxEvents = new EventEmitter();
inboxEvents.setMaxListeners(0);
export function eventBelongsToProperty(event: InboxEvent, propertyId: string) {
  return !!propertyId && event.propertyId === propertyId;
}
export async function persistRealtimeEvent(
  name: InboxEventName,
  data: any,
  propertyId: string,
  eventKey: string,
  organizationId: string | null = null,
): Promise<void> {
  if (!propertyId || typeof propertyId !== 'string' || !eventKey || eventKey.length > 200)
    throw new Error('Realtime events require a propertyId and stable eventKey.');
  const context = currentTenantContext() || { source: 'system' as const };
  await runWithTenantContext(context, async () => {
    await query(
      `insert into svc_platform.realtime_events(event_key,organization_id,property_id,event_name,payload)
       values($1,$2,$3,$4,$5::jsonb) on conflict(event_key) do nothing`,
      [eventKey, organizationId ?? context.organizationId ?? null, propertyId, name, JSON.stringify(data ?? {})],
    );
  });
}

export function broadcast(name: InboxEventName, data: any, propertyId: string): Promise<void> {
  if (!propertyId || typeof propertyId !== 'string') throw new Error('Inbox events require a propertyId.');
  const event: InboxEvent = { name, data, propertyId, eventKey: randomUUID() };
  // Keep same-process listeners fast. Cross-process delivery is the durable DB stream below.
  inboxEvents.emit('event', event);
  if (!isDbInitialized()) return Promise.resolve(); // isolated unit tests may not have a DB.
  const context = currentTenantContext() || { source: 'system' as const };
  return runWithTenantContext(context, async () => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await persistRealtimeEvent(name, data, propertyId, event.eventKey, context.organizationId ?? null);
        return;
      } catch (error) {
        lastError = error;
        if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
      }
    }
    // Realtime is a projection; it must not turn an already-committed business operation or
    // verified webhook into a retry storm. Inbound webhook events use the transactional outbox
    // consumer and strict persistence path below; other changes are recovered by refetch.
    console.error('[realtime] failed to persist inbox event after retries', { name, propertyId, error: lastError });
  });
}
