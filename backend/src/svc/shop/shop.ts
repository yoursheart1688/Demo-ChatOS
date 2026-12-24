// Shop-service: thông tin quán (giờ mở cửa, tiền ship mặc định, tài khoản ngân hàng) và thực đơn.
// Sở hữu dữ liệu: svc_shop.properties, svc_shop.menu_items. Giá luôn lấy từ thực đơn ở server.
import { query } from '../../db.js';
import { isIsoDate } from '../../shared/security.js';
import { FnbError } from '../../shared/errors.js';
import { plain } from '../../shared/text.js';
const TZ = '+07:00';

export async function getShop(propertyId: string) {
  const r = (
    await query<any>(
      "select id,name,address,to_char(open_time,'HH24:MI') open_time,to_char(close_time,'HH24:MI') close_time,delivery_fee,bank_bin,bank_account,bank_account_name,bank_name from svc_shop.properties where id=$1",
      [propertyId],
    )
  ).rows[0];
  if (!r) throw new FnbError('Không tìm thấy cửa hàng.', 404);
  return r;
}

export async function getMenu(propertyId: string) {
  return (
    await query<any>(
      'select id,category,name,description,price from svc_shop.menu_items where property_id=$1 and is_active order by category,sort,name',
      [propertyId],
    )
  ).rows.map((m: any) => ({ ...m, price: Number(m.price) }));
}

// Món: ưu tiên menu_item_id, nếu không có thì khớp tên (không dấu); giá lấy từ thực đơn
export async function priceItems(propertyId: string, items: any[]) {
  if (!Array.isArray(items) || !items.length) throw new FnbError('Đơn cần ít nhất một món.');
  const menu = await getMenu(propertyId);
  const out: any[] = [];
  for (const it of items) {
    const qty = Number(it?.qty ?? it?.quantity ?? 1);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99)
      throw new FnbError('Số lượng mỗi món phải từ 1 đến 99.');
    const want = plain(it?.name || '');
    const m =
      menu.find((x: any) => x.id === it?.menu_item_id) ||
      menu.find((x: any) => plain(x.name) === want) ||
      (want.length >= 3
        ? menu.find((x: any) => plain(x.name).includes(want) || want.includes(plain(x.name)))
        : undefined);
    if (!m) throw new FnbError(`Không có món "${it?.name || it?.menu_item_id}" trong thực đơn.`);
    out.push({
      menu_item_id: m.id,
      name: m.name,
      price: m.price,
      qty,
      note: it?.note ? String(it.note).slice(0, 200) : undefined,
    });
  }
  return out;
}

// "2026-12-20" + "19:00" → thời điểm theo giờ Việt Nam
export function vnTime(date: string, time: string) {
  if (!isIsoDate(date) || !/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(time)))
    throw new FnbError('Ngày hoặc giờ không hợp lệ (cần YYYY-MM-DD và HH:MM).');
  const t = String(time).padStart(5, '0');
  const d = new Date(`${date}T${t}:00${TZ}`);
  if (!Number.isFinite(d.getTime())) throw new FnbError('Ngày hoặc giờ không hợp lệ.');
  return d;
}
const hhmm = (d: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
export function checkOpen(s: any, when: Date, label: string) {
  if (when.getTime() < Date.now() - 60_000) throw new FnbError(`${label} không thể ở trong quá khứ.`);
  const t = hhmm(when);
  if (t < s.open_time || t > s.close_time)
    throw new FnbError(
      `Quán mở cửa ${s.open_time}–${s.close_time}; ${label.toLowerCase()} ${t} nằm ngoài giờ mở cửa.`,
    );
}

// Toàn bộ thông tin quán (AI dùng làm ngữ cảnh)
export async function getProperty(propertyId: string) {
  return (await query<any>('select * from svc_shop.properties where id=$1', [propertyId])).rows[0] || null;
}
export async function getPropertyBySlug(slug: string) {
  return (
    (
      await query<any>(
        'select id,name,slug,address,timezone,currency,check_in_time,check_out_time,hold_minutes,max_discount_pct,public_api_key,allowed_origins from svc_shop.properties where slug=$1',
        [slug],
      )
    ).rows[0] || null
  );
}
