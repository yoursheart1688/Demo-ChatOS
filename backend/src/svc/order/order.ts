// Order-service: đơn món (mang về / giao hàng / tại quán) và trạng thái thanh toán của đơn.
// Sở hữu dữ liệu: svc_order.orders. Món và giá hỏi shop-service; tiền ship do code server đưa vào.
import { query } from '../../db.js';
import { broadcast } from '../../shared/events.js';
import { FnbError } from '../../shared/errors.js';
import { makeCode, plain } from '../../shared/text.js';
import { getShop, priceItems, vnTime, checkOpen } from '../shop/index.js';

export const FULFILLMENTS = ['takeaway', 'delivery', 'dine_in'] as const;
export const ORDER_STATUSES = [
  'confirmed',
  'preparing',
  'ready',
  'delivering',
  'completed',
  'cancelled',
] as const;

// "Tích hợp": đọc lời khách → món có trong thực đơn + số lượng + hình thức nhận. Chỉ để điền sẵn giỏ, không tạo đơn.
const QTY_WORDS: Record<string, number> = {
  mot: 1,
  hai: 2,
  ba: 3,
  bon: 4,
  tu: 4,
  nam: 5,
  sau: 6,
  bay: 7,
  tam: 8,
  chin: 9,
  muoi: 10,
};
export type OrderDraft = { items: { menu_item_id: string; name: string; price: number; qty: number }[] };
export function orderDraftFromText(
  guestText: string,
  menu: { id: string; name: string; price: number }[],
): OrderDraft {
  let text = ' ' + plain(guestText) + ' ';
  const items: OrderDraft['items'] = [];
  for (const m of [...menu].sort((a, b) => b.name.length - a.name.length)) {
    // tên dài trước: "phở bò tái" không bị "phở bò" nuốt
    const name = plain(m.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(
      `(?:^|[^a-z0-9])(?:(\\d{1,2}|${Object.keys(QTY_WORDS).join('|')})\\s+)?(?:(?:phan|to|ly|coc|dia|suat|chai|lon|bat|hop|mieng)\\s+)?${name}(?![a-z0-9])`,
      'g',
    );
    let qty = 0;
    for (const hit of text.matchAll(re)) {
      const q = hit[1];
      qty = q ? Number(q) || QTY_WORDS[q] || 1 : 1;
    } // lần nhắc cuối là ý cuối của khách
    if (!qty) continue;
    text = text.replace(re, ' ');
    items.push({ menu_item_id: m.id, name: m.name, price: Number(m.price), qty: Math.min(99, qty) });
  }
  return { items };
}
// Khách muốn nhận món thế nào (lấy lời nói sau cùng): giao tận nơi / mang về / ăn tại quán; chưa nói → null
export function wantedFulfillment(guestText: string): (typeof FULFILLMENTS)[number] | null {
  const text = ' ' + plain(guestText) + ' ',
    last = (re: RegExp) => {
      let i = -1;
      for (const h of text.matchAll(re)) i = h.index ?? i;
      return i;
    };
  const ways: [(typeof FULFILLMENTS)[number], number][] = [
    ['delivery', last(/giao (hang|tan noi|ve|den|toi|qua)|ship(per)?\b|tan noi|deliver/g)],
    ['takeaway', last(/mang ve|lay ve|tu (den|qua) lay|ghe lay|take ?away|pick ?up/g)],
    ['dine_in', last(/an (tai|o) quan|an tai cho|dine in/g)],
  ];
  const best = ways.filter((w) => w[1] >= 0).sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : null;
}

// trusted: tiền ship + km do CODE server đưa vào (nhân viên chọn trên bản đồ, hoặc server tự tính cho đơn AI) — không lấy từ nội dung AI gửi
export async function createOrder(
  propertyId: string,
  b: any,
  trusted: { delivery_fee?: number | null; delivery_km?: number | null } = {},
) {
  const s = await getShop(propertyId);
  const fulfillment = FULFILLMENTS.includes(b.fulfillment) ? b.fulfillment : 'takeaway';
  if (!String(b.guest_name || '').trim() || !String(b.guest_phone || '').trim())
    throw new FnbError('Cần họ tên và số điện thoại để lên đơn.');
  if (fulfillment === 'delivery' && !String(b.address || '').trim())
    throw new FnbError('Đơn giao hàng cần địa chỉ nhận hàng.');
  const items = await priceItems(propertyId, b.items);
  let wanted: Date | null = null;
  if (b.date && b.time) {
    wanted = vnTime(b.date, b.time);
    checkOpen(s, wanted, fulfillment === 'delivery' ? 'Giờ giao' : 'Giờ lấy món');
  }
  // Tiền ship: có số km đã tính (bản đồ) → dùng phí theo km; chưa tính được → phí mặc định của quán
  const staffFee =
    trusted.delivery_fee !== undefined && trusted.delivery_fee !== null ? Number(trusted.delivery_fee) : null;
  if (staffFee !== null && !(Number.isInteger(staffFee) && staffFee >= 0 && staffFee <= 1000000))
    throw new FnbError('Tiền ship phải từ 0 đến 1.000.000 ₫.');
  const km =
    trusted.delivery_km != null && Number(trusted.delivery_km) >= 0 && Number(trusted.delivery_km) <= 1000
      ? Number(trusted.delivery_km)
      : null;
  const subtotal = items.reduce((a, x) => a + x.price * x.qty, 0),
    fee = fulfillment === 'delivery' ? (staffFee ?? Number(s.delivery_fee)) : 0;
  const r = (
    await query<any>(
      `insert into svc_order.orders(property_id,conversation_id,code,fulfillment,items,subtotal,delivery_fee,total,guest_name,guest_phone,address,wanted_at,notes,source,delivery_km)
   values($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning *`,
      [
        propertyId,
        b.conversation_id || null,
        makeCode('DON'),
        fulfillment,
        JSON.stringify(items),
        subtotal,
        fee,
        subtotal,
        String(b.guest_name).trim(),
        String(b.guest_phone).trim(),
        fulfillment === 'delivery' ? String(b.address).trim() : b.address || null,
        wanted ? wanted.toISOString() : null,
        b.notes || null,
        b.source || 'ai_chat',
        fulfillment === 'delivery' ? km : null,
      ],
    )
  ).rows[0];
  const out = orderPayload(r);
  await broadcast('order.updated', out, propertyId);
  return out;
}

// Nhân viên cập nhật đơn trong panel: trạng thái, hình thức, địa chỉ, shipper, tiền ship, món
export async function updateOrder(propertyId: string, id: string, b: any) {
  const old = (
    await query<any>('select * from svc_order.orders where id=$1 and property_id=$2', [id, propertyId])
  ).rows[0];
  if (!old) throw new FnbError('Không tìm thấy đơn.', 404);
  const s = await getShop(propertyId);
  const next: any = {};
  if (b.status !== undefined) {
    if (!ORDER_STATUSES.includes(b.status)) throw new FnbError('Trạng thái đơn không hợp lệ.');
    next.status = b.status;
  }
  if (b.fulfillment !== undefined) {
    if (!FULFILLMENTS.includes(b.fulfillment)) throw new FnbError('Hình thức không hợp lệ.');
    next.fulfillment = b.fulfillment;
  }
  for (const k of ['address', 'shipper_name', 'shipper_phone', 'notes'])
    if (b[k] !== undefined)
      next[k] =
        String(b[k] ?? '')
          .trim()
          .slice(0, 500) || null;
  const items = b.items !== undefined ? await priceItems(propertyId, b.items) : old.items;
  const fulfillment = next.fulfillment || old.fulfillment;
  if (fulfillment === 'delivery' && !(next.address !== undefined ? next.address : old.address))
    throw new FnbError('Đơn giao hàng cần địa chỉ nhận hàng.');
  if (
    next.status === 'delivering' &&
    fulfillment === 'delivery' &&
    !(next.shipper_name !== undefined ? next.shipper_name : old.shipper_name)
  )
    throw new FnbError('Chọn shipper trước khi chuyển sang "Đang giao".');
  const subtotal = items.reduce((a: number, x: any) => a + Number(x.price) * Number(x.qty), 0),
    fee =
      fulfillment === 'delivery'
        ? Number(
            b.delivery_fee !== undefined
              ? b.delivery_fee
              : old.fulfillment === 'delivery'
                ? old.delivery_fee
                : s.delivery_fee,
          )
        : 0;
  if (
    b.delivery_fee !== undefined &&
    !(
      Number.isInteger(Number(b.delivery_fee)) &&
      Number(b.delivery_fee) >= 0 &&
      Number(b.delivery_fee) <= 1000000
    )
  )
    throw new FnbError('Tiền ship phải từ 0 đến 1.000.000 ₫.');
  // total = tiền món (bill QR); tiền ship trả riêng cho shipper nên đổi được cả khi đơn đã thanh toán
  if (old.payment_status === 'paid' && subtotal !== Number(old.subtotal))
    throw new FnbError('Đơn đã thanh toán, không đổi được tổng tiền.', 409);
  // số km (chọn trên bản đồ); đổi địa chỉ mà không kèm km → xoá km cũ cho khỏi sai
  const km = b.delivery_km === undefined || b.delivery_km === null ? null : Number(b.delivery_km);
  if (km !== null && !(km >= 0 && km <= 1000)) throw new FnbError('Quãng đường không hợp lệ.');
  const r = (
    await query<any>(
      `update svc_order.orders set status=coalesce($3,status),fulfillment=$4,address=case when $5::boolean then $6 else address end,
   shipper_name=case when $7::boolean then $8 else shipper_name end,shipper_phone=case when $9::boolean then $10 else shipper_phone end,
   notes=case when $11::boolean then $12 else notes end,items=$13::jsonb,subtotal=$14,delivery_fee=$15,total=$16,
   delivery_km=case when $17::boolean then $18::numeric else delivery_km end,updated_at=now()
   where id=$1 and property_id=$2 returning *`,
      [
        id,
        propertyId,
        next.status || null,
        fulfillment,
        'address' in next,
        next.address ?? null,
        'shipper_name' in next,
        next.shipper_name ?? null,
        'shipper_phone' in next,
        next.shipper_phone ?? null,
        'notes' in next,
        next.notes ?? null,
        JSON.stringify(items),
        subtotal,
        fee,
        old.payment_status === 'paid' ? Number(old.total) : subtotal,
        b.delivery_km !== undefined || 'address' in next,
        km,
      ],
    )
  ).rows[0];
  const out = orderPayload(r);
  await broadcast('order.updated', out, propertyId);
  return out;
}
export async function markOrderPaid(propertyId: string, id: string) {
  const transitioned = (
    await query<any>(
      `update svc_order.orders
          set payment_status='paid',paid_at=now(),updated_at=now()
        where id=$1 and property_id=$2 and payment_status <> 'paid'
        returning *`,
      [id, propertyId],
    )
  ).rows[0];
  if (transitioned) {
    const order = orderPayload(transitioned);
    await broadcast('order.updated', order, propertyId);
    return { order, newlyPaid: true };
  }
  const existing = await getOrder(propertyId, id);
  if (!existing) throw new FnbError('Không tìm thấy đơn.', 404);
  return { order: existing, newlyPaid: false };
}

export async function markOrder(propertyId: string, id: string, field: 'qr_sent' | 'paid') {
  if (field === 'paid') return (await markOrderPaid(propertyId, id)).order;
  const r = (
    await query<any>(
      "update svc_order.orders set payment_status=case when payment_status='paid' then 'paid' else 'qr_sent' end,qr_sent_at=now(),updated_at=now() where id=$1 and property_id=$2 returning *",
      [id, propertyId],
    )
  ).rows[0];
  if (!r) throw new FnbError('Không tìm thấy đơn.', 404);
  const out = orderPayload(r);
  await broadcast('order.updated', out, propertyId);
  return out;
}

export async function getOrder(propertyId: string, id: string) {
  const o = (
    await query<any>('select * from svc_order.orders where id=$1 and property_id=$2', [id, propertyId])
  ).rows[0];
  return o ? orderPayload(o) : null;
}
export async function latestOrder(conversationId: string) {
  const o = (
    await query<any>(
      'select * from svc_order.orders where conversation_id=$1 order by created_at desc limit 1',
      [conversationId],
    )
  ).rows[0];
  return o ? orderPayload(o) : null;
}

export function orderPayload(o: any) {
  return {
    id: o.id,
    conversation_id: o.conversation_id,
    code: o.code,
    fulfillment: o.fulfillment,
    status: o.status,
    items: o.items || [],
    subtotal: Number(o.subtotal),
    delivery_fee: Number(o.delivery_fee),
    total: Number(o.total),
    guest_name: o.guest_name,
    guest_phone: o.guest_phone,
    address: o.address,
    delivery_km: o.delivery_km == null ? null : Number(o.delivery_km),
    wanted_at: o.wanted_at,
    shipper_name: o.shipper_name,
    shipper_phone: o.shipper_phone,
    payment_status: o.payment_status,
    qr_sent_at: o.qr_sent_at,
    paid_at: o.paid_at,
    notes: o.notes,
    created_at: o.created_at,
    updated_at: o.updated_at,
  };
}

// Đơn gần đây của 1 hội thoại (mới nhất trước); minutes: chỉ lấy đơn chưa huỷ tạo trong N phút qua
export async function ordersForConversation(
  conversationId: string,
  o: { limit?: number; minutes?: number } = {},
) {
  return (
    await query<any>(
      `select * from svc_order.orders where conversation_id=$1 and ($2::int is null or (status<>'cancelled' and created_at>now()-make_interval(mins=>$2::int))) order by created_at desc limit $3`,
      [conversationId, o.minutes ?? null, o.limit ?? 50],
    )
  ).rows.map(orderPayload);
}
export async function qrSentFor(conversationId: string) {
  return !!(
    await query<any>(
      'select 1 from svc_order.orders where conversation_id=$1 and qr_sent_at is not null limit 1',
      [conversationId],
    )
  ).rows[0];
}
export async function lastOrderAt(conversationId: string): Promise<string | null> {
  return (
    (
      await query<any>(
        "select max(created_at) t from svc_order.orders where conversation_id=$1 and status<>'cancelled'",
        [conversationId],
      )
    ).rows[0]?.t ?? null
  );
}
// Bản chạy thử: xoá đơn lên từ chat khi làm lại demo
export async function deleteChatOrders(propertyId: string) {
  await query('delete from svc_order.orders where property_id=$1 and conversation_id is not null', [
    propertyId,
  ]);
}
// Danh sách chat: đơn mới nhất của mỗi hội thoại + đã gửi QR chưa
export async function orderBadges(conversationIds: string[]) {
  const m = new Map<string, any>();
  if (!conversationIds.length) return m;
  for (const o of (
    await query<any>(
      'select distinct on (conversation_id) conversation_id,code,status,total,fulfillment,payment_status from svc_order.orders where conversation_id=any($1::uuid[]) order by conversation_id,created_at desc',
      [conversationIds],
    )
  ).rows)
    m.set(o.conversation_id, { ...o, total: Number(o.total) });
  for (const r of (
    await query<any>(
      'select distinct conversation_id from svc_order.orders where conversation_id=any($1::uuid[]) and qr_sent_at is not null',
      [conversationIds],
    )
  ).rows)
    m.set(r.conversation_id, { ...m.get(r.conversation_id), qr_sent: true });
  return m;
}
