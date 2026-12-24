// Tenant and platform administration APIs. Public account creation is intentionally not exposed:
// users can only be provisioned by a tenant invitation or by the platform bootstrap CLI.
import type { FastifyInstance } from 'fastify';
import { query, transaction } from '../../db.js';
import { FnbError } from '../../shared/errors.js';
import { distributedRateLimit } from '../../shared/database-rate-limit.js';
import { MAX_PROVIDER_ROUNDS_PER_REPLY } from '../../shared/ai-limits.js';
import { runWithTenantContext } from '../../shared/request-context.js';
import { encryptSecret } from '../../shared/secrets.js';
import { hashPassword, hashSessionToken, verifyPassword } from '../auth/index.js';
import {
  acceptInvitation, auditTenantAction, billingSnapshot, createInvitation, createOrganizationWithOwnerInvitation,
  switchSessionWorkspace,
} from './tenant.js';

const tenantContext = (req: any) => req.tenantContext as any;
function parseWidgetOrigins(input: unknown): string[] {
  const values = Array.isArray(input) ? input : String(input ?? '').split(/[\n,;]+/);
  if (values.length > 50) throw new Error('Tối đa 50 website origin.');
  const normalized = new Set<string>();
  for (const raw of values) {
    const value = String(raw || '').trim();
    if (!value) continue;
    let url: URL;
    try { url = new URL(value); } catch { throw new Error(`Origin không hợp lệ: ${value}`); }
    const localHttp = process.env.NODE_ENV !== 'production' && url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname);
    if ((!localHttp && url.protocol !== 'https:') || url.username || url.password || url.pathname !== '/' || url.search || url.hash || url.origin !== value)
      throw new Error(`Chỉ chấp nhận origin HTTPS chính xác, không có đường dẫn: ${value}`);
    normalized.add(url.origin);
  }
  return [...normalized];
}

function requireTenant(req: any, reply: any, roles?: string[]) {
  const ctx = tenantContext(req);
  if (!ctx?.userId || !ctx?.organizationId || !ctx?.propertyId) {
    reply.code(401).send({ error: 'Unauthorized' });
    return null;
  }
  if (roles?.length && !roles.includes(ctx.role)) {
    reply.code(403).send({ error: 'Bạn không có quyền thực hiện thao tác này.' });
    return null;
  }
  return ctx;
}
function requirePlatform(req: any, reply: any) {
  const ctx = tenantContext(req);
  if (!ctx?.isPlatformAdmin) {
    reply.code(ctx?.userId ? 403 : 401).send({ error: 'Platform administrator access required.' });
    return null;
  }
  return ctx;
}
function getToken(req: any) { return String(req.headers['x-staff-token'] || ''); }
function getRequestAudit(req: any) {
  return { ipAddress: String(req.ip || ''), userAgent: String(req.headers['user-agent'] || '').slice(0, 500) };
}

export async function registerTenantRoutes(app: FastifyInstance) {

  app.get('/api/v1/tenant/ai-budget', async (req: any, reply) => {
    const ctx = requireTenant(req, reply, ['owner','admin']);
    if (!ctx) return;
    const [budget, usage] = await Promise.all([
      query<any>('select monthly_limit_usd,hard_limit,updated_at from svc_platform.ai_budgets where organization_id=$1', [ctx.organizationId]),
      query<any>(`select coalesce(sum(estimated_cost_usd),0)::numeric as estimated_cost_usd,
                         count(*)::int as operations,
                         count(*) filter (where estimated_cost_usd is null or status='unknown')::int as unpriced_operations,
                         coalesce(sum(input_tokens),0)::bigint as input_tokens,
                         coalesce(sum(output_tokens),0)::bigint as output_tokens,
                         coalesce(sum(audio_bytes),0)::bigint as audio_bytes
                    from svc_platform.ai_usage_events where organization_id=$1
                      and created_at>=date_trunc('month',now())`, [ctx.organizationId]),
    ]);
    return { budget: budget.rows[0] || { monthly_limit_usd: null, hard_limit: false }, usage: usage.rows[0] };
  });

  app.put('/api/v1/tenant/ai-budget', async (req: any, reply) => {
    const ctx = requireTenant(req, reply, ['owner','admin']);
    if (!ctx) return;
    const rawLimit = req.body?.monthly_limit_usd;
    const limit = rawLimit === null || rawLimit === undefined || rawLimit === '' ? null : Number(rawLimit);
    const hardLimit = req.body?.hard_limit === true;
    if ((limit !== null && (!Number.isFinite(limit) || limit < 0 || limit > 1_000_000)) || (hardLimit && (limit === null || limit <= 0)))
      return reply.code(400).send({ error: 'monthly_limit_usd must be 0..1000000; hard_limit requires a positive limit.' });
    if (hardLimit && (!Number.isFinite(Number(process.env.AI_MAX_REQUEST_COST_USD)) || Number(process.env.AI_MAX_REQUEST_COST_USD) <= 0))
      return reply.code(400).send({ error: 'Set AI_MAX_REQUEST_COST_USD before enabling the hard AI budget.' });
    await query(
      `insert into svc_platform.ai_budgets(organization_id,monthly_limit_usd,hard_limit,updated_at)
       values($1,$2,$3,now()) on conflict (organization_id) do update
         set monthly_limit_usd=excluded.monthly_limit_usd,hard_limit=excluded.hard_limit,updated_at=now()`,
      [ctx.organizationId,limit,hardLimit],
    );
    await auditTenantAction({ organizationId: ctx.organizationId, propertyId: ctx.propertyId, actorUserId: ctx.userId,
      action: 'tenant.ai_budget.updated', resourceType: 'ai_budget', metadata: { monthly_limit_usd: limit, hard_limit: hardLimit }, ...getRequestAudit(req) });
    return { ok: true, monthly_limit_usd: limit, hard_limit: hardLimit,
      reservation_cost_usd: hardLimit ? Number(process.env.AI_MAX_REQUEST_COST_USD) * MAX_PROVIDER_ROUNDS_PER_REPLY : null,
      provider_round_reservation_usd: hardLimit ? Number(process.env.AI_MAX_REQUEST_COST_USD) : null,
      max_provider_rounds_per_reply: MAX_PROVIDER_ROUNDS_PER_REPLY };
  });

  app.get('/api/v1/tenant/context', async (req: any, reply) => {
    const ctx = requireTenant(req, reply);
    if (!ctx) return;
    const billing = await billingSnapshot(ctx.organizationId);
    return {
      user: { id: ctx.userId, username: ctx.username, email: ctx.email, name: ctx.name },
      organization: { id: ctx.organizationId, name: ctx.organizationName },
      membership: { role: ctx.role },
      property: { id: ctx.propertyId, name: ctx.property?.name, slug: ctx.property?.slug },
      memberships: ctx.memberships || [],
      billing,
      is_platform_admin: !!ctx.isPlatformAdmin,
    };
  });

  app.post('/api/v1/tenant/switch-property', async (req: any, reply) => {
    const ctx = requireTenant(req, reply);
    if (!ctx) return;
    const organizationId = String(req.body?.organization_id || ctx.organizationId);
    const propertyId = String(req.body?.property_id || '');
    if (!propertyId) return reply.code(400).send({ error: 'property_id is required.' });
    try {
      await runWithTenantContext({ source: 'system' }, () =>
        switchSessionWorkspace(getToken(req), ctx.userId, organizationId, propertyId),
      );
      await runWithTenantContext({ ...ctx, organizationId, propertyId, source: 'session' }, () =>
        auditTenantAction({ organizationId, propertyId, actorUserId: ctx.userId, action: 'tenant.property.switched', ...getRequestAudit(req) }),
      );
      return { ok: true, reload_required: true };
    } catch (error: any) {
      if (error instanceof FnbError) return reply.code(error.statusCode).send({ error: error.message });
      throw error;
    }
  });

  app.get('/api/v1/tenant/members', async (req: any, reply) => {
    const ctx = requireTenant(req, reply, ['owner','admin','manager']);
    if (!ctx) return;
    return (await query<any>(
      `select m.id,m.role,m.status,m.created_at,u.id as user_id,u.username,u.email,u.display_name,
              array(select mp.property_id from svc_tenant.membership_properties mp where mp.membership_id=m.id) as property_ids
         from svc_tenant.memberships m join svc_auth.staff_users u on u.id=m.user_id
        where m.organization_id=$1 and m.status<>'removed'
          and ($2 in ('owner','admin') or exists (
            select 1 from svc_tenant.membership_properties mine
             join svc_tenant.membership_properties theirs on theirs.property_id=mine.property_id
            where mine.membership_id=$3 and theirs.membership_id=m.id
          ) or m.role in ('owner','admin'))
        order by m.created_at`, [ctx.organizationId, ctx.role, ctx.membershipId]
    )).rows;
  });

  app.post('/api/v1/tenant/invitations', async (req: any, reply) => {
    const ctx = requireTenant(req, reply, ['owner','admin']);
    if (!ctx) return;
    if (!(await distributedRateLimit('tenant.invitation.create', String(ctx.userId), 10, 60_000))) return reply.code(429).send({ error: 'Bạn gửi lời mời quá nhanh. Vui lòng thử lại sau.' });
    try {
      const requestedRole = String(req.body?.role || 'agent');
      if (requestedRole === 'admin' && ctx.role !== 'owner')
        return reply.code(403).send({ error: 'Chỉ chủ sở hữu mới có thể mời quản trị viên doanh nghiệp.' });
      const result = await createInvitation({
        organizationId: ctx.organizationId, inviterId: ctx.userId,
        email: req.body?.email, role: requestedRole,
        propertyIds: Array.isArray(req.body?.property_ids) && req.body.property_ids.length ? req.body.property_ids : [ctx.propertyId],
      });
      await auditTenantAction({ organizationId: ctx.organizationId, propertyId: ctx.propertyId, actorUserId: ctx.userId, action: 'tenant.invitation.created', resourceType: 'invitation', resourceId: result.invitation.id, ...getRequestAudit(req) });
      // Token is shown once so the owner can share the invite link manually until an email provider is configured.
      return reply.code(201).send({ ...result.invitation, invite_token: result.token, accept_path: `/invite?token=${encodeURIComponent(result.token)}` });
    } catch (error: any) {
      if (error instanceof FnbError) return reply.code(error.statusCode).send({ error: error.message });
      if (error?.code === '23505') return reply.code(409).send({ error: 'Đã có lời mời đang chờ cho email này.' });
      throw error;
    }
  });

  app.post('/api/v1/invitations/accept', async (req: any, reply) => {
    if (!(await distributedRateLimit('tenant.invitation.accept', String(req.ip), 8, 60_000))) return reply.code(429).send({ error: 'Thử lại quá nhiều lần. Vui lòng chờ một phút.' });
    try {
      const password = String(req.body?.password || '');
      const username = String(req.body?.username || '').trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{2,79}$/.test(username) || password.length < 10 || password.length > 1024)
        return reply.code(400).send({ error: 'Tên đăng nhập hoặc mật khẩu chưa hợp lệ.' });
      const passwordHash = await hashPassword(password);
      const accepted = await runWithTenantContext({ source: 'system' }, () => acceptInvitation({
        token: String(req.body?.token || ''), username: req.body?.username,
        password, passwordHash, displayName: req.body?.display_name, verifyExistingPassword: verifyPassword,
      }));
      return reply.code(201).send({ ok: true, user: accepted.user, existing_account: accepted.existing_account, message: accepted.existing_account ? 'Đã tham gia workspace. Hãy đăng nhập bằng tài khoản hiện tại.' : 'Lời mời đã được chấp nhận. Bạn có thể đăng nhập.' });
    } catch (error: any) {
      if (error instanceof FnbError) return reply.code(error.statusCode).send({ error: error.message });
      if (error?.code === '23505') return reply.code(409).send({ error: 'Email hoặc tên đăng nhập đã được sử dụng.' });
      throw error;
    }
  });

  app.patch('/api/v1/tenant/members/:id', async (req: any, reply) => {
    const ctx = requireTenant(req, reply, ['owner','admin']);
    if (!ctx) return;
    const role = String(req.body?.role || '');
    const status = String(req.body?.status || 'active');
    if (!['owner','admin','manager','agent','viewer'].includes(role) || !['active','suspended','removed'].includes(status))
      return reply.code(400).send({ error: 'Vai trò hoặc trạng thái không hợp lệ.' });
    if (req.params.id === ctx.membershipId && (role !== 'owner' || status !== 'active'))
      return reply.code(400).send({ error: 'Không thể tự hạ quyền hoặc khoá tài khoản đang sử dụng.' });
    try {
      await transaction(async (run) => {
        // Serialize owner changes per organization so two concurrent requests cannot remove the last owners.
        await run('select id from svc_tenant.organizations where id=$1 for update', [ctx.organizationId]);
        const target = (await run<any>(
          'select id,role,user_id from svc_tenant.memberships where id=$1 and organization_id=$2 for update',
          [req.params.id, ctx.organizationId],
        )).rows[0];
        if (!target) throw new FnbError('Không tìm thấy thành viên.', 404);
        if ((target.role === 'owner' || role === 'owner' || target.role === 'admin' || role === 'admin') && ctx.role !== 'owner')
          throw new FnbError('Chỉ chủ sở hữu mới có thể quản lý quyền chủ sở hữu hoặc quản trị viên.', 403);
        if (target.role === 'owner' && (role !== 'owner' || status !== 'active')) {
          const owners = (await run<any>(
            "select count(*)::int as n from svc_tenant.memberships where organization_id=$1 and role='owner' and status='active'",
            [ctx.organizationId],
          )).rows[0].n;
          if (owners <= 1) throw new FnbError('Doanh nghiệp phải luôn có ít nhất một chủ sở hữu.', 409);
        }
        await run(
          'update svc_tenant.memberships set role=$3,status=$4,updated_at=now() where id=$1 and organization_id=$2',
          [req.params.id, ctx.organizationId, role, status],
        );
      });
    } catch (error: any) {
      if (error instanceof FnbError) return reply.code(error.statusCode).send({ error: error.message });
      throw error;
    }
    await auditTenantAction({ organizationId: ctx.organizationId, propertyId: ctx.propertyId, actorUserId: ctx.userId, action: 'tenant.member.updated', resourceType: 'membership', resourceId: req.params.id, metadata: { role, status }, ...getRequestAudit(req) });
    return { ok: true };
  });

  app.get('/api/v1/tenant/properties', async (req: any, reply) => {
    const ctx = requireTenant(req, reply);
    if (!ctx) return;
    return (await query<any>(
      `select op.property_id as id,p.name,p.slug,p.address,p.open_time,p.close_time,p.delivery_fee,op.is_primary
         from svc_tenant.organization_properties op join svc_shop.properties p on p.id=op.property_id
        where op.organization_id=$1
          and ($2 in ('owner','admin') or exists(select 1 from svc_tenant.membership_properties mp where mp.membership_id=$3 and mp.property_id=op.property_id))
        order by op.is_primary desc,p.name`, [ctx.organizationId, ctx.role, ctx.membershipId]
    )).rows;
  });

  app.post('/api/v1/tenant/properties', async (req: any, reply) => {
    const ctx = requireTenant(req, reply, ['owner','admin']);
    if (!ctx) return;
    const name = String(req.body?.name || '').trim();
    const slug = String(req.body?.slug || '').trim().toLowerCase();
    const address = String(req.body?.address || '').trim();
    if (name.length < 2 || name.length > 120 || address.length < 5 || address.length > 240 || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(slug))
      return reply.code(400).send({ error: 'Thông tin chi nhánh chưa hợp lệ.' });
    try {
      const property = await transaction(async (run) => {
        const plan = (await run<any>(
          `select p.limits from svc_platform.subscriptions s join svc_platform.plans p on p.id=s.plan_id
            where s.organization_id=$1 and (
           (s.status='active' and s.current_period_end>now()) or
           (s.status='trialing' and s.trial_ends_at>now()) or
           (s.status='past_due' and s.current_period_end+interval '3 days'>now()) or
           (s.status='canceled' and s.cancel_at_period_end and s.current_period_end>now())
         ) for update of s`, [ctx.organizationId]
        )).rows[0];
        if (!plan) throw new FnbError('Gói dịch vụ đã hết hạn hoặc chưa được kích hoạt.', 402);
        const count = Number((await run<any>(
          'select count(*)::int as n from svc_tenant.organization_properties where organization_id=$1', [ctx.organizationId]
        )).rows[0].n);
        const branchLimit = Number(plan.limits?.branches ?? 1);
        if (branchLimit >= 0 && count >= branchLimit) throw new FnbError('Doanh nghiệp đã đạt giới hạn chi nhánh của gói hiện tại.', 402);
        const created = (await run<any>(
          'insert into svc_shop.properties(name,slug,address) values($1,$2,$3) returning id,name,slug,address,public_api_key', [name, slug, address]
        )).rows[0];
        await run('insert into svc_tenant.organization_properties(organization_id,property_id,is_primary) values($1,$2,false)', [ctx.organizationId, created.id]);
        await run(
          `insert into svc_tenant.membership_properties(membership_id,property_id)
           select id,$2 from svc_tenant.memberships where organization_id=$1 and role in ('owner','admin') and status='active'
           on conflict do nothing`, [ctx.organizationId, created.id]
        );
        return created;
      });
      await auditTenantAction({ organizationId: ctx.organizationId, propertyId: property.id, actorUserId: ctx.userId, action: 'tenant.property.created', resourceType: 'property', resourceId: property.id, ...getRequestAudit(req) });
      return reply.code(201).send({ ...property, public_api_key: property.public_api_key });
    } catch (error: any) {
      if (error instanceof FnbError) return reply.code(error.statusCode).send({ error: error.message });
      if (error?.code === '23505') return reply.code(409).send({ error: 'Slug chi nhánh đã được sử dụng.' });
      throw error;
    }
  });

  app.get('/api/v1/tenant/settings', async (req: any, reply) => {
    const ctx = requireTenant(req, reply);
    if (!ctx) return;
    return (await query<any>(
      `select id,name,slug,address,to_char(open_time,'HH24:MI') as open_time,to_char(close_time,'HH24:MI') as close_time,
              delivery_fee,bank_bin,bank_account,bank_account_name,bank_name,currency,timezone,public_api_key,allowed_origins
         from svc_shop.properties where id=$1`, [ctx.propertyId]
    )).rows[0];
  });

  app.put('/api/v1/tenant/settings', async (req: any, reply) => {
    const ctx = requireTenant(req, reply, ['owner','admin','manager']);
    if (!ctx) return;
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const address = String(body.address || '').trim();
    const openTime = String(body.open_time || '07:00');
    const closeTime = String(body.close_time || '22:00');
    const deliveryFee = Number(body.delivery_fee ?? 0);
    if (Object.prototype.hasOwnProperty.call(body, 'allowed_origins') && !['owner','admin'].includes(ctx.role))
      return reply.code(403).send({ error: 'Chỉ Owner/Admin được thay đổi website origin của widget.' });
    let allowedOrigins: string[] | null = null;
    if (Object.prototype.hasOwnProperty.call(body, 'allowed_origins')) {
      try { allowedOrigins = parseWidgetOrigins(body.allowed_origins); }
      catch (error: any) { return reply.code(400).send({ error: error.message }); }
    }
    if (name.length < 2 || name.length > 120 || address.length < 5 || address.length > 240 ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(openTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(closeTime) ||
        !Number.isSafeInteger(deliveryFee) || deliveryFee < 0 || deliveryFee > 10000000)
      return reply.code(400).send({ error: 'Thông tin cửa hàng chưa hợp lệ.' });
    const updated = await query<any>(
      `update svc_shop.properties set name=$2,address=$3,open_time=$4::time,close_time=$5::time,delivery_fee=$6,
              allowed_origins=coalesce($7::text[],allowed_origins)
        where id=$1 returning id,name,slug,address,to_char(open_time,'HH24:MI') as open_time,to_char(close_time,'HH24:MI') as close_time,delivery_fee,allowed_origins`,
      [ctx.propertyId, name, address, openTime, closeTime, deliveryFee, allowedOrigins]
    );
    await auditTenantAction({ organizationId: ctx.organizationId, propertyId: ctx.propertyId, actorUserId: ctx.userId, action: 'tenant.property.settings_updated', resourceType: 'property', resourceId: ctx.propertyId, ...getRequestAudit(req) });
    return updated.rows[0];
  });

  app.get('/api/v1/tenant/channels', async (req: any, reply) => {
    const ctx = requireTenant(req, reply);
    if (!ctx) return;
    return (await query<any>(
      `select id,channel,external_account_id,display_name,status,created_at,app_id
         from svc_channel.channel_accounts where property_id=$1 order by created_at desc`, [ctx.propertyId]
    )).rows;
  });

  app.post('/api/v1/tenant/channels', async (req: any, reply) => {
    const ctx = requireTenant(req, reply, ['owner','admin']);
    if (!ctx) return;
    const channel = String(req.body?.channel || '');
    const externalId = String(req.body?.external_account_id || '').trim();
    const displayName = String(req.body?.display_name || '').trim();
    if (!['messenger','instagram','zalo'].includes(channel) || !externalId || externalId.length > 160 || !displayName || displayName.length > 160)
      return reply.code(400).send({ error: 'Thông tin kênh chưa hợp lệ.' });
    const accessToken = String(req.body?.access_token || '').trim();
    const appSecret = String(req.body?.app_secret || '').trim();
    const verifyToken = String(req.body?.verify_token || '').trim();
    const appId = String(req.body?.app_id || '').trim();
    if (!accessToken || !appSecret || (channel !== 'zalo' && !verifyToken) || (channel === 'zalo' && !/^\d{1,32}$/.test(appId)))
      return reply.code(400).send({ error: 'Cần cung cấp access token, app secret và verify token (trừ Zalo); Zalo cần App ID dạng số.' });
    const values = [ctx.propertyId, channel, externalId, displayName, encryptSecret(accessToken), encryptSecret(appSecret), encryptSecret(verifyToken), channel === 'zalo' ? appId : null];
    if (values.slice(4).some((v) => v != null && String(v).length > 4000)) return reply.code(400).send({ error: 'Thông tin xác thực kênh quá dài.' });
    try {
      const saved = await transaction(async (run) => {
        const plan = (await run<any>(
          `select p.limits from svc_platform.subscriptions s join svc_platform.plans p on p.id=s.plan_id
            where s.organization_id=$1 and (
           (s.status='active' and s.current_period_end>now()) or
           (s.status='trialing' and s.trial_ends_at>now()) or
           (s.status='past_due' and s.current_period_end+interval '3 days'>now()) or
           (s.status='canceled' and s.cancel_at_period_end and s.current_period_end>now())
         ) for update of s`, [ctx.organizationId]
        )).rows[0];
        if (!plan) throw new FnbError('Gói dịch vụ đã hết hạn hoặc chưa được kích hoạt.', 402);
        const count = Number((await run<any>(
          `select count(*)::int as n from svc_channel.channel_accounts ca
           join svc_tenant.organization_properties op on op.property_id=ca.property_id where op.organization_id=$1 and ca.status<>'deleted'`, [ctx.organizationId]
        )).rows[0].n);
        const channelLimit = Number(plan.limits?.channels ?? 0);
        if (channelLimit >= 0 && count >= channelLimit) throw new FnbError('Doanh nghiệp đã đạt giới hạn kênh của gói hiện tại.', 402);
        return (await run<any>(
          `insert into svc_channel.channel_accounts(property_id,channel,external_account_id,display_name,access_token,app_secret,verify_token,app_id,status)
           values($1,$2,$3,$4,$5,$6,$7,$8,'active') returning id,channel,external_account_id,display_name,status,created_at`, values
        )).rows[0];
      });
      await auditTenantAction({ organizationId: ctx.organizationId, propertyId: ctx.propertyId, actorUserId: ctx.userId, action: 'tenant.channel.created', resourceType: 'channel_account', resourceId: saved.id, metadata: { channel }, ...getRequestAudit(req) });
      return reply.code(201).send(saved);
    } catch (error: any) {
      if (error instanceof FnbError) return reply.code(error.statusCode).send({ error: error.message });
      if (error?.code === '23505') return reply.code(409).send({ error: 'Tài khoản kênh này đã được kết nối.' });
      throw error;
    }
  });

  app.patch('/api/v1/tenant/channels/:id', async (req: any, reply) => {
    const ctx = requireTenant(req, reply, ['owner','admin']);
    if (!ctx) return;
    const status = req.body?.status === undefined ? null : String(req.body.status);
    const appId = req.body?.app_id === undefined ? null : String(req.body.app_id).trim();
    if (status !== null && !['active','disabled'].includes(status)) return reply.code(400).send({ error: 'Trạng thái kênh không hợp lệ.' });
    if (appId !== null && !/^\d{1,32}$/.test(appId)) return reply.code(400).send({ error: 'Zalo App ID không hợp lệ.' });
    if (status === null && appId === null) return reply.code(400).send({ error: 'Không có thay đổi để lưu.' });
    const result = await query<any>(
      `update svc_channel.channel_accounts set status=coalesce($3,status),
          app_id=case when $4 is null then app_id else $4 end
        where id=$1 and property_id=$2 and ($4 is null or channel='zalo')
        returning id,channel,external_account_id,display_name,status,app_id`,
      [req.params.id, ctx.propertyId, status, appId]
    );
    if (!result.rowCount) return reply.code(404).send({ error: 'Không tìm thấy kết nối hoặc App ID chỉ áp dụng cho Zalo.' });
    await auditTenantAction({ organizationId: ctx.organizationId, propertyId: ctx.propertyId, actorUserId: ctx.userId, action: 'tenant.channel.updated', resourceType: 'channel_account', resourceId: req.params.id, metadata: { status, app_id_configured: !!appId }, ...getRequestAudit(req) });
    return result.rows[0];
  });

  app.get('/api/v1/tenant/billing', async (req: any, reply) => {
    const ctx = requireTenant(req, reply);
    if (!ctx) return;
    return billingSnapshot(ctx.organizationId);
  });

  app.get('/api/v1/tenant/invoices', async (req: any, reply) => {
    const ctx = requireTenant(req, reply, ['owner','admin']);
    if (!ctx) return;
    return (await query<any>(
      'select id,invoice_number,amount_vnd,currency,status,due_at,paid_at,created_at from svc_platform.invoices where organization_id=$1 order by created_at desc limit 100', [ctx.organizationId]
    )).rows;
  });

  app.get('/api/v1/platform/organizations', async (req: any, reply) => {
    if (!requirePlatform(req, reply)) return;
    return (await query<any>(
      `select o.id,o.name,o.slug,o.status,o.created_at,
              count(distinct op.property_id)::int as branches,count(distinct m.user_id)::int as members,
              s.status as subscription_status,p.code as plan_code,p.name as plan_name
         from svc_tenant.organizations o
         left join svc_tenant.organization_properties op on op.organization_id=o.id
         left join svc_tenant.memberships m on m.organization_id=o.id and m.status='active'
         left join svc_platform.subscriptions s on s.organization_id=o.id
         left join svc_platform.plans p on p.id=s.plan_id
        group by o.id,s.status,p.code,p.name order by o.created_at desc`,
    )).rows;
  });

  app.post('/api/v1/platform/organizations', async (req: any, reply) => {
    const ctx = requirePlatform(req, reply);
    if (!ctx) return;
    try {
      const created = await createOrganizationWithOwnerInvitation(
        { name: req.body?.name, slug: req.body?.slug, address: req.body?.address },
        req.body?.owner_email,
        ctx.userId,
      );
      await auditTenantAction({ organizationId: created.organization.id, propertyId: created.property.id, actorUserId: ctx.userId, action: 'platform.organization.created', resourceType: 'organization', resourceId: created.organization.id, ...getRequestAudit(req) });
      return reply.code(201).send({
        organization: created.organization,
        property: { ...created.property, public_api_key: created.property.public_api_key },
        owner_invitation: { ...created.invitation.invitation, invite_token: created.invitation.token, accept_path: `/invite?token=${encodeURIComponent(created.invitation.token)}` },
      });
    } catch (error: any) {
      if (error instanceof FnbError) return reply.code(error.statusCode).send({ error: error.message });
      if (error?.code === '23505') return reply.code(409).send({ error: 'Mã doanh nghiệp đã tồn tại.' });
      throw error;
    }
  });

  app.get('/api/v1/platform/metrics', async (req: any, reply) => {
    if (!requirePlatform(req, reply)) return;
    const counts = (await query<any>(
      `select (select count(*)::int from svc_tenant.organizations where status='active') as organizations,
              (select count(*)::int from svc_auth.staff_users) as users,
              (select count(*)::int from svc_inbox.conversations) as conversations,
              (select count(*)::int from svc_inbox.messages where role='guest') as inbound_messages,
              (select count(*)::int from svc_platform.subscriptions where status in ('active','trialing')) as paying_or_trialing`)) .rows[0];
    return counts;
  });

  app.get('/api/v1/platform/plans', async (req: any, reply) => {
    if (!requirePlatform(req, reply)) return;
    return (await query<any>('select id,code,name,price_monthly_vnd,limits,features,is_active from svc_platform.plans order by price_monthly_vnd')).rows;
  });

  app.patch('/api/v1/platform/organizations/:id/subscription', async (req: any, reply) => {
    const ctx = requirePlatform(req, reply);
    if (!ctx) return;
    const planCode = String(req.body?.plan_code || '');
    const status = String(req.body?.status || 'active');
    if (!['trialing','active','past_due','canceled','expired'].includes(status)) return reply.code(400).send({ error: 'Subscription status không hợp lệ.' });
    const plan = (await query<any>('select id from svc_platform.plans where code=$1 and is_active', [planCode])).rows[0];
    if (!plan) return reply.code(404).send({ error: 'Không tìm thấy gói dịch vụ.' });
    const cancelAtPeriodEnd = typeof req.body?.cancel_at_period_end === 'boolean' ? req.body.cancel_at_period_end : null;
    const updated = await query<any>(
      `update svc_platform.subscriptions
          set plan_id=$2,status=$3,
              trial_ends_at=case when $3='trialing' then now()+interval '14 days' when $3='active' then null else trial_ends_at end,
              current_period_start=case when $3 in ('trialing','active') then now() else current_period_start end,
              current_period_end=case when $3='trialing' then now()+interval '14 days'
                                      when $3='active' and billing_cycle='yearly' then now()+interval '1 year'
                                      when $3='active' then now()+interval '1 month'
                                      else current_period_end end,
              cancel_at_period_end=case when $3 in ('trialing','active') then false else coalesce($4,cancel_at_period_end) end,
              updated_at=now()
        where organization_id=$1
        returning id,status,plan_id,billing_cycle,trial_ends_at,cancel_at_period_end,current_period_start,current_period_end`,
      [req.params.id, plan.id, status, cancelAtPeriodEnd]
    );
    if (!updated.rowCount) return reply.code(404).send({ error: 'Không tìm thấy thuê bao.' });
    await auditTenantAction({ organizationId: req.params.id, actorUserId: ctx.userId, action: 'platform.subscription.updated', resourceType: 'subscription', resourceId: updated.rows[0].id, metadata: { plan_code: planCode, status }, ...getRequestAudit(req) });
    return updated.rows[0];
  });
}
