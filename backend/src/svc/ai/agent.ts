// AI-service: trợ lý AI trả lời khách. Gồm lời dặn AI (systemPrompt), các công cụ AI được gọi (toolDefs / executeTool:
// xem thực đơn, tìm bàn, giữ bàn, lên đơn, báo nhân viên, học chữ viết tắt…), AI dự phòng khi không có khoá (mockAgent)
// và gọi Gemini / Claude / OpenAI (providerAgent). Quy tắc: không giảm giá, không bịa; thiếu thông tin thì hỏi lại quán.
import { expandShort, fold, titleFor, learnShort } from './extract.js';
import { query, withConversationLock } from '../../db.js';
import { guestLanguage, detectGuestLanguage } from '../customer/index.js';
import {
  translateToLanguage,
  setNeedsStaff,
  getConversation,
  lastMessageText,
  logTool,
  setMode,
  confirmationAsked,
} from '../inbox/index.js';
import { recordOpenQuestion, ownerTopicOf, ownerAnswer } from './knowledge.js';
import { FnbError } from '../../shared/errors.js';
import { MAX_PROVIDER_ROUNDS_PER_REPLY } from '../../shared/ai-limits.js';
import { recordAiUsage } from '../tenant/tenant.js';
import { priceItems, getMenu, getShop } from '../shop/index.js';
import { checkTables, bookTable, bookingsForConversation, bookingAt } from '../booking/index.js';
import {
  createOrder,
  orderDraftFromText,
  wantedFulfillment,
  ordersForConversation,
  latestOrder,
} from '../order/index.js';
import { getProfile } from '../customer/index.js';
import { quoteAddress, shipRuleText, vagueAddress } from '../shipping/index.js';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Báo nhân viên: gắn cờ "Cần nhân viên" cho cuộc chat (hiện ở danh sách + đầu khung chat). Tự tắt khi nhân viên nhắn khách.
export async function flagStaff(conversationId: string | null | undefined, reason: string) {
  if (!conversationId) return;
  await setNeedsStaff(conversationId, reason);
}

// Lời dặn AI của quán (F&B). Quy tắc, giọng văn, kiến thức thêm: sửa trong docs/AI-HOC.md.
export const systemPrompt = (
  property: any,
) => `You are the online ordering & table-booking assistant of a restaurant/café (F&B)${property?.name ? ' named "' + property.name + '"' : ''}. Today (Vietnam) is ${todayVN()}.
${aiKnowledge()}`;
// Kiến thức + quy tắc của AI nằm trong docs/AI-HOC.md (chủ quán tự sửa). Đọc lại mỗi lần trả lời nên sửa file là AI biết ngay.
// Bỏ chú thích <!-- --> (lời hướng dẫn cho người sửa) và mục trống.
const AI_HOC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../docs/AI-HOC.md');
export function aiKnowledge() {
  return readFileSync(AI_HOC, 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^# .*\n/, '')
    .replace(/^## [^\n]*\n\s*(?=^## |(?![\s\S]))/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
// Một mục của docs/AI-HOC.md (vd. ví dụ đọc tên + SĐT cho Tích hợp); không có thì trả chuỗi rỗng.
export function aiSection(heading: string) {
  const m = readFileSync(AI_HOC, 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/^## /m)
    .find((s) => s.startsWith(heading));
  return m ? m.slice(heading.length).trim() : '';
}
const todayVN = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
// Lịch sử hội thoại gửi kèm cho mô hình (để AI nhớ khách đã nói gì), gộp các lượt liền nhau cùng vai.
// Món khớp chữ khách (đã giải viết tắt): đủ mọi chữ của tên món, hoặc ≥ 2 chữ và ≥ nửa tên món ("pho bo" → Phở bò tái)
export function menuMatches(plain: string, menu: any[]) {
  const said = new Set(plain.split(/[^a-z0-9]+/));
  return menu
    .filter((m: any) => {
      const w = fold(String(m.name).replace(/\(.*?\)/g, ''))
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      const hit = w.filter((x) => said.has(x)).length;
      return w.length > 0 && (hit === w.length || (hit >= 2 && hit * 2 >= w.length));
    })
    .slice(0, 5);
}
// Tên khách gõ kèm số điện thoại ("tuấn 0987654321", "0932915390 - Lê Thái Đăng") → phần chữ là tên
export function nameNextToPhone(text: string) {
  const said =
    /(?:^|[\s,.])t[eê]n(?:\s+(?:m[iì]nh|em|anh|ch[iị]|t[oô]i|kh[aá]ch))?(?:\s+l[aà])?\s*[:\-]?\s+(\p{Lu}?\p{L}+(?:\s+\p{L}+){0,3})/u.exec(
      text,
    ); // "tên Khánh", "tên mình là Hương"
  if (said && !/(?:\+?84|0)\d(?:[\s.\-]?\d){7,9}/.test(text))
    return said[1]!
      .split(/\s+/)
      .filter((w) => !/^(nha|nhé|nhe|ạ|a|đó|sđt|sdt|số)$/i.test(w))
      .join(' ');
  if (!/(?:\+?84|0)\d(?:[\s.\-]?\d){7,9}/.test(text)) return '';
  const filler = new Set(
    'ten sdt so dt dien thoai la cua minh em anh chi da nha nhe a ok oke ho va goi lien he nhan ban dat giup voi nguoi'.split(
      ' ',
    ),
  ); // chữ thừa quanh tên (so sánh không dấu)
  const rest = text
    .replace(/(?:\+?84|0)\d(?:[\s.\-]?\d){7,9}/g, ' ')
    .replace(/[^\p{L}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w && !filler.has(fold(w)));
  return rest.length >= 1 && rest.length <= 4 ? rest.join(' ') : '';
}
// Khách tự xưng: "a muốn đặt bàn", "anh hỏi chút", "c lấy 2 phần", "chị đặt bàn" → anh / chị (tin gần nhất thắng)
export function selfTitle(texts: string[]): 'anh' | 'chị' | null {
  const verb =
    'muon|can|hoi|dat|lay|goi|xin|book|thich|an|uong|toi|den|ghe|di|o|la|chot|dong y|nhan|tinh|cho|co|khong|da|vua|se|dang|nho|ship|order|oder';
  const re = new RegExp(
    '(?:^|[.!?,;\\n]\\s*|\\b(?:thi|nhung|vay|roi|ok|oke|da)\\s+)(a|anh|c|chi|chij)\\s+(?:' + verb + ')\\b',
  );
  for (const t of [...texts].reverse()) {
    const m = re.exec(fold(t));
    if (m) return m[1] === 'a' || m[1] === 'anh' ? 'anh' : 'chị';
  }
  return null;
}
// Xưng hô theo tên khách (ý chủ quán): tên rõ nam → anh, rõ nữ → chị, không rõ → anh/chị. Khách tự xưng thì theo khách.
async function addressHint(ctx: any, guestTexts: string[]) {
  if (!ctx?.conversation_id) return '';
  const row = {
    full_name: (await getProfile(ctx.conversation_id))?.full_name,
    guest_display_name: (await getConversation(ctx.conversation_id))?.guest_display_name,
  };
  const typed = [...guestTexts].reverse().map(nameNextToPhone).find(Boolean);
  let name = String(row.full_name || typed || row.guest_display_name || '').trim();
  if (/^(khách|guest|user)/i.test(name)) name = '';
  if (!name && !selfTitle(guestTexts)) return '';
  const self = selfTitle(guestTexts); // khách tự xưng "a muốn…" / "chị hỏi…" → theo khách, hơn cả tên
  if (self)
    return `\n(Ghi chú cho AI, khách không thấy: khách tự xưng là "${self}" → gọi khách là "${self}"${name ? ' ' + name.split(/\s+/).at(-1) : ''}, xưng "em", dù tên là gì)`;
  const t = titleFor(name),
    call = name
      .split(/\s+/)
      .at(-1)!
      .replace(/^\p{L}/u, (c: string) => c.toUpperCase());
  return t
    ? `\n(Ghi chú cho AI, khách không thấy: tên khách "${name}" → gọi khách là "${t} ${call}" hoặc "${t}", xưng "em"; nếu khách tự xưng khác thì theo cách khách xưng)`
    : `\n(Ghi chú cho AI, khách không thấy: tên khách "${name}" không rõ nam hay nữ → gọi "anh/chị ${call}")`;
}
// SĐT Việt Nam: 0 + 9 số (di động / bàn), hoặc +84 / 84 + 9 số; số nước ngoài có "+" thì 8–15 số
export function validPhone(phone: any) {
  const raw = String(phone || '').trim(),
    d = raw.replace(/\D/g, '');
  if (/^0\d{9}$/.test(d) || /^84\d{9}$/.test(d)) return true;
  return raw.startsWith('+') && !d.startsWith('84') && d.length >= 8 && d.length <= 15;
}
// "mai 7h" — 7 giờ sáng và 7 giờ tối đều trong giờ mở cửa, khách chưa nói buổi → nhắc AI hỏi lại, không tự chọn tối
// Khách hỏi đơn / bàn của mình tới đâu, đã nhận tiền chưa, đặt mấy giờ
export const asksOwnStatus = (plain: string) =>
  /\b(don|ban|mon|order)\b[^.?!]{0,25}\b(toi dau|sao roi|the nao roi|xong chua|chua|may gio|luc nao|bao gio|o dau)\b|\b(tra tien|thanh toan|chuyen khoan|nhan tien)\b[^.?!]{0,15}\b(chua|roi)\b|\b(don|ban)\s+(cua\s+)?(minh|em|anh|chi|tui|tao)\b|\b(don|ban)\s*-\s*[a-z0-9]{6}\b/.test(
    plain,
  );
// Đơn / bàn của khách trong cuộc chat này, kèm nghĩa trạng thái bằng tiếng Việt (để AI không hiểu sai "confirmed" là "đang làm")
const ORDER_VI: Record<string, string> = {
  confirmed: 'quán đã nhận đơn, bếp CHƯA làm (KHÔNG được nói đang chuẩn bị / đang làm)',
  preparing: 'bếp đang làm',
  ready: 'món đã xong, chờ lấy / chờ giao',
  delivering: 'shipper đang giao',
  completed: 'đã hoàn tất',
  cancelled: 'đã huỷ',
};
const PAY_VI: Record<string, string> = {
  unpaid: 'chưa thanh toán, nhân viên sẽ gửi mã VietQR',
  qr_sent: 'đã gửi mã VietQR, quán chưa nhận được tiền',
  paid: 'quán đã nhận tiền',
};
const BOOK_VI: Record<string, string> = {
  booked: 'đã giữ bàn',
  seated: 'khách đã vào bàn',
  completed: 'đã xong',
  cancelled: 'đã huỷ',
  no_show: 'khách không đến',
};
// giờ Việt Nam dạng "DD/MM HH:MM" (có năm: "DD/MM/YYYY HH:MM")
function vnClock(t: any, withYear: boolean) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .formatToParts(new Date(t))
      .map((x) => [x.type, x.value]),
  );
  return `${p.day}/${p.month}${withYear ? '/' + p.year : ''} ${p.hour}:${p.minute}`;
}
export async function myOrders(conversationId: string) {
  const orders = (await ordersForConversation(conversationId, { limit: 3 })).map((o: any) => ({
    code: o.code,
    status: ORDER_VI[o.status] || o.status,
    payment: PAY_VI[o.payment_status] || o.payment_status,
    fulfillment: o.fulfillment,
    total: Number(o.total),
    items: (o.items || []).map((i: any) => i.qty + ' ' + i.name).join(', '),
    created: vnClock(o.created_at, false),
  }));
  const bookings = (await bookingsForConversation(conversationId, 3)).map((b: any) => ({
    code: b.code,
    status: BOOK_VI[b.status] || b.status,
    party_size: b.party_size,
    at: vnClock(b.booked_at, true),
    guest_name: b.guest_name,
  }));
  return {
    orders,
    bookings,
    note:
      orders.length || bookings.length
        ? 'Trạng thái thật. Giờ giao cụ thể chưa có thì nói sẽ hỏi nhân viên.'
        : 'Khách chưa có đơn / bàn nào trong cuộc chat này: hỏi khách mã đơn.',
  };
}
// AI nói đơn "đang làm / đang giao / đã nhận tiền" trái với hệ thống → thay bằng câu báo đúng trạng thái (chỉ khi khách hỏi đơn của mình)
export async function fixStatusClaims(guest: string, reply: string, conversationId: string) {
  if (!asksOwnStatus(expandShort(guest))) return reply;
  const raw = await latestOrder(conversationId);
  if (!raw) return reply;
  const r = fold(reply);
  const wrong =
    (/dang (chuan bi|lam|nau|che bien)/.test(r) && raw.status !== 'preparing') ||
    (/dang giao|tren duong giao|shipper dang/.test(r) && raw.status !== 'delivering') ||
    (/(da|vua) (nhan|nhan duoc) (tien|thanh toan|chuyen khoan)|da thanh toan( thanh cong| roi|\b)/.test(r) &&
      !/chua thanh toan/.test(r) &&
      raw.payment_status !== 'paid');
  if (!wrong) return reply;
  const st: Record<string, string> = {
    confirmed: 'quán đã nhận đơn, bếp sẽ làm ngay',
    preparing: 'bếp đang làm món',
    ready: 'món đã xong',
    delivering: 'shipper đang giao',
    completed: 'đơn đã hoàn tất',
    cancelled: 'đơn đã huỷ',
  };
  const pay: Record<string, string> = {
    unpaid: 'đơn chưa thanh toán, nhân viên sẽ gửi mã VietQR cho anh/chị ngay',
    qr_sent: 'quán đã gửi mã VietQR, chưa nhận được tiền ạ',
    paid: 'quán đã nhận tiền rồi ạ',
  };
  return `Dạ đơn ${raw.code}: ${st[raw.status] || raw.status}, ${pay[raw.payment_status] || raw.payment_status} 😊`;
}
export function ambiguousHour(plain: string, recent: string, property: any) {
  const m = /\b(\d{1,2}) gio\b/.exec(plain);
  if (!m) return '';
  const h = Number(m[1]);
  if (h < 1 || h > 11) return '';
  if (/\b(sang|trua|chieu|toi|dem|khuya|am|pm|morning|evening|tonight)\b/.test(plain + ' ' + recent))
    return '';
  const hm = (v: any, d: number) => {
    const x = /^(\d{1,2})/.exec(String(v || ''));
    return x ? Number(x[1]) : d;
  };
  const open = hm(property?.open_time, 7),
    close = hm(property?.close_time, 22);
  return h >= open && h + 12 < close + 1
    ? `\n(Ghi chú cho AI, khách không thấy: khách nói "${h} giờ" nhưng chưa rõ sáng hay tối — cả ${h}:00 và ${h + 12}:00 đều trong giờ mở cửa. Hỏi lại "${h} giờ sáng hay ${h} giờ tối ạ?" trước khi kiểm tra / giữ bàn.)`
    : '';
}
// Nạp chữ viết tắt quán đã học (mỗi phút đọc lại một lần)
let learnedAt = 0;
async function loadLearned(propertyId: string) {
  if (Date.now() - learnedAt < 60_000) return;
  learnedAt = Date.now();
  for (const r of (
    await query<any>(
      'select term,meaning from svc_ai.ai_shorthand where property_id=$1 order by id desc limit 500',
      [propertyId],
    )
  ).rows)
    learnShort(r.term, r.meaning);
}
async function chatHistory(ctx: any, message: string) {
  if (ctx?.property?.id) await loadLearned(ctx.property.id).catch(() => {});
  const { loadHistory } = await import('./knowledge.js');
  const rawTurns = (await loadHistory(ctx?.conversation_id))
    .filter((t) => (t.role === 'guest' || t.role === 'ai' || t.role === 'staff') && t.content.trim())
    .slice(-20);
  const contextLimit = Math.max(4_000, Math.min(40_000, Math.floor(Number(process.env.AI_MAX_CONTEXT_CHARS) || 16_000)));
  let remaining = contextLimit;
  const turns = rawTurns.slice().reverse().flatMap((t) => {
    if (remaining <= 0) return [];
    const content = String(t.content).slice(-remaining);
    remaining -= content.length;
    return [{ role: t.role === 'guest' ? 'user' : 'assistant', content }];
  }).reverse();
  if (turns.length && turns.at(-1)!.role === 'user' && turns.at(-1)!.content.trim() === message.trim())
    turns.pop();
  // khách viết tắt / không dấu → gửi kèm bản đã giải nghĩa để AI khỏi đoán ("cf sua da" = cà phê sữa đá)
  const plain = expandShort(message);
  let hint =
    plain !==
    fold(message)
      .replace(/([a-z])\1{2,}/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
      ? `\n(Ghi chú cho AI, khách không thấy: khách viết tắt / không dấu, đọc là "${plain}")`
      : '';
  // món trong thực đơn khớp chữ khách viết → nói rõ cho AI, để AI không bảo "quán không có" món đang bán
  const dishes = ctx?.property?.id ? menuMatches(plain, await getMenu(ctx.property.id)) : [];
  if (dishes.length)
    hint += `\n(Ghi chú cho AI, khách không thấy: thực đơn ĐANG CÓ món khớp với tin khách: ${dishes.map((m: any) => m.name + ' ' + m.price.toLocaleString('vi-VN') + 'đ').join('; ')})`;
  hint += await addressHint(ctx, [...turns.filter((t) => t.role === 'user').map((t) => t.content), message]);
  // khách hỏi đơn / bàn của mình → code tra sẵn trạng thái thật đưa cho AI (AI hay quên gọi my_orders rồi đoán "đang chuẩn bị")
  if (asksOwnStatus(plain) && ctx?.conversation_id)
    hint +=
      '\n(Ghi chú cho AI, khách không thấy: TRẠNG THÁI THẬT trong hệ thống, chỉ trả lời theo đây, không thêm "đang chuẩn bị" / "đang giao" / "đã nhận tiền" nếu ở đây không ghi: ' +
      JSON.stringify(await myOrders(ctx.conversation_id)) +
      ')';
  hint += ambiguousHour(
    plain,
    [...turns.slice(-4).map((t) => t.content)].map(expandShort).join(' '),
    ctx?.property,
  );
  const out: { role: string; content: string }[] = [];
  for (const m of [...turns, { role: 'user', content: message + hint }]) {
    const last = out.at(-1);
    if (last && last.role === m.role) last.content += '\n' + m.content;
    else out.push({ ...m });
  }
  while (out[0]?.role === 'assistant') out.shift();
  return out;
}
export const guestQuestions = {
  vi: {
    full_name: 'Dạ để em giữ phòng, anh/chị cho em xin họ và tên người nhận phòng ạ?',
    phone: 'Anh/chị cho em xin số điện thoại để tiện liên hệ khi nhận phòng ạ.',
    country: 'Anh/chị mang quốc tịch nào ạ? Em hỏi để chuẩn bị đúng giấy tờ khai báo tạm trú.',
    id_type: 'Anh/chị sẽ dùng căn cước công dân hay hộ chiếu khi nhận phòng ạ?',
    consent:
      'Dạ ảnh CCCD/hộ chiếu chỉ là tùy chọn, anh/chị không cần gửi nếu chưa thuận tiện ạ. Khi nhận phòng, anh/chị mang giấy tờ gốc theo quy định lưu trú nếu có.',
    cccd: 'Nếu anh/chị thuận tiện, em có thể nhận ảnh mặt trước và mặt sau căn cước; anh/chị không nhất thiết gửi ngay ạ.',
    passport:
      'Nếu anh/chị thuận tiện, em có thể nhận ảnh trang thông tin hộ chiếu; anh/chị không nhất thiết gửi ngay ạ.',
    agreement:
      'Em gửi anh/chị bản thỏa thuận lưu trú: {{agreement_link}} — anh/chị đọc và bấm "Đồng ý" giúp em ạ.',
    deposit:
      'Em gửi mã QR đặt cọc {{deposit_amount}} (nội dung: {{payment_description}}); phòng được giữ ngay khi bên em nhận cọc ạ.',
    fixed:
      'Dạ giá món của quán là giá niêm yết, hiện chưa có chương trình giảm giá, mong anh/chị thông cảm ạ.',
  },
  en: {
    full_name: 'To hold the room, may I have the full name of the guest checking in?',
    phone: 'Could you share a phone number we can reach you on for check-in?',
    country: 'What is your nationality? This helps us prepare the residence registration.',
    id_type: 'Will you check in with a national ID card or a passport?',
    consent:
      'For check-in and residence registration we need a photo of your ID; it is used only for this and deleted after 30 days. Do you agree?',
    cccd: 'Please send clear photos of the front and back of your ID card.',
    passport: 'Please send a clear photo of your passport’s information page (the one with your photo).',
    agreement: 'Here is your stay agreement: {{agreement_link}} — please read it and press “Agree”.',
    deposit:
      'Here is the deposit QR for {{deposit_amount}} (reference: {{payment_description}}); your room is secured as soon as we receive it.',
    fixed: 'Our prices are fixed for all bookings at the moment — thank you for understanding.',
  },
};
Object.assign(guestQuestions, {
  ko: {
    full_name: '예약을 위해 체크인하실 분의 성함을 알려주시겠어요?',
    phone: '체크인 안내를 위해 연락 가능한 전화번호를 알려주시겠어요?',
    country: '어느 나라 국적이신가요? 체류 등록 준비에 필요합니다.',
    id_type: '체크인 시 주민등록증과 여권 중 어떤 신분증을 사용하시나요?',
    consent:
      '체크인 및 체류 등록을 위해 신분증 사진이 필요합니다. 이 용도로만 사용하고 30일 후 삭제합니다. 동의하시나요?',
    cccd: '신분증 앞면과 뒷면을 선명하게 촬영해 보내 주세요.',
    passport: '사진이 있는 여권 정보 페이지를 선명하게 촬영해 보내 주세요.',
    agreement: '숙박 약관입니다: {{agreement_link}}. 읽어 보신 뒤 “동의”를 눌러 주세요.',
    deposit:
      '보증금 QR 코드입니다: {{deposit_amount}} (입금 메모: {{payment_description}}). 보증금이 확인되면 객실이 확정됩니다.',
    fixed: '모든 예약에 동일한 고정 요금이 적용됩니다. 양해해 주셔서 감사합니다.',
  },
  zh: {
    full_name: '为了为您保留房间，请告知入住人的姓名。',
    phone: '请提供一个方便入住时联系您的电话号码。',
    country: '请问您的国籍是什么？我们需要准备住宿登记。',
    id_type: '入住时您会使用身份证还是护照？',
    consent: '办理入住和住宿登记需要您的证件照片。照片仅用于此手续，并将在30天后删除。您同意吗？',
    cccd: '请发送身份证正反面清晰照片。',
    passport: '请发送护照资料页（带照片的一页）的清晰照片。',
    agreement: '这是住宿协议：{{agreement_link}}。请阅读后点击“同意”。',
    deposit:
      '这是押金二维码：{{deposit_amount}}（备注：{{payment_description}}）。收到押金后将为您保留房间。',
    fixed: '目前所有预订均采用固定价格，感谢您的理解。',
  },
});
export const toolDefs = [
  {
    name: 'learn_shorthand',
    description:
      'Lưu một chữ viết tắt / viết sai / tiếng lóng MỚI của khách mà bạn hiểu chắc chắn nghĩa (vd. "hok" = "không", "nhìu" = "nhiều", "cf" = "cà phê"), để lần sau hiểu ngay. Không lưu chữ bình thường, không lưu khi chưa chắc.',
    input_schema: {
      type: 'object',
      properties: {
        term: { type: 'string', description: 'Chữ khách viết, đúng như khách gõ, 1 từ' },
        meaning: { type: 'string', description: 'Nghĩa tiếng Việt có dấu' },
      },
      required: ['term', 'meaning'],
    },
  },
  {
    name: 'my_orders',
    description:
      'Tra đơn món và bàn đã đặt của khách TRONG cuộc chat này (mã, trạng thái, giờ, tiền, đã thanh toán chưa). Gọi khi khách hỏi đơn/bàn của mình tới đâu, mấy giờ, đã nhận tiền chưa. Không đoán trạng thái.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'update_guest_profile',
    description: 'Note guest details the guest stated (staff integrate them into the panel).',
    input_schema: {
      type: 'object',
      properties: {
        full_name: { type: 'string' },
        phone: { type: 'string' },
        country: { type: 'string' },
        address: { type: 'string' },
      },
    },
  },
  {
    name: 'get_menu',
    description: 'Thực đơn hiện có của quán: danh mục, tên món, mô tả, giá (VND).',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'check_tables',
    description: 'Kiểm tra bàn trống cho ngày/giờ/số người (giờ Việt Nam).',
    input_schema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD' },
        time: { type: 'string', description: 'HH:MM 24h' },
        party_size: { type: 'integer' },
        area: { type: 'string' },
      },
      required: ['date', 'time', 'party_size'],
    },
  },
  {
    name: 'book_table',
    description:
      'Giữ bàn sau khi khách xác nhận. Chọn bàn trống nhỏ nhất đủ chỗ. Khách đặt trước món ăn tại quán thì gửi kèm items (không gọi create_order nữa).',
    input_schema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, qty: { type: 'integer' }, note: { type: 'string' } },
            required: ['name', 'qty'],
          },
        },
        date: { type: 'string' },
        time: { type: 'string' },
        party_size: { type: 'integer' },
        area: { type: 'string' },
        guest_name: { type: 'string' },
        guest_phone: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['date', 'time', 'party_size', 'guest_name', 'guest_phone'],
    },
  },
  {
    name: 'quote_delivery',
    description:
      'Tính phí ship cho đơn giao tận nơi: đưa địa chỉ khách → quãng đường (km) từ quán + phí ship. Gọi khi khách hỏi phí ship; dùng đúng phí trả về.',
    input_schema: {
      type: 'object',
      properties: { address: { type: 'string', description: 'Địa chỉ giao hàng khách đưa' } },
      required: ['address'],
    },
  },
  {
    name: 'create_order',
    description:
      'Lên đơn món sau khi khách xác nhận. Giá do server tính từ thực đơn. Đơn giao tận nơi (delivery): chỉ báo nhân viên lên đơn, không tạo đơn.',
    input_schema: {
      type: 'object',
      properties: {
        fulfillment: { type: 'string', enum: ['takeaway', 'delivery', 'dine_in'] },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: { type: 'string' }, qty: { type: 'integer' }, note: { type: 'string' } },
            required: ['name', 'qty'],
          },
        },
        guest_name: { type: 'string' },
        guest_phone: { type: 'string' },
        address: { type: 'string' },
        date: { type: 'string', description: 'YYYY-MM-DD (nếu khách hẹn giờ)' },
        time: { type: 'string', description: 'HH:MM' },
        notes: { type: 'string' },
      },
      required: ['fulfillment', 'items', 'guest_name', 'guest_phone'],
    },
  },
  {
    name: 'handoff_to_human',
    description: 'Chuyển cuộc hội thoại cho nhân viên quán.',
    input_schema: {
      type: 'object',
      properties: {
        reason: { type: 'string' },
        summary: { type: 'string' },
        guest_phone: { type: 'string' },
      },
      required: ['reason', 'summary'],
    },
  },
];
// Chống AI tạo trùng: cùng cuộc chat, trong 60 phút, cùng món + số lượng + hình thức → trả lại đơn cũ (nhân viên lên đơn tay thì không chặn).
async function sameOrder(propertyId: string, conversationId: string, args: any) {
  // so theo món trong thực đơn: "bánh flan" và "Bánh flan caramel" là một
  const key = (items: any[]) =>
    items
      .map((x: any) => x.menu_item_id + 'x' + x.qty)
      .sort()
      .join('|');
  const want = key(await priceItems(propertyId, args?.items));
  const rows = await ordersForConversation(conversationId, { minutes: 60 });
  const hit = rows.find(
    (o: any) => o.fulfillment === (args?.fulfillment || 'takeaway') && key(o.items || []) === want,
  );
  return hit
    ? { ...hit, already_created: true, notice: 'Đơn này đã được tạo trước đó, không tạo lại.' }
    : null;
}
async function sameBooking(conversationId: string, args: any) {
  const at = `${args?.date}T${String(args?.time || '').slice(0, 5)}:00+07:00`;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(at)) return null;
  const r = await bookingAt(conversationId, at);
  return r ? { ...r, already_created: true, notice: 'Bàn này đã được giữ trước đó, không giữ lại.' } : null;
}
// Giữ bàn / lên đơn chỉ khi khách đã xác nhận: lượt trước AI phải đọc lại và hỏi "xác nhận" (hoặc đã được nhắc hỏi rồi).
// total: tổng tiền đúng của đơn — AI đọc sai tổng thì phải đọc lại cho khách.
// Tin khách có phải lời đồng ý không ("ok chốt", "đúng rồi", "xác nhận", "yes", "네", "好的"…). "tên Khánh", "0905…", "đổi giờ" → không.
export function guestSaysYes(text: string) {
  const t = expandShort(text);
  if (
    /\b(khong|thoi|huy|doi|chua|sai|nham|cancel|no|not|wait|khoan|de (em|minh|anh|chi) (xem|suy nghi))\b/.test(
      t,
    ) &&
    !/\b(khong (sao|van de)|ok khong)\b/.test(t)
  )
    return false;
  return (
    /\b(ok|chot|dung|xac nhan|dong y|duoc|u|uh|um|vang|da|yes|yep|yeah|confirm|confirmed|sure|chuan|len don|dat di|giu ban|lam di|correct|right|perfect|great|nhat tri)\b/.test(
      t,
    ) || /네|예|좋아요|확인|好的|好|是的|对|可以|確認|はい|お願いします/.test(text)
  );
}
async function guestConfirmed(conversationId: string, total?: number) {
  const guest = await lastMessageText(conversationId, 'guest');
  if (!guestSaysYes(guest)) return false; // khách chỉ gửi thêm tên / SĐT / đổi ý → chưa phải đồng ý, đọc lại và hỏi xác nhận lần nữa
  const said = await lastMessageText(conversationId, 'ai');
  const prices =
    total === undefined
      ? []
      : (said.match(/\d{1,3}(?:[.,]\d{3})+/g) || []).map((x: string) => Number(x.replace(/\D/g, '')));
  if (prices.length && !prices.includes(total as number)) return false;
  if (/xác nhận|confirm|確認|确认|확인/i.test(said)) return true;
  return confirmationAsked(conversationId);
}
const askConfirm = {
  need_confirmation: true,
  notice:
    'NOTHING was booked or ordered yet. In this reply read back the details (date, time, people, name, phone, dishes; for takeaway also exactly the total given here, never your own sum) in the guest\'s language and ask the guest to confirm, using the word "xác nhận" / "confirm". Do not say it is booked / "đã giữ bàn" / "đã lên đơn" yet. Call this tool again only after the guest agrees.',
};
const sumOf = (xs: any[]) => xs.reduce((t, x) => t + x.price * x.qty, 0);
async function needConfirm(ctx: any, args: any) {
  const total =
    args?.fulfillment === 'delivery' ? undefined : sumOf(await priceItems(ctx.property.id, args?.items)); // đơn giao: nhân viên báo tổng
  return (await guestConfirmed(ctx.conversation_id, total))
    ? null
    : { ...askConfirm, ...(total === undefined ? {} : { total_vnd: total }) };
}
async function conversationStillAiControlled(ctx: any): Promise<boolean> {
  if (!ctx?.conversation_id || !ctx?.property?.id) return false;
  const row = (await query<any>(
    `select c.mode,c.property_id,
            case when $2::bigint is null then false else exists(
              select 1 from svc_inbox.messages staff
               where staff.conversation_id=c.id and staff.role='staff' and staff.direction='out'
                 and staff.id>$2
            ) end as staff_replied_after
       from svc_inbox.conversations c where c.id=$1 limit 1`,
    [ctx.conversation_id, ctx.messageId || null],
  )).rows[0];
  return !!row && row.property_id === ctx.property.id && row.mode === 'ai' && !row.staff_replied_after;
}

async function executeToolUnlocked(name: string, args: any, ctx: any) {
  await logTool(ctx.conversation_id, `Calling ${name}`, name, { arguments: args });
  try {
    let result: any,
      ask: any = null;
    // Staff may take over while the model is thinking. Block stale AI side effects.
    if (
      ['learn_shorthand', 'book_table', 'create_order', 'handoff_to_human'].includes(name) &&
      !(await conversationStillAiControlled(ctx))
    ) {
      result = { error: 'Cuộc hội thoại hiện do nhân viên phụ trách; không thực hiện thay đổi nào.' };
      await logTool(ctx.conversation_id, JSON.stringify(result), name, { arguments: args, result });
      return result;
    }
    // owner rule: the panel is filled only when staff press "Tích hợp"; the AI just notes what it learned
    if (name === 'update_guest_profile') result = { noted: true, saved: false, fields: args };
    else if (name === 'learn_shorthand') {
      const term = String(args?.term || '')
          .trim()
          .toLowerCase(),
        meaning = String(args?.meaning || '').trim();
      if (!/^[\p{L}\d]{1,15}$/u.test(term) || !meaning || meaning.length > 60 || fold(term) === fold(meaning))
        result = { error: 'Chỉ lưu 1 chữ viết tắt (tối đa 15 ký tự) kèm nghĩa ngắn.' };
      else {
        const guest = await lastMessageText(ctx.conversation_id, 'guest');
        if (
          !fold(guest)
            .split(/[^a-z0-9]+/)
            .includes(fold(term))
        )
          result = { error: 'Chữ này không có trong tin khách vừa gửi, không lưu.' };
        else if (!(await conversationStillAiControlled(ctx))) {
          result = { error: 'Nhân viên vừa tiếp quản cuộc hội thoại; không lưu nội dung học.' };
        } else {
          await query(
            'insert into svc_ai.ai_shorthand(property_id,term,meaning,example) values($1,$2,$3,$4) on conflict(property_id,term) do update set meaning=excluded.meaning,example=excluded.example',
            [ctx.property.id, term, meaning, guest.slice(0, 200)],
          );
          learnShort(term, meaning);
          result = { saved: true, term, meaning };
        }
      }
    } else if (name === 'my_orders') result = await myOrders(ctx.conversation_id);
    else if (
      (name === 'book_table' || name === 'create_order') &&
      args?.guest_phone &&
      !validPhone(args.guest_phone)
    )
      result = {
        error: `Số điện thoại "${args.guest_phone}" chưa đúng (số Việt Nam có 10 chữ số, bắt đầu bằng 0, hoặc +84). Chưa giữ bàn / lên đơn: xin khách gửi lại số điện thoại, không đọc lại số sai.`,
      };
    else if (name === 'get_menu') result = await getMenu(ctx.property.id);
    else if (name === 'check_tables')
      result = await checkTables(
        ctx.property.id,
        args.date,
        args.time,
        Number(args.party_size),
        args.area || undefined,
      );
    else if (name === 'book_table') {
      const { items, ...booking } = args || {},
        dishes = Array.isArray(items) && items.length ? await priceItems(ctx.property.id, items) : []; // món sai tên → báo lỗi trước khi giữ bàn
      const old = await sameBooking(ctx.conversation_id, booking);
      if (!old && ctx.mustConfirm && !(await guestConfirmed(ctx.conversation_id))) {
        const free = await checkTables(
          ctx.property.id,
          booking.date,
          booking.time,
          Number(booking.party_size),
          booking.area || undefined,
        );
        result = free.available ? askConfirm : { error: 'Khung giờ này đã hết bàn phù hợp.' };
      } else if (!old && !(await conversationStillAiControlled(ctx))) {
        result = { error: 'Nhân viên vừa tiếp quản cuộc hội thoại; chưa giữ bàn.' };
      } else {
        result =
          old ||
          (await bookTable(ctx.property.id, {
            ...booking,
            conversation_id: ctx.conversation_id,
            source: 'ai_chat',
          }));
        if (dishes.length) {
          // Re-check before creating the separate preorder: a staff takeover may occur after booking.
          if (!(await conversationStillAiControlled(ctx))) {
            await flagStaff(ctx.conversation_id, 'Bàn đã được giữ nhưng AI dừng tạo đơn món vì nhân viên vừa tiếp quản hội thoại.');
            result = { ...result, preorder_not_created: true };
          } else {
          // món đặt trước → đơn ăn tại quán, hiện ở tab Món
          const order = {
            fulfillment: 'dine_in',
            items: dishes,
            guest_name: booking.guest_name,
            guest_phone: booking.guest_phone,
            date: booking.date,
            time: booking.time,
          };
          const saved =
            (await sameOrder(ctx.property.id, ctx.conversation_id, order)) ||
            (await createOrder(ctx.property.id, {
              ...order,
              conversation_id: ctx.conversation_id,
              source: 'ai_chat',
            }));
          result = {
            ...result,
            preorder: {
              code: saved.code,
              items: dishes.map((x) => ({ name: x.name, qty: x.qty })),
              total: saved.total,
            },
          };
          }
        }
      }
    } else if (name === 'quote_delivery') {
      const vague = vagueAddress(String(args.address || ''));
      const q = vague ? null : await quoteAddress(String(args.address || '')).catch(() => null);
      result = vague
        ? {
            error:
              'Địa chỉ chỉ có quận / phường, chưa tính được phí ship. KHÔNG báo phí ước lượng; xin khách số nhà + tên đường (hoặc tên toà nhà).',
          }
        : q && q.fee === null
          ? {
              address: args.address,
              matched_on_map: q.matched,
              out_of_zone: true,
              error:
                'Địa chỉ ngoài vùng giao của quán. KHÔNG báo phí ship; nói khách quán sẽ kiểm tra lại với chủ quán rồi báo.',
            }
          : q
            ? { address: args.address, matched_on_map: q.matched, km: q.km, delivery_fee: q.fee }
            : {
                error:
                  'Không tính được phí ship tự động cho địa chỉ này — nói khách nhân viên sẽ báo phí ship.',
              };
    } else if (
      name === 'create_order' &&
      ctx.mustConfirm &&
      !(await sameOrder(ctx.property.id, ctx.conversation_id, args)) &&
      (ask = await needConfirm(ctx, args))
    )
      result = ask;
    else if (name === 'create_order' && args?.fulfillment === 'delivery') {
      // Quy tắc chủ quán: giao hàng do nhân viên tự tìm địa chỉ và lên đơn — AI chỉ báo nhân viên, không tạo đơn
      const items = (Array.isArray(args.items) ? args.items : [])
        .map((x: any) => (x?.qty ?? 1) + ' ' + x?.name)
        .join(', ');
      await flagStaff(
        ctx.conversation_id,
        'Khách đặt giao tận nơi: ' +
          [items, args.address, args.guest_name, args.guest_phone].filter(Boolean).join(' · '),
      );
      result = {
        created: false,
        staff_notified: true,
        notice:
          'No order was created. Tell the guest briefly that staff will confirm the delivery order and the total shortly. Do not state a total or an order code.',
      };
    } else if (name === 'create_order') {
      // AI không tự đặt nguồn đơn / phí
      const { delivery_fee: _f, delivery_km: _k, source: _s, ...safe } = args || {};
      result = await sameOrder(ctx.property.id, ctx.conversation_id, safe);
      if (!result && !(await conversationStillAiControlled(ctx))) {
        result = { error: 'Nhân viên vừa tiếp quản cuộc hội thoại; chưa tạo đơn.' };
      }
      if (!result) {
        result = await createOrder(ctx.property.id, {
          ...safe,
          conversation_id: ctx.conversation_id,
          source: 'ai_chat',
        });
        await flagStaff(
          ctx.conversation_id,
          `Đơn mới ${result.code}, cần gửi QR: ` +
            result.items.map((x: any) => x.qty + ' ' + x.name).join(', '),
        );
      }
    } else if (name === 'handoff_to_human' && args.reason === 'missing_info') {
      // Thiếu dữ liệu: ghi câu hỏi cho chủ nhà trả lời một lần; AI vẫn tiếp tục trực hội thoại (giống nhân viên dự phòng).
      const guest = (await lastMessageText(ctx.conversation_id, 'guest')) || String(args.summary || '');
      await recordOpenQuestion(ctx.property.id, ctx.conversation_id, guest, ownerTopicOf(guest));
      await flagStaff(ctx.conversation_id, 'AI chưa trả lời được: ' + String(guest).slice(0, 120));
      // Nhân viên thấy cờ "Cần nhân viên" để trả lời; AI vẫn nhắn khách một câu vui vẻ, không đoán
      result = {
        noted: true,
        notice:
          'Staff have been notified. Now tell the guest warmly, in one short sentence and in their language, that you are checking this with the shop and will reply soon. Name what they asked about (e.g. "Dạ quán có mở Tết không thì em hỏi lại quán rồi báo anh/chị ngay nha") and vary the wording; do not repeat the same sentence you used earlier. Do not guess the answer.',
      };
    } else if (name === 'handoff_to_human') {
      await setMode(ctx.conversation_id, 'human');
      await flagStaff(
        ctx.conversation_id,
        'Khách cần nhân viên: ' + String(args.summary || args.reason || '').slice(0, 120),
      );
      result = { mode: 'human', notice: 'Đã chuyển yêu cầu đến nhân viên.' };
    } else throw new Error('Unknown tool: ' + name);
    await logTool(ctx.conversation_id, JSON.stringify(result), name, { arguments: args, result });
    return result;
  } catch (error: any) {
    await logTool(ctx.conversation_id, error.message, name, { arguments: args, error: error.message });
    if (error instanceof FnbError) return { error: error.message }; // hết bàn, ngoài giờ, món không có… → AI đọc lỗi rồi báo khách chọn lại
    throw error;
  }
}
export async function executeTool(name: string, args: any, ctx: any) {
  if (['learn_shorthand', 'book_table', 'create_order', 'handoff_to_human'].includes(name)) {
    return withConversationLock(ctx?.conversation_id, () => executeToolUnlocked(name, args, ctx));
  }
  return executeToolUnlocked(name, args, ctx);
}

export function inferDates(text: string) {
  const iso = [...text.matchAll(/(20\d{2}-\d{2}-\d{2})/g)].map((x) => x[1]);
  if (iso.length >= 2) return { check_in: iso[0], check_out: iso[1] };
  const numeric = [
    ...text.matchAll(
      /(?:từ\s*)?(\d{1,2})[\/\-](\d{1,2})(?:\s*(?:đến|tới|->|–|-)\s*(\d{1,2})[\/\-]?(\d{1,2})?)?/gi,
    ),
  ];
  const now = new Date(),
    year = now.getFullYear();
  if (numeric.length) {
    const m = numeric[0];
    let month1 = Number(m[2]),
      month2 = Number(m[4] || m[2]),
      y1 = year,
      y2 = year;
    let ci = new Date(y1, month1 - 1, Number(m[1]));
    if (ci < new Date(now.getFullYear(), now.getMonth(), now.getDate())) ci.setFullYear(++y1);
    const nightsN =
      Number(
        (text
          .normalize('NFD')
          .replace(/\p{M}/gu, '')
          .toLowerCase()
          .match(/(\d+)\s*(?:dem|nights?)\b/) || [])[1],
      ) || 1;
    let co = m[3]
      ? new Date(y2, month2 - 1, Number(m[3]))
      : new Date(ci.getFullYear(), ci.getMonth(), ci.getDate() + Math.min(nightsN, 30));
    if (co <= ci) {
      if (Number(m[4]) === 0) co.setMonth(co.getMonth() + 1);
      else co.setFullYear(ci.getFullYear());
    }
    if (co <= ci) co.setFullYear(ci.getFullYear() + 1);
    /* 31/12 → 1/1: trả phòng sang năm sau */ return { check_in: date(ci), check_out: date(co) };
  }
  const lower = text.toLowerCase(),
    f = text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
  let target: Date | undefined;
  const plus = (n: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    d.setDate(d.getDate() + n);
    return d;
  };
  // Ngày tương đối: hôm nay/tối nay, mai, ngày kia/mốt, cuối tuần, thứ 2–CN (và tiếng Anh).
  if (/\b(hom nay|toi nay|dem nay|tonight|today)\b/.test(f)) target = plus(0);
  else if (
    /\b(ngay mai|toi mai|dem mai|sang mai|chieu mai|tomorrow)\b|^\s*mai\s+(con|co|minh|em|dat|o|di|nhan|toi)\b/.test(
      f,
    )
  )
    target = plus(1);
  else if (/\b(ngay kia|ngay mot|toi mot|day after tomorrow)\b/.test(f)) target = plus(2);
  else if (/cuoi tuan|this weekend|weekend/.test(f)) {
    target = new Date(now);
    target.setDate(now.getDate() + ((6 - now.getDay() + 7) % 7 || 7));
  } else {
    const weekday = lower.match(/thứ\s*([2-7])|chủ nhật/);
    if (weekday) {
      const weekdayNo = Number(weekday[1]);
      const n = weekday[0].includes('chủ') ? 0 : weekdayNo === 7 ? 6 : weekdayNo - 1;
      target = new Date(now);
      target.setDate(now.getDate() + ((n - now.getDay() + 7) % 7 || 7));
    }
  }
  const nights = Number((f.match(/(\d+)\s*(?:dem|nights?)\b/) || [])[1]) || 1;
  if (target) {
    const end = new Date(target);
    end.setDate(end.getDate() + Math.min(nights, 30));
    return { check_in: date(target), check_out: date(end) };
  }
  return undefined;
}
function date(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// Dự phòng khi không có khoá AI / AI lỗi: trả lời theo quy tắc đơn giản (không tự lên đơn).
export async function mockAgent(message: string, ctx: any) {
  if (ctx?.property?.id) await loadLearned(ctx.property.id).catch(() => {}); // chữ viết tắt quán đã học
  const f = expandShort(message); // hiểu cả khi khách viết tắt / không dấu / gõ dư chữ ("ko dc", "bn tien", "okkk")
  const lang = ctx?.conversation_id ? await guestLanguage(ctx.conversation_id) : detectGuestLanguage(message);
  const done = async (content: string, action: any = { type: 'NONE' }) => {
    if (
      lang !== 'vi' &&
      (process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY)
    ) {
      try {
        content = (await translateToLanguage(content, lang)) || content;
      } catch {}
    }
    return { content, action, handled: true };
  };
  // xin giảm giá, kể cả "giảm 20%", "10% được không", "bớt 20k", "bớt giá"
  if (
    /giam gia|uu dai|khuyen mai|discount|promotion|\bdeal\b|\bgiam\s*\d+\s*(%|k\b|nghin|ngan)|\d+\s*%\s*(duoc|dc|khong|ko|nha|nhe|di)|\bbot\s*(gia|tien|cho|chut|\d)/.test(
      f,
    ) ||
    /할인/.test(message)
  )
    return {
      content: (guestQuestions as any)[lang]?.fixed || guestQuestions.en.fixed,
      action: { type: 'NONE' },
      handled: true,
    };
  if (
    /(gap|noi chuyen voi|goi|can|chuyen|cho gap|ket noi)\s+(voi\s+)?(nhan vien|le tan|nguoi that|quan ly|chu quan)|khieu nai|talk to (a |the )?(human|person|staff|someone|manager)|real person|complain/.test(
      f,
    )
  ) {
    await executeTool('handoff_to_human', { reason: 'guest_requested', summary: message }, ctx);
    return done(
      'Dạ em đã báo nhân viên quán rồi ạ 🙏 Anh/chị chờ một chút, nhân viên sẽ nhắn trực tiếp ngay nhé.',
      { type: 'HANDOFF' },
    );
  }
  const tell = async (reason: string, reply: string) => {
    await flagStaff(ctx?.conversation_id, reason + ': ' + message.slice(0, 120));
    return done(reply);
  };
  // chào / cảm ơn / xác nhận ngắn: đáp lại tự nhiên, không đọc thực đơn
  if (
    /^\s*(xin chao|chao|hi|hello|alo|hey|ad oi|shop oi|quan oi|em oi|ban oi)\b[\s!.,a-z]*$/.test(f) &&
    f.length < 30
  )
    return done('Dạ em chào anh/chị ạ 👋 Hôm nay anh/chị muốn ăn gì để em phục vụ nè?');
  if (/\b(cam on|thank|thanks|tks|cmon)\b/.test(f) && f.length < 40)
    return done('Dạ không có gì ạ, được giúp anh/chị là em vui rồi 😊 Cần gì cứ nhắn em nhé!');
  if (/^\s*(ok|oke|okay|vang|da|u|uh|duoc|dong y|chot|yes)[\s!.a-z]*$/.test(f) && f.length < 20)
    return tell('Khách đồng ý / xác nhận', 'Dạ vâng ạ 😊 Nhân viên quán sẽ xác nhận lại với anh/chị ngay.');
  const hasTimeOrPeople =
    /\b\d{1,2}\s*(h|gio|g)\b|\d{1,2}:\d{2}|\b\d{1,2}\s*(nguoi|khach)\b|toi nay|trua nay|ngay mai|\bmai\b|thu [2-7]|chu nhat|\d{1,2}\/\d{1,2}/.test(
      f,
    );
  if (/dat ban|giu ban|book (a )?table|reservation|con ban|bao nhieu nguoi|may nguoi/.test(f))
    return hasTimeOrPeople
      ? tell(
          'Khách muốn đặt bàn',
          'Dạ em ghi nhận rồi ạ. Nhân viên quán sẽ kiểm tra bàn và xác nhận với anh/chị ngay.',
        )
      : done('Dạ anh/chị cho em xin ngày, giờ đến và số người để em giữ bàn ạ.');
  // Hỏi phí ship → trả lời cách tính theo km (không gửi cả thực đơn), xin địa chỉ để nhân viên báo phí chính xác.
  if (
    /(phi|tien) (ship|giao|van chuyen)|ship.*(bao nhieu|bn|nhieu tien|het)|giao.*(bao nhieu|bn) tien|shipping (fee|cost)|delivery fee/.test(
      f,
    )
  )
    return done(
      `Dạ ${shipRuleText()} ạ. Anh/chị gửi địa chỉ giao, quán báo phí ship chính xác cho mình nhé.`,
    );
  // Đặt món, hỏi lần lượt (đọc cả đoạn chat): món → mang về hay giao tận nơi → (giao) địa chỉ → báo nhân viên lên đơn.
  // Không tự lên đơn; món + địa chỉ được điền vào panel khi lễ tân bấm "✦ Tích hợp".
  const { loadHistory } = await import('./knowledge.js'),
    history = ctx?.conversation_id
      ? await loadHistory(ctx.conversation_id)
      : [{ role: 'guest', content: message }];
  const lastAi = String(
    [...history].reverse().find((t) => t.role === 'ai' || t.role === 'staff')?.content || '',
  );
  const ordering =
    /mang về hay giao tận nơi|địa chỉ giao hàng|muốn đặt món nào/.test(lastAi) && !/[?]\s*$/.test(message);
  const menu = ctx?.property?.id ? await getMenu(ctx.property.id) : [];
  const asksInfo =
    /thuc don|menu|mon gi|co mon|bao nhieu tien|gia (mon|bao nhieu|ca)|dia chi (cua )?quan|quan (o|nam o) dau/.test(
      f,
    );
  const namesDish = !/[?]\s*$/.test(message) && orderDraftFromText(message, menu).items.length > 0; // "cho mình 2 phở bò tái" (không phải câu hỏi)
  if (
    ordering ||
    (!asksInfo &&
      (/dat mon|goi mon|mang ve|giao|ship|dia chi|\b0\d{8,10}\b|\+\d{9,12}/.test(f) ||
        /\b\d+\s*(phan|ly|to|dia|suat|cai|chai|coc)\b/.test(f) ||
        namesDish))
  ) {
    const guestText = history
      .filter((t) => t.role === 'guest')
      .map((t) => t.content)
      .join('\n');
    const items = orderDraftFromText(guestText, menu).items;
    const way = wantedFulfillment(guestText);
    if (!items.length)
      return done('Dạ anh/chị muốn đặt món nào ạ? Anh/chị nhắn tên món và số lượng giúp em nhé.');
    const list = items.map((x) => x.qty + ' ' + x.name).join(', ');
    if (!way) return done(`Dạ em ghi nhận ${list} ạ. Anh/chị muốn mang về hay giao tận nơi ạ?`);
    if (way === 'delivery') {
      const { findAddress } = await import('../inbox/index.js');
      if (!findAddress(history)) return done('Dạ anh/chị cho em xin địa chỉ giao hàng ạ.');
    }
    return tell(
      'Khách muốn đặt món',
      'Dạ em ghi nhận rồi ạ. Nhân viên quán sẽ xác nhận đơn và báo tổng tiền cho anh/chị ngay.',
    );
  }
  if (/thuc don|menu|mon gi|co mon|\bgia\b|bao nhieu tien|order/.test(f) && ctx?.property?.id) {
    // \bgia\b: chữ "giá", không bắt nhầm "giảm" / "giao"
    const menu = await getMenu(ctx.property.id);
    const groups: Record<string, string[]> = {};
    for (const m of menu)
      (groups[m.category] ||= []).push(`${m.name}: ${Number(m.price).toLocaleString('vi-VN')}đ`);
    const list = Object.entries(groups)
      .map(([c, xs]) => `${c}\n- ${xs.join('\n- ')}`)
      .join('\n');
    return done(
      `Dạ thực đơn của quán đây ạ:\n${list}\n\nAnh/chị muốn dùng món nào, tự đến lấy hay để quán giao tận nơi ạ?`,
      { type: 'MENU', data: menu },
    );
  }
  const shop = ctx?.property || {},
    hhmm = (v: any) => String(v || '').slice(0, 5);
  if (
    /(may|bao nhieu) gio|gio mo|mo cua|dong cua|opening|open(ing)? hours|what time/.test(f) &&
    shop.open_time
  )
    return done(`Dạ quán mở cửa từ ${hhmm(shop.open_time)} đến ${hhmm(shop.close_time)} mỗi ngày ạ.`);
  if (/dia chi (cua )?quan|quan (o|nam o) dau|o dau vay|where are you|address/.test(f) && shop.address)
    return done(`Dạ quán ở ${shop.address} ạ.`);
  // Câu hỏi chưa có dữ liệu: dùng câu chủ quán đã trả lời (cùng chủ đề), chưa có thì ghi lại để chủ quán trả lời — không bịa.
  const topic = ownerTopicOf(message);
  if (topic !== 'khac' || /\?|\b(khong|ko|k|hong)\s*(a|em|vay|ha|nhi)?\s*$/.test(f)) {
    const known = topic !== 'khac' ? await ownerAnswer(shop.id, topic) : null;
    if (known) return done(known);
    await recordOpenQuestion(shop.id, ctx?.conversation_id, message, topic);
    return tell('AI chưa trả lời được', 'Dạ câu này để em hỏi lại quán cho chắc rồi báo anh/chị ngay nha 😊');
  }
  // không hiểu ý khách → không trả lời lạc đề, báo nhân viên
  return tell(
    'AI chưa trả lời được',
    'Dạ em nhận được tin của anh/chị rồi ạ, em nhờ nhân viên quán xem và trả lời mình ngay nha!',
  );
}
// Thông tin quán đã kiểm chứng đưa vào lời dặn AI — AI chỉ được nói đúng các thông tin này (trước đây thiếu nên AI từng bịa địa chỉ).
export async function shopFacts(propertyId: string) {
  const shop = await getShop(propertyId).catch(() => null);
  if (!shop) return '';
  const s = { name: shop.name, address: shop.address, o: shop.open_time, c: shop.close_time };
  return `
SHOP FACTS (verified — use exactly these, never invent any other address, hours or fee): name "${s.name}"; address: ${s.address}; map link: https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address).replace(/%20/g, '+')} (when the guest asks the way, give the address and this link; never describe routes or landmarks yourself); opening hours: ${s.o}–${s.c} every day; delivery fee (Vietnamese): ${shipRuleText()}. If the guest asks the shipping fee to an address, call quote_delivery and use exactly the returned delivery_fee; if it fails, say staff will confirm the shipping fee. DELIVERY orders are entered by staff: never state their total.`;
}
export async function providerAgent(message: string, ctx: any) {
  ctx.mustConfirm = true;
  let inputTokens = 0;
  let outputTokens = 0;
  let usedModel = process.env.LLM_MODEL || 'provider-default';
  const provider = process.env.ANTHROPIC_API_KEY ? 'anthropic' : process.env.OPENAI_API_KEY ? 'openai' : 'gemini';
  const finish = async (result: any) => {
    if (ctx.property?.id && ctx.usageKey) {
      await recordAiUsage({
        propertyId: ctx.property.id, idempotencyKey: ctx.usageKey, provider, model: usedModel,
        inputTokens, outputTokens, conversationId: ctx.conversation_id || null,
        messageId: ctx.messageId || null, status: 'settled',
        metadata: { provider_calls: ctx.providerCalls || 1, metering: 'provider_usage_metadata' },
      }).catch((error) => console.error('AI usage ledger write failed', error));
    }
    return result;
  };
  const defs = toolDefs.map(({ name, description, input_schema }) => ({
    name,
    description,
    parameters: input_schema,
  }));
  const stopBeforeToolLimit = async () => {
    // Keep one final model round available for a user-facing answer. If the model still
    // requests tools on that final round, do not execute a late side effect and then fall
    // back to text that may not describe the actual booking/order state.
    await flagStaff(
      ctx.conversation_id,
      'AI đã đạt giới hạn vòng xử lý công cụ. Nhân viên vui lòng kiểm tra yêu cầu còn lại trước khi xác nhận với khách.',
    );
    return finish({
      content: 'Dạ em cần kiểm tra thêm để tránh xác nhận nhầm. Nhân viên sẽ hỗ trợ anh/chị ngay ạ.',
      action: ctx.actionFromTools,
    });
  };
  // Câu chủ nhà đã trả lời: cùng chủ đề, hoặc có từ khoá (≥4 ký tự) trùng với câu khách.
  const words = (message.match(/[\p{L}\p{N}]{4,}/gu) || []).slice(0, 5).map((w: string) => '%' + w + '%');
  const kb = (
    await query<any>(
      'select content from svc_ai.kb_chunks where property_id=$1 and (source=$2 or content ilike any($3::text[])) order by id desc limit 5',
      [ctx.property.id, 'owner_answer:' + ownerTopicOf(message), words],
    )
  ).rows;
  const language = ctx.conversation_id ? await guestLanguage(ctx.conversation_id) : 'vi';
  const prompt =
    systemPrompt(ctx.property) +
    (await shopFacts(ctx.property.id)) +
    `\nPreserve all property rules and use only verified facts.` +
    (kb.length
      ? '\nAnswers the shop staff/owner gave to earlier guest questions — reuse these facts and the way staff replied, only when relevant; do not infer beyond them:\n' +
        kb.map((x: any) => x.content).join('\n')
      : '') +
    // để cuối lời dặn: ví dụ tiếng Việt nhiều nên AI hay đáp tiếng Việt với khách nước ngoài
    (language === 'vi'
      ? "\nLANGUAGE: reply in Vietnamese, unless the guest's latest message is clearly in another language."
      : `\nLANGUAGE: this guest writes in ${({ en: 'English', ko: 'Korean', zh: 'Chinese', ja: 'Japanese' } as any)[language]}. Write the WHOLE reply in that language, no Vietnamese words at all (no "Dạ", "ạ", "anh/chị"). The Vietnamese examples only show the tone.`);
  if (process.env.ANTHROPIC_API_KEY) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 30_000, maxRetries: 0 });
    let msgs: any[] = await chatHistory(ctx, message);
    for (let i = 0; i < MAX_PROVIDER_ROUNDS_PER_REPLY; i++) {
      const r = await client.messages.create({
        model: process.env.LLM_MODEL || 'claude-haiku-5-5',
        max_tokens: 900,
        system: prompt,
        messages: msgs,
        tools: toolDefs as any,
      });
      inputTokens += Number(r.usage?.input_tokens || 0);
      outputTokens += Number(r.usage?.output_tokens || 0);
      usedModel = r.model || usedModel;
      ctx.providerCalls = (ctx.providerCalls || 0) + 1;
      const blocks = r.content as any[];
      const calls = blocks.filter((x: any) => x.type === 'tool_use');
      if (!calls.length)
        return finish({
          content: blocks
            .filter((x: any) => x.type === 'text')
            .map((x: any) => x.text)
            .join(''),
          action: ctx.actionFromTools,
        });
      if (i === MAX_PROVIDER_ROUNDS_PER_REPLY - 1) return stopBeforeToolLimit();
      msgs = [...msgs, { role: 'assistant', content: blocks }];
      const results = [];
      for (const c of calls) {
        const result = await executeTool(c.name, c.input, ctx);
        ctx.actionFromTools = actionFor(c.name, result);
        results.push({ type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(result) });
      }
      msgs = [...msgs, { role: 'user', content: results }];
    }
    throw new Error('Agent reached tool call limit');
  }
  if (process.env.OPENAI_API_KEY) {
    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: 30_000, maxRetries: 0 });
    let msgs: any[] = [{ role: 'system', content: prompt }, ...(await chatHistory(ctx, message))];
    for (let i = 0; i < MAX_PROVIDER_ROUNDS_PER_REPLY; i++) {
      const r = await client.chat.completions.create({
        model: process.env.LLM_MODEL || 'gpt-4o-mini',
        messages: msgs,
        max_tokens: 900,
        tools: defs.map((t) => ({
          type: 'function',
          function: { name: t.name, description: t.description, parameters: t.parameters },
        })) as any,
      });
      inputTokens += Number(r.usage?.prompt_tokens || 0);
      outputTokens += Number(r.usage?.completion_tokens || 0);
      usedModel = r.model || usedModel;
      ctx.providerCalls = (ctx.providerCalls || 0) + 1;
      const m = r.choices[0].message;
      const calls = (m.tool_calls || []) as any[];
      if (!calls.length) return finish({ content: m.content || '', action: ctx.actionFromTools });
      if (i === MAX_PROVIDER_ROUNDS_PER_REPLY - 1) return stopBeforeToolLimit();
      msgs.push(m as any);
      for (const call of calls) {
        const result = await executeTool(call.function.name, JSON.parse(call.function.arguments), ctx);
        ctx.actionFromTools = actionFor(call.function.name, result);
        msgs.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
      }
    }
    throw new Error('Agent reached tool call limit');
  }
  const geminiKey = process.env.GEMINI_API_KEY || process.env.GCP_API_KEY;
  if (geminiKey) {
    try {
      const { GoogleGenAI } = await import('@google/genai');
      const client = new GoogleGenAI({ apiKey: geminiKey, httpOptions: { timeout: 30_000 } });
      let contents: any[] = (await chatHistory(ctx, message)).map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));
      for (let i = 0; i < MAX_PROVIDER_ROUNDS_PER_REPLY; i++) {
        const r = await geminiGenerate(client, {
          contents,
          config: { systemInstruction: prompt, maxOutputTokens: 900, tools: [{ functionDeclarations: defs as any }] },
        });
        inputTokens += Number(r.usageMetadata?.promptTokenCount || 0);
        outputTokens += Number(r.usageMetadata?.candidatesTokenCount || 0);
        usedModel = r.modelVersion || usedModel;
        ctx.providerCalls = (ctx.providerCalls || 0) + 1;
        const calls = r.functionCalls || [];
        if (!calls.length) {
          aiHealth.last_ok = new Date().toISOString();
          return finish({ content: r.text || '', action: ctx.actionFromTools });
        }
        if (i === MAX_PROVIDER_ROUNDS_PER_REPLY - 1) return stopBeforeToolLimit();
        const parts = [];
        for (const call of calls) {
          const result = await executeTool(call.name || '', call.args || {}, ctx);
          ctx.actionFromTools = actionFor(call.name || '', result);
          parts.push({ functionResponse: { name: call.name, response: { result } } });
        }
        contents = [
          ...contents,
          { role: 'model', parts: r.candidates?.[0]?.content?.parts || [] },
          { role: 'user', parts },
        ];
      }
      throw new Error('Agent reached tool call limit');
    } catch (error) {
      console.error('Gemini provider unavailable, using fallback', error);
      if (ctx.property?.id && ctx.usageKey) {
        await recordAiUsage({
          propertyId: ctx.property.id, idempotencyKey: ctx.usageKey, provider: 'gemini',
          model: usedModel, inputTokens, outputTokens, conversationId: ctx.conversation_id || null,
          messageId: ctx.messageId || null, status: 'unknown',
          metadata: { provider_calls: ctx.providerCalls || 0, outcome: 'provider_response_uncertain' },
        }).catch((ledgerError) => console.error('AI usage uncertainty write failed', ledgerError));
      }
      aiHealth.last_error = {
        at: new Date().toISOString(),
        status: String(
          (error as any)?.status ??
            String((error as any)?.message || '').match(/"code":\s*(\d{3})/)?.[1] ??
            'other',
        ),
      };
      return mockAgent(message, ctx);
    }
  }
  return mockAgent(message, ctx);
}
// Gemini quá tải (503 "high demand") / hết lượt tạm thời (429) → chờ 1,5 giây hỏi lại, rồi hỏi mẫu dự phòng, sau cùng mới dùng câu soạn sẵn
// (câu soạn sẵn không hiểu ngữ cảnh: khách vừa gửi tên + SĐT đặt bàn lại bị hỏi "muốn đặt món nào").
// Tình trạng AI cho /version (không chứa khoá): có khoá không, lần lỗi gần nhất (mã lỗi), lần trả lời được gần nhất
export const aiHealth: { last_error: { at: string; status: string } | null; last_ok: string | null } = {
  last_error: null,
  last_ok: null,
};
export const aiProvider = () =>
  process.env.ANTHROPIC_API_KEY
    ? 'anthropic'
    : process.env.OPENAI_API_KEY
      ? 'openai'
      : process.env.GEMINI_API_KEY || process.env.GCP_API_KEY
        ? 'gemini'
        : 'none';
export const geminiBusy = (e: any) =>
  /\b(429|500|503)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|high demand/i.test(
    String(e?.status ?? '') + ' ' + String(e?.message ?? e),
  );
export async function geminiGenerate(
  client: any,
  req: any,
  wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms)),
) {
  const main = process.env.LLM_MODEL || 'gemini-3.5-flash-lite',
    backup = process.env.LLM_BACKUP_MODEL || 'gemini-3.1-flash-lite';
  const tries: [string, number][] = [
    [main, 0],
    [main, 1500],
    [backup, 500],
  ];
  let last: any;
  for (const [model, ms] of tries) {
    if (ms) await wait(ms);
    try {
      return await client.models.generateContent({ ...req, model });
    } catch (e) {
      last = e;
      if (!geminiBusy(e)) throw e;
      console.error('Gemini bận, thử lại', model, String((e as any)?.status ?? ''));
    }
  }
  throw last;
}
function actionFor(name: string, result: any) {
  if (result?.error || result?.need_confirmation) return { type: 'NONE' };
  if (name === 'get_menu') return { type: 'MENU', data: result };
  if (name === 'check_tables') return { type: 'TABLES', data: result };
  if (name === 'book_table') return { type: 'BOOKING', data: result };
  if (name === 'create_order' && !result?.staff_notified) return { type: 'ORDER', data: result };
  if (name === 'handoff_to_human' && !result?.noted) return { type: 'HANDOFF', data: result };
  return { type: 'NONE' };
}
