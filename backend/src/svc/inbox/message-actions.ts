// Inbox-service: nhân viên sửa / thu hồi / xoá tin đã gửi, thả cảm xúc cho tin (gửi lại kênh nếu được; câu AI đã học từ tin đó đổi theo).
import { query } from '../../db.js';
import { broadcast } from '../../shared/events.js';
import { guestLanguage } from '../customer/index.js';
import { forgetLearnedFrom, editLearnedFrom } from '../ai/index.js';
import { translateMessageInBackground } from './translation.js';
import { reactOnChannel } from './pipeline.js';
import type { NormalizedReaction } from '../channel/index.js';

// Thu hồi / sửa / xoá phía nhân viên cho từng tin nhắn trong hộp thư.
export const RECALLED_TEXT = 'Tin nhắn đã được thu hồi';
const COLS =
  'id,conversation_id,role,content,translation_vi,transcript,direction,external_message_id,delivery_status,error,attachments,sender_name,reply_to_message_id,created_at,recalled_at,edited_at,reaction,guest_reaction';
const fail = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });

async function findMessage(propertyId: string, id: string) {
  if (!/^\d{1,18}$/.test(id)) throw fail('Mã tin nhắn không hợp lệ.', 400);
  const m = (
    await query<any>(
      'select m.*,c.channel,c.channel_account_id,c.property_id from svc_inbox.messages m join svc_inbox.conversations c on c.id=m.conversation_id where m.id=$1 and c.property_id=$2 and m.hidden_at is null',
      [id, propertyId],
    )
  ).rows[0];
  if (!m) throw fail('Không tìm thấy tin nhắn.', 404);
  return m;
}
// Chỉ đổi được tin quán đã gửi. Tin đã sang Messenger / Zalo… thật thì ChatOS không với tới được → báo rõ, không giả vờ đã thu hồi.
function assertChangeable(m: any) {
  if (m.direction !== 'out' || !['ai', 'staff'].includes(m.role))
    throw fail('Chỉ thu hồi hoặc sửa được tin của quán.', 409);
  if (m.recalled_at) throw fail('Tin nhắn này đã được thu hồi.', 409);
  if (m.channel !== 'web' && m.channel_account_id)
    throw fail('Tin đã gửi qua ' + m.channel + ' không thu hồi hoặc sửa được từ ChatOS.', 409);
}
const latestVisible = async (conversationId: string) =>
  (
    await query<any>(
      "select id,content,attachments,recalled_at from svc_inbox.messages where conversation_id=$1 and role in ('guest','ai','staff') and hidden_at is null and delivery_status is distinct from 'draft' order by created_at desc,id desc limit 1",
      [conversationId],
    )
  ).rows[0];
async function refreshPreview(conversationId: string, propertyId: string) {
  const m = await latestVisible(conversationId),
    a = m?.attachments?.[0];
  const preview = !m
    ? ''
    : m.recalled_at
      ? RECALLED_TEXT
      : m.content || (a?.type === 'audio' ? '🎤 Tin nhắn thoại' : a?.name || 'Tệp đính kèm');
  const c = (
    await query<any>(
      'update svc_inbox.conversations set last_message_preview=$2 where id=$1 returning id,last_message_preview',
      [conversationId, preview.slice(0, 500)],
    )
  ).rows[0];
  await broadcast('conversation.updated', c, propertyId);
}
async function apply(m: any, sql: string, params: any[]) {
  const wasLatest = String((await latestVisible(m.conversation_id))?.id) === String(m.id);
  const saved = (await query<any>(sql, params)).rows[0];
  if (!saved) throw fail('Tin nhắn này đã được thu hồi.', 409);
  return { saved, wasLatest };
}

export async function recallMessage(propertyId: string, id: string) {
  const m = await findMessage(propertyId, id);
  assertChangeable(m);
  const { saved, wasLatest } = await apply(
    m,
    `update svc_inbox.messages set content='',attachments='[]'::jsonb,transcript=null,translation_vi=null,recalled_at=now() where id=$1 and recalled_at is null returning ${COLS}`,
    [id],
  );
  await forgetLearnedFrom(id);
  await broadcast('message.updated', saved, m.property_id);
  if (wasLatest) await refreshPreview(m.conversation_id, m.property_id);
  return saved;
}
export async function editMessage(propertyId: string, id: string, text: string) {
  if (!text) throw fail('Tin nhắn không được để trống.', 400);
  const m = await findMessage(propertyId, id);
  assertChangeable(m);
  if (m.attachments?.length) throw fail('Không sửa được tin có ảnh hoặc tệp.', 409);
  if (text === m.content)
    return (await query<any>(`select ${COLS} from svc_inbox.messages where id=$1`, [id])).rows[0];
  const { saved, wasLatest } = await apply(
    m,
    `update svc_inbox.messages set content=$2,translation_vi=null,edited_at=now() where id=$1 and recalled_at is null returning ${COLS}`,
    [id, text],
  );
  await editLearnedFrom(id, m.content.trim(), text);
  await broadcast('message.updated', saved, m.property_id);
  if (wasLatest) await refreshPreview(m.conversation_id, m.property_id);
  if (m.role === 'ai') void translateMessageInBackground(saved, await guestLanguage(m.conversation_id));
  return saved;
}
export async function hideMessage(propertyId: string, id: string) {
  const m = await findMessage(propertyId, id);
  const { wasLatest } = await apply(
    m,
    'update svc_inbox.messages set hidden_at=now() where id=$1 returning id',
    [id],
  );
  await broadcast('message.deleted', { id: m.id, conversation_id: m.conversation_id }, m.property_id);
  if (wasLatest) await refreshPreview(m.conversation_id, m.property_id);
  return { deleted: true, id: m.id };
}

// Thả cảm xúc (như Messenger). Mỗi tin có 2 ô: reaction = cảm xúc của quán, guest_reaction = cảm xúc của khách.
// Gửi lại đúng cảm xúc đang có hoặc null → bỏ cảm xúc. reaction_at: mốc đổi gần nhất (khung chat web tải lại theo mốc này).
export const REACTIONS = ['❤️', '😆', '😮', '😢', '😠', '👍'];
const checkEmoji = (emoji: unknown) => {
  const next = emoji == null || emoji === '' ? null : String(emoji);
  if (next !== null && !REACTIONS.includes(next)) throw fail('Cảm xúc không hợp lệ.', 400);
  return next;
};
// Quán thả: lưu, báo mọi màn hình, rồi gửi sang kênh của khách. Kênh lỗi → vẫn lưu, trả kèm channel_error để nhân viên biết.
export async function reactMessage(propertyId: string, id: string, emoji: unknown) {
  const next = checkEmoji(emoji);
  const m = await findMessage(propertyId, id);
  if (m.recalled_at) throw fail('Tin nhắn này đã được thu hồi.', 409);
  const saved = (
    await query<any>(
      `update svc_inbox.messages set reaction=$2,reaction_at=now() where id=$1 returning ${COLS}`,
      [id, next],
    )
  ).rows[0];
  await broadcast('message.updated', saved, m.property_id);
  if (m.channel === 'web' || !m.channel_account_id || !m.external_message_id) return saved;
  const channelError = await reactOnChannel(m.conversation_id, m.external_message_id, next);
  return channelError ? { ...saved, channel_error: channelError } : saved;
}
// Khách thả: lưu, báo mọi màn hình, và hiện "Khách đã thả ❤️ …" ở danh sách chat
async function setGuestReaction(propertyId: string, id: string, emoji: string | null) {
  const saved = (
    await query<any>(
      `update svc_inbox.messages set guest_reaction=$2,reaction_at=now() where id=$1 and recalled_at is null returning ${COLS}`,
      [id, emoji],
    )
  ).rows[0];
  if (!saved) throw fail('Tin nhắn này đã được thu hồi.', 409);
  await broadcast('message.updated', saved, propertyId);
  if (emoji) {
    const c = (
      await query<any>(
        'update svc_inbox.conversations set last_message_preview=$2 where id=$1 returning id,last_message_preview',
        [saved.conversation_id, 'Khách đã thả ' + emoji + ' vào một tin nhắn'],
      )
    ).rows[0];
    await broadcast('conversation.updated', c, propertyId);
  }
  return saved;
}
// Khách thả trên Messenger / Instagram / Zalo (webhook). Không tìm thấy tin (tin cũ trước khi nối ChatOS) → bỏ qua.
export async function applyGuestReaction(r: NormalizedReaction) {
  const m = (
    await query<any>(
      'select m.id from svc_inbox.messages m join svc_inbox.conversations c on c.id=m.conversation_id where c.property_id=$1 and c.channel=$2 and c.external_user_id=$3 and m.external_message_id=$4 and m.recalled_at is null limit 1',
      [r.propertyId, r.channel, r.externalUserId, r.externalMessageId],
    )
  ).rows[0];
  return m ? setGuestReaction(r.propertyId, m.id, r.emoji) : null;
}
// Khách thả trên khung chat web: chỉ thả được vào tin trong cuộc chat của chính mình
export async function guestReactOnWeb(
  propertyId: string,
  conversationId: string,
  externalUserId: string,
  id: string,
  emoji: unknown,
) {
  const next = checkEmoji(emoji);
  if (!/^\d{1,18}$/.test(id)) throw fail('Mã tin nhắn không hợp lệ.', 400);
  const m = (
    await query<any>(
      "select m.id from svc_inbox.messages m join svc_inbox.conversations c on c.id=m.conversation_id where m.id=$1 and c.id::text=$2 and c.property_id=$3 and c.channel='web' and c.external_user_id=$4 and m.role in ('guest','ai','staff')",
      [id, conversationId, propertyId, externalUserId],
    )
  ).rows[0];
  if (!m) throw fail('Không tìm thấy tin nhắn.', 404);
  return setGuestReaction(propertyId, m.id, next);
}
