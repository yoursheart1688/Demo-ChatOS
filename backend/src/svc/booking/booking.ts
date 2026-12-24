// Booking-service: bàn của quán và đặt bàn. Sở hữu dữ liệu: svc_booking.dining_tables, svc_booking.table_bookings.
import { query, transaction } from '../../db.js';
import { broadcast } from '../../shared/events.js';
import { FnbError } from '../../shared/errors.js';
import { makeCode } from '../../shared/text.js';
import { getShop, vnTime, checkOpen } from '../shop/index.js';
import { pinConversation, staffNote } from '../inbox/index.js';

export const BOOKING_STATUSES = ['booked', 'seated', 'completed', 'cancelled', 'no_show'] as const;

// Bàn trống: đủ chỗ và không trùng giờ với đặt bàn khác (mỗi lượt giữ bàn 2 tiếng)
export async function checkTables(
  propertyId: string,
  date: string,
  time: string,
  partySize: number,
  area?: string,
) {
  const n = Number(partySize);
  if (!Number.isInteger(n) || n < 1 || n > 50) throw new FnbError('Số người phải từ 1 đến 50.');
  const s = await getShop(propertyId);
  const when = vnTime(date, time);
  checkOpen(s, when, 'Giờ đặt bàn');
  const rows = (
    await query<any>(
      `select t.id,t.code,t.area,t.seats from svc_booking.dining_tables t
   where t.property_id=$1 and t.is_active and t.seats>=$2 and ($4::text is null or t.area=$4)
   and not exists(select 1 from svc_booking.table_bookings b where b.table_id=t.id and b.status in ('booked','seated')
     and tstzrange(b.booked_at,b.booked_at+make_interval(mins=>b.duration_minutes)) && tstzrange($3::timestamptz,$3::timestamptz+interval '120 minutes'))
   order by t.seats,t.code`,
      [propertyId, n, when.toISOString(), area || null],
    )
  ).rows;
  return {
    date,
    time,
    party_size: n,
    available: rows.length > 0,
    areas: [...new Set(rows.map((r: any) => r.area))],
    tables: rows,
  };
}

export async function bookTable(propertyId: string, b: any) {
  if (!String(b.guest_name || '').trim() || !String(b.guest_phone || '').trim())
    throw new FnbError('Cần họ tên và số điện thoại để giữ bàn.');
  const partySize = Number(b.party_size);
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > 50)
    throw new FnbError('Số người phải từ 1 đến 50.');
  const shop = await getShop(propertyId);
  const when = vnTime(b.date, b.time);
  checkOpen(shop, when, 'Giờ đặt bàn');
  const area = b.area || null;

  // Serialize bookings for eligible table rows. A second statement checks availability
  // after locks are acquired, so concurrent API instances cannot both reserve one table.
  const { row: r, table } = await transaction(async (run) => {
    await run(
      `select id from svc_booking.dining_tables
       where property_id=$1 and is_active and seats >= $2 and ($3::text is null or area=$3)
       order by seats,code for update`,
      [propertyId, partySize, area],
    );
    const table = (
      await run<any>(
        `select t.id,t.code,t.area,t.seats from svc_booking.dining_tables t
         where t.property_id=$1 and t.is_active and t.seats >= $2 and ($4::text is null or t.area=$4)
           and not exists(
             select 1 from svc_booking.table_bookings b
              where b.table_id=t.id and b.status in ('booked','seated')
                and tstzrange(b.booked_at,b.booked_at+make_interval(mins=>b.duration_minutes))
                    && tstzrange($3::timestamptz,$3::timestamptz+interval '120 minutes')
           )
         order by t.seats,t.code limit 1`,
        [propertyId, partySize, when.toISOString(), area],
      )
    ).rows[0];
    if (!table)
      throw new FnbError('Khung giờ này đã hết bàn phù hợp, anh/chị chọn giờ khác giúp em ạ.', 409);
    const row = (
      await run<any>(
        `insert into svc_booking.table_bookings(property_id,conversation_id,code,guest_name,guest_phone,party_size,booked_at,table_id,area,notes,source)
         values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`,
        [
          propertyId,
          b.conversation_id || null,
          makeCode('BAN'),
          String(b.guest_name).trim(),
          String(b.guest_phone).trim(),
          partySize,
          when.toISOString(),
          table.id,
          table.area,
          b.notes || null,
          b.source || 'ai_chat',
        ],
      )
    ).rows[0];
    return { row, table };
  });
  await pinConversation(r.conversation_id, true); // có đặt bàn → ghim hội thoại lên đầu cho tới khi khách đến / huỷ
  const out = bookingPayload({ ...r, table_code: table.code });
  await broadcast('booking.updated', out, propertyId);
  return out;
}

export async function updateBooking(propertyId: string, id: string, b: any) {
  if (b.status !== undefined && !BOOKING_STATUSES.includes(b.status))
    throw new FnbError('Trạng thái đặt bàn không hợp lệ.');
  const before = (
    await query<any>('select status from svc_booking.table_bookings where id=$1 and property_id=$2', [
      id,
      propertyId,
    ])
  ).rows[0];
  const r = (
    await query<any>(
      `update svc_booking.table_bookings set status=coalesce($3,status),notes=case when $4::boolean then $5 else notes end where id=$1 and property_id=$2 returning *`,
      [id, propertyId, b.status || null, b.notes !== undefined, b.notes ?? null],
    )
  ).rows[0];
  if (!r) throw new FnbError('Không tìm thấy đặt bàn.', 404);
  // Khách đã đến / huỷ → bỏ ghim và ghi chú nội bộ (khách không thấy).
  if (before.status !== r.status && (r.status === 'seated' || r.status === 'cancelled'))
    await pinConversation(r.conversation_id, false);
  if (before.status !== r.status && r.status === 'seated')
    await staffNote(r.conversation_id, `✅ Khách đã đến — đặt bàn ${r.code}, ${r.party_size} người.`);
  if (before.status !== r.status && r.status === 'cancelled')
    await staffNote(r.conversation_id, `❌ Khách huỷ đặt bàn — ${r.code}, ${r.party_size} người.`);
  const t = r.table_id
    ? (await query<any>('select code from svc_booking.dining_tables where id=$1', [r.table_id])).rows[0]
    : null;
  const out = bookingPayload({ ...r, table_code: t?.code });
  await broadcast('booking.updated', out, propertyId);
  return out;
}

export async function latestBooking(conversationId: string) {
  const b = (
    await query<any>(
      'select b.*,t.code table_code from svc_booking.table_bookings b left join svc_booking.dining_tables t on t.id=b.table_id where b.conversation_id=$1 order by b.created_at desc limit 1',
      [conversationId],
    )
  ).rows[0];
  return b ? bookingPayload(b) : null;
}
export function bookingPayload(b: any) {
  return {
    id: b.id,
    conversation_id: b.conversation_id,
    code: b.code,
    guest_name: b.guest_name,
    guest_phone: b.guest_phone,
    party_size: b.party_size,
    booked_at: b.booked_at,
    table_code: b.table_code ?? null,
    area: b.area,
    status: b.status,
    notes: b.notes,
    created_at: b.created_at,
  };
}

export async function bookingsForConversation(conversationId: string, limit = 3) {
  return (
    await query<any>(
      'select b.*,t.code table_code from svc_booking.table_bookings b left join svc_booking.dining_tables t on t.id=b.table_id where b.conversation_id=$1 order by b.created_at desc limit $2',
      [conversationId, limit],
    )
  ).rows.map(bookingPayload);
}
// Bàn đang giữ của hội thoại đúng thời điểm này (để không giữ trùng)
export async function bookingAt(conversationId: string, at: string) {
  const r = (
    await query<any>(
      "select b.*,t.code table_code from svc_booking.table_bookings b left join svc_booking.dining_tables t on t.id=b.table_id where b.conversation_id=$1 and b.status='booked' and b.booked_at=$2::timestamptz limit 1",
      [conversationId, at],
    )
  ).rows[0];
  return r ? bookingPayload(r) : null;
}
// Bản chạy thử: xoá đặt bàn lên từ chat khi làm lại demo
export async function deleteChatBookings(propertyId: string) {
  await query('delete from svc_booking.table_bookings where property_id=$1 and conversation_id is not null', [
    propertyId,
  ]);
}
// Danh sách chat: đặt bàn mới nhất của mỗi hội thoại
export async function bookingBadges(conversationIds: string[]) {
  const m = new Map<string, any>();
  if (!conversationIds.length) return m;
  for (const b of (
    await query<any>(
      'select distinct on (conversation_id) conversation_id,code,status,booked_at,party_size from svc_booking.table_bookings where conversation_id=any($1::uuid[]) order by conversation_id,created_at desc',
      [conversationIds],
    )
  ).rows)
    m.set(b.conversation_id, b);
  return m;
}
