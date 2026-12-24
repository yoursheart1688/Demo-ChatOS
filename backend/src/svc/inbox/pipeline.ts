// Inbox-service: đường đi của 1 tin nhắn. Tin đến (mọi kênh) → lưu → AI trả lời (trừ khi nhân viên đang trả lời)
// → gửi lại kênh. Cũng gồm: nhân viên gửi tin / tệp, "Tích hợp" (AI đọc chat, điền hồ sơ khách + giỏ món), AI học từ nhân viên.
import { randomUUID, createHash } from 'node:crypto';
import { query, transaction, withConversationLock } from '../../db.js';
import { providerAgent, mockAgent, flagStaff, fixStatusClaims } from '../ai/index.js';
import { MetaAdapter } from '../channel/index.js';
import { ZaloAdapter } from '../channel/index.js';
import { WebAdapter, activeAccount } from '../channel/index.js';
import { broadcast } from '../../shared/events.js';
import { enqueueJob } from '../../shared/jobs.js';
import { isWithinQuota, consumeAiQuota, reserveAiOperationQuota, recordAiUsage } from '../tenant/index.js';
import { mergeProfile, ensureProfile, guestLanguage } from '../customer/index.js';
import { refreshSummary } from './summary.js';
import { transcribePending } from './transcribe.js';
import { extractFromChat, COUNTRY_CODES, fold, expandShort } from '../ai/index.js';
import {
  loadHistory,
  ownerTopicOf,
  recordOpenQuestion,
  latestOpenQuestion,
  learnOwnerAnswer,
} from '../ai/index.js';
import { inferDates, aiSection } from '../ai/index.js';
import { getMenu, getProperty } from '../shop/index.js';
import { orderDraftFromText, qrSentFor, lastOrderAt, orderPayload, type OrderDraft } from '../order/index.js';
import { findPhone } from '../customer/index.js';
import { detectGuestLanguage } from '../customer/index.js';
import type { ChannelAccount, ChannelAdapter, ChannelName, NormalizedInbound } from '../channel/index.js';

const adapters: Record<ChannelName, ChannelAdapter> = {
  messenger: new MetaAdapter('messenger'),
  instagram: new MetaAdapter('instagram'),
  zalo: new ZaloAdapter(),
  web: new WebAdapter(),
  telegram: new WebAdapter('telegram'),
};
export const STAFF_PAUSE_MINUTES = 10;

// Gửi cảm xúc của quán sang kênh của khách (Messenger / Instagram / Zalo). Trả về lỗi (chữ) hoặc null khi đã gửi.
export async function reactOnChannel(
  conversationId: string,
  externalMessageId: string,
  emoji: string | null,
) {
  const c = (
    await query<any>(
      'select id,channel,channel_account_id,external_user_id from svc_inbox.conversations where id=$1',
      [conversationId],
    )
  ).rows[0];
  const adapter = c && adapters[c.channel as ChannelName];
  if (!adapter?.react) return 'Kênh này chưa hỗ trợ thả cảm xúc.';
  const account = await activeAccount(c.channel_account_id);
  const result = await adapter.react({ ...c, channel_account: account }, externalMessageId, emoji);
  return result.ok ? null : result.error || 'Không gửi được cảm xúc sang kênh.';
}

// AI hứa "để em hỏi lại quán" / "nhân viên sẽ liên hệ" mà quên gọi công cụ báo nhân viên → tự gắn cờ, để lời hứa với khách luôn có người lo.
// Khách nói dị ứng / khiếu nại cũng luôn gắn cờ.
export function staffFlagFor(guest: string, reply: string): 'unknown' | 'care' | null {
  const g = expandShort(guest),
    r = fold(reply);
  if (
    /di ung|khieu nai|ngo doc|dau bung|tieu chay|hoan tien|that vong|\b(te|do|chan) (qua|that|lam|vay)\b|nguoi ngat|\bthiu\b|allerg|complain|refund|food poison|terrible|awful/.test(
      g,
    )
  )
    return 'care';
  if (
    /(hoi|kiem tra|xac nhan) lai (voi |thong tin |giup )*(quan|nhan vien|bep|chu quan|quan ly)|(hoi|kiem tra) (quan|bep|nhan vien) |check(ing)? (this |that |it )?with (the |our )?(shop|staff|kitchen|owner|team|restaurant)/.test(
      r + ' ',
    )
  )
    return 'unknown';
  if (
    /(bao|chuyen|nho|nhan)[^.!?]{0,40}(nhan vien|quan ly)|(nhan vien|quan ly|quan) (quan )?(se|ho tro|lien he)|(staff|manager|team) (will|shortly)/.test(
      r,
    )
  )
    return 'care';
  return null;
}
async function keepPromise(propertyId: string, conversationId: string, guest: string, reply: string) {
  const kind = staffFlagFor(guest, reply);
  if (!kind) return;
  if (
    (
      await query<any>('select 1 from svc_inbox.conversations where id=$1 and needs_staff_at is not null', [
        conversationId,
      ])
    ).rows[0]
  )
    return; // đã có cờ
  if (kind === 'unknown') await recordOpenQuestion(propertyId, conversationId, guest, ownerTopicOf(guest));
  await flagStaff(
    conversationId,
    (kind === 'unknown' ? 'AI chưa trả lời được: ' : 'Khách cần nhân viên: ') + guest.slice(0, 120),
  );
}

export async function processInbound(event: NormalizedInbound, options: { deferAi?: boolean; inboundMessageKey?: string } = {}) {
  // Provider message IDs are the strongest replay key. Fall back to a canonical payload
  // hash only for channels/events that do not supply one.
  const eventDate = event.createdAt ? new Date(event.createdAt) : null;
  const hasStableTimestamp = !!eventDate && Number.isFinite(eventDate.getTime());
  const inboundIdentity = event.externalMessageId
    ? ['provider-message', event.propertyId, event.channel, event.channelAccountId || '', event.externalUserId, event.externalMessageId].join('|')
    : hasStableTimestamp
      ? JSON.stringify({
          propertyId: event.propertyId, channel: event.channel, channelAccountId: event.channelAccountId,
          externalUserId: event.externalUserId, text: event.text, attachments: event.attachments || [],
          createdAt: eventDate!.toISOString(),
        })
      : `unidentified:${randomUUID()}`;
  const inboundKey = options.inboundMessageKey
    ? createHash('sha256').update(options.inboundMessageKey).digest('hex')
    : createHash('sha256').update(inboundIdentity).digest('hex');
  const saved = await transaction(async (run) => {
    const c = await run<any>(
      `insert into svc_inbox.conversations(property_id,channel,channel_account_id,external_user_id,guest_display_name,guest_avatar_url,last_message_preview,last_message_at)
       values($1,$2,$3,$4,$5,$6,$7,coalesce($8,now()))
       on conflict(property_id,channel,external_user_id) do nothing
       returning id,property_id,channel,channel_account_id,external_user_id,mode,guest_display_name,guest_avatar_url,unread_count`,
      [event.propertyId,event.channel,event.channelAccountId,event.externalUserId,event.senderName,event.avatarUrl,event.text.slice(0,500),event.createdAt ?? null],
    );
    const conv = c.rows[0] ?? (await run<any>(
      `select id,property_id,channel,channel_account_id,external_user_id,mode,guest_display_name,guest_avatar_url,unread_count
         from svc_inbox.conversations where property_id=$1 and channel=$2 and external_user_id=$3`,
      [event.propertyId,event.channel,event.externalUserId],
    )).rows[0];
    if (!conv) throw new Error('Unable to create or load inbound conversation');
    const inserted = await run<any>(
      `insert into svc_inbox.messages(conversation_id,role,content,direction,external_message_id,inbound_idempotency_key,delivery_status,attachments,sender_name,reply_to_message_id,created_at)
       values($1,'guest',$2,'in',$3,$4,'delivered',$5::jsonb,$6,null,coalesce($7,now()))
       on conflict do nothing
       returning id,conversation_id,role,content,direction,external_message_id,delivery_status,attachments,sender_name,created_at`,
      [conv.id,event.text,event.externalMessageId,inboundKey,JSON.stringify(event.attachments || []),event.senderName,event.createdAt ?? null],
    );
    if (!inserted.rows[0]) {
      const existingMessage = (await run<any>(
        `select id,conversation_id,role,content,direction,external_message_id,delivery_status,attachments,
                sender_name,reply_to_message_id,created_at
           from svc_inbox.messages where conversation_id=$1 and inbound_idempotency_key=$2 limit 1`,
        [conv.id, inboundKey],
      )).rows[0];
      if (!existingMessage) throw new Error('Inbound idempotency conflict without an existing message row');
      return { conversation: conv, message: existingMessage, duplicate: true, organizationId: null };
    }
    const tenant = (await run<any>(
      'select organization_id from svc_tenant.organization_properties where property_id=$1', [event.propertyId],
    )).rows[0];
    const usageKey = `inbound:${event.propertyId}:${event.channel}:${inboundKey}`;
    if (tenant) await run(
      `insert into svc_platform.usage_events(organization_id,property_id,metric,quantity,idempotency_key,dimensions)
       values($1,$2,'inbound_message',1,$3,$4::jsonb) on conflict (organization_id,idempotency_key) do nothing`,
      [tenant.organization_id,event.propertyId,usageKey,JSON.stringify({channel:event.channel})],
    );
    const updated = await run<any>(
      `update svc_inbox.conversations set unread_count=unread_count+1,last_message_preview=$2,
         last_message_at=coalesce($3,now()),channel_account_id=coalesce($4,channel_account_id),
         guest_display_name=coalesce($5,guest_display_name),guest_avatar_url=coalesce($6,guest_avatar_url)
       where id=$1 returning id,property_id,channel,channel_account_id,external_user_id,mode,guest_display_name,guest_avatar_url,unread_count,last_message_preview,last_message_at`,
      [conv.id,event.text.slice(0,500),event.createdAt ?? null,event.channelAccountId,event.senderName,event.avatarUrl],
    );
    if (options.deferAi) {
      // Persist domain event in the same transaction as the inbound message. The outbox consumer
      // durably hands it to the ordered inbox job queue; duplicate webhook delivery is idempotent.
      await run(
        `insert into svc_platform.outbox_events(organization_id,property_id,aggregate_type,aggregate_id,event_type,payload,idempotency_key)
         values($1,$2,'conversation',$3,'inbox.message.received',$4::jsonb,$5)
         on conflict (idempotency_key) do nothing`,
        [tenant?.organization_id || null, event.propertyId, String(conv.id),
          JSON.stringify({ propertyId:event.propertyId, conversationId:conv.id, messageId:inserted.rows[0].id }),
          `inbound:${event.propertyId}:${inboundKey}`],
      );
    }
    return { conversation: updated.rows[0], message: inserted.rows[0], duplicate: false, organizationId: tenant?.organization_id || null };
  });
  if (saved.duplicate) return { ...saved, aiReply: null, action: { type: 'NONE' } };
  // Deferred webhook messages publish their realtime projection through the same transactional
  // outbox consumer that hands the conversation to the worker; do not create a best-effort duplicate.
  if (!options.deferAi) {
    await broadcast('message.created', saved.message, event.propertyId);
    await broadcast('conversation.updated', saved.conversation, event.propertyId);
  }
  if (options.deferAi) return { ...saved, queued: true, aiReply: null, action: { type: 'NONE' } };
  return processStoredInbound({ propertyId: event.propertyId, conversationId: saved.conversation.id, messageId: saved.message.id, organizationId: saved.organizationId });
}

// Worker-only continuation: the webhook has already durably stored the message and job.
export async function processStoredInbound(input: { propertyId: string; conversationId: string; messageId: number; organizationId?: string | null }) {
  const loaded = await query<any>(
    `select m.id as message_id,m.content,m.transcript,m.attachments,m.created_at,c.id,c.property_id,c.channel,c.channel_account_id,
            c.external_user_id,c.mode,c.guest_display_name,c.guest_avatar_url,c.unread_count,c.last_message_preview,c.last_message_at
       from svc_inbox.messages m join svc_inbox.conversations c on c.id=m.conversation_id
      where m.id=$1 and c.id=$2 and c.property_id=$3 and m.direction='in' and m.role='guest'`,
    [input.messageId,input.conversationId,input.propertyId],
  );
  let row = loaded.rows[0];
  if (!row) throw new Error('Inbound message not found for durable processing job');
  const attachments = Array.isArray(row.attachments) ? row.attachments : [];
  const hasUntranscribedAudio = attachments.some((item: any) => item?.type === 'audio' || /^audio\//i.test(String(item?.mime || '')));
  if (hasUntranscribedAudio && !row.transcript && (process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GCP_API_KEY)) {
    await transcribePending(input.conversationId);
    const refreshed = await query<any>(
      `select content,transcript,attachments from svc_inbox.messages where id=$1 and conversation_id=$2 and direction='in'`,
      [input.messageId, input.conversationId],
    );
    if (refreshed.rows[0]) row = { ...row, ...refreshed.rows[0] };
  }
  const aiTextParts = [String(row.content || '').trim(), String(row.transcript || '').trim()].filter((part, index, all) => part && all.indexOf(part) === index);
  const aiText = aiTextParts.join('\n').slice(0, 5000);
  const conversation = {
    conversation: {
      id: row.id, property_id: row.property_id, channel: row.channel, channel_account_id: row.channel_account_id,
      external_user_id: row.external_user_id, mode: row.mode, guest_display_name: row.guest_display_name,
      guest_avatar_url: row.guest_avatar_url, unread_count: row.unread_count,
      last_message_preview: row.last_message_preview, last_message_at: row.last_message_at,
    },
    message: { id: row.message_id, conversation_id: row.id, content: row.content, transcript: row.transcript, attachments: row.attachments, created_at: row.created_at },
  };
  // An incomplete/uncertain voice transcript must never become customer-facing AI context.
  // Keep the partial text visible in the message record for staff review, but stop AI reply,
  // translation and side-effect tools until a human listens to the original attachment.
  if (String(row.transcript || '').includes('Không thể xác nhận đầy đủ lời chép')) {
    await flagStaff(
      input.conversationId,
      'Tin nhắn thoại chỉ được chép một phần hoặc kết quả không chắc chắn. Nhân viên vui lòng nghe lại tệp gốc trước khi phản hồi.',
    );
    return { ...conversation, aiReply: null, action: { type: 'NONE' }, error: 'transcription_uncertain' };
  }
  const guestLanguage = detectGuestLanguage(aiText);
  if (guestLanguage !== 'vi' && (process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GCP_API_KEY)) {
    await enqueueJob({
      type: 'inbox.translate-message', queue: 'ai', organizationId: input.organizationId || null,
      payload: { propertyId: input.propertyId, conversationId: input.conversationId, messageId: input.messageId, language: guestLanguage },
      idempotencyKey: `inbox.translate-message:${input.propertyId}:${input.messageId}:vi`, maxAttempts: 3,
    });
  }
  if (conversation.conversation.mode === 'human')
    return { ...conversation, aiReply: null, action: { type: 'NONE' } };
  if (!aiText) {
    if ((row.attachments || []).length) await flagStaff(input.conversationId, 'Khách gửi tệp/ảnh/ghi âm nhưng hệ thống chưa có nội dung đọc được. Nhân viên vui lòng kiểm tra tệp và phản hồi trực tiếp.');
    return { ...conversation, aiReply: null, action: { type: 'NONE' }, error: (row.attachments || []).length ? 'attachment_needs_staff' : undefined };
  }
  const canReceiveAi = await isWithinQuota(input.propertyId, 'monthly_inbound_messages');
  if (!canReceiveAi) {
    await flagStaff(input.conversationId, 'Doanh nghiệp đã đạt giới hạn tin nhắn của gói hiện tại.');
    return { ...conversation, aiReply: null, action: { type: 'NONE' }, error: 'inbound_quota_exceeded' };
  }
  const qrSent = await qrSentFor(input.conversationId);
  if (!qrSent && (await query<any>(
    `select 1 from svc_inbox.messages where conversation_id=$1 and role='staff'
      and created_at>now()-interval '${STAFF_PAUSE_MINUTES} minutes'
      and created_at>coalesce((select ai_resumed_at from svc_inbox.conversations where id=$1),'-infinity') limit 1`,
    [input.conversationId],
  )).rows[0]) return { ...conversation, aiReply: null, action: { type: 'NONE' } };
  const outboundKey = `ai-reply:${input.propertyId}:${input.messageId}`;
  const alreadyReplied = (await query<any>(
    'select id,assistant_action from svc_inbox.messages where conversation_id=$1 and outbound_idempotency_key=$2 limit 1',
    [input.conversationId,outboundKey],
  )).rows[0];
  if (alreadyReplied) return { ...conversation, aiReply: alreadyReplied, action: alreadyReplied.assistant_action || { type: 'NONE' }, duplicate: true };
  const aiUsageKey = `ai_reply:${input.propertyId}:${conversation.message.id}`;
  const priorAttempt = (await query<any>(
    'select status from svc_platform.ai_usage_events where property_id=$1 and idempotency_key=$2 limit 1',
    [input.propertyId,aiUsageKey],
  )).rows[0];
  if (priorAttempt && priorAttempt.status !== 'failed') {
    await flagStaff(input.conversationId, 'AI đã bắt đầu xử lý tin này nhưng chưa lưu được kết quả gửi. Để tránh gọi AI và tính phí lần nữa, nhân viên cần kiểm tra rồi phản hồi khách.');
    return { ...conversation, aiReply: null, action: { type: 'NONE' }, error: 'ai_attempt_outcome_unknown' };
  }
  if (!(await consumeAiQuota(input.propertyId, aiUsageKey, { channel: row.channel, conversationId: input.conversationId, messageId: input.messageId }))) {
    await flagStaff(input.conversationId, 'Doanh nghiệp đã đạt giới hạn lượt AI của gói hiện tại.');
    return { ...conversation, aiReply: null, action: { type: 'NONE' }, error: 'ai_quota_exceeded' };
  }
  const aiResult = await replyAsAi(conversation.conversation, aiText, input.propertyId, outboundKey, aiUsageKey, input.messageId);
  return { ...conversation, ...aiResult };
}
// AI trả lời tin của khách (gọi khi khách nhắn, hoặc khi nhân viên bấm "🤖 AI trả lời tiếp").
export async function replyAsAi(
  conv: any,
  text: string,
  propertyId: string,
  idempotencyKey?: string,
  usageKey?: string,
  sourceMessageId?: number,
): Promise<{ aiReply: any; action: any; error?: string }> {
  await ensureProfile(conv.id, propertyId);
  // quy tắc chủ quán: thông tin khách chỉ được điền vào panel khi nhân viên bấm "Tích hợp" (POST /analyze)
  const property = await getProperty(propertyId);
  try {
    const context: any = { property, conversation_id: conv.id, actionFromTools: null, usageKey, messageId: sourceMessageId || null };
    const geminiKey = process.env.GEMINI_API_KEY || process.env.GCP_API_KEY;
    const hasProvider = !!(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || geminiKey);
    const result = await (hasProvider ? providerAgent : mockAgent)(text, context);
    const action = result.action || context.actionFromTools || { type: 'NONE' };
    const control = (await query<any>(
      `select c.mode,c.property_id,
              case when $2::bigint is null then false else exists(
                select 1 from svc_inbox.messages staff
                 where staff.conversation_id=c.id and staff.role='staff' and staff.direction='out' and staff.id>$2
              ) end as staff_replied_after
         from svc_inbox.conversations c where c.id=$1 limit 1`,
      [conv.id, sourceMessageId || null],
    )).rows[0];
    if (!control || control.property_id !== propertyId) {
      return { aiReply: null, action: { type: 'NONE' }, error: 'conversation_context_changed' };
    }
    if (control.staff_replied_after || (control.mode === 'human' && action.type !== 'HANDOFF')) {
      return { aiReply: null, action: { type: 'NONE' }, error: 'conversation_handed_off' };
    }
    let replyText = result.content; // AI tự hỏi thông tin còn thiếu theo lời dặn (chỉ khi khách đã quyết định đặt)
    if (!String(replyText || '').trim()) replyText = (await mockAgent(text, context)).content;
    replyText = String(replyText).replace(/\*\*(.+?)\*\*/g, '$1'); // Zalo / Messenger không hiểu chữ đậm **…**
    replyText = await fixStatusClaims(text, replyText, conv.id); // không để AI nói sai trạng thái đơn
    if (!hasProvider && property?.id && usageKey) {
      const { recordAiUsage } = await import('../tenant/tenant.js');
      await recordAiUsage({ propertyId: property.id, idempotencyKey: usageKey, provider: 'mock', model: 'mock-template', status: 'settled', metadata: { cost_basis: 'no_external_provider' } });
    }
    // Last check before committing the outbound job; the worker checks mode again before provider send.
    return await withConversationLock(conv.id, async () => {
      const latestControl = (await query<any>(
        `select c.mode,c.property_id,
                case when $2::bigint is null then false else exists(
                  select 1 from svc_inbox.messages staff
                   where staff.conversation_id=c.id and staff.role='staff' and staff.direction='out' and staff.id>$2
                ) end as staff_replied_after
           from svc_inbox.conversations c where c.id=$1 limit 1`,
        [conv.id, sourceMessageId || null],
      )).rows[0];
      if (!latestControl || latestControl.property_id !== propertyId || latestControl.staff_replied_after || (latestControl.mode === 'human' && action.type !== 'HANDOFF')) {
        return { aiReply: null, action: { type: 'NONE' }, error: 'conversation_handed_off' };
      }
      const outbound = await sendOutbound(conv, replyText, 'ai', sourceMessageId || null, idempotencyKey, undefined, action);
      await keepPromise(propertyId, conv.id, text, replyText);
      return { aiReply: outbound, action };
    });
  } catch (error: any) {
    console.error('Inbox AI reply failed', error);
    if (property?.id && usageKey) {
      try {
        const prior = (await query<any>(
          'select status from svc_platform.ai_usage_events where property_id=$1 and idempotency_key=$2 limit 1',
          [property.id, usageKey],
        )).rows[0];
        if (!prior || prior.status === 'reserved') {
          const { recordAiUsage } = await import('../tenant/tenant.js');
          await recordAiUsage({
            propertyId: property.id, idempotencyKey: usageKey,
            provider: process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.OPENAI_API_KEY ? 'openai' : 'gemini',
            model: process.env.LLM_MODEL || 'provider-default', status: 'unknown',
            conversationId: conv.id, metadata: { error: String(error).slice(0, 500), outcome: 'provider_or_pipeline_uncertain' },
          });
        }
      } catch (ledgerError) {
        console.error('AI usage uncertainty write failed', ledgerError);
      }
    }
    try {
      const latestControl = (await query<any>(
        `select c.mode,c.property_id,
                case when $2::bigint is null then false else exists(
                  select 1 from svc_inbox.messages staff
                   where staff.conversation_id=c.id and staff.role='staff' and staff.direction='out' and staff.id>$2
                ) end as staff_replied_after
           from svc_inbox.conversations c where c.id=$1 limit 1`,
        [conv.id, sourceMessageId || null],
      )).rows[0];
      if (!latestControl || latestControl.property_id !== propertyId || latestControl.mode === 'human' || latestControl.staff_replied_after) {
        return { aiReply: null, action: { type: 'NONE' }, error: 'conversation_handed_off' };
      }
      const fctx: any = { property, conversation_id: conv.id };
      const fallback = await mockAgent(text, fctx);
      const content =
        fallback.content || 'Dạ em xin lỗi, anh/chị chờ em kiểm tra lại thông tin rồi em trả lời ngay ạ.';
      return await withConversationLock(conv.id, async () => {
        const afterFallback = (await query<any>(
          `select c.mode,c.property_id,
                  case when $2::bigint is null then false else exists(
                    select 1 from svc_inbox.messages staff
                     where staff.conversation_id=c.id and staff.role='staff' and staff.direction='out' and staff.id>$2
                  ) end as staff_replied_after
             from svc_inbox.conversations c where c.id=$1 limit 1`,
          [conv.id, sourceMessageId || null],
        )).rows[0];
        if (!afterFallback || afterFallback.property_id !== propertyId || afterFallback.mode === 'human' || afterFallback.staff_replied_after) {
          return { aiReply: null, action: { type: 'NONE' }, error: 'conversation_handed_off' };
        }
        const outbound = await sendOutbound(conv, content, 'ai', sourceMessageId || null, idempotencyKey, undefined, fallback.action || { type: 'NONE' });
        return { aiReply: outbound, action: fallback.action || { type: 'NONE' }, error: error.message };
      });
    } catch {
      return { aiReply: null, action: { type: 'NONE' }, error: error.message };
    }
  }
}

export async function sendStaffAttachment(conversation: any, media: any, caption: string, onSent?: { orderId: string; status: 'qr_sent' }, idempotencyKey?: string) {
  const type = media.mime.startsWith('image/') ? 'image' : media.mime.startsWith('audio/') ? 'audio' : 'file';
  const attachment = { type, url: media.url, name: media.name, mime: media.mime, size: media.size };
  const key = idempotencyKey || `staff-attachment:${conversation.id}:${randomUUID()}`;
  const saved = await transaction(async (run) => {
    let row = (await run<any>(
      `insert into svc_inbox.messages(conversation_id,role,content,direction,delivery_status,attachments,sender_name,outbound_idempotency_key)
       values($1,'staff',$2,'out','queued',$3::jsonb,'Nhân viên',$4)
       on conflict (conversation_id,outbound_idempotency_key) where outbound_idempotency_key is not null do nothing
       returning id,conversation_id,role,content,direction,external_message_id,delivery_status,error,attachments,sender_name,reply_to_message_id,created_at`,
      [conversation.id,caption,JSON.stringify([attachment]),key],
    )).rows[0];
    const isNew = !!row;
    if (!row) row = (await run<any>(
      `select id,conversation_id,role,content,direction,external_message_id,delivery_status,error,attachments,sender_name,reply_to_message_id,created_at
         from svc_inbox.messages where conversation_id=$1 and outbound_idempotency_key=$2`, [conversation.id,key],
    )).rows[0];
    if (!row) throw new Error('Unable to persist outbound attachment');
    const organizationId = (await run<any>('select organization_id from svc_tenant.organization_properties where property_id=$1', [conversation.property_id])).rows[0]?.organization_id || null;
    await run(
      `insert into svc_platform.jobs(organization_id,queue,job_type,payload,idempotency_key,max_attempts)
       values($1,'outbound','inbox.deliver-outbound',$2::jsonb,$3,8) on conflict (idempotency_key) do nothing`,
      [organizationId,JSON.stringify({messageId:row.id,conversationId:conversation.id,propertyId:conversation.property_id,attachment:true,onSent}),`outbound:${conversation.id}:${key}`],
    );
    const updated = isNew ? (await run<any>(
      `update svc_inbox.conversations set last_message_preview=$2,last_message_at=now()
        where id=$1 returning id,property_id,channel,mode,unread_count,last_message_preview,last_message_at`,
      [conversation.id,(caption || (type === 'audio' ? '🎤 Tin nhắn thoại' : media.name)).slice(0,500)],
    )).rows[0] : null;
    return { row, updated, isNew, actionUpdated: false };
  });
  if (saved.isNew) {
    await broadcast('message.created', saved.row, conversation.property_id);
    if (saved.updated) await broadcast('conversation.updated', saved.updated, conversation.property_id);
  }
  return saved.row;
}

// AI tự học: cuộc chat đang có cờ "AI chưa trả lời được" mà nhân viên trả lời → lưu câu khách + câu nhân viên vào kb_chunks
// (cùng nguồn với câu chủ quán trả lời). Lần sau khách hỏi tương tự, AI dùng đúng thông tin và cách nhân viên đã trả lời.
export async function learnFromStaff(conversationId: string, answer: string) {
  const c = (
    await query<any>(
      'select property_id,needs_staff_reason from svc_inbox.conversations where id=$1 and needs_staff_at is not null',
      [conversationId],
    )
  ).rows[0];
  if (!c || !String(c.needs_staff_reason || '').startsWith('AI chưa') || !answer.trim()) return;
  const q = await latestOpenQuestion(conversationId);
  const question =
    q?.question ||
    (
      await query<any>(
        "select content from svc_inbox.messages where conversation_id=$1 and role='guest' order by created_at desc,id desc limit 1",
        [conversationId],
      )
    ).rows[0]?.content;
  if (!question) return;
  const topic = q?.topic || ownerTopicOf(question);
  const learned = await learnOwnerAnswer(c.property_id, topic, String(question), answer, q?.id);
  return learned; // mã câu vừa học, để gắn với tin nhắn (sửa/thu hồi tin thì câu học đổi theo)
}

export async function sendOutbound(
  conversation: any,
  text: string,
  role: 'ai' | 'staff',
  replyToMessageId: number | null,
  idempotencyKey?: string,
  onSent?: { orderId: string; status: 'qr_sent' },
  assistantAction?: any,
) {
  const key = idempotencyKey || `outbound:${conversation.id}:${randomUUID()}`;
  // Translation is auxiliary: a failed language lookup must never block durable message delivery.
  let translationLanguage = 'vi';
  if (role === 'ai' && (process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GCP_API_KEY)) {
    try { translationLanguage = await guestLanguage(conversation.id); }
    catch (error) { console.warn('[inbox] guest language lookup failed; continuing without translation job', error); }
  }
  const canTranslate = role === 'ai' && translationLanguage !== 'vi'
    && !!(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GCP_API_KEY);
  const saved = await transaction(async (run) => {
    let actionUpdated = false;
    let row = (await run<any>(
      `insert into svc_inbox.messages(conversation_id,role,content,direction,delivery_status,attachments,sender_name,reply_to_message_id,outbound_idempotency_key,assistant_action,assistant_action_at)
       values($1,$2,$3,'out','queued','[]'::jsonb,$4,$5,$6,$7::jsonb,case when $7::jsonb is null then null else now() end)
       on conflict (conversation_id,outbound_idempotency_key) where outbound_idempotency_key is not null do nothing
       returning id,conversation_id,role,content,direction,external_message_id,delivery_status,attachments,sender_name,reply_to_message_id,created_at,error,assistant_action,assistant_action_at`,
      [conversation.id,role,text,role === 'staff' ? 'Nhân viên' : null,replyToMessageId,key,assistantAction && assistantAction.type !== 'NONE' ? JSON.stringify(assistantAction) : null],
    )).rows[0];
    const isNew = !!row;
    if (!row) row = (await run<any>(
      `select id,conversation_id,role,content,direction,external_message_id,delivery_status,attachments,sender_name,reply_to_message_id,created_at,error,assistant_action,assistant_action_at
         from svc_inbox.messages where conversation_id=$1 and outbound_idempotency_key=$2`, [conversation.id,key],
    )).rows[0];
    if (!row) throw new Error('Unable to persist outbound message');
    if (assistantAction && assistantAction.type !== 'NONE' && !row.assistant_action) {
      row = (await run<any>(
        `update svc_inbox.messages set assistant_action=$2::jsonb,assistant_action_at=now()
          where id=$1 and assistant_action is null returning id,conversation_id,role,content,direction,external_message_id,delivery_status,attachments,sender_name,reply_to_message_id,created_at,error,assistant_action,assistant_action_at`,
        [row.id, JSON.stringify(assistantAction)],
      )).rows[0] || row;
      actionUpdated = !!row.assistant_action;
    }
    const organizationId = (await run<any>(
      'select organization_id from svc_tenant.organization_properties where property_id=$1', [conversation.property_id],
    )).rows[0]?.organization_id || null;
    await run(
      `insert into svc_platform.jobs(organization_id,queue,job_type,payload,idempotency_key,max_attempts)
       values($1,'outbound','inbox.deliver-outbound',$2::jsonb,$3,8) on conflict (idempotency_key) do nothing`,
      [organizationId,JSON.stringify({messageId:row.id,conversationId:conversation.id,propertyId:conversation.property_id,attachment:false,onSent}),`outbound:${conversation.id}:${key}`],
    );
    if (isNew && canTranslate) {
      await run(
        `insert into svc_platform.jobs(organization_id,queue,job_type,payload,idempotency_key,max_attempts)
         values($1,'ai','inbox.translate-message',$2::jsonb,$3,3) on conflict (idempotency_key) do nothing`,
        [organizationId,JSON.stringify({propertyId:conversation.property_id,conversationId:conversation.id,messageId:row.id,language:translationLanguage}),
          `inbox.translate-message:${conversation.property_id}:${row.id}:outbound`],
      );
    }
    const updated = isNew ? (await run<any>(
      `update svc_inbox.conversations set last_message_preview=$2,last_message_at=now()
       where id=$1 returning id,property_id,channel,mode,unread_count,last_message_preview,last_message_at,needs_staff_at,needs_staff_reason`,
      [conversation.id,String(text).slice(0,500)],
    )).rows[0] : null;
    return { row, updated, isNew, actionUpdated };
  });
  if (saved.isNew) {
    await broadcast('message.created', saved.row, conversation.property_id);
    if (saved.updated) await broadcast('conversation.updated', saved.updated, conversation.property_id);
  } else if (saved.actionUpdated) {
    await broadcast('message.updated', saved.row, conversation.property_id);
  }
  return saved.row;
}

// Delivery worker: uncertain provider outcomes are never auto-retried, because Meta/Zalo do not
// provide a uniform idempotency contract for Send API calls.
export async function deliverOutbound(input: { messageId: number; conversationId: string; propertyId: string; attachment?: boolean; onSent?: { orderId: string; status: 'qr_sent' } }) {
  return withConversationLock(input.conversationId, () => deliverOutboundUnlocked(input));
}
async function deliverOutboundUnlocked(input: { messageId: number; conversationId: string; propertyId: string; attachment?: boolean; onSent?: { orderId: string; status: 'qr_sent' } }) {
  const row = (await query<any>(
    `select m.*,c.property_id,c.channel,c.channel_account_id,c.external_user_id,c.mode,
            (m.reply_to_message_id is not null and exists(
              select 1 from svc_inbox.messages staff
               where staff.conversation_id=m.conversation_id and staff.role='staff' and staff.direction='out'
                 and staff.id>m.reply_to_message_id
            )) as staff_replied_after
       from svc_inbox.messages m join svc_inbox.conversations c on c.id=m.conversation_id
      where m.id=$1 and m.conversation_id=$2 and c.property_id=$3 and m.direction='out'`,
    [input.messageId,input.conversationId,input.propertyId],
  )).rows[0];
  if (!row || ['sent','delivered','read','failed','unknown'].includes(row.delivery_status)) return;
  // A reply may have been queued while AI owned the conversation, then staff took over
  // before the worker reached the provider. Cancel stale AI replies at the delivery boundary.
  if (row.role === 'ai' && (row.staff_replied_after || (row.mode === 'human' && row.assistant_action?.type !== 'HANDOFF'))) {
    const cancelled = (await query<any>(
      `update svc_inbox.messages set delivery_status='failed',
              error='AI reply cancelled because staff took over before provider delivery.'
        where id=$1 and delivery_status='queued' returning *`,
      [row.id],
    )).rows[0];
    if (cancelled) await broadcast('message.updated', cancelled, row.property_id);
    return;
  }
  if (row.delivery_status === 'sending') {
    await query("update svc_inbox.messages set delivery_status='unknown',error='Worker stopped after send began; provider acceptance is unknown. Manual reconciliation required.' where id=$1 and delivery_status='sending'", [row.id]);
    const unknown = (await query<any>('select * from svc_inbox.messages where id=$1', [row.id])).rows[0];
    await broadcast('message.updated', unknown, row.property_id);
    return;
  }
  const claimed = await query<any>(
    `update svc_inbox.messages set delivery_status='sending',send_attempts=send_attempts+1,send_started_at=now(),error=null
      where id=$1 and delivery_status='queued' returning id`, [row.id],
  );
  if (!claimed.rowCount) return;
  const conversation = { ...row, id: row.conversation_id, property_id: row.property_id, channel: row.channel, channel_account_id: row.channel_account_id, external_user_id: row.external_user_id };
  const account = await activeAccount(row.channel_account_id);
  const adapter: any = adapters[row.channel as ChannelName];
  let result: any;
  if (!adapter) result = { status: 'failed', error: `Unsupported channel: ${row.channel}` };
  else if (input.attachment) {
    const attachment = Array.isArray(row.attachments) ? row.attachments[0] : (row.attachments || [])[0];
    const base = process.env.PUBLIC_BASE_URL || 'http://localhost:3000';
    const url = /^https?:\/\//i.test(String(attachment?.url || '')) ? attachment.url : base.replace(/\/$/, '') + String(attachment?.url || '');
    if (row.channel !== 'web' && !process.env.PUBLIC_BASE_URL) result = { status: 'failed', error: 'PUBLIC_BASE_URL is required to send channel attachments' };
    else if (typeof adapter.sendAttachment === 'function') result = await adapter.sendAttachment({ ...conversation, channel_account: account }, { ...attachment, url, caption: row.content });
    else result = await adapter.send({ ...conversation, channel_account: account }, [row.content,url].filter(Boolean).join(' '));
  } else {
    result = await adapter.send({ ...conversation, channel_account: account }, row.content);
  }
  if (result.status === 'sent') {
    const finalized = await transaction(async (run) => {
      const message = (await run<any>(
        `update svc_inbox.messages set external_message_id=$2,delivery_status='sent',error=null
          where id=$1 and delivery_status='sending' returning id`,
        [row.id,result.externalMessageId || null],
      )).rows[0];
      if (!message) return { messageUpdated: false, order: null };
      let order = null;
      if (input.onSent?.orderId && input.onSent.status === 'qr_sent') {
        const updatedOrder = (await run<any>(
          `update svc_order.orders set payment_status=case when payment_status='paid' then 'paid' else 'qr_sent' end,
                  qr_sent_at=case when payment_status='paid' then qr_sent_at else now() end,updated_at=now()
            where id=$1 and property_id=$2 returning *`,
          [input.onSent.orderId,row.property_id],
        )).rows[0];
        if (updatedOrder) order = orderPayload(updatedOrder);
      }
      return { messageUpdated: true, order };
    });
    if (finalized.order) await broadcast('order.updated', finalized.order, row.property_id);
    if (row.role === 'staff' && finalized.messageUpdated) {
      const updated = (await query<any>(
        `update svc_inbox.conversations set needs_staff_at=null,needs_staff_reason=null
          where id=$1 returning id,property_id,channel,mode,unread_count,last_message_preview,last_message_at,needs_staff_at,needs_staff_reason`,
        [row.conversation_id],
      )).rows[0];
      if (updated) await broadcast('conversation.updated', updated, row.property_id);
    }
  } else if (result.status === 'unknown') {
    await query(
      `update svc_inbox.messages set delivery_status='unknown',error=$2 where id=$1 and delivery_status='sending'`,
      [row.id,result.error || 'Provider delivery outcome is unknown'],
    );
  } else if (result.retryable) {
    await query("update svc_inbox.messages set delivery_status='queued',error=$2 where id=$1 and delivery_status='sending'", [row.id,result.error || 'Temporary provider error']);
    throw new Error(result.error || 'Temporary channel provider error');
  } else {
    await query("update svc_inbox.messages set delivery_status='failed',error=$2 where id=$1 and delivery_status='sending'", [row.id,result.error || 'Provider rejected message']);
  }
  const current = (await query<any>('select * from svc_inbox.messages where id=$1', [row.id])).rows[0];
  await broadcast('message.updated', current, row.property_id);
}

export async function failOutboundPermanently(messageId: number, error: unknown) {
  const saved = (await query<any>(
    `update svc_inbox.messages set delivery_status=case when delivery_status='sending' then 'unknown' else 'failed' end,
            error=case when delivery_status='sending'
              then 'Delivery worker stopped after sending began; provider acceptance is unknown. Manual reconciliation required.'
              else $2 end
      where id=$1 and delivery_status in ('queued','sending') returning *`,
    [messageId,String(error instanceof Error ? error.message : error).slice(0,1000)],
  )).rows[0];
  if (saved) {
    const propertyId = (await query<any>(
      'select property_id from svc_inbox.conversations where id=$1', [saved.conversation_id],
    )).rows[0]?.property_id;
    if (propertyId) await broadcast('message.updated', saved, propertyId);
  }
}

export function mockInbound(
  propertyId: string,
  event: Partial<NormalizedInbound> & Pick<NormalizedInbound, 'channel' | 'externalUserId' | 'text'>,
) {
  return processInbound({
    propertyId,
    channel: event.channel,
    channelAccountId: event.channelAccountId ?? null,
    externalUserId: event.externalUserId,
    text: event.text,
    externalMessageId: event.externalMessageId ?? `dev-${randomUUID()}`,
    senderName: event.senderName ?? 'Khách demo',
    avatarUrl: event.avatarUrl ?? null,
    attachments: event.attachments ?? [],
    replyToExternalId: event.replyToExternalId ?? null,
    createdAt: new Date(),
  });
}

// Đọc cả đoạn chat (khách + AI/nhân viên + kết quả tìm phòng) để lấy thông tin theo ngữ cảnh; có khoá OpenAI thì
// nhờ mô hình điền thêm những ô quy tắc chưa tìm ra (luôn kiểm tra lại giá trị trước khi dùng).
// Địa chỉ giao hàng khách tự nói: "địa chỉ: …", "giao tới …", "ship về …" (lấy câu gần nhất)
const HOME_CLAUSE =
  /(?:địa chỉ nhà|nhà (?:mình|em|tôi|anh|chị)|(?:mình|em|tôi|anh|chị) sống|i live|my home)[^.\n]*/giu;
export function findAddress(history: any[]) {
  let out: string | undefined,
    asked = false;
  for (const t of history) {
    // quán vừa hỏi địa chỉ → câu trả lời trống không ("45 Lê Thánh Tôn, Q1") cũng là địa chỉ, nếu có số nhà + tên đường
    if (t.role === 'ai' || t.role === 'staff') {
      const c = String(t.content || '');
      asked = /địa chỉ/iu.test(c) && !/địa chỉ (?:của )?quán/iu.test(c);
      continue;
    }
    if (t.role !== 'guest') continue;
    const answer = asked;
    asked = false;
    // bỏ câu nói nơi ở ("nhà mình ở …", "mình sống ở …") khỏi địa chỉ giao — trừ khi chính câu đó nói giao / ship tới nhà
    const text = String(t.content || '')
      .split(/(?<=[.!?\n])/)
      .map((s) => (/(?<![\p{L}])(?:giao|ship|deliver|nhận hàng)/iu.test(s) ? s : s.replace(HOME_CLAUSE, ' ')))
      .join('');
    let m = text.match(
      /(?:địa chỉ(?: (?:nhận|giao)(?: hàng)?)?|dia chi|giao (?:tới|đến|toi|den|về|ve|qua|giúp|giup)(?: (?:em|anh|chị|mình))?(?: (?:tới|đến|về))?|ship (?:tới|đến|về|qua|toi|den|ve|to)|deliver(?:ed|y)? to|send (?:it )?to|(?:my )?address(?: is)?)\s*(?:là|la|ở|o|tại|tai)?\s*[:：-]?\s*(.{6,160})/iu,
    );
    // "mình ở chung cư X, 23 Nguyễn Hữu Thọ, Q7" — chỉ nhận khi có số nhà + tên đường
    if (!m) {
      const o = text.match(/(?<![\p{L}])(?:ở|tại)\s+(.{6,160})/iu);
      if (o && /(?<![\d.,])\d+[a-z]?(?:\/\d+)*\s+\p{Lu}/u.test(o[1].split(/\n|\.\s/)[0])) m = o;
    }
    if (
      !m &&
      answer &&
      /(?<![\d.,])\d+[a-z]?(?:\/\d+)*\s+\p{L}/u.test(text.replace(/\+?\d[\d\s().-]{7,}\d/g, ' '))
    )
      m = [text, text.slice(0, 160)] as any;
    if (m) {
      const a = m[1]
        .split(/\n|\.\s/)[0]
        .replace(/[.!?…]+\s*$/u, '')
        .replace(/(?:[\s,]+(?:nhé|nhe|nha|ạ|à|với|em|giúp (?:em|mình|anh|chị)))+\s*$/iu, '')
        .trim();
      if (/\d|đường|phường|quận|hẻm|ngõ|kiệt|thôn|xã|huyện|tp\.?|thành phố/iu.test(a)) out = a;
    }
  }
  return out;
}
// Địa chỉ của khách (ô "Địa chỉ" trong Thông tin khách): nơi ở khách tự nói — "nhà mình ở …", "mình sống ở …", "địa chỉ nhà …",
// "I live at …". KHÔNG lấy địa chỉ giao hàng: câu có giao / ship / nhận hàng / deliver bị bỏ qua (địa chỉ giao ở tab Giao hàng).
export function findHomeAddress(history: any[]) {
  let out: string | undefined;
  for (const t of history) {
    if (t.role !== 'guest') continue;
    for (const sentence of String(t.content || '').split(/\n|(?<=[.!?])\s/)) {
      if (/(?<![\p{L}])(?:giao|ship|nhận hàng|deliver)/iu.test(sentence)) continue;
      let m = sentence.match(
        /(?:địa chỉ nhà(?: (?:mình|em|tôi|anh|chị))?|nhà (?:mình|em|tôi|anh|chị)|(?:mình|em|tôi|anh|chị) (?:sống|ở)|i live|my home(?: address)?(?: is)?)\s*(?:là|ở|tại|at|in)?\s*[:：-]?\s*(.{6,160})/iu,
      );
      // "… ở chung cư X, 23 Nguyễn Hữu Thọ, Q7" — chỉ nhận khi có số nhà + tên đường
      if (!m) {
        const o = sentence.match(/(?<![\p{L}])(?:ở|tại)\s+(.{6,160})/iu);
        if (o && /(?<![\d.,])\d+[a-z]?(?:\/\d+)*\s+\p{Lu}/u.test(o[1])) m = o;
      }
      if (m) {
        const a = m[1]
          .replace(/[.!?…]+\s*$/u, '')
          .replace(/(?:[\s,]+(?:nhé|nhe|nha|ạ|à))+\s*$/iu, '')
          .trim();
        if (/\d|đường|phường|quận|hẻm|ngõ|kiệt|thôn|xã|huyện|tp\.?|thành phố/iu.test(a)) out = a;
      }
    }
  }
  return out;
}
// "Tích hợp" (F&B): họ tên, SĐT, quốc gia, địa chỉ khách đưa (địa chỉ giao khách trả lời khi quán hỏi, không có thì nơi ở). Có khoá AI → AI đọc cả đoạn chat và điền mọi ô (giá trị được kiểm tra lại);
// ô AI bỏ trống (hoặc chưa có khoá AI) thì lấy theo quy tắc.
const FACT_KEYS = ['full_name', 'phone', 'country', 'address'];
async function chatFacts(conversationId: string, _propertyId?: string) {
  const history = await loadHistory(conversationId);
  const base: any = extractFromChat(history, [], inferDates),
    rules: any = {};
  for (const k of ['full_name', 'phone', 'country']) if (base[k]) rules[k] = base[k];
  const address = findAddress(history) ?? findHomeAddress(history);
  if (address) rules.address = address; // địa chỉ khách đưa → ô Địa chỉ của khách (shipper nhân viên tự đặt tay)
  const ai = hasModelKey() ? await modelFacts(history, conversationId, _propertyId) : {};
  const facts: any = {};
  for (const k of FACT_KEYS) {
    const v = ai[k] ?? rules[k];
    if (v) facts[k] = v;
  }
  return facts;
}
const hasModelKey = () =>
  !!(process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.GCP_API_KEY);
const chatTranscript = (history: any[]) =>
  history
    .filter((t) => t.role !== 'tool')
    .slice(-40)
    .map((t) => `${t.role === 'guest' ? 'Khách' : 'Quán'}: ${String(t.content).slice(0, 500)}`)
    .join('\n');
// Hỏi AI (OpenAI-compatible hoặc Gemini), nhận về JSON. Lỗi / không có khoá → null.
// AI báo bận (429/503, Gemini hay gặp lúc đông) → thử lại tối đa 2 lần trước khi bỏ cuộc.
async function askModelJson(system: string, transcript: string): Promise<any | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const p = await askModelJsonOnce(system, transcript);
    if (p !== 'busy') return p;
    await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
  }
  return null;
}
async function askMeteredModelJson(
  system: string,
  transcript: string,
  conversationId: string,
  propertyId: string,
  purpose: 'contact_facts' | 'cart_draft',
): Promise<any | null> {
  const provider = process.env.OPENAI_API_KEY ? 'openai' : 'gemini';
  const model = process.env.OPENAI_API_KEY
    ? process.env.SUMMARY_MODEL || 'gpt-4o-mini'
    : process.env.LLM_MODEL || 'gemini-3.5-flash-lite';
  // This helper may call the provider up to three times when it receives 429/503.
  // Reserve the full worst-case cost before making the first request.
  const idempotencyKey = `ai_${purpose}:${propertyId}:${conversationId}:${randomUUID()}`;
  const allowed = await reserveAiOperationQuota(propertyId, 'other', idempotencyKey, {
    conversationId, provider, model, providerRounds: 3, purpose,
    metering: 'character_based_estimate', inputCharacters: system.length + transcript.length,
  });
  if (!allowed) {
    console.warn(`[inbox] ${purpose} skipped: AI quota or USD budget limit reached`, { conversationId });
    return null;
  }
  try {
    const result = await askModelJson(system, transcript);
    if (!result) {
      await recordAiUsage({
        propertyId, idempotencyKey, provider, model, conversationId, status: 'unknown',
        inputTokens: Math.ceil((system.length + transcript.length) / 4),
        metadata: { purpose, reason: 'provider_rejected_or_response_unparseable' },
      });
      return null;
    }
    await recordAiUsage({
      propertyId, idempotencyKey, provider, model, conversationId,
      inputTokens: Math.ceil((system.length + transcript.length) / 4),
      outputTokens: Math.ceil(JSON.stringify(result).length / 4),
      metadata: { purpose, metering: 'character_based_estimate' },
    });
    return result;
  } catch (error) {
    await recordAiUsage({
      propertyId, idempotencyKey, provider, model, conversationId, status: 'unknown',
      metadata: { purpose, error: String(error).slice(0, 500), outcome: 'provider_or_pipeline_uncertain' },
    }).catch(() => {});
    console.error(`[inbox] metered ${purpose} model failed`, error);
    return null;
  }
}

async function askModelJsonOnce(system: string, transcript: string): Promise<any | null | 'busy'> {
  const busy = (r: Response) => r.status === 429 || r.status === 503;
  try {
    let text = '';
    if (process.env.OPENAI_API_KEY) {
      const r = await fetch(
        (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1') + '/chat/completions',
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: process.env.SUMMARY_MODEL || 'gpt-4o-mini',
            temperature: 0,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: transcript },
            ],
          }),
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (busy(r)) return 'busy';
      if (!r.ok) return null;
      text = ((await r.json()) as any).choices?.[0]?.message?.content || '{}';
    } else if (process.env.GEMINI_API_KEY || process.env.GCP_API_KEY) {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${process.env.LLM_MODEL || 'gemini-3.5-flash-lite'}:generateContent`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-goog-api-key': String(process.env.GEMINI_API_KEY || process.env.GCP_API_KEY),
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text: transcript }] }],
            generationConfig: { temperature: 0, responseMimeType: 'application/json' },
          }),
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (busy(r)) return 'busy';
      if (!r.ok) return null;
      text =
        ((await r.json()) as any).candidates?.[0]?.content?.parts?.map((p: any) => p.text || '').join('') ||
        '{}';
    } else return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}
async function modelFacts(history: any[], conversationId: string, propertyId?: string) {
  const system =
    `Bạn đọc toàn bộ đoạn chat giữa khách và quán ăn, lấy thông tin của KHÁCH. Chỉ trả JSON đúng 4 khoá: {"full_name":…,"phone":…,"country":…,"address":…}.
- full_name: họ tên khách tự nói (vd. trả lời khi quán hỏi tên, hoặc "mình là Lan"). Bỏ xưng hô (anh, chị, em, Mr…). Không lấy tên quán, tên món, tên đường, tên nhân viên.
- phone: số điện thoại khách đưa, giữ nguyên chữ số.
- country: mã ISO 2 chữ CHỈ khi khách nói rõ quốc tịch / đến từ nước nào; không suy ra từ ngôn ngữ hay đầu số.
- address: địa chỉ khách đưa (địa chỉ giao hàng khi quán hỏi, hoặc nơi ở khách tự nói), viết đầy đủ như khách nói. Khách đưa nhiều địa chỉ thì ưu tiên địa chỉ giao hàng nói sau cùng.
Khách sửa lại thì lấy thông tin nói sau cùng. Không có hoặc không chắc thì để null, tuyệt đối không đoán.` +
    (() => {
      const t = aiSection('Đọc tên và số điện thoại khách');
      return t ? '\nCách đọc tên và số điện thoại (chủ quán dạy, trong docs/AI-HOC.md):\n' + t : '';
    })();
  const p = propertyId ? await askMeteredModelJson(system, chatTranscript(history), conversationId, propertyId, 'contact_facts') : null;
  if (!p) return {};
  // chống bịa: tên và SĐT AI trả về phải có thật trong tin nhắn của khách
  const guest = history
      .filter((t) => t.role === 'guest')
      .map((t) => String(t.content || ''))
      .join('\n'),
    said = fold(guest),
    digits = guest.replace(/\D/g, '');
  try {
    const out: any = {};
    if (
      typeof p.full_name === 'string' &&
      /^[\p{L}\s'.-]{2,60}$/u.test(p.full_name.trim()) &&
      fold(p.full_name)
        .split(/\s+/)
        .every((w) => said.includes(w))
    )
      out.full_name = p.full_name
        .trim()
        .replace(/(^|[\s-])(\p{L})/gu, (_: string, a: string, c: string) => a + c.toUpperCase()); // "thái đăng" → "Thái Đăng"
    if (p.phone) {
      const ph = findPhone(String(p.phone));
      if (ph && digits.includes(ph.replace(/\D/g, '').slice(-9))) out.phone = ph;
    }
    if (typeof p.country === 'string' && COUNTRY_CODES.includes(p.country.toUpperCase()))
      out.country = p.country.toUpperCase();
    if (typeof p.address === 'string' && p.address.trim().length >= 6)
      out.address = p.address.trim().slice(0, 300);
    return out;
  } catch {
    return {};
  }
}

// "Tích hợp": món khách muốn đặt → điền sẵn giỏ ở tab Món. Không tạo đơn, không đụng địa chỉ giao / tiền ship.
// Chỉ đọc tin nhắn sau đơn gần nhất để món đã lên đơn không bị chọn lại.
async function draftCart(conversationId: string, propertyId: string): Promise<OrderDraft['items']> {
  const last = await lastOrderAt(conversationId);
  const history = (await loadHistory(conversationId, last)).filter((t) => t.role !== 'tool'),
    menu = await getMenu(propertyId);
  if (!history.some((t) => t.role === 'guest') || !menu.length) return [];
  const system =
    `Bạn đọc đoạn chat giữa khách và quán ăn, lấy MÓN KHÁCH MUỐN ĐẶT. Chỉ trả JSON: {"items":[{"name":…,"qty":…}]}.
- name: chép đúng nguyên tên trong THỰC ĐƠN dưới đây (khách gõ tắt, sai chính tả hay bằng tiếng nước ngoài thì chọn món khớp rõ ràng). Món không có trong thực đơn, hoặc khớp nhiều món mà khách chưa nói rõ, thì bỏ qua.
- qty: số lượng sau cùng khách muốn (thêm, bớt, đổi đều tính theo ý cuối); khách gọi món mà không nói số thì là 1.
- Khách chỉ hỏi giá, hỏi món, hoặc đã bỏ món thì KHÔNG lấy. Không có món nào thì {"items":[]}. Tuyệt đối không đoán.
THỰC ĐƠN:
` + menu.map((m: any) => '- ' + m.name).join('\n');
  const p = hasModelKey() ? await askMeteredModelJson(system, chatTranscript(history), conversationId, propertyId, 'cart_draft') : null;
  if (Array.isArray(p?.items)) {
    const out: OrderDraft['items'] = [];
    for (const x of p.items) {
      const m = menu.find((m: any) => fold(m.name) === fold(String(x?.name || ''))),
        qty = Number(x?.qty);
      if (m && Number.isInteger(qty) && qty > 0 && qty <= 99 && !out.some((o) => o.menu_item_id === m.id))
        out.push({ menu_item_id: m.id, name: m.name, price: m.price, qty });
    }
    return out;
  }
  // chưa có khoá AI / AI bận → theo quy tắc, bỏ câu chỉ hỏi giá hoặc hỏi món
  const said = history
    .filter(
      (t) =>
        t.role === 'guest' &&
        !/bao nhieu/.test(fold(t.content)) &&
        !(/\?\s*$/.test(t.content) && !/\d/.test(t.content)),
    )
    .map((t) => t.content)
    .join('\n');
  return orderDraftFromText(said, menu).items;
}

// "Tích hợp": đọc lại cả đoạn chat, điền panel (không ghi đè phần nhân viên đã gõ) và làm mới tóm tắt.
export async function integrateConversation(conversationId: string, propertyId: string) {
  await ensureProfile(conversationId, propertyId);
  await transcribePending(conversationId); // nghe tin nhắn thoại trước để AI điền được thông tin khách nói
  const [found, cart]: [any, OrderDraft['items']] = await Promise.all([
    chatFacts(conversationId, propertyId),
    draftCart(conversationId, propertyId),
  ]);
  if (Object.keys(found).length) await mergeProfile(conversationId, propertyId, found, 'ai');
  return { summary: await refreshSummary(conversationId), cart };
}
