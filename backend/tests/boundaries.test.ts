// Service contracts: every domain owns a schema; cross-domain integration is explicit and narrow.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith('.ts') ? [path.join(dir, d.name).replace(/\\/g, '/')] : [],
  );
const all = files('backend/src');
const svcOf = (file: string) => (file.match(/^backend\/src\/svc\/([^/]+)\//) || [])[1];
const tablesIn = (source: string) =>
  [...source.matchAll(/\b(svc_[a-z]+|public)\.([a-z_]+)\b/g)].map((match) => match[0]).filter((table) => table !== 'public.hostia_migrations');

// Cross-domain SQL is deliberately explicit and table-scoped. This is a modular monolith:
// these entries document integration seams; they do not claim independent service deployment.
const serviceTableIntegrations: Record<string, string[]> = {
  'backend/src/svc/auth/staff-auth.ts': [
    'svc_platform.platform_admins', 'svc_platform.subscriptions', 'svc_shop.properties',
    'svc_tenant.membership_properties', 'svc_tenant.memberships',
    'svc_tenant.organization_properties', 'svc_tenant.organizations',
  ],
  'backend/src/svc/ai/agent.ts': ['svc_inbox.conversations', 'svc_inbox.messages'],
  'backend/src/svc/channel/routes.ts': ['svc_tenant.organization_properties'],
  'backend/src/svc/inbox/message-actions.ts': ['svc_tenant.organization_properties'],
  'backend/src/svc/inbox/pipeline.ts': [
    'svc_order.orders', 'svc_platform.ai_usage_events', 'svc_platform.jobs',
    'svc_platform.outbox_events', 'svc_platform.usage_events', 'svc_tenant.organization_properties',
  ],
  'backend/src/svc/inbox/routes.ts': ['svc_platform.realtime_events'],
  'backend/src/svc/inbox/transcribe.ts': ['svc_platform.ai_usage_events'],
  'backend/src/svc/payment/routes.ts': ['svc_inbox.messages'],
  'backend/src/svc/tenant/routes.ts': [
    'svc_auth.staff_users', 'svc_channel.channel_accounts', 'svc_inbox.conversations',
    'svc_inbox.messages', 'svc_platform.ai_budgets', 'svc_platform.ai_usage_events',
    'svc_platform.invoices', 'svc_platform.plans', 'svc_platform.subscriptions', 'svc_shop.properties',
  ],
  'backend/src/svc/tenant/tenant.ts': [
    'svc_auth.staff_sessions', 'svc_auth.staff_users', 'svc_platform.ai_budgets',
    'svc_platform.ai_usage_events', 'svc_platform.audit_logs', 'svc_platform.plans',
    'svc_platform.subscriptions', 'svc_platform.usage_events', 'svc_shop.properties',
  ],
};

// Infrastructure adapters are allowed to touch only the exact tables listed for that file.
// Adding a new cross-domain query requires a deliberate allowlist review.
const infrastructureTableAllowlist: Record<string, string[]> = {
  'backend/src/cli/create-platform-admin.ts': [
    'svc_auth.staff_sessions', 'svc_auth.staff_users', 'svc_platform.audit_logs', 'svc_platform.platform_admins',
  ],
  'backend/src/cli/encrypt-channel-credentials.ts': ['svc_channel.channel_accounts'],
  'backend/src/cli/replay-dead-letter.ts': [
    'svc_platform.audit_logs', 'svc_platform.jobs', 'svc_platform.outbox_events',
  ],
  'backend/src/server.ts': ['svc_shop.properties'],
  'backend/src/shared/database-rate-limit.ts': ['svc_platform.rate_limit_buckets'],
  'backend/src/shared/events.ts': ['svc_platform.realtime_events'],
  'backend/src/shared/jobs.ts': [
    'svc_inbox.conversations', 'svc_inbox.messages', 'svc_platform.jobs',
    'svc_platform.outbox_events', 'svc_platform.realtime_events', 'svc_tenant.organization_properties',
  ],
  'backend/src/worker.ts': [
    'svc_inbox.conversations', 'svc_inbox.messages', 'svc_platform.ai_usage_events',
    'svc_platform.jobs', 'svc_platform.outbox_events', 'svc_platform.rate_limit_buckets',
    'svc_platform.realtime_events', 'svc_platform.subscriptions', 'svc_tenant.invitations',
  ],
};

describe('domain/service boundaries', () => {
  it('keeps cross-domain database access within an explicit integration allowlist', () => {
    const violations: string[] = [];
    for (const file of all.filter(svcOf)) {
      const service = svcOf(file)!;
      const allowed = new Set([`svc_${service}`]);
      const integrations = new Set(serviceTableIntegrations[file] || []);
      for (const table of tablesIn(fs.readFileSync(file, 'utf8'))) {
        const schema = table.split('.')[0];
        if (!allowed.has(schema) && !integrations.has(table)) violations.push(`${file} → ${table}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('limits infrastructure SQL to each adapter’s explicit table allowlist', () => {
    const violations: string[] = [];
    for (const file of all.filter((file) => !svcOf(file) && file !== 'backend/src/db.ts')) {
      const allowed = new Set(infrastructureTableAllowlist[file] || []);
      for (const table of tablesIn(fs.readFileSync(file, 'utf8'))) {
        if (!allowed.has(table)) violations.push(`${file} → ${table}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('imports another service only through its public index.ts', () => {
    const violations: string[] = [];
    for (const file of all) {
      const service = svcOf(file);
      for (const match of fs.readFileSync(file, 'utf8').matchAll(/(?:from|import\()\s*'([^']+)'/g)) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1]));
        const other = svcOf(target + '/');
        if (other && other !== service && !target.endsWith(`svc/${other}/index.js`)) violations.push(`${file} → ${match[1]}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('declares domain schemas in migrations', () => {
    const sql = fs.readFileSync('backend/supabase/migrations/0036_service_schemas.sql', 'utf8') +
      fs.readFileSync('backend/supabase/migrations/0040_saas_platform.sql', 'utf8');
    for (const service of fs.readdirSync('backend/src/svc')) {
      if (['payment', 'shipping'].includes(service)) continue;
      expect(sql).toContain(`create schema if not exists svc_${service};`);
    }
    expect(sql).toContain('create schema if not exists svc_platform;');
  });
});
