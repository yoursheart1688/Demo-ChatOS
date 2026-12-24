// Channel-service: webhook nhận tin và cảm xúc khách thả từ Meta (Messenger / Instagram) và Zalo, chuyển cho inbox-service xử lý.
import type { FastifyInstance } from 'fastify';
import { query } from '../../db.js';
import { MetaAdapter, metaAccounts, verifyMetaHandshake } from './meta.js';
import { ZaloAdapter } from './zalo.js';
import type { ChannelAccount, NormalizedInbound } from './types.js';
import { enqueueJob } from '../../shared/jobs.js';
import { createHash, randomUUID } from 'node:crypto';
import { decryptSecret } from '../../shared/secrets.js';
import { currentTenantContext, runWithTenantContext } from '../../shared/request-context.js';

async function withWebhookTenant<T>(propertyId: string, fn: () => Promise<T>): Promise<T> {
  const organizationId = await runWithTenantContext({ source: 'system' }, async () =>
    (await query<any>('select organization_id from svc_tenant.organization_properties where property_id=$1', [propertyId])).rows[0]?.organization_id || null,
  );
  return runWithTenantContext({ propertyId, organizationId: organizationId || undefined, source: 'webhook' }, fn);
}

function inboundJobKeys(event: NormalizedInbound) {
  const createdAt = event.createdAt ? new Date(event.createdAt) : null;
  const hasStableTimestamp = !!createdAt && Number.isFinite(createdAt.getTime());
  const identity = event.externalMessageId
    ? ['provider-message', event.propertyId, event.channel, event.channelAccountId || '', event.externalUserId, event.externalMessageId].join('|')
    : hasStableTimestamp
      ? JSON.stringify({ propertyId:event.propertyId, channel:event.channel, channelAccountId:event.channelAccountId,
          externalUserId:event.externalUserId, text:event.text, attachments:event.attachments || [], createdAt:createdAt!.toISOString() })
      // Without a provider message ID or timestamp, identical messages may be distinct user actions.
      // Use a unique key rather than silently dropping a legitimate repeated message. The key is
      // persisted in the durable job payload so worker retries still deduplicate the same delivery.
      : `unidentified:${randomUUID()}`;
  const digest = createHash('sha256').update(identity).digest('hex');
  const conversationKey = createHash('sha256').update([event.propertyId,event.channel,event.externalUserId].join('|')).digest('hex');
  return { idempotencyKey: `channel.inbound:${event.propertyId}:${digest}`, inboundMessageKey: `inbound:${event.propertyId}:${digest}`, conversationKey };
}

async function enqueueInbound(event: NormalizedInbound) {
  return withWebhookTenant(event.propertyId, async () => {
    const context = currentTenantContext();
    const keys = inboundJobKeys(event);
    await enqueueJob({
      type: 'channel.accept-inbound', queue: 'channel', organizationId: context?.organizationId || null,
      payload: { event, conversationKey: keys.conversationKey, inboundMessageKey: keys.inboundMessageKey }, idempotencyKey: keys.idempotencyKey, maxAttempts: 12,
    });
  });
}

export async function registerChannelRoutes(app: FastifyInstance) {
  app.get('/api/v1/webhooks/meta', async (req: any, reply) => {
    const challenge = await runWithTenantContext({ source: 'system' }, () => verifyMetaHandshake(req.query || {}));
    if (challenge === null) return reply.code(403).type('text/plain').send('Forbidden');
    return reply.type('text/plain').send(challenge);
  });
  app.post('/api/v1/webhooks/meta', async (req: any, reply) => {
    const accounts = await runWithTenantContext({ source: 'system' }, () => metaAccounts(req.body));
    if (!accounts.length) return reply.code(404).send({ error: 'No active Meta account for this event' });
    const adapter = new MetaAdapter(req.body?.object === 'instagram' ? 'instagram' : 'messenger');
    for (const account of accounts)
      if (!(await adapter.verify(req, account)))
        return reply.code(401).send({ error: 'Invalid Meta signature' });
    const messages = accounts.flatMap((account) => adapter.parseWebhook(req, account));
    for (const event of messages) await enqueueInbound(event);
    const reactions = accounts.flatMap((account) => adapter.parseReactions(req, account));
    for (const r of reactions) await withWebhookTenant(r.propertyId, async () => {
      const eventKey = createHash('sha256').update([r.propertyId,r.channel,r.externalUserId,r.externalMessageId,r.emoji || '',String(req.body?.timestamp || ''),String(req.rawBody || '')].join('|')).digest('hex');
      const org = await query<any>('select organization_id from svc_tenant.organization_properties where property_id=$1', [r.propertyId]);
      await enqueueJob({ type:'inbox.apply-reaction', queue:'inbox', organizationId:org.rows[0]?.organization_id || null,
        payload:{ reaction:r }, idempotencyKey:`inbox.apply-reaction:${eventKey}`, maxAttempts:8 });
    });
    return { success: true, queued: messages.length, reactions: reactions.length };
  });
  app.post('/api/v1/webhooks/zalo', async (req: any, reply) => {
    const account = await runWithTenantContext({ source: 'system' }, async () => (
      await query<ChannelAccount>(
        `select id,property_id,channel,external_account_id,display_name,access_token,app_secret,verify_token,app_id,status from svc_channel.channel_accounts where channel='zalo' and external_account_id=$1 and status='active'`,
        [String(req.body?.oa_id || '')],
      )
    ).rows[0]);
    if (!account) return reply.code(404).send({ error: 'No active Zalo OA account for this event' });
    const safeAccount = { ...account, access_token: decryptSecret(account.access_token), app_secret: decryptSecret(account.app_secret), verify_token: decryptSecret(account.verify_token) };
    const adapter = new ZaloAdapter();
    if (!adapter.verify(req, safeAccount)) return reply.code(401).send({ error: 'Invalid Zalo signature' });
    const events = adapter.parseWebhook(req, safeAccount);
    for (const event of events) await enqueueInbound(event);
    const reactions = adapter.parseReactions(req, safeAccount);
    for (const r of reactions) await withWebhookTenant(r.propertyId, async () => {
      const eventKey = createHash('sha256').update([r.propertyId,r.channel,r.externalUserId,r.externalMessageId,r.emoji || '',String(req.body?.timestamp || ''),String(req.rawBody || '')].join('|')).digest('hex');
      const org = await query<any>('select organization_id from svc_tenant.organization_properties where property_id=$1', [r.propertyId]);
      await enqueueJob({ type:'inbox.apply-reaction', queue:'inbox', organizationId:org.rows[0]?.organization_id || null,
        payload:{ reaction:r }, idempotencyKey:`inbox.apply-reaction:${eventKey}`, maxAttempts:8 });
    });
    return { success: true, queued: events.length, reactions: reactions.length };
  });
}
