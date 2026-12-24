// Inbox-service: API hộp thư cho nhân viên: danh sách chat, tin nhắn, gửi tin / tệp, dịch, tóm tắt, mẫu trả lời nhanh,
// chuyển AI ↔ nhân viên, ghim, xoá, sự kiện trực tiếp (/stream), giả lập khách (bản chạy thử).
import { randomUUID } from 'node:crypto';
import { isStaffRequest } from '../../shared/http.js';
import { integrateConversation } from './pipeline.js';
import type { FastifyInstance } from 'fastify';
import { query, transaction, withConversationLock } from '../../db.js';
import { inboxEvents, broadcast, eventBelongsToProperty } from '../../shared/events.js';
import { mockInbound, sendOutbound, learnFromStaff, sendStaffAttachment, replyAsAi } from './pipeline.js';
import { getSummary } from './summary.js';
import {
  getProfile,
  profilePayload,
  detectGuestLanguage,
  markIntegrated,
  conversationIdsMatching,
  profileBadges,
} from '../customer/index.js';
import { orderBadges } from '../order/index.js';
import { bookingBadges } from '../booking/index.js';
import { linkLearnedToMessage } from '../ai/index.js';
import { consumeAiQuota, reserveAiOperationQuota, recordAiUsage, auditTenantAction } from '../tenant/index.js';
import { MEDIA_TYPES, storeMedia, revokeMedia } from './media.js';
import { translateToLanguage } from './translation.js';
import { editMessage, hideMessage, reactMessage, recallMessage } from './message-actions.js';
export async function registerInboxRoutes(app: FastifyInstance, property: any) {
  const guard = (req: any, reply: any) => {
    if (!isStaffRequest(req)) {
      reply.code(401).send({ error: 'Unauthorized' });
      return false;
    }
    return true;
  };
  app.get('/api/v1/inbox/conversations', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const { channel, status, q, cursor } = req.query || {};
    const values: any[] = [property.id];
    let clause = 'c.property_id=$1';
    if (channel && channel !== 'all') {
      values.push(channel);
      clause += ' and c.channel=$' + values.length;
    }
    if (status === 'ai' || status === 'human') {
      values.push(status);
      clause += ' and c.mode=$' + values.length;
    }
    if (q) {
      values.push('%' + String(q).replace(/[%_]/g, '\\$&') + '%');
      const n = values.length;
      values.push(await conversationIdsMatching(property.id, String(q)));
      clause +=
        " and (coalesce(c.guest_display_name,'') ilike $" +
        n +
        ' or c.external_user_id ilike $' +
        n +
        " or coalesce(c.last_message_preview,'') ilike $" +
        n +
        ' or c.id=any($' +
        values.length +
        '::uuid[]))';
    }
    if (cursor) {
      values.push(cursor);
      clause += ' and c.last_message_at < $' + values.length + '::timestamptz';
    }
    values.push(50);
    const sql =
      "select c.id,c.channel,c.channel_account_id,c.external_user_id,c.guest_display_name,c.guest_avatar_url,c.mode,c.is_pinned,c.last_message_preview as preview,c.unread_count,c.last_read_at,c.last_message_at,c.created_at,c.needs_staff_at,c.needs_staff_reason,c.ai_resumed_at,(select max(created_at) from svc_inbox.messages where conversation_id=c.id and role='staff') last_staff_at,(select string_agg(g.content,' ') from (select content from svc_inbox.messages where conversation_id=c.id and role='guest' order by created_at desc,id desc limit 8) g) guest_language_text from svc_inbox.conversations c where " +
      clause +
      ' order by c.is_pinned desc,c.last_message_at desc nulls last,c.id limit $' +
      values.length;
    const rows = (await query<any>(sql, values)).rows,
      ids = rows.map((c: any) => c.id);
    // gateway gộp: đơn mới nhất (order-service), đặt bàn mới nhất (booking-service), hồ sơ khách (customer-service)
    const [orders, bookings, profiles] = await Promise.all([
      orderBadges(ids),
      bookingBadges(ids),
      profileBadges(ids),
    ]);
    return rows.map((c: any) => {
      const o = orders.get(c.id),
        b = bookings.get(c.id),
        p = profiles.get(c.id);
      return {
        ...c,
        qr_sent: !!o?.qr_sent,
        order_code: o?.code ?? null,
        order_status: o?.status ?? null,
        order_total: o?.total ?? null,
        order_fulfillment: o?.fulfillment ?? null,
        order_payment: o?.payment_status ?? null,
        booking_code: b?.code ?? null,
        booking_status: b?.status ?? null,
        booking_at: b?.booked_at ?? null,
        booking_party: b?.party_size ?? null,
        guest_full_name: p?.full_name ?? null,
        guest_phone: p?.phone ?? null,
        guest_country: p?.country ?? null,
        has_notes: !!p?.has_notes,
        guest_language: detectGuestLanguage(c.guest_language_text || ''),
      };
    });
  });
  app.get('/api/v1/inbox/conversations/:id/messages', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const c = await query<any>('select id from svc_inbox.conversations where id=$1 and property_id=$2', [
      req.params.id,
      property.id,
    ]);
    if (!c.rows[0]) return reply.code(404).send({ error: 'Conversation not found' });
    const limit = Math.max(1, Math.min(100, Number(req.query?.limit) || 50));
    const before = req.query?.before;
    const params: any[] = [req.params.id, limit];
    const clause = before ? ' and created_at < $3::timestamptz' : '';
    if (before) params.push(before);
    return (
      await query<any>(
        'select id,role,content,translation_vi,transcript,direction,external_message_id,delivery_status,error,attachments,sender_name,reply_to_message_id,created_at,recalled_at,edited_at,reaction,guest_reaction from svc_inbox.messages where conversation_id=$1 and hidden_at is null' +
          clause +
          ' order by created_at desc,id desc limit $2',
        params,
      )
    ).rows.reverse();
  });
  app.delete('/api/v1/inbox/media/:token', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const role = req.tenantContext?.role;
    if (!['owner','admin','manager'].includes(role)) return reply.code(403).send({ error: 'Không đủ quyền thu hồi tệp.' });
    const revoked = await revokeMedia(String(req.params.token || ''), property.id);
    if (!revoked) return reply.code(404).send({ error: 'Không tìm thấy tệp hoặc tệp đã bị thu hồi.' });
    return { revoked: true };
  });
  app.post('/api/v1/inbox/conversations/:id/attachments', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const conversation = (
      await query<any>('select * from svc_inbox.conversations where id=$1 and property_id=$2', [
        req.params.id,
        property.id,
      ])
    ).rows[0];
    if (!conversation) return reply.code(404).send({ error: 'Conversation not found' });
    const mime = String(req.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase(),
      data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
      filename = String(req.query?.filename || 'attachment').slice(0, 250),
      caption = String(req.query?.caption || '').slice(0, 2000);
    if (!MEDIA_TYPES.has(mime)) return reply.code(415).send({ error: 'Unsupported attachment type' });
    if (!data.length || data.length > 20 * 1024 * 1024)
      return reply.code(413).send({ error: 'Attachment must be up to 20 MB' });
    try {
      return await withConversationLock(conversation.id, async () => {
        const rawKey = String(req.headers['idempotency-key'] || '');
        if (rawKey && !/^[A-Za-z0-9:._-]{8,180}$/.test(rawKey)) return reply.code(400).send({ error: 'Invalid Idempotency-Key.' });
        const idempotencyKey = rawKey ? `staff-attachment:${property.id}:${rawKey}` : undefined;
        if (idempotencyKey) {
          const prior = (await query<any>(
            `select id,conversation_id,role,content,direction,external_message_id,delivery_status,error,attachments,sender_name,reply_to_message_id,created_at
               from svc_inbox.messages where conversation_id=$1 and outbound_idempotency_key=$2 limit 1`,
            [conversation.id,idempotencyKey],
          )).rows[0];
          if (prior) return reply.code(200).send(prior);
        }
        const media = await storeMedia(property.id, conversation.id, data, mime, filename);
        const message = await sendStaffAttachment(conversation, media, caption, undefined, idempotencyKey);
        return reply.code(message.delivery_status === 'failed' ? 502 : 201).send(message);
      });
    } catch (e: any) {
      return reply.code(e.statusCode || 400).send({ error: e.message });
    }
  });
  app.get('/api/v1/inbox/conversations/:id/suggest', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const c = (
      await query<any>('select id from svc_inbox.conversations where id=$1 and property_id=$2', [
        req.params.id,
        property.id,
      ])
    ).rows[0];
    if (!c) return reply.code(404).send({ error: 'Conversation not found' });
    return { suggestions: [], summary: await getSummary(c.id) };
  });
  // Câu trả lời mẫu nhân viên tự tạo (nút "⋯"): chỉ chèn vào ô nhắn, không tự gửi cho khách.
  app.get('/api/v1/inbox/quick-replies', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    return (
      await query<any>(
        'select id,title,text,created_at from svc_inbox.quick_replies where property_id=$1 order by created_at,id',
        [property.id],
      )
    ).rows;
  });
  app.post('/api/v1/inbox/quick-replies', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const text = String(req.body?.text || '')
        .trim()
        .slice(0, 2000),
      title = (String(req.body?.title || '').trim() || text.slice(0, 40)).slice(0, 80);
    if (!text) return reply.code(400).send({ error: 'text is required' });
    return reply
      .code(201)
      .send(
        (
          await query<any>(
            'insert into svc_inbox.quick_replies(property_id,title,text) values($1,$2,$3) returning id,title,text,created_at',
            [property.id, title, text],
          )
        ).rows[0],
      );
  });
  app.delete('/api/v1/inbox/quick-replies/:id', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const r = await query<any>(
      'delete from svc_inbox.quick_replies where id=$1 and property_id=$2 returning id',
      [Number(req.params.id) || 0, property.id],
    );
    if (!r.rows[0]) return reply.code(404).send({ error: 'Quick reply not found' });
    return { deleted: true };
  });
  app.post('/api/v1/inbox/conversations/:id/analyze', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const c = (
      await query<any>('select id from svc_inbox.conversations where id=$1 and property_id=$2', [
        req.params.id,
        property.id,
      ])
    ).rows[0];
    if (!c) return reply.code(404).send({ error: 'Conversation not found' });
    const { summary, cart } = await integrateConversation(c.id, property.id);
    await markIntegrated(c.id, property.id);
    const profile = await getProfile(c.id);
    // Tích hợp điền Thông tin khách, tóm tắt và giỏ món; lên đơn, gửi QR và giao hàng vẫn do nhân viên bấm.
    return { summary, profile: profile ? profilePayload(profile) : null, cart };
  });
  app.get('/api/v1/inbox/conversations/:id/summary', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const c = (
      await query<any>('select id from svc_inbox.conversations where id=$1 and property_id=$2', [
        req.params.id,
        property.id,
      ])
    ).rows[0];
    if (!c) return reply.code(404).send({ error: 'Conversation not found' });
    const summary = await getSummary(c.id);
    return summary || reply.code(404).send({ error: 'Summary not found' });
  });
  app.post('/api/v1/inbox/conversations/:id/messages', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const text = String(req.body?.text || '').trim();
    if (!text) return reply.code(400).send({ error: 'text is required' });
    const conversation = (
      await query<any>('select * from svc_inbox.conversations where id=$1 and property_id=$2', [
        req.params.id,
        property.id,
      ])
    ).rows[0];
    if (!conversation) return reply.code(404).send({ error: 'Conversation not found' });
    let replyTo: number | null = null;
    if (req.body?.reply_to) {
      const linked = (
        await query<any>('select id from svc_inbox.messages where id=$1 and conversation_id=$2', [
          Number(req.body.reply_to),
          conversation.id,
        ])
      ).rows[0];
      if (!linked) return reply.code(400).send({ error: 'reply_to message not found' });
      replyTo = linked.id;
    }
    // Nhân viên nhắn lúc nào cũng được. AI chỉ tạm dừng (xem STAFF_PAUSE_MINUTES); hội thoại đã chuyển nhân viên thì trả lại cho AI tự tiếp tục.
    return await withConversationLock(conversation.id, async () => {
      await query("update svc_inbox.conversations set mode='ai' where id=$1 and mode='human'", [conversation.id]);
      conversation.mode = conversation.mode === 'human' ? 'ai' : conversation.mode;
      const learned = await learnFromStaff(conversation.id, text).catch((e) =>
        console.error('learnFromStaff failed', e),
      ); // nhân viên tự gõ trả lời câu AI chưa biết → AI học
      const rawKey = String(req.headers['idempotency-key'] || '');
      if (rawKey && !/^[A-Za-z0-9:._-]{8,180}$/.test(rawKey)) return reply.code(400).send({ error: 'Invalid Idempotency-Key.' });
      const sent = await sendOutbound(conversation, text, 'staff', replyTo, rawKey ? `staff-message:${property.id}:${rawKey}` : undefined);
      if (learned) await linkLearnedToMessage(learned, sent.id);
      return reply.code(sent.delivery_status === 'failed' ? 502 : 201).send(sent);
    });
  });
  app.post('/api/v1/inbox/conversations/:id/translate', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const c = (
      await query<any>('select id from svc_inbox.conversations where id=$1 and property_id=$2', [
        req.params.id,
        property.id,
      ])
    ).rows[0];
    if (!c) return reply.code(404).send({ error: 'Conversation not found' });
    const text = String(req.body?.text || '').trim(),
      language = String(req.body?.language || '');
    if (!text || text.length > 5000 || !['en', 'ko', 'zh', 'ja'].includes(language))
      return reply.code(400).send({ error: 'Nội dung dịch phải từ 1 đến 5.000 ký tự và ngôn ngữ phải hợp lệ.' });
    if (!(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GCP_API_KEY))
      return reply.code(503).send({ error: 'Chưa cấu hình nhà cung cấp AI để dịch.' });
    const requestKey = String(req.headers['idempotency-key'] || randomUUID());
    if (!/^[A-Za-z0-9:._-]{8,180}$/.test(requestKey)) return reply.code(400).send({ error: 'Invalid Idempotency-Key.' });
    const idempotencyKey = `ai_translation_manual:${property.id}:${c.id}:${requestKey}`;
    const allowed = await reserveAiOperationQuota(property.id, 'translation', idempotencyKey, {
      conversationId: c.id, language, manual: true, sourceCharacters: text.length,
    });
    if (!allowed) return reply.code(402).send({ error: 'Doanh nghiệp đã đạt hạn mức AI hoặc ngân sách tháng.' , code: 'ai_quota_exceeded' });
    const provider = process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.OPENAI_API_KEY ? 'openai' : 'gemini';
    const model = process.env.LLM_MODEL || (provider === 'openai' ? 'gpt-4o-mini' : provider === 'gemini' ? 'gemini-3.5-flash-lite' : 'claude-haiku-5-5');
    try {
      const translation = await translateToLanguage(text, language);
      if (!translation) {
        await recordAiUsage({ propertyId: property.id, idempotencyKey, provider, model, status: 'unknown', metadata: { reason: 'empty_translation_or_provider_outcome_unknown' } });
        return reply.code(502).send({ error: 'Nhà cung cấp AI không trả về bản dịch.' });
      }
      await recordAiUsage({ propertyId: property.id, idempotencyKey, provider, model,
        inputTokens: Math.ceil(text.length / 4), outputTokens: Math.ceil(String(translation).length / 4),
        conversationId: c.id, metadata: { metering: 'character_based_estimate', manual: true },
      });
      return { translation };
    } catch (e: any) {
      await recordAiUsage({ propertyId: property.id, idempotencyKey, provider, model, status: 'unknown', metadata: { error: String(e).slice(0, 500) } }).catch(() => {});
      return reply.code(502).send({ error: e.message });
    }
  });
  // Chuyển hội thoại AI ↔ nhân viên (xem README "API chuyển hội thoại"). takeover/release là lối tắt cũ, giữ để không vỡ client.
  app.get('/api/v1/inbox/conversations/:id/handoff', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const r = (
      await query<any>(
        `select ${HANDOFF_FIELDS} from svc_inbox.conversations where id=$1 and property_id=$2`,
        [req.params.id, property.id],
      )
    ).rows[0];
    if (!r) return reply.code(404).send({ error: 'Conversation not found' });
    return handoffPayload(r);
  });
  app.post('/api/v1/inbox/conversations/:id/handoff', async (req: any, reply) => {
    const to = req.body?.to;
    if (to !== 'staff' && to !== 'ai') {
      if (!guard(req, reply)) return;
      return reply.code(400).send({ error: "to must be 'staff' or 'ai'" });
    }
    return handoff(req, reply, property, to, guard, String(req.body?.reason || '').trim());
  });
  app.post('/api/v1/inbox/conversations/:id/takeover', async (req: any, reply) =>
    handoff(req, reply, property, 'staff', guard, ''),
  );
  app.post('/api/v1/inbox/conversations/:id/release', async (req: any, reply) =>
    handoff(req, reply, property, 'ai', guard, ''),
  );
  app.post('/api/v1/inbox/conversations/:id/read', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const r = await query<any>(
      'update svc_inbox.conversations set unread_count=0,last_read_at=now() where id=$1 and property_id=$2 returning id,unread_count,last_read_at',
      [req.params.id, property.id],
    );
    if (!r.rows[0]) return reply.code(404).send({ error: 'Conversation not found' });
    await broadcast('conversation.updated', r.rows[0], property.id);
    return r.rows[0];
  });
  // Menu ⋯ của từng tin: sửa, thu hồi (khách cũng không thấy nữa), xoá phía nhân viên (khách vẫn thấy)
  const act = async (req: any, reply: any, fn: () => Promise<any>) => {
    if (!guard(req, reply)) return;
    try {
      return await fn();
    } catch (e: any) {
      if (!e.statusCode) throw e;
      return reply.code(e.statusCode).send({ error: e.message });
    }
  };
  app.patch('/api/v1/inbox/messages/:id', async (req: any, reply) =>
    act(req, reply, () => editMessage(property.id, req.params.id, String(req.body?.text || '').trim())),
  );
  app.post('/api/v1/inbox/messages/:id/recall', async (req: any, reply) =>
    act(req, reply, () => recallMessage(property.id, req.params.id)),
  );
  app.delete('/api/v1/inbox/messages/:id', async (req: any, reply) =>
    act(req, reply, () => hideMessage(property.id, req.params.id)),
  );
  app.put('/api/v1/inbox/messages/:id/reaction', async (req: any, reply) =>
    act(req, reply, () => reactMessage(property.id, req.params.id, req.body?.emoji)),
  );
  // Ambiguous provider responses must be reconciled by a human; this endpoint never resends.
  app.post('/api/v1/inbox/messages/:id/reconcile', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const ctx = req.tenantContext || {};
    if (!ctx.isPlatformAdmin && !['owner', 'admin', 'manager'].includes(ctx.role)) {
      return reply.code(403).send({ error: 'Only workspace managers can reconcile an uncertain delivery.' });
    }
    const resolution = req.body?.resolution;
    if (!['sent', 'not_sent'].includes(resolution)) {
      return reply.code(400).send({ error: 'resolution must be sent or not_sent.' });
    }
    const providerMessageId = String(req.body?.provider_message_id || '').trim().slice(0, 255) || null;
    if (resolution === 'not_sent' && providerMessageId) {
      return reply.code(400).send({ error: 'provider_message_id is only valid when resolution is sent.' });
    }
    const updated = await transaction(async (run) => {
      const result = await run<any>(
        `update svc_inbox.messages m
            set delivery_status=$3,
                external_message_id=case when $3='sent' then coalesce($4,m.external_message_id) else m.external_message_id end,
                error=case when $3='sent' then null else 'Operator confirmed provider did not accept this message; resend must be a new explicit action.' end
           from svc_inbox.conversations c
          where m.id=$1 and m.conversation_id=c.id and c.property_id=$2
            and m.direction='out' and m.delivery_status='unknown'
          returning m.id,m.conversation_id,m.role,m.sender_name,m.direction,m.delivery_status,m.external_message_id,m.error,m.content,m.attachments,m.reply_to_message_id,m.created_at`,
        [req.params.id, property.id, resolution === 'sent' ? 'sent' : 'failed', providerMessageId],
      );
      return result.rows[0] || null;
    });
    if (!updated) return reply.code(409).send({ error: 'Message is not an uncertain outbound message in this workspace, or it was already reconciled.' });
    await auditTenantAction({
      organizationId: ctx.organizationId || property.organization_id || null,
      propertyId: property.id,
      actorUserId: ctx.userId || null,
      action: 'inbox.outbound.reconciled',
      resourceType: 'message',
      resourceId: String(updated.id),
      metadata: { resolution, provider_message_id: providerMessageId },
      ipAddress: String(req.ip || ''),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 500),
    });
    await broadcast('message.updated', updated, property.id);
    return { ok: true, message: updated, note: resolution === 'sent'
      ? 'Marked as sent after provider verification; no message was sent by this action.'
      : 'Marked as not sent; send a new message explicitly after checking the conversation.' };
  });
  app.post('/api/v1/inbox/conversations/:id/pin', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const pinned = req.body?.pinned;
    if (typeof pinned !== 'boolean') return reply.code(400).send({ error: 'pinned must be a boolean' });
    const r = await query<any>(
      'update svc_inbox.conversations set is_pinned=$1 where id=$2 and property_id=$3 returning id,is_pinned,last_message_at',
      [pinned, req.params.id, property.id],
    );
    if (!r.rows[0]) return reply.code(404).send({ error: 'Conversation not found' });
    await broadcast('conversation.updated', r.rows[0], property.id);
    return r.rows[0];
  });
  app.delete('/api/v1/inbox/conversations/:id', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    const r = await query<any>(
      'delete from svc_inbox.conversations where id=$1 and property_id=$2 returning id',
      [req.params.id, property.id],
    );
    if (!r.rows[0]) return reply.code(404).send({ error: 'Conversation not found' });
    await broadcast('conversation.deleted', { id: r.rows[0].id }, property.id);
    return { deleted: true, id: r.rows[0].id };
  });
  app.get('/api/v1/inbox/stream', async (req: any, reply) => {
    if (!guard(req, reply)) return;
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    raw.write(': connected\n\n');
    const once = process.env.NODE_ENV === 'test' && req.query?.once === '1';
    let ended = false;
    let heartbeat: any;
    let poller: any;
    let polling = false;
    const streamPropertyId = req.tenantContext?.propertyId || (req.tenantContext?.source === 'development' ? property.id : '');
    if (!streamPropertyId) { raw.end(); return; }
    const listener = (event: any) => {
      if (ended || !once || !eventBelongsToProperty(event, streamPropertyId)) return;
      raw.write('event: ' + event.name + '\ndata: ' + JSON.stringify(event.data) + '\n\n');
      ended = true;
      inboxEvents.off('event', listener);
      raw.end();
    };
    // Keep the in-process fast path only for deterministic tests. Production SSE reads the
    // durable PostgreSQL event stream, so API and worker replicas share one source of truth.
    if (once) inboxEvents.on('event', listener);
    const cleanup = () => {
      if (ended) return;
      ended = true;
      if (heartbeat) clearInterval(heartbeat);
      if (poller) clearInterval(poller);
      inboxEvents.off('event', listener);
    };
    if (!once) {
      const lastHeader = Number(req.headers['last-event-id'] || 0);
      let cursor = Number.isSafeInteger(lastHeader) && lastHeader > 0 ? lastHeader : 0;
      if (!cursor) {
        const latest = await query<any>('select coalesce(max(id),0)::bigint as id from svc_platform.realtime_events where property_id=$1', [streamPropertyId]);
        cursor = Number(latest.rows[0]?.id || 0);
      }
      // The client may disconnect while the initial cursor query is in flight.
      if (ended || raw.destroyed) return;
      const poll = async () => {
        if (ended || polling) return;
        polling = true;
        try {
          const batch = await query<any>(
            `select id,event_name,payload from svc_platform.realtime_events
              where property_id=$1 and id>$2 order by id asc limit 100`, [streamPropertyId, cursor],
          );
          for (const event of batch.rows) {
            if (ended) break;
            raw.write(`id: ${event.id}\nevent: ${event.event_name}\ndata: ${JSON.stringify(event.payload)}\n\n`);
            cursor = Number(event.id);
          }
        } catch (error) {
          console.error('[realtime] SSE poll failed', error);
          raw.write(': temporarily unavailable\n\n');
        } finally { polling = false; }
      };
      await poll();
      if (ended || raw.destroyed) return;
      poller = setInterval(() => { void poll(); }, 750);
      heartbeat = setInterval(() => { if (!ended && !raw.destroyed) raw.write(': heartbeat\n\n'); }, 25_000);
    }
    // The IncomingMessage 'close' event can fire as soon as the GET request body is complete.
    raw.on('close', cleanup);
    raw.on('error', cleanup);
  });
  if (process.env.NODE_ENV !== 'production')
    app.get('/api/v1/inbox/dev/migrations', async (req: any, reply) => {
      if (!guard(req, reply)) return;
      return (
        await query<any>('select name,applied_at from public.hostia_migrations order by applied_at,name')
      ).rows;
    });
  if (process.env.NODE_ENV !== 'production')
    app.post('/api/v1/inbox/dev/simulate', async (req: any, reply) => {
      if (!guard(req, reply)) return;
      const channel = req.body?.channel;
      if (!['messenger', 'instagram', 'zalo', 'web'].includes(channel))
        return reply.code(400).send({ error: 'Unsupported channel' });
      const sender = String(req.body?.sender_name || 'Khách demo').slice(0, 120);
      const text = String(req.body?.text || '').trim();
      if (!text) return reply.code(400).send({ error: 'text is required' });
      const external = String(
        req.body?.external_user_id ||
          'demo-' + channel + '-' + sender.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now(),
      );
      const result = await mockInbound(property.id, {
        channel,
        externalUserId: external,
        text,
        senderName: sender,
        attachments: req.body?.attachments || [],
      });
      return {
        conversation_id: result.conversation.id,
        message: result.message,
        ai_reply: result.aiReply,
        action: result.action,
      };
    });
}
const HANDOFF_FIELDS =
  'id,mode,ai_resumed_at,unread_count,last_message_preview,last_message_at,needs_staff_at,needs_staff_reason';
const handoffPayload = (r: any) => ({ ...r, handled_by: r.mode === 'human' ? 'staff' : 'ai' });
// to='staff': AI ngừng trả lời; có reason thì bật cờ "Cần nhân viên" kèm lý do. to='ai': AI trả lời lại, tắt cờ.
async function handoff(req: any, reply: any, property: any, to: 'staff' | 'ai', guard: any, reason: string) {
  return withConversationLock(req.params.id, () => handoffUnlocked(req, reply, property, to, guard, reason));
}
async function handoffUnlocked(req: any, reply: any, property: any, to: 'staff' | 'ai', guard: any, reason: string) {
  if (!guard(req, reply)) return;
  let lastGuest: any = null;
  if (to === 'ai') {
    lastGuest = (await query<any>(
      "select m.id,m.role,m.content from svc_inbox.messages m join svc_inbox.conversations c on c.id=m.conversation_id where m.conversation_id=$1 and c.property_id=$2 and m.role in ('guest','ai','staff') order by m.created_at desc,m.id desc limit 1",
      [req.params.id, property.id],
    )).rows[0];
    if (lastGuest?.role === 'guest' && String(lastGuest.content || '').trim()) {
      const reserved = await consumeAiQuota(property.id, `ai_reply:${property.id}:${lastGuest.id}`, { channel: 'manual_resume' });
      if (!reserved) return reply.code(402).send({ error: 'Doanh nghiệp đã đạt giới hạn lượt AI hoặc gói dịch vụ đã hết hạn.', code: 'ai_quota_exceeded' });
    }
  }
  const sql =
    to === 'ai'
      ? "update svc_inbox.conversations set mode='ai',ai_resumed_at=now(),needs_staff_at=null,needs_staff_reason=null where id=$1 and property_id=$2 and mode<>'ai'"
      : reason
        ? "update svc_inbox.conversations set mode='human',needs_staff_at=now(),needs_staff_reason=left($3,200) where id=$1 and property_id=$2"
        : "update svc_inbox.conversations set mode='human' where id=$1 and property_id=$2";
  const r = (
    await query<any>(
      sql + ' returning ' + HANDOFF_FIELDS,
      to === 'staff' && reason ? [req.params.id, property.id, reason] : [req.params.id, property.id],
    )
  ).rows[0];
  if (!r && to === 'ai') {
    // Repeated/concurrent release requests must not generate a second AI reply for the same message.
    const current = (await query<any>(
      `select ${HANDOFF_FIELDS} from svc_inbox.conversations where id=$1 and property_id=$2`,
      [req.params.id, property.id],
    )).rows[0];
    if (!current) return reply.code(404).send({ error: 'Conversation not found' });
    return handoffPayload(current);
  }
  if (!r) return reply.code(404).send({ error: 'Conversation not found' });
  const out = handoffPayload(r);
  await broadcast('conversation.updated', out, property.id);
  // gọi AI trở lại mà khách đang chờ trả lời → AI trả lời tin cuối của khách ngay (chạy nền, nút không phải chờ)
  if (to === 'ai' && lastGuest?.role === 'guest' && String(lastGuest.content || '').trim()) {
    const conv = (await query<any>('select * from svc_inbox.conversations where id=$1 and property_id=$2', [r.id, property.id])).rows[0];
    if (conv) void replyAsAi(conv, lastGuest.content, property.id, `ai-resume:${property.id}:${lastGuest.id}`, `ai_reply:${property.id}:${lastGuest.id}`, lastGuest.id).catch((e) => console.error('AI trả lời tiếp lỗi', e));
  }
  return out;
}
