import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDb, initDb, query } from '../src/db.js';
import { buildApp } from '../src/server.js';
import { hashPassword, verifyPassword } from '../src/svc/auth/staff-auth.js';

let app: any;
beforeAll(async () => {
  await initDb({ memory: true });
  app = await buildApp({ initialize: false } as any);
  const testUser = (await query<any>('insert into svc_auth.staff_users(username,email,password_hash,display_name) values($1,$2,$3,$4) returning id', [
    'thu',
    'thu@yourshearth.com',
    await hashPassword('mat-khau-thu'),
    'Thử',
  ])).rows[0];
  const testProperty = (await query<any>('select organization_id,property_id from svc_tenant.organization_properties order by is_primary desc limit 1')).rows[0];
  const membership = (await query<any>(
    `insert into svc_tenant.memberships(organization_id,user_id,role,status) values($1,$2,'agent','active') returning id`,
    [testProperty.organization_id, testUser.id],
  )).rows[0];
  await query('insert into svc_tenant.membership_properties(membership_id,property_id) values($1,$2)', [membership.id, testProperty.property_id]);

  const viewerUser = (await query<any>(
    'insert into svc_auth.staff_users(username,email,password_hash,display_name) values($1,$2,$3,$4) returning id',
    ['viewer', 'viewer@yourshearth.com', await hashPassword('viewer-password'), 'Viewer'],
  )).rows[0];
  const viewerMembership = (await query<any>(
    `insert into svc_tenant.memberships(organization_id,user_id,role,status) values($1,$2,'viewer','active') returning id`,
    [testProperty.organization_id, viewerUser.id],
  )).rows[0];
  await query('insert into svc_tenant.membership_properties(membership_id,property_id) values($1,$2)', [viewerMembership.id, testProperty.property_id]);
});
afterAll(async () => {
  await app?.close();
  await closeDb();
});
const login = (email: string, password: string) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: { 'content-type': 'application/json' },
    payload: { username: email, password },
  });

describe('đăng nhập nhân viên bằng tên đăng nhập + mật khẩu', () => {
  it('health check sẵn sàng cho hệ thống deploy', async () => {
    const health = await app.inject({ url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toEqual({ status: 'ok' });
  });
  it('không lấy Host header tùy ý để tạo sitemap trong production', async () => {
    const old = {
      e: process.env.NODE_ENV,
      p: process.env.PUBLIC_BASE_URL,
      r: process.env.RENDER_EXTERNAL_URL,
      t: process.env.STAFF_TOKEN,
      d: process.env.DATABASE_URL,
    };
    let productionApp: any;
    try {
      process.env.NODE_ENV = 'production';
      process.env.STAFF_TOKEN = 'test-production-secret';
      process.env.DATABASE_URL = 'postgres://localhost/test';
      delete process.env.PUBLIC_BASE_URL;
      delete process.env.RENDER_EXTERNAL_URL;
      const property = (await query<any>('select * from svc_shop.properties limit 1')).rows[0];
      productionApp = await buildApp({ initialize: false, property });
      const sitemap = await productionApp.inject({
        url: '/sitemap.xml',
        headers: { host: 'attacker.example', 'x-forwarded-proto': 'https' },
      });
      expect(sitemap.statusCode).toBe(200);
      expect(sitemap.body).toContain('<loc>http://localhost:3000/</loc>');
      expect(sitemap.body).not.toContain('attacker.example');
    } finally {
      await productionApp?.close();
      if (old.e === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = old.e;
      if (old.p === undefined) delete process.env.PUBLIC_BASE_URL;
      else process.env.PUBLIC_BASE_URL = old.p;
      if (old.r === undefined) delete process.env.RENDER_EXTERNAL_URL;
      else process.env.RENDER_EXTERNAL_URL = old.r;
      if (old.t === undefined) delete process.env.STAFF_TOKEN;
      else process.env.STAFF_TOKEN = old.t;
      if (old.d === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = old.d;
    }
  });

  it('phục vụ giao diện Workspace/Platform/Invite nhưng không mở API khi thiếu phiên', async () => {
    for (const url of ['/workspace', '/workspace.js', '/workspace.css', '/platform', '/invite']) {
      const response = await app.inject({ url });
      expect(response.statusCode).toBe(200);
    }
    expect((await app.inject({ url: '/api/v1/tenant/context' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: {} })).statusCode).toBe(404);
  });
  it('cung cấp robots.txt và sitemap.xml theo domain công khai', async () => {
    const robots = await app.inject({ url: '/robots.txt', headers: { host: 'localhost:3000' } });
    expect(robots.statusCode).toBe(200);
    expect(robots.body).toContain('Disallow: /api/');
    expect(robots.body).toContain('Disallow: /media/');
    expect(robots.body).not.toContain('Disallow: /chatos.js');
    expect(robots.body).toContain('Sitemap: http://localhost:3000/sitemap.xml');
    const sitemap = await app.inject({ url: '/sitemap.xml', headers: { host: 'localhost:3000' } });
    expect(sitemap.statusCode).toBe(200);
    expect(sitemap.body).toContain('<loc>http://localhost:3000/</loc>');
  });
  it('từ chối hash sai định dạng trước khi chạy scrypt', async () => {
    expect(await verifyPassword('secret', 'scrypt$999999999$bad$bad')).toBe(false);
    expect(await verifyPassword('secret', 'scrypt$16384$not-base64!$bad')).toBe(false);
    expect(await verifyPassword('secret', 'scrypt$16384$YWJjZGVmZ2hpamtsbW5vcA$' + 'A'.repeat(86) + '$extra')).toBe(false);
    expect(await verifyPassword('secret', 'plain-text')).toBe(false);
  });
  it('có sẵn 2 tài khoản cũ, username được backfill và mật khẩu chỉ lưu dạng băm', async () => {
    const rows = (
      await query<any>(
        "select username,email,password_hash from svc_auth.staff_users where email in ('dang@yourshearth.com','thanh@yourshearth.com') order by email",
      )
    ).rows;
    expect(rows.map((r: any) => [r.username, r.email])).toEqual([
      ['dang', 'dang@yourshearth.com'],
      ['thanh', 'thanh@yourshearth.com'],
    ]);
    for (const r of rows) expect(r.password_hash).toMatch(/^scrypt\$16384\$/);
  });
  it('sai tên đăng nhập / sai mật khẩu → 401, không nói sai mục nào', async () => {
    for (const [e, p] of [
      ['thu', 'sai'],
      ['khongco', 'mat-khau-thu'],
    ]) {
      const r = await login(e, p);
      expect(r.statusCode).toBe(401);
      expect(r.json().error).toBe('Tên đăng nhập hoặc mật khẩu không đúng.');
    }
    expect((await login('', '')).statusCode).toBe(400);
  });
  it('đúng → mã phiên dùng được cho hộp thư; username không phân biệt hoa thường; đăng xuất là hết dùng', async () => {
    const r = await login('THU', 'mat-khau-thu');
    expect(r.statusCode).toBe(200);
    const { token, user } = r.json();
    expect(r.json().tenant.subscription_active).toBe(true);
    expect(user).toEqual({ username: 'thu', email: 'thu@yourshearth.com', name: 'Thử' });
    expect(token.length).toBeGreaterThan(40);
    const H = { 'x-staff-token': token };
    expect((await app.inject({ url: '/api/v1/inbox/conversations', headers: H })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/v1/auth/me', headers: H })).json().user.username).toBe('thu');
    const stored = (await query<any>('select token_hash from svc_auth.staff_sessions')).rows.map(
      (x: any) => x.token_hash,
    );
    expect(stored).not.toContain(token); // server chỉ giữ bản băm của mã phiên
    await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: H });
    expect((await app.inject({ url: '/api/v1/inbox/conversations', headers: H })).statusCode).toBe(401);
    expect(
      (await app.inject({ url: '/api/v1/inbox/conversations', headers: { 'x-staff-token': 'x'.repeat(43) } }))
        .statusCode,
    ).toBe(401);
  });
  it('agent xử lý hội thoại nhưng không được quản trị kênh hoặc xóa dữ liệu', async () => {
    const response = await login('thu', 'mat-khau-thu');
    expect(response.statusCode).toBe(200);
    const headers = { 'x-staff-token': response.json().token };
    expect((await app.inject({
      method: 'POST',
      url: '/api/v1/inbox/conversations/10000000-0000-4000-8000-000000000001/messages',
      headers: { ...headers, 'content-type': 'application/json' },
      payload: { text: 'Xin chào' },
    })).statusCode).not.toBe(403);
    expect((await app.inject({
      method: 'POST',
      url: '/api/v1/tenant/channels',
      headers: { ...headers, 'content-type': 'application/json' },
      payload: { channel: 'messenger' },
    })).statusCode).toBe(403);
    expect((await app.inject({
      method: 'DELETE',
      url: '/api/v1/inbox/conversations/10000000-0000-4000-8000-000000000001',
      headers,
    })).statusCode).toBe(403);
  });
  it('giữ quyền xem billing nhưng chặn ghi dữ liệu khi gói thuê bao đã hết hạn', async () => {
    const response = await login('thu', 'mat-khau-thu');
    expect(response.statusCode).toBe(200);
    const headers = { 'x-staff-token': response.json().token };
    expect(response.json().tenant.subscription_active).toBe(true);
    const organizationId = (await query<any>(
      `select organization_id from svc_tenant.memberships m join svc_auth.staff_users u on u.id=m.user_id where u.username='thu' limit 1`,
    )).rows[0].organization_id;
    const original = (await query<any>(
      'select status,trial_ends_at,current_period_end,cancel_at_period_end from svc_platform.subscriptions where organization_id=$1', [organizationId],
    )).rows[0];
    try {
      await query("update svc_platform.subscriptions set status='expired',trial_ends_at=now()-interval '1 day' where organization_id=$1", [organizationId]);
      const context = await app.inject({ url: '/api/v1/tenant/context', headers });
      expect(context.statusCode).toBe(200);
      expect(context.json().billing.subscription.status).toBe('expired');
      const mutation = await app.inject({
        method: 'POST', url: '/api/v1/inbox/conversations/10000000-0000-4000-8000-000000000001/messages',
        headers: { ...headers, 'content-type': 'application/json' }, payload: { text: 'Không được ghi khi hết hạn' },
      });
      expect(mutation.statusCode).toBe(402);
      expect(mutation.json().code).toBe('subscription_inactive');
    } finally {
      await query(
        'update svc_platform.subscriptions set status=$2,trial_ends_at=$3,current_period_end=$4,cancel_at_period_end=$5 where organization_id=$1',
        [organizationId, original.status, original.trial_ends_at, original.current_period_end, original.cancel_at_period_end],
      );
      await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers });
    }
  });
  it('cho phép viewer đọc nhưng chặn mọi thao tác thay đổi dữ liệu', async () => {
    const response = await login('viewer', 'viewer-password');
    expect(response.statusCode).toBe(200);
    const headers = { 'x-staff-token': response.json().token };
    expect((await app.inject({ url: '/api/v1/inbox/conversations', headers })).statusCode).toBe(200);
    const denied = await app.inject({
      method: 'POST',
      url: '/api/v1/tenant/invitations',
      headers: { ...headers, 'content-type': 'application/json' },
      payload: { email: 'blocked@example.test', role: 'agent' },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error).toMatch(/chỉ có quyền xem/i);
    expect((await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers })).statusCode).toBe(200);
  });
  it('tên quán sau khi tạo CSDL mới là ChatOS Bistro (seed.sql không ghi đè tên cũ HostIA)', async () => {
    expect(
      (
        await query<any>(
          "select name from svc_shop.properties where id='10000000-0000-4000-8000-000000000001'",
        )
      ).rows[0].name,
    ).toBe('ChatOS Bistro');
  });
  it('thử sai liên tục → bị chặn 429', async () => {
    let last = 0;
    for (let i = 0; i < 7; i++) last = (await login('chan', 'sai')).statusCode;
    expect(last).toBe(429);
  });
});
