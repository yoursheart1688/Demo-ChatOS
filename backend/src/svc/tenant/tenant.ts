import { MAX_PROVIDER_ROUNDS_PER_REPLY } from '../../shared/ai-limits.js';
import { randomBytes, createHash } from 'node:crypto';
import { query, transaction } from '../../db.js';
import { FnbError } from '../../shared/errors.js';
import { runWithTenantContext } from '../../shared/request-context.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export async function propertyByPublicKey(key: string) {
  if (!key || key.length > 128) return null;
  // Resolve the property with the public widget capability. Do not read the organization map
  // in widget context: that table's RLS policy must never query properties (RLS recursion).
  const property = await runWithTenantContext({ source: 'widget', widgetKey: key }, async () =>
    (await query<any>('select * from svc_shop.properties where public_api_key::text=$1 limit 1', [key])).rows[0] || null,
  );
  if (!property) return null;
  property.organization_id = await runWithTenantContext({ source: 'system' }, async () =>
    (await query<any>(
      'select organization_id from svc_tenant.organization_properties where property_id=$1', [property.id],
    )).rows[0]?.organization_id || null,
  );
  return property;
}

export async function auditTenantAction(data: {
  organizationId?: string | null; propertyId?: string | null; actorUserId?: string | null;
  action: string; resourceType?: string; resourceId?: string; ipAddress?: string | null;
  userAgent?: string | null; metadata?: Record<string, any>;
}) {
  await query(
    `insert into svc_platform.audit_logs(organization_id,property_id,actor_user_id,action,resource_type,resource_id,ip_address,user_agent,metadata)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [data.organizationId || null, data.propertyId || null, data.actorUserId || null, data.action,
      data.resourceType || null, data.resourceId || null, data.ipAddress || null, data.userAgent || null,
      JSON.stringify(data.metadata || {})],
  );
}

export async function meterUsage(propertyId: string, metric: string, quantity = 1, idempotencyKey?: string | null, dimensions: Record<string, any> = {}) {
  if (!/^[a-z][a-z0-9_.-]{1,63}$/.test(metric)) throw new Error('Invalid usage metric');
  const org = (await query<any>('select organization_id from svc_tenant.organization_properties where property_id=$1', [propertyId])).rows[0];
  if (!org) return false;
  const result = await query(
    `insert into svc_platform.usage_events(organization_id,property_id,metric,quantity,idempotency_key,dimensions)
     values($1,$2,$3,$4,$5,$6::jsonb) on conflict (organization_id,idempotency_key) do nothing`,
    [org.organization_id, propertyId, metric, quantity, idempotencyKey || null, JSON.stringify(dimensions)],
  );
  return result.rowCount > 0;
}

export async function usageSnapshot(organizationId: string) {
  const snapshot = (await query<any>(
    `select metric,coalesce(sum(quantity),0)::numeric as used from svc_platform.usage_events
      where organization_id=$1 and occurred_at>=date_trunc('month',now()) group by metric`, [organizationId]
  )).rows.reduce((out: Record<string, number>, row: any) => { out[row.metric] = Number(row.used); return out; }, {} as Record<string, number>);
  snapshot.ai_credits = Number(snapshot.ai_reply || 0) + Number(snapshot.ai_translation || 0)
    + Number(snapshot.ai_transcription || 0) + Number(snapshot.ai_embedding || 0) + Number(snapshot.ai_other || 0);
  return snapshot;
}

export async function billingSnapshot(organizationId: string) {
  const sub = (await query<any>(
    `select s.id,s.status,s.billing_cycle,s.started_at,s.trial_ends_at,s.current_period_start,s.current_period_end,
            s.cancel_at_period_end,p.code as plan_code,p.name as plan_name,p.price_monthly_vnd,p.limits,p.features
       from svc_platform.subscriptions s join svc_platform.plans p on p.id=s.plan_id where s.organization_id=$1`, [organizationId]
  )).rows[0];
  if (!sub) throw new FnbError('Tổ chức chưa có gói dịch vụ.', 404);
  return { subscription: sub, usage: await usageSnapshot(organizationId) };
}

export async function isWithinQuota(propertyId: string, metric: 'monthly_inbound_messages' | 'monthly_ai_replies') {
  const row = (await query<any>(
    `select o.id as organization_id,s.status,s.trial_ends_at,s.current_period_end,s.cancel_at_period_end,p.limits
       from svc_tenant.organization_properties op
       join svc_tenant.organizations o on o.id=op.organization_id and o.status='active'
       join svc_platform.subscriptions s on s.organization_id=o.id
       join svc_platform.plans p on p.id=s.plan_id where op.property_id=$1 limit 1`, [propertyId]
  )).rows[0];
  if (!row) return false;
  const now = Date.now();
  const active = (row.status === 'active' && new Date(row.current_period_end).getTime() > now)
    || (row.status === 'trialing' && row.trial_ends_at && new Date(row.trial_ends_at).getTime() > now)
    || (row.status === 'past_due' && new Date(row.current_period_end).getTime() + 3 * 24 * 60 * 60 * 1000 > now)
    || (row.status === 'canceled' && row.cancel_at_period_end && new Date(row.current_period_end).getTime() > now);
  if (!active) return false;
  const used = await usageSnapshot(row.organization_id);
  const aiUsed = Number(used.ai_reply || 0) + Number(used.ai_translation || 0)
    + Number(used.ai_transcription || 0) + Number(used.ai_embedding || 0) + Number(used.ai_other || 0);
  const usedMetric = metric === 'monthly_ai_replies' ? aiUsed : Number(used.inbound_message || 0);
  const limit = Number(row.limits?.[metric] ?? 0);
  // The inbound event is recorded before this check; allow the event that reaches the limit.
  return limit < 0 || usedMetric <= limit;
}

export type AiOperation = 'reply' | 'translation' | 'transcription' | 'embedding' | 'other';

// Reserve one AI credit before every provider call path. The existing monthly_ai_replies plan
// allowance is treated as a shared AI-credit pool across replies, translations and transcription.
export async function reserveAiOperationQuota(
  propertyId: string,
  operation: AiOperation,
  idempotencyKey: string,
  dimensions: Record<string, any> = {},
) {
  return transaction(async (run) => {
    const row = (await run<any>(
      `select op.organization_id,s.status,s.trial_ends_at,s.current_period_end,s.cancel_at_period_end,p.limits,
              b.monthly_limit_usd,b.hard_limit
         from svc_tenant.organization_properties op
         join svc_tenant.organizations o on o.id=op.organization_id and o.status='active'
         join svc_platform.subscriptions s on s.organization_id=o.id
         join svc_platform.plans p on p.id=s.plan_id
         left join svc_platform.ai_budgets b on b.organization_id=o.id
        where op.property_id=$1 for update of s`, [propertyId],
    )).rows[0];
    if (!row) return false;
    const now = Date.now();
    const active = (row.status === 'active' && new Date(row.current_period_end).getTime() > now)
      || (row.status === 'trialing' && row.trial_ends_at && new Date(row.trial_ends_at).getTime() > now)
      || (row.status === 'past_due' && new Date(row.current_period_end).getTime() + 3 * 24 * 60 * 60 * 1000 > now)
      || (row.status === 'canceled' && row.cancel_at_period_end && new Date(row.current_period_end).getTime() > now);
    if (!active) return false;
    const prior = (await run<any>(
      `select a.status from svc_platform.ai_usage_events a
        where a.organization_id=$1 and a.idempotency_key=$2 limit 1`,
      [row.organization_id,idempotencyKey],
    )).rows[0];
    if (prior) {
      // A reserved/settled/unknown call may already have reached the provider. Never repeat it
      // on an HTTP or worker retry. Only a provider-confirmed failure can reuse the reservation.
      if (prior.status !== 'failed') return false;
      await run(
        `update svc_platform.ai_usage_events set status='reserved',estimated_cost_usd=null,settled_at=null,
           input_tokens=0,output_tokens=0,audio_bytes=0,metadata=metadata || $3::jsonb
          where organization_id=$1 and idempotency_key=$2`,
        [row.organization_id,idempotencyKey,JSON.stringify({ retry_after_confirmed_failure: true })],
      );
      return true;
    }
    const orphanUsage = (await run<any>(
      'select 1 from svc_platform.usage_events where organization_id=$1 and idempotency_key=$2 limit 1',
      [row.organization_id,idempotencyKey],
    )).rows[0];
    if (orphanUsage) return false;
    const perConversationLimit = Math.max(1, Math.min(60, Math.floor(Number(process.env.AI_MAX_REQUESTS_PER_CONVERSATION_PER_MINUTE) || 10)));
    if (dimensions.conversationId) {
      const recent = Number((await run<any>(
        `select count(*)::int as n from svc_platform.ai_usage_events
          where organization_id=$1 and conversation_id=$2 and created_at>=now()-interval '1 minute'`,
        [row.organization_id,dimensions.conversationId],
      )).rows[0].n);
      if (recent >= perConversationLimit) return false;
    }
    const used = Number((await run<any>(
      `select coalesce(sum(quantity),0)::numeric as used from svc_platform.usage_events
        where organization_id=$1 and metric in ('ai_reply','ai_translation','ai_transcription','ai_embedding','ai_other')
          and occurred_at>=date_trunc('month',now())`, [row.organization_id],
    )).rows[0].used);
    const limit = Number(row.limits?.monthly_ai_replies ?? 0);
    if (limit >= 0 && used >= limit) return false;

    const configuredProvider = String(dimensions.provider || aiProviderConfigured());
    const hasExternalProvider = configuredProvider !== 'none' && configuredProvider !== 'mock';
    const requestedRounds = Math.floor(Number(dimensions.providerRounds) || 1);
    const providerRounds = !hasExternalProvider ? 0 : operation === 'reply'
      ? MAX_PROVIDER_ROUNDS_PER_REPLY
      : Math.max(1, Math.min(MAX_PROVIDER_ROUNDS_PER_REPLY, requestedRounds));
    let reservedCost: number | null = null;
    if (row.hard_limit && hasExternalProvider && row.monthly_limit_usd !== null && row.monthly_limit_usd !== undefined) {
      const configuredMax = Number(process.env.AI_MAX_REQUEST_COST_USD);
      if (!Number.isFinite(configuredMax) || configuredMax <= 0) return false;
      const spent = Number((await run<any>(
        `select coalesce(sum(estimated_cost_usd),0)::numeric as used from svc_platform.ai_usage_events
          where organization_id=$1 and created_at>=date_trunc('month',now())`, [row.organization_id],
      )).rows[0].used);
      // One assistant reply may require multiple provider rounds for tool calls. Reserve the
      // worst-case number of rounds before the first request; settlement later replaces this
      // reservation with actual/estimated usage. Transcription/translation are one provider call.
      reservedCost = configuredMax * providerRounds;
      if (spent + reservedCost > Number(row.monthly_limit_usd)) return false;
    }
    const metric = operation === 'reply' ? 'ai_reply'
      : operation === 'translation' ? 'ai_translation'
        : operation === 'transcription' ? 'ai_transcription'
          : operation === 'embedding' ? 'ai_embedding' : 'ai_other';
    await run(
      `insert into svc_platform.usage_events(organization_id,property_id,metric,quantity,idempotency_key,dimensions)
       values($1,$2,$3,1,$4,$5::jsonb) on conflict (organization_id,idempotency_key) do nothing`,
      [row.organization_id,propertyId,metric,idempotencyKey,JSON.stringify(dimensions)],
    );
    await run(
      `insert into svc_platform.ai_usage_events(organization_id,property_id,conversation_id,message_id,operation,provider,model,estimated_cost_usd,status,idempotency_key,metadata)
       values($1,$2,$3,$4,$5,$6,$7,$8,'reserved',$9,$10::jsonb)
       on conflict (organization_id,idempotency_key) do nothing`,
      [row.organization_id,propertyId,dimensions.conversationId || null,dimensions.messageId || null,operation,
        configuredProvider,String(dimensions.model || process.env.LLM_MODEL || 'provider-default'),
        reservedCost,idempotencyKey,JSON.stringify({ ...dimensions, reserve_cost_usd: reservedCost, reserve_provider_rounds: providerRounds })],
    );
    return true;
  });
}

function aiProviderConfigured() {
  return process.env.ANTHROPIC_API_KEY ? 'anthropic'
    : process.env.OPENAI_API_KEY ? 'openai'
      : process.env.GEMINI_API_KEY || process.env.GCP_API_KEY ? 'gemini' : 'none';
}

export async function recordAiUsage(data: {
  propertyId: string; idempotencyKey: string; provider: string; model: string;
  inputTokens?: number; outputTokens?: number; audioBytes?: number;
  conversationId?: string | null; messageId?: number | null;
  status?: 'settled' | 'failed' | 'unknown'; metadata?: Record<string, any>;
}) {
  const organizationId = (await query<any>(
    'select organization_id from svc_tenant.organization_properties where property_id=$1', [data.propertyId],
  )).rows[0]?.organization_id;
  if (!organizationId) return;
  let actualCost: number | null = null;
  try {
    const priceTable = JSON.parse(process.env.AI_MODEL_PRICING_JSON || '{}');
    const price = priceTable?.[data.model];
    const validPrice = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1_000_000_000;
    if (price && typeof price === 'object' && Number(data.audioBytes || 0) > 0 && validPrice(price.audio_usd_per_gb)) {
      actualCost = (Number(data.audioBytes || 0) / (1024 ** 3)) * Number(price.audio_usd_per_gb);
    } else if (price && typeof price === 'object' && Number(data.audioBytes || 0) === 0
      && (Number(data.inputTokens || 0) + Number(data.outputTokens || 0)) > 0
      && validPrice(price.input_usd_per_million)
      && validPrice(price.output_usd_per_million)) {
      actualCost = ((Number(data.inputTokens || 0) * Number(price.input_usd_per_million))
        + (Number(data.outputTokens || 0) * Number(price.output_usd_per_million))) / 1_000_000;
    }
  } catch {
    // Invalid pricing config is treated as unpriced; retain the pre-call reservation for safety.
  }
  const isMock = data.provider === 'mock' || data.metadata?.cost_basis === 'no_external_provider';
  if (isMock) actualCost = 0;
  const finalStatus = data.status === 'failed' || data.status === 'unknown'
    ? data.status
    : actualCost === null ? 'unknown' : 'settled';
  await query(
    `update svc_platform.ai_usage_events
        set provider=$3,model=$4,input_tokens=$5,output_tokens=$6,audio_bytes=$7,
            estimated_cost_usd=case when $9='failed' and $8 is null then null else coalesce($8,estimated_cost_usd) end,status=$9,
            metadata=metadata || $10::jsonb,settled_at=now()
      where organization_id=$1 and idempotency_key=$2`,
    [organizationId,data.idempotencyKey,data.provider,data.model,Math.max(0,Math.floor(data.inputTokens || 0)),
      Math.max(0,Math.floor(data.outputTokens || 0)),Math.max(0,Math.floor(data.audioBytes || 0)),actualCost,
      finalStatus,JSON.stringify(data.metadata || {})],
  );
}

// Backward-compatible reservation for reply routes; all AI operations now share the same credit pool.
export async function consumeAiQuota(propertyId: string, idempotencyKey: string, dimensions: Record<string, any> = {}) {
  return reserveAiOperationQuota(propertyId, 'reply', idempotencyKey, dimensions);
}

export async function createOrganization(data: { name: string; slug: string; address: string }) {
  const name = String(data.name || '').trim();
  const slug = String(data.slug || '').trim().toLowerCase();
  const address = String(data.address || '').trim();
  if (name.length < 2 || name.length > 120) throw new FnbError('Tên doanh nghiệp phải từ 2 đến 120 ký tự.');
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(slug)) throw new FnbError('Slug chỉ gồm chữ thường, số và dấu gạch ngang.');
  if (address.length < 5 || address.length > 240) throw new FnbError('Địa chỉ chi nhánh chưa hợp lệ.');
  return transaction(async (run) => {
    const org = (await run<any>('insert into svc_tenant.organizations(name,slug) values($1,$2) returning id,name,slug,status,created_at', [name, slug])).rows[0];
    const property = (await run<any>(
      `insert into svc_shop.properties(name,slug,address) values($1,$2,$3) returning id,name,slug,address,public_api_key`, [name, slug, address]
    )).rows[0];
    await run('insert into svc_tenant.organization_properties(organization_id,property_id,is_primary) values($1,$2,true)', [org.id, property.id]);
    const plan = (await run<any>("select id from svc_platform.plans where code='trial' and is_active limit 1")).rows[0];
    if (!plan) throw new Error('Trial plan is not configured');
    await run(`insert into svc_platform.subscriptions(organization_id,plan_id,status,trial_ends_at) values($1,$2,'trialing',now()+interval '14 days')`, [org.id, plan.id]);
    return { organization: org, property };
  });
}

export async function createOrganizationWithOwnerInvitation(
  data: { name: string; slug: string; address: string },
  ownerEmailValue: string,
  inviterId: string,
) {
  const name = String(data.name || '').trim();
  const slug = String(data.slug || '').trim().toLowerCase();
  const address = String(data.address || '').trim();
  const email = String(ownerEmailValue || '').trim().toLowerCase();
  if (name.length < 2 || name.length > 120) throw new FnbError('Tên doanh nghiệp phải từ 2 đến 120 ký tự.');
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(slug)) throw new FnbError('Slug chỉ gồm chữ thường, số và dấu gạch ngang.');
  if (address.length < 5 || address.length > 240) throw new FnbError('Địa chỉ chi nhánh chưa hợp lệ.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new FnbError('Email chủ sở hữu không hợp lệ.');

  const token = randomBytes(32).toString('base64url');
  return transaction(async (run) => {
    const org = (await run<any>(
      'insert into svc_tenant.organizations(name,slug) values($1,$2) returning id,name,slug,status,created_at',
      [name, slug],
    )).rows[0];
    const property = (await run<any>(
      'insert into svc_shop.properties(name,slug,address) values($1,$2,$3) returning id,name,slug,address,public_api_key',
      [name, slug, address],
    )).rows[0];
    await run(
      'insert into svc_tenant.organization_properties(organization_id,property_id,is_primary) values($1,$2,true)',
      [org.id, property.id],
    );
    const plan = (await run<any>(
      "select id,limits from svc_platform.plans where code='trial' and is_active limit 1",
    )).rows[0];
    if (!plan) throw new Error('Trial plan is not configured');
    const seatLimit = Number(plan.limits?.seats ?? 0);
    if (seatLimit >= 0 && seatLimit < 1) throw new FnbError('Gói dùng thử chưa cấu hình đủ một ghế chủ sở hữu.', 409);
    await run(
      `insert into svc_platform.subscriptions(organization_id,plan_id,status,trial_ends_at)
       values($1,$2,'trialing',now()+interval '14 days')`,
      [org.id, plan.id],
    );
    const existingUser = (await run<any>(
      'select id,is_demo from svc_auth.staff_users where lower(email)=lower($1) limit 1',
      [email],
    )).rows[0];
    if (existingUser?.is_demo) throw new FnbError('Không thể mời tài khoản demo làm chủ sở hữu. Hãy dùng email riêng.', 409);
    const invitation = (await run<any>(
      `insert into svc_tenant.invitations(organization_id,email,role,property_ids,token_hash,invited_by,expires_at)
       values($1,$2,'owner',array[$3::uuid],$4,$5,now()+interval '7 days')
       returning id,organization_id,email,role,expires_at`,
      [org.id, email, property.id, sha256(token), inviterId],
    )).rows[0];
    return { organization: org, property, invitation: { invitation, token } };
  });
}

export async function createInvitation(data: { organizationId: string; inviterId: string; email: string; role: string; propertyIds?: string[]; allowOwner?: boolean }) {
  const email = String(data.email || '').trim().toLowerCase();
  const role = String(data.role || 'agent');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new FnbError('Email mời không hợp lệ.');
  if (!['admin','manager','agent','viewer'].includes(role) && !(role === 'owner' && data.allowOwner)) throw new FnbError('Vai trò không hợp lệ.');
  const props = [...new Set((data.propertyIds || []).map(String))];
  if (props.length > 100 || props.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)))
    throw new FnbError('Danh sách chi nhánh không hợp lệ.');

  return transaction(async (run) => {
    // Lock the subscription row to serialize invitations and prevent concurrent seat-limit bypass.
    const plan = (await run<any>(
      `select p.limits from svc_platform.subscriptions s
       join svc_platform.plans p on p.id=s.plan_id
       where s.organization_id=$1 and (
           (s.status='active' and s.current_period_end>now()) or
           (s.status='trialing' and s.trial_ends_at>now()) or
           (s.status='past_due' and s.current_period_end+interval '3 days'>now()) or
           (s.status='canceled' and s.cancel_at_period_end and s.current_period_end>now())
         )
       for update of s`, [data.organizationId]
    )).rows[0];
    if (!plan) throw new FnbError('Gói dịch vụ đã hết hạn hoặc chưa được kích hoạt.', 402);

    const orgProps = (await run<any>('select property_id from svc_tenant.organization_properties where organization_id=$1', [data.organizationId])).rows.map((r: any) => r.property_id);
    if (props.some((id) => !orgProps.includes(id))) throw new FnbError('Chi nhánh được chọn không thuộc doanh nghiệp.', 403);

    const existingUser = (await run<any>('select id,is_demo from svc_auth.staff_users where lower(email)=lower($1) limit 1', [email])).rows[0];
    if (existingUser?.is_demo) throw new FnbError('Không thể mời tài khoản demo. Hãy dùng email nhân viên riêng.', 409);
    const activeMember = existingUser && (await run<any>(
      `select 1 from svc_tenant.memberships where organization_id=$1 and user_id=$2 and status='active' limit 1`,
      [data.organizationId, existingUser.id]
    )).rows[0];
    if (!activeMember) {
      const active = Number((await run<any>(
        "select count(*)::int as n from svc_tenant.memberships where organization_id=$1 and status='active'", [data.organizationId]
      )).rows[0].n);
      const pending = Number((await run<any>(
        `select count(distinct lower(i.email))::int as n from svc_tenant.invitations i
         where i.organization_id=$1 and lower(i.email)<>lower($2) and i.accepted_at is null and i.revoked_at is null and i.expires_at>now()
           and not exists(select 1 from svc_auth.staff_users u join svc_tenant.memberships m on m.user_id=u.id
                          where lower(u.email)=lower(i.email) and m.organization_id=i.organization_id and m.status='active')`,
        [data.organizationId, email]
      )).rows[0].n);
      const seatLimit = Number(plan.limits?.seats ?? 0);
      if (seatLimit >= 0 && active + pending >= seatLimit)
        throw new FnbError('Doanh nghiệp đã đạt giới hạn nhân viên của gói hiện tại.', 402);
    }

    // Owner/admin là vai trò toàn workspace; chỉ các vai trò vận hành mới bị giới hạn theo property_ids.
    const grantedProperties = role === 'owner' || role === 'admin' ? orgProps : props;
    if (!grantedProperties.length) throw new FnbError('Cần chọn ít nhất một chi nhánh cho thành viên này.');

    const token = randomBytes(32).toString('base64url');
    await run(`update svc_tenant.invitations set revoked_at=now()
                where organization_id=$1 and lower(email)=lower($2) and accepted_at is null and revoked_at is null`, [data.organizationId, email]);
    const invitation = (await run<any>(
      `insert into svc_tenant.invitations(organization_id,email,role,property_ids,token_hash,invited_by,expires_at)
       values($1,$2,$3,$4,$5,$6,now()+interval '7 days') returning id,organization_id,email,role,expires_at`,
      [data.organizationId, email, role, grantedProperties, sha256(token), data.inviterId],
    )).rows[0];
    return { invitation, token };
  });
}

export async function acceptInvitation(data: { token: string; username: string; password: string; displayName?: string; passwordHash: string; verifyExistingPassword?: (password: string, passwordHash: string) => Promise<boolean> }) {
  const username = String(data.username || '').trim().toLowerCase();
  const displayName = String(data.displayName || '').trim().slice(0, 120) || username;
  if (!/^[a-z0-9][a-z0-9._-]{2,79}$/.test(username)) throw new FnbError('Tên đăng nhập cần 3–80 ký tự (chữ thường, số, ., _, -).');
  if (String(data.password || '').length < 10 || String(data.password || '').length > 1024) throw new FnbError('Mật khẩu cần tối thiểu 10 ký tự.');
  const token = String(data.token || '');
  if (token.length < 40) throw new FnbError('Lời mời không hợp lệ hoặc đã hết hạn.');
  return transaction(async (run) => {
    const invite = (await run<any>(
      `select * from svc_tenant.invitations where token_hash=$1 and accepted_at is null and revoked_at is null and expires_at>now() for update`, [sha256(token)]
    )).rows[0];
    if (!invite) throw new FnbError('Lời mời không hợp lệ hoặc đã hết hạn.', 400);
    const existingByEmail = (await run<any>(
      'select id,username,email,password_hash,is_demo from svc_auth.staff_users where lower(email)=lower($1) limit 1',
      [invite.email],
    )).rows[0];
    const usernameOwner = (await run<any>(
      'select id from svc_auth.staff_users where lower(username)=lower($1) limit 1',
      [username],
    )).rows[0];
    if (usernameOwner && (!existingByEmail || usernameOwner.id !== existingByEmail.id))
      throw new FnbError('Tên đăng nhập đã được sử dụng.', 409);
    let user = existingByEmail;
    const existingAccount = !!user;
    if (user?.is_demo)
      throw new FnbError('Không thể nhận lời mời bằng tài khoản demo. Hãy tạo tài khoản nhân viên mới.', 409);
    if (user && !user.is_demo) {
      if (String(user.username).toLowerCase() !== username)
        throw new FnbError('Email này đã có tài khoản. Hãy dùng đúng tên đăng nhập hiện tại.', 409);
      const passwordMatches = data.verifyExistingPassword
        ? await data.verifyExistingPassword(String(data.password || ''), String(user.password_hash || ''))
        : false;
      if (!passwordMatches) throw new FnbError('Mật khẩu hiện tại không đúng. Không thể thêm quyền vào tài khoản này.', 401);
    }
    if (!user) user = (await run<any>(
      `insert into svc_auth.staff_users(email,username,password_hash,display_name,is_demo) values($1,$2,$3,$4,false) returning id,username,email`,
      [invite.email, username, data.passwordHash, displayName]
    )).rows[0];
    const membership = (await run<any>(
      `insert into svc_tenant.memberships(organization_id,user_id,role,status,invited_by) values($1,$2,$3,'active',$4)
       on conflict (organization_id,user_id) do update
         set role=case when memberships.status='active' then memberships.role else excluded.role end,
             status='active',invited_by=excluded.invited_by returning id`,
      [invite.organization_id, user.id, invite.role, invite.invited_by]
    )).rows[0];
    const properties: string[] = invite.property_ids?.length ? invite.property_ids :
      (await run<any>('select property_id from svc_tenant.organization_properties where organization_id=$1', [invite.organization_id])).rows.map((r: any) => r.property_id);
    // Re-invitation replaces prior branch grants; it must never silently retain access to an old branch.
    await run('delete from svc_tenant.membership_properties where membership_id=$1', [membership.id]);
    for (const propertyId of properties) await run('insert into svc_tenant.membership_properties(membership_id,property_id) values($1,$2) on conflict do nothing', [membership.id, propertyId]);
    await run('update svc_tenant.invitations set accepted_at=now() where id=$1', [invite.id]);
    await run(`insert into svc_platform.audit_logs(organization_id,actor_user_id,action,resource_type,resource_id,metadata)
      values($1,$2,'invitation.accepted','membership',$3,$4::jsonb)`,
      [invite.organization_id, user.id, membership.id, JSON.stringify({ role: invite.role, property_ids: properties })]);
    return { user: { id: user.id, username: user.username, email: user.email }, organization_id: invite.organization_id, existing_account: existingAccount && !user.is_demo };
  });
}

export async function switchSessionWorkspace(token: string, userId: string, organizationId: string, propertyId: string) {
  const allowed = (await query<any>(
    `select 1 from svc_tenant.memberships m
       join svc_tenant.organization_properties op on op.organization_id=m.organization_id and op.property_id=$3
       left join svc_tenant.membership_properties mp on mp.membership_id=m.id and mp.property_id=op.property_id
      where m.user_id=$1 and m.organization_id=$2 and m.status='active'
        and (m.role in ('owner','admin') or mp.property_id is not null)`, [userId, organizationId, propertyId]
  )).rows[0];
  if (!allowed) throw new FnbError('Bạn không có quyền truy cập chi nhánh này.', 403);
  await query('update svc_auth.staff_sessions set active_organization_id=$2,active_property_id=$3 where token_hash=$1 and user_id=$4', [sha256(token), organizationId, propertyId, userId]);
  return true;
}
