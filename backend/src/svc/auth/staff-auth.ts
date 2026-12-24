// Đăng nhập nhân viên bằng tên đăng nhập + mật khẩu. Mật khẩu lưu dạng scrypt; mã phiên trả cho trình duyệt một lần,
// server chỉ giữ sha256 của nó (lộ CSDL cũng không dùng được phiên).
import { randomBytes, scrypt as scryptCb, createHash, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { query } from '../../db.js';
import { runWithTenantContext } from '../../shared/request-context.js';
const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opt: any) => Promise<Buffer>;
export const SESSION_DAYS = 30;
export const hashSessionToken = (t: string) => createHash('sha256').update(t).digest('hex');
const sha = hashSessionToken;

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `scrypt$16384$${salt.toString('base64url')}$${(await scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 })).toString('base64url')}`;
}
export async function verifyPassword(pw: string, stored: string) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 4) return false;
  const [kind, n, salt, hash] = parts;
  if (kind !== 'scrypt' || n !== '16384' || !salt || !hash) return false;

  const saltBytes = Buffer.from(salt, 'base64url');
  const want = Buffer.from(hash, 'base64url');
  if (
    saltBytes.length !== 16 ||
    want.length !== 64 ||
    saltBytes.toString('base64url') !== salt ||
    want.toString('base64url') !== hash
  )
    return false;

  const got = await scrypt(pw, saltBytes, want.length, { N: 16384, r: 8, p: 1 });
  return got.length === want.length && timingSafeEqual(got, want);
}
export type AuthTenantContext = {
  user: { id: string; username: string; email: string; name: string };
  organizationId?: string;
  organizationName?: string;
  role?: 'owner' | 'admin' | 'manager' | 'agent' | 'viewer' | 'platform_admin';
  propertyId?: string;
  membershipId?: string;
  property?: Record<string, any> | null;
  isPlatformAdmin: boolean;
  subscriptionActive?: boolean;
  subscriptionStatus?: string | null;
  memberships: Array<{ organization_id: string; organization_name: string; role: string; property_id: string; property_name: string; property_slug: string }>;
};

export async function membershipsForUser(userId: string) {
  return (await query<any>(
    `select m.organization_id,o.name as organization_name,m.role,op.property_id,
            p.name as property_name,p.slug as property_slug,op.is_primary
       from svc_tenant.memberships m
       join svc_tenant.organizations o on o.id=m.organization_id and o.status='active'
       join svc_tenant.organization_properties op on op.organization_id=o.id
       join svc_shop.properties p on p.id=op.property_id
       left join svc_tenant.membership_properties mp on mp.membership_id=m.id and mp.property_id=op.property_id
      where m.user_id=$1 and m.status='active'
        and (m.role in ('owner','admin') or mp.property_id is not null)
      order by op.is_primary desc,o.name,p.name`, [userId]
  )).rows;
}

// Resolves the session to one authorized organization/branch. The selected branch is stored on the session;
// every legacy F&B route consumes the request-scoped property proxy populated from this result.
export async function resolveSessionContext(token: string): Promise<AuthTenantContext | null> {
  if (!token || token.length < 40) return null;
  // Auth resolution must discover the tenant before the request scope is installed. It runs
  // in an explicit trusted system context, then the request hook installs the resolved tenant.
  return runWithTenantContext({ source: 'system' }, async () => {
  const tokenHash = sha(token);
  const row = (await query<any>(
    `select u.id,u.username,u.email,coalesce(u.display_name,u.username) as name,
            exists(select 1 from svc_platform.platform_admins pa where pa.user_id=u.id) as is_platform_admin,
            chosen.membership_id,chosen.organization_id,chosen.organization_name,chosen.role,chosen.property_id,chosen.property,
            chosen.subscription_status,chosen.subscription_active
       from svc_auth.staff_sessions s
       join svc_auth.staff_users u on u.id=s.user_id
       left join lateral (
         select m.id as membership_id,m.organization_id,o.name as organization_name,m.role,op.property_id,to_jsonb(p) as property,
                sub.status as subscription_status,
                coalesce((sub.status='active' and sub.current_period_end>now())
                  or (sub.status='trialing' and sub.trial_ends_at>now())
                  or (sub.status='past_due' and sub.current_period_end+interval '3 days'>now())
                  or (sub.status='canceled' and sub.cancel_at_period_end and sub.current_period_end>now()),false) as subscription_active
           from svc_tenant.memberships m
           join svc_tenant.organizations o on o.id=m.organization_id and o.status='active'
           join svc_tenant.organization_properties op on op.organization_id=o.id
           join svc_shop.properties p on p.id=op.property_id
           left join svc_platform.subscriptions sub on sub.organization_id=m.organization_id
           left join svc_tenant.membership_properties mp on mp.membership_id=m.id and mp.property_id=op.property_id
          where m.user_id=u.id and m.status='active'
            and (m.role in ('owner','admin') or mp.property_id is not null)
            and (s.active_organization_id is null or s.active_organization_id=m.organization_id)
            and (s.active_property_id is null or s.active_property_id=op.property_id)
          order by (op.property_id=s.active_property_id) desc,op.is_primary desc,m.created_at asc
          limit 1
       ) chosen on true
      where s.token_hash=$1 and s.expires_at>now()
      limit 1`, [tokenHash]
  )).rows[0];
  if (!row) return null;
  const memberships = await membershipsForUser(row.id);
  if (!row.property && !row.is_platform_admin) return null;
  return {
    user: { id: row.id, username: row.username, email: row.email, name: row.name },
    organizationId: row.organization_id || undefined,
    organizationName: row.organization_name || undefined,
    role: row.role || (row.is_platform_admin ? 'platform_admin' : undefined),
    propertyId: row.property_id || undefined,
    membershipId: row.membership_id || undefined,
    property: row.property || null,
    isPlatformAdmin: !!row.is_platform_admin,
    subscriptionActive: !!row.subscription_active || !!row.is_platform_admin,
    subscriptionStatus: row.subscription_status || null,
    memberships,
  };
  });
}

// Tên đăng nhập + mật khẩu đúng → mã phiên mới; sai → null (không nói sai mục nào).
export async function login(username: string, password: string) {
  return runWithTenantContext({ source: 'system' }, async () => {
  const u = (
    await query<any>(
      'select id,username,email,display_name,password_hash,is_demo from svc_auth.staff_users where lower(username)=lower($1)',
      [String(username || '').trim()],
    )
  ).rows[0];
  if (!u || (process.env.NODE_ENV === 'production' && u.is_demo) || !(await verifyPassword(String(password || ''), u.password_hash))) return null;
  // No implicit tenant provisioning: every environment requires an explicit active membership.
  const token = randomBytes(32).toString('base64url');
  await query(
    `insert into svc_auth.staff_sessions(token_hash,user_id,expires_at) values($1,$2,now()+interval '${SESSION_DAYS} days')`,
    [sha(token), u.id],
  );
  const context = await resolveSessionContext(token);
  if (!context) {
    await logout(token);
    return null;
  }
  return {
    token,
    user: { username: u.username, email: u.email, name: u.display_name || u.username },
    tenant: {
      organization_id: context.organizationId || null,
      organization_name: context.organizationName || null,
      role: context.role || null,
      property_id: context.propertyId || null,
      is_platform_admin: context.isPlatformAdmin,
      subscription_active: context.subscriptionActive,
      subscription_status: context.subscriptionStatus || null,
      memberships: context.memberships,
    },
  };
  });
}
export async function sessionUser(token: string) {
  const context = await resolveSessionContext(token);
  return context ? { ...context.user, is_platform_admin: context.isPlatformAdmin } : null;
}
export async function logout(token: string) {
  if (!token) return;
  await runWithTenantContext({ source: 'system' }, () =>
    query('delete from svc_auth.staff_sessions where token_hash=$1', [sha(token)]),
  );
}
