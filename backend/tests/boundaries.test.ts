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

// Control-plane modules legitimately coordinate identity, tenant, shop and platform records.
// These are temporary in-process integrations, not a claim that the domains are independent deployments.
const schemaIntegrations: Record<string, string[]> = {
  auth: ['svc_tenant', 'svc_shop', 'svc_platform'],
  inbox: ['svc_tenant', 'svc_platform'],
  tenant: ['svc_auth', 'svc_shop', 'svc_channel', 'svc_inbox', 'svc_platform'],
};

describe('domain/service boundaries', () => {
  it('keeps cross-domain database access within an explicit integration allowlist', () => {
    const violations: string[] = [];
    for (const file of all.filter(svcOf)) {
      const service = svcOf(file)!;
      const allowed = new Set([`svc_${service}`, ...(schemaIntegrations[service] || [])]);
      for (const table of tablesIn(fs.readFileSync(file, 'utf8'))) {
        const schema = table.split('.')[0];
        if (!allowed.has(schema)) violations.push(`${file} → ${table}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('keeps gateway, server, shared and CLI free from direct SQL table access', () => {
    const violations: string[] = [];
    for (const file of all.filter((file) => !svcOf(file) && file !== 'backend/src/db.ts')) {
      for (const table of tablesIn(fs.readFileSync(file, 'utf8'))) violations.push(`${file} → ${table}`);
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
