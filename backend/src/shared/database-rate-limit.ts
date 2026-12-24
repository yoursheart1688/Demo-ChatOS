// Shared, database-backed fixed-window rate limiter. Hashes identifiers so raw IPs/usernames
// are not stored in the limiter table. Fails closed when the shared store is unavailable.
import { createHash } from 'node:crypto';
import { query } from '../db.js';
import { runWithTenantContext } from './request-context.js';

export async function distributedRateLimit(scope: string, subject: string, max: number, windowMs: number): Promise<boolean> {
  if (!/^[a-z][a-z0-9_.-]{1,63}$/.test(scope) || !subject || subject.length > 2048 ||
      !Number.isSafeInteger(max) || max < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1000 || windowMs > 86_400_000)
    return false;
  const digest = createHash('sha256').update(subject).digest('hex');
  try {
    const result = await runWithTenantContext({ source: 'system' }, () => query<any>(
      `insert into svc_platform.rate_limit_buckets(scope,subject_hash,hits,expires_at,updated_at)
       values($1,$2,1,now()+($3::text||' milliseconds')::interval,now())
       on conflict(scope,subject_hash) do update set
         hits=case when svc_platform.rate_limit_buckets.expires_at<=now() then 1 else svc_platform.rate_limit_buckets.hits+1 end,
         expires_at=case when svc_platform.rate_limit_buckets.expires_at<=now()
           then now()+($3::text||' milliseconds')::interval else svc_platform.rate_limit_buckets.expires_at end,
         updated_at=now()
       returning hits`, [scope, digest, windowMs],
    ));
    return Number(result.rows[0]?.hits || 0) <= max;
  } catch (error) {
    console.error('[rate-limit] shared limiter unavailable; request rejected', error);
    return false;
  }
}
