// Customer-service: hồ sơ khách của từng cuộc chat (họ tên, SĐT, quốc gia, địa chỉ, ghi chú), đọc SĐT trong tin nhắn,
// đoán ngôn ngữ của khách, ảnh giấy tờ. Ai điền ô nào được ghi trong filled_by (ai / staff).
import { randomUUID, createHash } from 'node:crypto';
import { query } from '../../db.js';
import { removeStored, saveFile } from '../../shared/file-store.js';
import { broadcast } from '../../shared/events.js';
import { recentGuestTexts } from '../inbox/index.js';

export function normalizePhone(raw: string) {
  let d = raw.replace(/[^\d+]/g, '');
  if (d.startsWith('00')) d = '+' + d.slice(2);
  if (d.startsWith('+')) return '+' + d.slice(1).replace(/\D/g, '');
  d = d.replace(/\D/g, '');
  if (d.startsWith('0')) d = '84' + d.slice(1);
  else if (!d.startsWith('84') && d.length >= 9) d = '84' + d;
  return '+' + d;
}
// Phone numbers only: skips dates such as 2026-12-20 / 20/12/2026 and plain counts; needs 9–13 digits
// starting with +, 0 or 84 (Vietnamese and international formats).
export function findPhone(text: string) {
  for (const m of String(text || '').matchAll(/\+?\d[\d\s().-]{7,}\d/g)) {
    const raw = m[0].trim();
    if (/\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}/.test(raw)) continue;
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 9 || digits.length > 13) continue;
    if (!(raw.startsWith('+') || digits.startsWith('0') || digits.startsWith('84'))) continue;
    return normalizePhone(raw);
  }
  return null;
}
export function extractProfile(text: string) {
  const out: any = {};
  let m = text.match(
    /(?:tên\s+(?:mình|tôi|em)\s+là|mình\s+là|tôi\s+là|em\s+là|my name is|i['’]m)\s+([\p{L}][\p{L}\s.'-]{1,60})/iu,
  );
  if (m) out.full_name = m[1].trim().replace(/[,.!?]+$/, '');
  const phone = findPhone(text);
  if (phone) out.phone = phone;
  const low = text.toLowerCase();
  const countries: [RegExp, string][] = [
    [/(việt nam|vietnamese|vietnam)/, 'VN'],
    [/(nhật|japan|japanese)/, 'JP'],
    [/(hàn|korea|korean)/, 'KR'],
    [/(mỹ|usa|american|united states)/, 'US'],
    [/(pháp|france|french)/, 'FR'],
  ];
  for (const [r, c] of countries)
    if (r.test(low)) {
      out.country = c;
      break;
    }
  if (/căn cước|cccd/.test(low)) out.id_type = 'cccd';
  else if (/hộ chiếu|passport/.test(low)) out.id_type = 'passport';
  return out;
}
export async function getProfile(id: string) {
  const r = await query<any>('select * from svc_customer.guest_profiles where conversation_id=$1', [id]);
  return r.rows[0] || null;
}
export async function ensureProfile(id: string, propertyId: string) {
  await query(
    'insert into svc_customer.guest_profiles(conversation_id,property_id) values($1,$2) on conflict do nothing',
    [id, propertyId],
  );
  return getProfile(id);
}
export async function mergeProfile(
  id: string,
  propertyId: string,
  fields: any,
  source: 'ai' | 'staff' = 'ai',
) {
  await ensureProfile(id, propertyId);
  const old = await getProfile(id);
  const next: any = {};
  const filled = { ...(old?.filled_by || {}) };
  if (fields.adults !== undefined && fields.adults !== null && fields.adults !== '') {
    const a = Number(fields.adults);
    if (!Number.isInteger(a) || a < 1 || a > 20)
      throw Object.assign(new Error('Số người ở phải từ 1 đến 20'), { statusCode: 400 });
    fields = { ...fields, adults: a };
  }
  for (const k of [
    'full_name',
    'phone',
    'country',
    'address',
    'id_type',
    'check_in_date',
    'check_out_date',
    'room_type_id',
    'adults',
  ])
    if (fields[k] && !(source === 'ai' && filled[k] === 'staff')) {
      next[k] =
        k === 'phone'
          ? normalizePhone(String(fields[k]))
          : k === 'country'
            ? String(fields[k]).toUpperCase()
            : fields[k];
      filled[k] = source;
    }
  // Ghi chú & lưu ý: chỉ nhân viên ghi; được phép xoá trống
  if (source === 'staff' && fields.notes != null) {
    const n = String(fields.notes).slice(0, 2000);
    if (n !== (old?.notes ?? '')) next.notes = n;
  }
  // nhân viên tự sửa panel = đã tích hợp: từ đó panel luôn hiện lại dữ liệu đã lưu
  if (source === 'staff' && !old?.integrated_at)
    await query('update svc_customer.guest_profiles set integrated_at=now() where conversation_id=$1', [id]);
  // So ngày dạng YYYY-MM-DD (giá trị đọc từ DB có thể là Date; String(Date) = "Tue Dec 15…" sẽ so sai).
  const ci = isoDate(next.check_in_date ?? old?.check_in_date),
    co = isoDate(next.check_out_date ?? old?.check_out_date);
  if (ci && co && co <= ci)
    throw Object.assign(new Error('Ngày trả phòng phải sau ngày nhận phòng'), { statusCode: 400 });
  if ((next.country || old?.country) && !(next.id_type || old?.id_type))
    next.id_type = (next.country || old.country) === 'VN' ? 'cccd' : 'passport';
  for (const k of Object.keys(next))
    await query(
      `update svc_customer.guest_profiles set ${k}=$1,filled_by=$2::jsonb,updated_at=now() where conversation_id=$3`,
      [next[k], JSON.stringify(filled), id],
    );
  const row = await getProfile(id);
  await broadcast('profile.updated', profilePayload(row), propertyId);
  return row;
}
export function missingProfile(p: any) {
  if (!p) return ['full_name', 'phone', 'country', 'id_type', 'id_photos'];
  const m = ['full_name', 'phone', 'country', 'id_type'].filter((k) => !p[k]);
  if (!m.length && (!p.id_front_file_id || (p.id_type === 'cccd' && !p.id_back_file_id))) m.push('id_photos');
  return m;
}
// Consent is enforced where photos come from the guest's chat (pipeline stores them only after id_consent_at);
// photos uploaded by staff count as provided in person, so completeness only checks that the photos exist.
export function profilePayload(p: any) {
  return {
    conversation_id: p?.conversation_id,
    full_name: p?.full_name ?? null,
    phone: p?.phone ?? null,
    country: p?.country?.trim?.() ?? p?.country ?? null,
    id_type: p?.id_type ?? null,
    id_front: p?.id_front_file_id ? { file_id: p.id_front_file_id } : null,
    id_back: p?.id_back_file_id ? { file_id: p.id_back_file_id } : null,
    filled_by: p?.filled_by || {},
    missing: missingProfile(p),
    id_consent_at: p?.id_consent_at ?? null,
    updated_at: p?.updated_at ?? null,
    check_in_date: isoDate(p?.check_in_date),
    check_out_date: isoDate(p?.check_out_date),
    room_type_id: p?.room_type_id ?? null,
    adults: p?.adults ?? null,
    notes: p?.notes ?? '',
    address: p?.address ?? null,
    integrated_at: p?.integrated_at ?? null,
  };
}
// Nhân viên bấm "✦ Tích hợp": ghi mốc lần đầu (giữ nguyên nếu đã có)
export async function markIntegrated(id: string, propertyId: string) {
  await ensureProfile(id, propertyId);
  await query(
    'update svc_customer.guest_profiles set integrated_at=coalesce(integrated_at,now()) where conversation_id=$1',
    [id],
  );
}
// dates as YYYY-MM-DD in local (Vietnam) calendar terms; PGlite/pg may return Date objects or strings
function isoDate(v: any) {
  if (!v) return null;
  if (typeof v === 'string') return v.slice(0, 10);
  const d = new Date(v);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
export async function storeImage({
  propertyId,
  conversationId,
  kind,
  mime,
  data,
  requireConsent = false,
}: any) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(String(mime).split(';')[0]))
    throw Object.assign(new Error('Unsupported image type'), { statusCode: 415 });
  if (!data.length || data.length > 8 * 1024 * 1024)
    throw Object.assign(new Error('Image must be up to 8 MB'), { statusCode: 413 });
  if (requireConsent) {
    const p = await getProfile(conversationId);
    if (!p?.id_consent_at) throw Object.assign(new Error('Consent required'), { statusCode: 403 });
  }
  const id = randomUUID(),
    { storage, bytes } = await saveFile('private/' + propertyId, id, data);
  await query(
    'insert into svc_customer.private_files(id,property_id,conversation_id,kind,mime,bytes,storage_path,sha256,data) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [
      id,
      propertyId,
      conversationId,
      kind,
      mime,
      data.length,
      storage,
      createHash('sha256').update(data).digest('hex'),
      bytes,
    ],
  );
  await ensureProfile(conversationId, propertyId);
  const col = kind === 'id_front' ? 'id_front_file_id' : 'id_back_file_id';
  await query(`update svc_customer.guest_profiles set ${col}=$1,updated_at=now() where conversation_id=$2`, [
    id,
    conversationId,
  ]);
  const fresh = await getProfile(conversationId);
  await broadcast('profile.updated', profilePayload(fresh), propertyId);
  return id;
}
export async function purgePrivateFiles() {
  const due = await query<any>(
    'delete from svc_customer.private_files where delete_after<=now() returning id,storage_path',
  );
  for (const f of due.rows) {
    await removeStored(f.storage_path);
    await query(
      'update svc_customer.guest_profiles set id_front_file_id=nullif(id_front_file_id,$1),id_back_file_id=nullif(id_back_file_id,$1) where id_front_file_id=$1 or id_back_file_id=$1',
      [f.id],
    );
  }
}
export function isClearlyEnglish(text: string) {
  if (/[à-ỹđ]/i.test(text)) return false;
  const words =
    String(text || '')
      .toLowerCase()
      .match(
        /\b(?:please|hello|hi|looking|booking|book|room|check|stay|nationality|passport|thanks|thank|could|would|available|reservation|deposit|guest|need|want|your|you|with|from|about|have|the|table|tomorrow|tonight|what|how|much|where|food)\b/g,
      ) || [];
  return new Set(words).size >= 2;
}
export type GuestLanguage = 'vi' | 'en' | 'ko' | 'zh' | 'ja';
export function detectGuestLanguage(text: string): GuestLanguage {
  const s = String(text || '');
  if (/[\u3040-\u30ff]/.test(s)) return 'ja';
  if (/[\uac00-\ud7af]/.test(s)) return 'ko';
  if (/[\u3400-\u9fff]/.test(s)) return 'zh';
  return isClearlyEnglish(s) ? 'en' : 'vi';
}
export async function guestLanguage(conversationId: string): Promise<GuestLanguage> {
  const transcript = (await recentGuestTexts(conversationId, 8)).join(' ');
  return detectGuestLanguage(transcript);
}

// SĐT do AI điền sai (bản cũ đọc nhầm ngày thành số) → kiểm tra lại; SĐT nhân viên nhập không bao giờ bị đụng. Trả số hồ sơ đã sửa.
export async function fixAiPhones() {
  let phonesCleared = 0;
  const profiles = await query<any>(
    "select conversation_id, phone, filled_by from svc_customer.guest_profiles where phone is not null and coalesce(filled_by->>'phone','ai')='ai'",
  );
  for (const p of profiles.rows) {
    const ok = findPhone(String(p.phone));
    if (ok === p.phone) continue;
    const filled = { ...(p.filled_by || {}) };
    delete filled.phone;
    await query(
      'update svc_customer.guest_profiles set phone=$1, filled_by=$2::jsonb, updated_at=now() where conversation_id=$3',
      [ok, JSON.stringify(filled), p.conversation_id],
    );
    phonesCleared += 1;
  }

  return phonesCleared;
}
// Danh sách chat: tên / SĐT / quốc gia / có ghi chú của mỗi hội thoại
export async function profileBadges(conversationIds: string[]) {
  const m = new Map<string, any>();
  if (!conversationIds.length) return m;
  for (const p of (
    await query<any>(
      "select conversation_id,full_name,phone,country,(coalesce(notes,'')<>'') has_notes from svc_customer.guest_profiles where conversation_id=any($1::uuid[])",
      [conversationIds],
    )
  ).rows)
    m.set(p.conversation_id, p);
  return m;
}
// Tìm chat theo tên / SĐT khách đã lưu
export async function conversationIdsMatching(propertyId: string, q: string): Promise<string[]> {
  const like = '%' + q.replace(/[%_]/g, '\\$&') + '%';
  return (
    await query<any>(
      "select conversation_id from svc_customer.guest_profiles where property_id=$1 and (coalesce(full_name,'') ilike $2 or coalesce(phone,'') ilike $2)",
      [propertyId, like],
    )
  ).rows.map((r: any) => r.conversation_id);
}
