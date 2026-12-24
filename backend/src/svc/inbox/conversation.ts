// Inbox-service: hội thoại cho service khác gọi: tìm hội thoại, ghim, ghi chú nội bộ, cờ "Cần nhân viên", chế độ AI / nhân viên,
// tin mới nhất, lịch sử chat, ghi lần AI gọi công cụ, tin nhân viên hiện trong khung chat web.
import { query, withConversationLock } from '../../db.js';
import { broadcast } from '../../shared/events.js';

export async function pinConversation(conversationId: string | null, pinned: boolean) {
  if (!conversationId) return;
  const c = (
    await query<any>(
      'update svc_inbox.conversations set is_pinned=$2 where id=$1 returning id,is_pinned,last_message_at,property_id',
      [conversationId, pinned],
    )
  ).rows[0];
  if (c) await broadcast('conversation.updated', c, c.property_id);
}

// Ghi chú nội bộ: chỉ hiện trong inbox của nhân viên. Không gửi qua kênh nào, widget của khách không thấy, AI không đọc.
export async function staffNote(conversationId: string | null, content: string) {
  if (!conversationId) return;
  const m = (
    await query<any>(
      "insert into svc_inbox.messages(conversation_id,role,content,direction) values($1,'note',$2,'in') returning id,conversation_id,role,content,direction,delivery_status,attachments,sender_name,created_at",
      [conversationId, content],
    )
  ).rows[0];
  const propertyId = (await query<any>('select property_id from svc_inbox.conversations where id=$1', [conversationId])).rows[0]?.property_id;
  if (propertyId) await broadcast('message.created', m, propertyId);
}

export async function getConversation(id: string) {
  return (await query<any>('select * from svc_inbox.conversations where id=$1', [id])).rows[0] || null;
}
export async function listConversationIds() {
  return (
    await query<any>('select id from svc_inbox.conversations order by last_message_at desc nulls last')
  ).rows.map((r: any) => r.id as string);
}
// Gắn cờ "Cần nhân viên" (hiện ở danh sách + đầu khung chat). Tự tắt khi nhân viên nhắn khách.
export async function setNeedsStaff(conversationId: string, reason: string) {
  const r = (
    await query<any>(
      'update svc_inbox.conversations set needs_staff_at=now(),needs_staff_reason=$2 where id=$1 returning id,needs_staff_at,needs_staff_reason,property_id',
      [conversationId, reason.slice(0, 200)],
    )
  ).rows[0];
  if (r) await broadcast('conversation.updated', r, r.property_id);
}
export async function setMode(conversationId: string, mode: 'ai' | 'human') {
  await query('update svc_inbox.conversations set mode=$2 where id=$1', [conversationId, mode]);
}
// Nội dung tin mới nhất của 1 vai (guest / ai / staff)
export async function lastMessageText(
  conversationId: string,
  role: 'guest' | 'ai' | 'staff',
): Promise<string> {
  return (
    (
      await query<any>(
        'select content from svc_inbox.messages where conversation_id=$1 and role=$2 order by created_at desc,id desc limit 1',
        [conversationId, role],
      )
    ).rows[0]?.content || ''
  );
}
export async function recentGuestTexts(conversationId: string, limit = 8): Promise<string[]> {
  return (
    await query<any>(
      "select content from svc_inbox.messages where conversation_id=$1 and role='guest' order by created_at desc,id desc limit $2",
      [conversationId, limit],
    )
  ).rows.map((r: any) => String(r.content || ''));
}
// Lịch sử chat (không tính tin đã thu hồi, tin nháp); since: chỉ lấy tin sau thời điểm này
export async function transcript(conversationId: string, since?: Date | string | null) {
  return (
    await query<any>(
      "select role,trim(concat_ws(' ',nullif(content,''),case when transcript like '%Không thể xác nhận đầy đủ lời chép%' then null else nullif(transcript,'') end)) as content,tool_name,tool_payload,created_at from svc_inbox.messages where conversation_id=$1 and role in ('guest','ai','staff','tool') and recalled_at is null and delivery_status is distinct from 'draft' and ($2::timestamptz is null or created_at>$2) order by created_at,id",
      [conversationId, since || null],
    )
  ).rows;
}
// Ghi lại lần AI gọi công cụ (vai 'tool', khách không thấy)
export async function logTool(conversationId: string, content: string, toolName: string, payload: any) {
  await query(
    "insert into svc_inbox.messages(conversation_id,role,content,tool_name,tool_payload) values($1,'tool',$2,$3,$4)",
    [conversationId, content, toolName, JSON.stringify(payload)],
  );
}
// Lượt trước AI đã hỏi khách xác nhận (công cụ trả need_confirmation) và chưa có đơn / bàn nào được tạo sau đó
export async function confirmationAsked(conversationId: string) {
  return !!(
    await query<any>(
      `select 1 from svc_inbox.messages where conversation_id=$1 and role='tool' and content like '{"need_confirmation":true%'
   and id<(select max(id) from svc_inbox.messages where conversation_id=$1 and role='guest')
   and id>coalesce((select max(id) from svc_inbox.messages where conversation_id=$1 and role='tool' and content like '%"code":%'),0) limit 1`,
      [conversationId],
    )
  ).rows[0];
}
// Hội thoại của đúng quán này (service khác dùng để kiểm tra mã hội thoại nhân viên gửi lên)
export async function getConversationOf(propertyId: string, id: string) {
  return (
    (
      await query<any>('select * from svc_inbox.conversations where id=$1 and property_id=$2', [
        id,
        propertyId,
      ])
    ).rows[0] || null
  );
}
export async function conversationsByIds(ids: string[]) {
  const m = new Map<string, any>();
  if (!ids.length) return m;
  for (const c of (await query<any>('select * from svc_inbox.conversations where id=any($1::uuid[])', [ids]))
    .rows)
    m.set(c.id, c);
  return m;
}
// Tin nhân viên hiện ngay trong khung chat web (không qua kênh ngoài), vd. thẻ QR thanh toán
export async function postStaffMessage(c: any, text: string, attachments: any[]) {
  return withConversationLock(c.id, async () => {
  const message = (
    await query<any>(
      `insert into svc_inbox.messages(conversation_id,role,content,direction,delivery_status,attachments,sender_name) values($1,'staff',$2,'out','sent',$3::jsonb,'Nhân viên') returning id,conversation_id,role,content,direction,delivery_status,attachments,sender_name,created_at`,
      [c.id, text, JSON.stringify(attachments)],
    )
  ).rows[0];
  await query(
    'update svc_inbox.conversations set last_message_at=now(),last_message_preview=$2 where id=$1',
    [c.id, text.slice(0, 120)],
  );
  if (c.property_id) await broadcast('message.created', message, c.property_id);
  return message;
  });
}
