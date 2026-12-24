import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { closeDb, initDb, query } from '../src/db.js';
import { hashPassword, hashSessionToken, resolveSessionContext, login, verifyPassword } from '../src/svc/auth/staff-auth.js';
import { acceptInvitation, consumeAiQuota, createInvitation, createOrganization, createOrganizationWithOwnerInvitation, isWithinQuota, meterUsage, recordAiUsage, reserveAiOperationQuota, switchSessionWorkspace } from '../src/svc/tenant/tenant.js';

beforeAll(async () => {
  await initDb({ memory: true });
});
afterAll(async () => {
  await closeDb();
});

describe('SaaS tenant foundation', () => {
  it('creates an organization and accepts a one-time owner invitation', async () => {
    const platformUser = (await query<any>(
      "select id from svc_auth.staff_users where email='dang@yourshearth.com' limit 1",
    )).rows[0];
    expect(platformUser?.id).toBeTruthy();

    const created = await createOrganization({
      name: 'Nhà hàng kiểm thử',
      slug: 'nha-hang-kiem-thu',
      address: '12 Nguyễn Huệ, Quận 1, TP.HCM',
    });
    const invitation = await createInvitation({
      organizationId: created.organization.id,
      inviterId: platformUser.id,
      email: 'owner@tenant-test.example',
      role: 'owner',
      propertyIds: [created.property.id],
      allowOwner: true,
    });

    const accepted = await acceptInvitation({
      token: invitation.token,
      username: 'tenantowner',
      password: 'long-test-password-123',
      passwordHash: await hashPassword('long-test-password-123'),
    });
    expect(accepted.organization_id).toBe(created.organization.id);
    expect(accepted.user.username).toBe('tenantowner');

    const membership = (await query<any>(
      `select m.role,m.status,array(select mp.property_id from svc_tenant.membership_properties mp where mp.membership_id=m.id) as property_ids
         from svc_tenant.memberships m join svc_auth.staff_users u on u.id=m.user_id
        where m.organization_id=$1 and u.username='tenantowner'`,
      [created.organization.id],
    )).rows[0];
    expect(membership.role).toBe('owner');
    expect(membership.status).toBe('active');
    expect(membership.property_ids).toContain(created.property.id);

    await expect(acceptInvitation({
      token: invitation.token,
      username: 'tenantowner',
      password: 'long-test-password-123',
      passwordHash: await hashPassword('long-test-password-123'),
    })).rejects.toThrow(/không hợp lệ|hết hạn/i);
  });

  it('does not implicitly attach a valid login to another tenant', async () => {
    const created = await createOrganization({
      name: 'Workspace riêng',
      slug: 'workspace-rieng',
      address: '22 Lê Lợi, Quận 1, TP.HCM',
    });
    const hash = await hashPassword('tenant-password-123');
    await query(
      `insert into svc_auth.staff_users(username,email,password_hash,display_name,is_demo)
       values('orphanuser','orphan@tenant-test.example',$1,'Orphan',false)`,
      [hash],
    );

    expect(await login('orphanuser', 'tenant-password-123')).toBeNull();
    const account = (await query<any>(
      "select count(*)::int as n from svc_tenant.memberships m join svc_auth.staff_users u on u.id=m.user_id where u.username='orphanuser'",
    )).rows[0];
    expect(account.n).toBe(0);
    expect(created.organization.id).toBeTruthy();
  });

  it('keeps a member inside the organization and branch granted by invitation', async () => {
    const first = await createOrganization({ name: 'Tenant A', slug: 'tenant-a-isolation', address: '1 A Street, TP.HCM' });
    const second = await createOrganization({ name: 'Tenant B', slug: 'tenant-b-isolation', address: '2 B Street, TP.HCM' });
    const inviterId = (await query<any>("select id from svc_auth.staff_users where email='dang@yourshearth.com' limit 1")).rows[0].id;
    const invite = await createInvitation({
      organizationId: first.organization.id,
      inviterId,
      email: 'branch-user@tenant-test.example',
      role: 'agent',
      propertyIds: [first.property.id],
    });
    await acceptInvitation({
      token: invite.token,
      username: 'branchuser',
      password: 'branch-password-123',
      passwordHash: await hashPassword('branch-password-123'),
    });

    const rawToken = randomBytes(32).toString('base64url');
    const userId = (await query<any>("select id from svc_auth.staff_users where username='branchuser'")).rows[0].id;
    await query(
      'insert into svc_auth.staff_sessions(token_hash,user_id,expires_at) values($1,$2,now()+interval \'1 day\')',
      [hashSessionToken(rawToken), userId],
    );
    const context = await resolveSessionContext(rawToken);
    expect(context?.organizationId).toBe(first.organization.id);
    expect(context?.propertyId).toBe(first.property.id);
    await expect(switchSessionWorkspace(rawToken, userId, second.organization.id, second.property.id)).rejects.toThrow(/không có quyền/i);
    await switchSessionWorkspace(rawToken, userId, first.organization.id, first.property.id);
  });

  it('replaces old branch grants when an existing member is re-invited to another branch', async () => {
    const created = await createOrganization({
      name: 'Reinvite workspace',
      slug: 'reinvite-workspace',
      address: '4 Reinvite Street, TP.HCM',
    });
    const secondProperty = (await query<any>(
      `insert into svc_shop.properties(name,slug,address) values('Reinvite branch 2','reinvite-branch-2','5 Reinvite Street, TP.HCM') returning id`,
    )).rows[0].id;
    await query(
      'insert into svc_tenant.organization_properties(organization_id,property_id,is_primary) values($1,$2,false)',
      [created.organization.id, secondProperty],
    );
    const inviterId = (await query<any>(
      "select id from svc_auth.staff_users where email='dang@yourshearth.com' limit 1",
    )).rows[0].id;
    const firstInvite = await createInvitation({
      organizationId: created.organization.id,
      inviterId,
      email: 'reinvite-member@tenant-test.example',
      role: 'agent',
      propertyIds: [created.property.id],
    });
    await acceptInvitation({
      token: firstInvite.token,
      username: 'reinvitemember',
      password: 'reinvite-password-123',
      passwordHash: await hashPassword('reinvite-password-123'),
    });

    const secondInvite = await createInvitation({
      organizationId: created.organization.id,
      inviterId,
      email: 'reinvite-member@tenant-test.example',
      role: 'viewer',
      propertyIds: [secondProperty],
    });
    await expect(acceptInvitation({
      token: secondInvite.token,
      username: 'reinvitemember',
      password: 'wrong-password-123',
      passwordHash: await hashPassword('wrong-password-123'),
      verifyExistingPassword: verifyPassword,
    })).rejects.toThrow(/mật khẩu hiện tại không đúng/i);
    const unchangedGrants = (await query<any>(
      `select mp.property_id from svc_tenant.membership_properties mp
       join svc_tenant.memberships m on m.id=mp.membership_id
       join svc_auth.staff_users u on u.id=m.user_id
       where m.organization_id=$1 and u.username='reinvitemember'`,
      [created.organization.id],
    )).rows.map((row: any) => row.property_id);
    expect(unchangedGrants).toEqual([created.property.id]);

    const accepted = await acceptInvitation({
      token: secondInvite.token,
      username: 'reinvitemember',
      password: 'reinvite-password-123',
      passwordHash: await hashPassword('reinvite-password-123'),
      verifyExistingPassword: verifyPassword,
    });
    expect(accepted.existing_account).toBe(true);
    const updatedRole = (await query<any>(
      `select role from svc_tenant.memberships m join svc_auth.staff_users u on u.id=m.user_id
       where m.organization_id=$1 and u.username='reinvitemember'`,
      [created.organization.id],
    )).rows[0].role;
    expect(updatedRole).toBe('agent'); // Re-invitation cannot downgrade or elevate an active membership.

    const grants = (await query<any>(
      `select mp.property_id from svc_tenant.membership_properties mp
       join svc_tenant.memberships m on m.id=mp.membership_id
       join svc_auth.staff_users u on u.id=m.user_id
       where m.organization_id=$1 and u.username='reinvitemember'`,
      [created.organization.id],
    )).rows.map((row: any) => row.property_id);
    expect(grants).toEqual([secondProperty]);
  });


  it('grants workspace-wide branch access to admins and preserves scoped grants for operational roles', async () => {
    const created = await createOrganization({ name: 'Admin scope', slug: 'admin-scope-test', address: '11 Scope Road, TP.HCM' });
    const second = (await query<any>(
      "insert into svc_shop.properties(name,slug,address) values('Scope Branch 2','admin-scope-test-2','12 Scope Road, TP.HCM') returning id",
    )).rows[0];
    await query(
      'insert into svc_tenant.organization_properties(organization_id,property_id,is_primary) values($1,$2,false)',
      [created.organization.id, second.id],
    );
    const inviterId = (await query<any>("select id from svc_auth.staff_users where email='dang@yourshearth.com' limit 1")).rows[0].id;
    const invitation = await createInvitation({
      organizationId: created.organization.id,
      inviterId,
      email: 'workspace-admin@tenant-test.example',
      role: 'admin',
      propertyIds: [created.property.id],
    });
    const granted = (await query<any>(
      'select property_ids from svc_tenant.invitations where id=$1', [invitation.invitation.id],
    )).rows[0].property_ids;
    expect(new Set(granted)).toEqual(new Set([created.property.id, second.id]));
  });

  it('does not allow demo identities to be invited into a customer workspace', async () => {
    const created = await createOrganization({ name: 'Demo invite block', slug: 'demo-invite-block', address: '13 Scope Road, TP.HCM' });
    const demo = (await query<any>(
      'select email from svc_auth.staff_users where is_demo=true and email is not null limit 1',
    )).rows[0];
    expect(demo?.email).toBeTruthy();
    const inviterId = (await query<any>("select id from svc_auth.staff_users where email='dang@yourshearth.com' limit 1")).rows[0].id;
    await expect(createInvitation({
      organizationId: created.organization.id,
      inviterId,
      email: demo.email,
      role: 'agent',
      propertyIds: [created.property.id],
    })).rejects.toThrow(/demo/i);
  });

  it('allows the inbound message that reaches the configured monthly limit', async () => {
    const created = await createOrganization({ name: 'Inbound quota', slug: 'inbound-quota', address: '7 Quota Road, TP.HCM' });
    await query(`update svc_platform.plans set limits=jsonb_set(limits,'{monthly_inbound_messages}','1'::jsonb) where code='trial'`);
    expect(await meterUsage(created.property.id, 'inbound_message', 1, 'inbound-quota:first')).toBe(true);
    expect(await isWithinQuota(created.property.id, 'monthly_inbound_messages')).toBe(true);
    expect(await meterUsage(created.property.id, 'inbound_message', 1, 'inbound-quota:second')).toBe(true);
    expect(await isWithinQuota(created.property.id, 'monthly_inbound_messages')).toBe(false);
  });

  it('keeps quota aligned with the documented past-due grace and cancel-at-period-end entitlement', async () => {
    const created = await createOrganization({ name: 'Quota grace', slug: 'quota-grace', address: '8 Grace Road, TP.HCM' });
    await query(
      `update svc_platform.subscriptions set status='past_due',trial_ends_at=null,current_period_end=now()-interval '1 day',cancel_at_period_end=false where organization_id=$1`,
      [created.organization.id],
    );
    expect(await isWithinQuota(created.property.id, 'monthly_inbound_messages')).toBe(true);
    expect(await consumeAiQuota(created.property.id, 'quota-grace:past-due')).toBe(true);

    await query(
      `update svc_platform.subscriptions set status='past_due',current_period_end=now()-interval '4 days' where organization_id=$1`,
      [created.organization.id],
    );
    expect(await isWithinQuota(created.property.id, 'monthly_inbound_messages')).toBe(false);
    expect(await consumeAiQuota(created.property.id, 'quota-grace:expired')).toBe(false);

    await query(
      `update svc_platform.subscriptions set status='canceled',current_period_end=now()+interval '1 day',cancel_at_period_end=true where organization_id=$1`,
      [created.organization.id],
    );
    expect(await isWithinQuota(created.property.id, 'monthly_inbound_messages')).toBe(true);
    expect(await consumeAiQuota(created.property.id, 'quota-grace:canceled-period')).toBe(true);
  });

  it('reserves AI quota atomically and honors idempotency keys', async () => {
    const created = await createOrganization({ name: 'Quota guard', slug: 'quota-guard', address: '3 Quota Road, TP.HCM' });
    await query(
      `update svc_platform.plans set limits=jsonb_set(limits,'{monthly_ai_replies}','1'::jsonb) where code='trial'`,
    );
    const attempts = await Promise.all(
      Array.from({ length: 8 }, (_, index) => consumeAiQuota(created.property.id, `quota-guard:${index}`)),
    );
    expect(attempts.filter(Boolean)).toHaveLength(1);
    expect(await consumeAiQuota(created.property.id, 'quota-guard:0')).toBe(true);
    expect(await consumeAiQuota(created.property.id, 'quota-guard:another')).toBe(false);
  });

  it('reserves AI USD budget, settles actual model cost and keeps ambiguous calls reserved', async () => {
    const created = await createOrganization({ name: 'AI budget ledger', slug: 'ai-budget-ledger-test', address: '33 AI Road, TP.HCM' });
    const limitsBefore = (await query<any>("select limits from svc_platform.plans where code='trial'")).rows[0].limits;
    const oldMaxRequestCost = process.env.AI_MAX_REQUEST_COST_USD;
    const oldPricing = process.env.AI_MODEL_PRICING_JSON;
    try {
      await query("update svc_platform.plans set limits=jsonb_set(limits,'{monthly_ai_replies}','1000'::jsonb) where code='trial'");
      process.env.AI_MAX_REQUEST_COST_USD = '0.02';
      process.env.AI_MODEL_PRICING_JSON = JSON.stringify({ 'test-model': { input_usd_per_million: 1, output_usd_per_million: 2 } });
      await query(
        `insert into svc_platform.ai_budgets(organization_id,monthly_limit_usd,hard_limit)
         values($1,0.03,true) on conflict(organization_id) do update set monthly_limit_usd=0.03,hard_limit=true`,
        [created.organization.id],
      );

      expect(await reserveAiOperationQuota(created.property.id, 'translation', 'ai-ledger:settle', { provider: 'openai', model: 'test-model' })).toBe(true);
      expect(await reserveAiOperationQuota(created.property.id, 'translation', 'ai-ledger:blocked', { provider: 'openai', model: 'test-model' })).toBe(false);
      await recordAiUsage({
        propertyId: created.property.id, idempotencyKey: 'ai-ledger:settle', provider: 'openai', model: 'test-model',
        inputTokens: 1000, outputTokens: 500, status: 'settled',
      });
      const settled = (await query<any>(
        'select status,estimated_cost_usd from svc_platform.ai_usage_events where organization_id=$1 and idempotency_key=$2',
        [created.organization.id, 'ai-ledger:settle'],
      )).rows[0];
      expect(settled.status).toBe('settled');
      expect(Number(settled.estimated_cost_usd)).toBeCloseTo(0.002, 8);

      expect(await reserveAiOperationQuota(created.property.id, 'transcription', 'ai-ledger:failed', { provider: 'openai', model: 'test-model' })).toBe(true);
      await recordAiUsage({
        propertyId: created.property.id, idempotencyKey: 'ai-ledger:failed', provider: 'openai', model: 'test-model',
        status: 'failed',
      });
      const failed = (await query<any>(
        'select status,estimated_cost_usd from svc_platform.ai_usage_events where organization_id=$1 and idempotency_key=$2',
        [created.organization.id, 'ai-ledger:failed'],
      )).rows[0];
      expect(failed.status).toBe('failed');
      expect(failed.estimated_cost_usd).toBeNull();

      // A reply may consume up to five sequential model rounds for tool calls, so a 0.03 USD
      // budget must reject a 0.10 USD worst-case reservation even when one round would fit.
      expect(await reserveAiOperationQuota(created.property.id, 'reply', 'ai-ledger:reply-blocked', { provider: 'openai', model: 'test-model' })).toBe(false);
      await query('update svc_platform.ai_budgets set monthly_limit_usd=0.12 where organization_id=$1', [created.organization.id]);
      expect(await reserveAiOperationQuota(created.property.id, 'reply', 'ai-ledger:unknown', { provider: 'openai', model: 'test-model' })).toBe(true);
      await recordAiUsage({
        propertyId: created.property.id, idempotencyKey: 'ai-ledger:unknown', provider: 'openai', model: 'test-model',
        status: 'unknown', metadata: { reason: 'timeout' },
      });
      const unknown = (await query<any>(
        'select status,estimated_cost_usd from svc_platform.ai_usage_events where organization_id=$1 and idempotency_key=$2',
        [created.organization.id, 'ai-ledger:unknown'],
      )).rows[0];
      expect(unknown.status).toBe('unknown');
      expect(Number(unknown.estimated_cost_usd)).toBeCloseTo(0.10, 6);
      expect(await reserveAiOperationQuota(created.property.id, 'reply', 'ai-ledger:unknown', { provider: 'openai', model: 'test-model' })).toBe(false);

      // Provider success without a valid price is not a settled USD cost: preserve the reserve
      // and mark it unknown so the workspace cannot display the reserve as an actual invoice cost.
      await query('update svc_platform.ai_budgets set monthly_limit_usd=0.15 where organization_id=$1', [created.organization.id]);
      process.env.AI_MODEL_PRICING_JSON = JSON.stringify({ 'bad-price-model': { input_usd_per_million: -1, output_usd_per_million: 2 } });
      expect(await reserveAiOperationQuota(created.property.id, 'translation', 'ai-ledger:bad-price', { provider: 'openai', model: 'bad-price-model' })).toBe(true);
      await recordAiUsage({ propertyId: created.property.id, idempotencyKey: 'ai-ledger:bad-price', provider: 'openai', model: 'bad-price-model', inputTokens: 1000, outputTokens: 1000, status: 'settled' });
      const badPrice = (await query<any>('select status,estimated_cost_usd from svc_platform.ai_usage_events where organization_id=$1 and idempotency_key=$2', [created.organization.id, 'ai-ledger:bad-price'])).rows[0];
      expect(badPrice.status).toBe('unknown');
      expect(Number(badPrice.estimated_cost_usd)).toBeCloseTo(0.02, 6);
    } finally {
      await query("update svc_platform.plans set limits=$1::jsonb where code='trial'", [JSON.stringify(limitsBefore)]);
      if (oldMaxRequestCost === undefined) delete process.env.AI_MAX_REQUEST_COST_USD;
      else process.env.AI_MAX_REQUEST_COST_USD = oldMaxRequestCost;
      if (oldPricing === undefined) delete process.env.AI_MODEL_PRICING_JSON;
      else process.env.AI_MODEL_PRICING_JSON = oldPricing;
    }
  });

  it('rolls back organization provisioning when the owner invitation cannot be created', async () => {
    const demo = (await query<any>(
      'select email from svc_auth.staff_users where is_demo=true and email is not null limit 1',
    )).rows[0];
    expect(demo?.email).toBeTruthy();
    const inviterId = (await query<any>(
      "select id from svc_auth.staff_users where email='dang@yourshearth.com' limit 1",
    )).rows[0].id;
    const slug = 'atomic-owner-invite-rollback';

    await expect(createOrganizationWithOwnerInvitation(
      { name: 'Atomic owner invite', slug, address: '19 Rollback Road, TP.HCM' },
      demo.email,
      inviterId,
    )).rejects.toThrow(/demo/i);

    const remaining = (await query<any>(
      'select count(*)::int as n from svc_tenant.organizations where slug=$1', [slug],
    )).rows[0].n;
    expect(remaining).toBe(0);
  });

});
