// Inbox-service: tệp đính kèm trong chat (ảnh, PDF, Word, Excel, tin thoại): lưu và tìm theo tên.
import { randomBytes } from 'node:crypto';
import { query } from '../../db.js';
import { removeStored, saveFile } from '../../shared/file-store.js';

export const MEDIA_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  // tin nhắn thoại ghi âm từ trình duyệt (Chrome/Edge: webm, Firefox: ogg, Safari: mp4)
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
]);
export async function storeMedia(
  propertyId: string,
  conversationId: string,
  data: Buffer,
  mime: string,
  filename: string,
) {
  const token = randomBytes(32).toString('base64url'),
    { storage, bytes } = await saveFile('media', token, data);
  const ttlDaysRaw = Number(process.env.MEDIA_URL_TTL_DAYS || 365);
  const ttlDays = Number.isFinite(ttlDaysRaw) ? Math.max(1, Math.min(3650, Math.floor(ttlDaysRaw))) : 365;
  try {
    await query(
      `insert into svc_inbox.media_files(token,property_id,conversation_id,storage_path,mime,original_filename,byte_size,data,expires_at)
       values($1,$2,$3,$4,$5,$6,$7,$8,now()+($9::text||' days')::interval)`,
      [token, propertyId, conversationId, storage, mime, filename, data.length, bytes, ttlDays],
    );
  } catch (error) {
    await removeStored(storage);
    throw error;
  }
  return { token, path: storage, url: `/media/${token}`, name: filename, mime, size: data.length };
}
export async function findMedia(token: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return (await query<any>("select * from svc_inbox.media_files where token=$1 and revoked_at is null and expires_at>now()", [token])).rows[0] || null;
}


export async function revokeMedia(token: string, propertyId: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const result = await query(
    `update svc_inbox.media_files set revoked_at=coalesce(revoked_at,now())
      where token=$1 and property_id=$2 and revoked_at is null returning token`, [token, propertyId],
  );
  return result.rowCount > 0;
}

export async function purgeExpiredMedia(limit = 200) {
  const rows = await query<any>(
    `select token,storage_path from svc_inbox.media_files
      where (expires_at is not null and expires_at<now()) or (revoked_at is not null and revoked_at<now()-interval '30 days')
      order by coalesce(expires_at,revoked_at) limit $1`, [Math.max(1,Math.min(1000,limit))],
  );
  for (const row of rows.rows) {
    await removeStored(row.storage_path);
    await query('delete from svc_inbox.media_files where token=$1', [row.token]);
  }
  return rows.rows.length;
}
