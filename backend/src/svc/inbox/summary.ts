// Tóm tắt cuộc chat cho nhân viên quán (F&B): khách muốn gì, thông tin đã có, câu hỏi chưa trả lời, việc cần làm tiếp.
// Chạy theo quy tắc (không cần khoá AI); dữ liệu lấy từ thực đơn, giờ mở cửa, đơn món và đặt bàn thật.
import { query } from '../../db.js';
import { broadcast } from '../../shared/events.js';
import { getProfile } from '../customer/index.js';
import { getMenu, getProperty } from '../shop/index.js';
import { latestOrder } from '../order/index.js';
import { latestBooking } from '../booking/index.js';
import { getConversation } from './conversation.js';
import { shipRuleText } from '../shipping/index.js';

export type SummaryDetail = { label: string; value: string };
export type ConversationSummary = {
  conversation_id: string;
  headline: string;
  intent: string;
  details: SummaryDetail[];
  questions: string[];
  concerns: string[];
  next_action: string;
  sentiment: 'positive' | 'neutral' | 'negative';
  source: string;
  updated_at: string;
};
export type SummaryContext = { property?: any; menu?: any[] };

const fold = (s: any) =>
  String(s || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
const money = (v: any) => `${Number(v || 0).toLocaleString('vi-VN')}đ`;
const hhmm = (v: any) => String(v || '').slice(0, 5);

// Gợi ý trả lời đúng câu khách vừa hỏi, bằng dữ liệu thật của quán; không có dữ liệu thì nói rõ để kiểm tra với chủ quán.
export async function answerHint(question: string, ctx: SummaryContext = {}): Promise<string> {
  const q = fold(question),
    p = ctx.property || {},
    menu = ctx.menu || [];
  if (/giam gia|khuyen mai|discount|uu dai|voucher|sale/.test(q))
    return 'Trả lời: quán bán theo giá niêm yết, hiện chưa có chương trình giảm giá.';
  const dish = menu.find((m: any) => {
    const n = fold(m.name);
    return (
      q.includes(n) ||
      n
        .split(/\s+/)
        .filter((w: string) => w.length >= 3)
        .every((w: string) => q.includes(w))
    );
  });
  if (dish) return `Trả lời: ${dish.name} giá ${money(dish.price)}.`;
  if (/(may|bao nhieu) gio|mo cua|dong cua|open/.test(q) && p.open_time)
    return `Trả lời: quán mở cửa ${hhmm(p.open_time)}–${hhmm(p.close_time)} mỗi ngày.`;
  if (/phi ship|tien ship|phi giao|giao hang.*bao nhieu|ship.*bao nhieu/.test(q))
    return `Trả lời: ${shipRuleText()} (xin địa chỉ để tính chính xác).`;
  if (/dia chi|\bo dau\b|duong nao|address/.test(q) && !/dau xe|do xe/.test(q) && p.address)
    return `Trả lời: quán ở ${p.address}.`;
  if (/thuc don|menu|mon gi|co mon/.test(q) && menu.length)
    return `Trả lời: gửi khách thực đơn (${menu.length} món), ví dụ ${menu
      .slice(0, 3)
      .map((m: any) => `${m.name} ${money(m.price)}`)
      .join(', ')}.`;
  return 'Hệ thống chưa có dữ liệu cho câu khách đang hỏi — kiểm tra với chủ quán rồi trả lời trực tiếp cho khách.';
}

async function ruleSummary(
  id: string,
  messages: any[],
  profile: any,
  order: any,
  booking: any,
  conv: any,
  ctx: SummaryContext,
): Promise<Omit<ConversationSummary, 'updated_at'>> {
  const guests = messages.filter((m) => m.role === 'guest'),
    norm = fold(guests.map((m) => m.content).join('\n'));
  let intent = 'Khác';
  if (/khieu nai|khong hai long|te qua|cham qua|nguoi|complain|refund|hoan tien/.test(norm))
    intent = 'Khiếu nại';
  else if (order || /dat mon|goi mon|order|giao|ship|mang ve|\d+\s*(phan|ly|to|dia|suat)\b/.test(norm))
    intent = 'Đặt món';
  else if (booking || /dat ban|giu ban|con ban|book.*table/.test(norm)) intent = 'Đặt bàn';
  else if (guests.length) intent = 'Hỏi thông tin';
  const details: SummaryDetail[] = [];
  if (profile?.full_name) details.push({ label: 'Họ và tên', value: String(profile.full_name) });
  if (profile?.phone) details.push({ label: 'Số điện thoại', value: String(profile.phone) });
  if (profile?.address) details.push({ label: 'Địa chỉ', value: String(profile.address) });
  if (order)
    details.push({ label: 'Đơn món', value: `${order.code} · ${money(order.total)} · ${order.status}` });
  if (booking)
    details.push({
      label: 'Đặt bàn',
      value: `${booking.code} · ${new Date(booking.booked_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })} · ${booking.party_size} người`,
    });
  // câu hỏi của khách sau tin trả lời cuối cùng của quán = chưa được trả lời
  const lastOut = [...messages].reverse().find((m) => m.role !== 'guest');
  const questions = [
    ...new Set(
      guests
        .filter(
          (m) =>
            /[?？]/.test(String(m.content || '')) &&
            (!lastOut || new Date(m.created_at) > new Date(lastOut.created_at)),
        )
        .map((m) => String(m.content).trim()),
    ),
  ].slice(-5);
  const concerns = intent === 'Khiếu nại' ? ['Khách có thể đang gặp vấn đề cần nhân viên hỗ trợ.'] : [];
  let next_action = 'Chờ khách phản hồi.';
  if (conv?.needs_staff_at) next_action = `Cần nhân viên: ${conv.needs_staff_reason || 'khách cần hỗ trợ'}.`;
  else if (questions.length) next_action = await answerHint(questions.at(-1)!, ctx);
  else if (order && order.payment_status === 'unpaid' && order.status !== 'cancelled')
    next_action = `Gửi QR thanh toán đơn ${order.code} (${money(order.total)}).`;
  else if (
    order &&
    order.fulfillment === 'delivery' &&
    !order.shipper_name &&
    !['completed', 'cancelled'].includes(order.status)
  )
    next_action = `Đặt shipper giao đơn ${order.code} tới ${order.address || 'địa chỉ khách'}.`;
  const headline =
    (
      {
        'Đặt món': 'Khách đặt món' + (order ? ` — đơn ${order.code}, ${money(order.total)}.` : '.'),
        'Đặt bàn': 'Khách muốn đặt bàn' + (booking ? ` — ${booking.code}.` : '.'),
        'Khiếu nại': 'Khách đang phàn nàn, cần nhân viên xử lý.',
        'Hỏi thông tin': questions.length
          ? `Khách đang hỏi: ${questions.at(-1)!.replace(/[?？]+$/, '')}.`
          : 'Khách đang hỏi thông tin.',
      } as Record<string, string>
    )[intent] || 'Chưa rõ nhu cầu của khách.';
  const sentiment =
    intent === 'Khiếu nại'
      ? 'negative'
      : /cam on|thank|ngon|tuyet|tot qua/.test(norm)
        ? 'positive'
        : 'neutral';
  return {
    conversation_id: id,
    headline,
    intent,
    details,
    questions,
    concerns,
    next_action,
    sentiment,
    source: 'rules',
  };
}

export async function refreshSummary(conversationId: string) {
  const messages = (
    await query<any>(
      "select role,trim(concat_ws(' ',nullif(content,''),nullif(transcript,''))) as content,created_at from svc_inbox.messages where conversation_id=$1 and role in ('guest','ai','staff') and recalled_at is null and delivery_status is distinct from 'draft' order by created_at,id",
      [conversationId],
    )
  ).rows;
  const c = await getConversation(conversationId),
    p = c ? await getProperty(c.property_id) : null;
  const conv = p
    ? { ...p, needs_staff_at: c.needs_staff_at, needs_staff_reason: c.needs_staff_reason }
    : undefined;
  const order = await latestOrder(conversationId);
  const booking = await latestBooking(conversationId);
  const ctx: SummaryContext = { property: conv, menu: conv ? await getMenu(conv.id) : [] };
  const s = await ruleSummary(
    conversationId,
    messages,
    await getProfile(conversationId),
    order,
    booking,
    conv,
    ctx,
  );
  const saved = (
    await query<any>(
      `insert into svc_inbox.conversation_summaries(conversation_id,headline,intent,details,questions,concerns,next_action,sentiment,source,updated_at) values($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7,$8,$9,now()) on conflict(conversation_id) do update set headline=excluded.headline,intent=excluded.intent,details=excluded.details,questions=excluded.questions,concerns=excluded.concerns,next_action=excluded.next_action,sentiment=excluded.sentiment,source=excluded.source,updated_at=now() returning *`,
      [
        conversationId,
        s.headline,
        s.intent,
        JSON.stringify(s.details),
        JSON.stringify(s.questions),
        JSON.stringify(s.concerns),
        s.next_action,
        s.sentiment,
        s.source,
      ],
    )
  ).rows[0];
  if (c?.property_id) await broadcast('summary.updated', saved, c.property_id);
  return saved as ConversationSummary;
}
export async function getSummary(conversationId: string) {
  return (
    (
      await query<any>('select * from svc_inbox.conversation_summaries where conversation_id=$1', [
        conversationId,
      ])
    ).rows[0] || null
  );
}
