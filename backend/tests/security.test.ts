import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { closeDb, databaseSslOptions, initDb, query } from '../src/db.js';
import { buildApp } from '../src/server.js';
import { assertSafeExternalUrl, fetchSafeExternalRedirect, fetchSafeExternalUrl, isIsoDate, rateLimiter, safeEqual } from '../src/shared/security.js';
import { vnTime } from '../src/svc/shop/index.js';
import { distributedRateLimit } from '../src/shared/database-rate-limit.js';

let app: any;
const H = { 'x-staff-token': 'demo-staff' };
beforeAll(async () => {
  await initDb({ memory: true });
  app = await buildApp({ initialize: false } as any);
});
afterAll(async () => {
  await app?.close();
  await closeDb();
});

describe('bảo mật: đầu vào và token', () => {
  it('Postgres từ xa luôn xác minh TLS; hỗ trợ CA riêng của Supabase', () => {
    const old = {
      file: process.env.DATABASE_SSL_CA_FILE,
      base64: process.env.DATABASE_SSL_CA_BASE64,
    };
    try {
      delete process.env.DATABASE_SSL_CA_FILE;
      delete process.env.DATABASE_SSL_CA_BASE64;
      expect(databaseSslOptions('postgres://user:pass@localhost:5432/db')).toBeUndefined();
      expect(databaseSslOptions('postgres://user:pass@127.0.0.1:5432/db')).toBeUndefined();
      expect(databaseSslOptions('postgres://user:pass@[::1]:5432/db')).toBeUndefined();
      expect(databaseSslOptions('postgres://user:pass@db.example.com:5432/db')).toEqual({
        rejectUnauthorized: true,
      });
      const ca = '-----BEGIN CERTIFICATE-----\nZm9v\n-----END CERTIFICATE-----\n';
      process.env.DATABASE_SSL_CA_BASE64 = Buffer.from(ca).toString('base64');
      expect(databaseSslOptions('postgres://user:pass@db.example.com:5432/db')).toEqual({
        rejectUnauthorized: true,
        ca,
      });
      process.env.DATABASE_SSL_CA_BASE64 = 'not-base64-certificate';
      expect(() => databaseSslOptions('postgres://user:pass@db.example.com:5432/db')).toThrow(
        /DATABASE_SSL_CA_BASE64/,
      );
    } finally {
      if (old.file === undefined) delete process.env.DATABASE_SSL_CA_FILE;
      else process.env.DATABASE_SSL_CA_FILE = old.file;
      if (old.base64 === undefined) delete process.env.DATABASE_SSL_CA_BASE64;
      else process.env.DATABASE_SSL_CA_BASE64 = old.base64;
    }
  });

  it('so sánh token: đúng/sai/khác kiểu', () => {
    expect(safeEqual('demo-staff', 'demo-staff')).toBe(true);
    expect(safeEqual('demo-staff', 'demo-stafx')).toBe(false);
    expect(safeEqual('demo', 'demo-staff')).toBe(false);
    expect(safeEqual(undefined, 'demo-staff')).toBe(false);
  });

  it('giới hạn gửi tin: vượt mức bị chặn, hết thời gian thì gửi lại được, khách khác không bị ảnh hưởng', async () => {
    expect(() => rateLimiter(-1, 1000)).toThrow(RangeError);
    expect(() => rateLimiter(1, 0)).toThrow(RangeError);
    expect(() => rateLimiter(1, 1000, 0)).toThrow(RangeError);
    const capped = rateLimiter(1, 1000, 2);
    expect([capped('a', 0), capped('b', 0), capped('c', 0), capped('a', 1000), capped('c', 1000)]).toEqual([
      true,
      true,
      false,
      true,
      true,
    ]);
    const ok = rateLimiter(2, 1000);
    expect([ok('a', 0), ok('a', 1), ok('a', 2), ok('b', 2), ok('a', 1000)]).toEqual([
      true,
      true,
      false,
      true,
      true,
    ]);
    const key = (await query<any>('select public_api_key from svc_shop.properties limit 1')).rows[0]
      .public_api_key;
    const send = () =>
      app.inject({
        method: 'POST',
        url: '/api/v1/chat/message',
        headers: { 'x-hostia-key': key },
        payload: { external_user_id: 'spam-1', message: 'hi' },
      });
    const codes: number[] = [];
    for (let i = 0; i < 31; i++) codes.push((await send()).statusCode);
    expect(codes.slice(0, 30).every((c) => c === 200)).toBe(true);
    expect(codes[30]).toBe(429);
  }, 60000);

  it('database rate limit dùng chung, đếm nguyên tử và tự reset khi hết cửa sổ', async () => {
    const scope = `test.rate-limit.${randomUUID()}`;
    const subject = `subject:${randomUUID()}`;
    expect(await distributedRateLimit(scope, subject, 2, 60_000)).toBe(true);
    expect(await distributedRateLimit(scope, subject, 2, 60_000)).toBe(true);
    expect(await distributedRateLimit(scope, subject, 2, 60_000)).toBe(false);
    const row = await query<any>('select hits from svc_platform.rate_limit_buckets where scope=$1', [scope]);
    expect(row.rows[0]?.hits).toBe(3);
    await query("update svc_platform.rate_limit_buckets set expires_at=now()-interval '1 second' where scope=$1", [scope]);
    expect(await distributedRateLimit(scope, subject, 2, 60_000)).toBe(true);
    const reset = await query<any>('select hits from svc_platform.rate_limit_buckets where scope=$1', [scope]);
    expect(reset.rows[0]?.hits).toBe(1);
    await query('delete from svc_platform.rate_limit_buckets where scope=$1', [scope]);
    expect(await distributedRateLimit('invalid scope', subject, 1, 60_000)).toBe(false);
  });

  it('production không khởi tạo PGlite khi thiếu DATABASE_URL', async () => {
    const old = {
      e: process.env.NODE_ENV,
      d: process.env.DATABASE_URL,
      t: process.env.STAFF_TOKEN,
    };
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.DATABASE_URL;
      process.env.STAFF_TOKEN = 'test-production-secret';
      await expect(buildApp()).rejects.toThrow(/DATABASE_URL/);
    } finally {
      if (old.e === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = old.e;
      if (old.d === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = old.d;
      if (old.t === undefined) delete process.env.STAFF_TOKEN;
      else process.env.STAFF_TOKEN = old.t;
    }
  });

  it('bản chính thức không chạy với mã nhân viên demo', async () => {
    const old = { e: process.env.NODE_ENV, t: process.env.STAFF_TOKEN, d: process.env.DATABASE_URL };
    try {
      process.env.NODE_ENV = 'production';
      process.env.DATABASE_URL = 'postgres://localhost/test';
      process.env.STAFF_TOKEN = 'demo-staff';
      await expect(buildApp({ initialize: false })).rejects.toThrow(/STAFF_TOKEN/);
    } finally {
      if (old.e === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = old.e;
      if (old.t === undefined) delete process.env.STAFF_TOKEN;
      else process.env.STAFF_TOKEN = old.t;
      if (old.d === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = old.d;
    }
  });

  it('ngày/giờ phải có thật', () => {
    expect(isIsoDate('2028-02-29')).toBe(true);
    expect(isIsoDate('2026-02-31')).toBe(false);
    expect(isIsoDate('2026-2-3')).toBe(false);
    expect(() => vnTime('2026-02-31', '19:00')).toThrow('không hợp lệ');
    expect(() => vnTime('2030-01-10', '25:00')).toThrow('không hợp lệ');
    expect(vnTime('2030-01-10', '9:05').toISOString()).toBe('2030-01-10T02:05:00.000Z');
  });

  it('chặn tải file từ localhost, mạng nội bộ, http và URL có mật khẩu', async () => {
    for (const u of [
      'http://example.com/a.mp3',
      'https://localhost/a',
      'https://localhost./a',
      'https://127.0.0.1/a',
      'https://10.0.0.5/a',
      'https://192.168.1.2/a',
      'https://169.254.169.254/latest',
      'https://[::1]/a',
      'https://[fc00::1]/a',
      'https://[fe80::1]/a',
      'https://[2001:db8::1]/a',
      'https://[2002:7f00:1::1]/a',
      'https://[::ffff:7f00:1]/a',
      'https://[::808:808]/a',
      'https://192.0.2.10/a',
      'https://198.18.0.1/a',
      'https://203.0.113.10/a',
      'https://user:pw@example.com/a',
      'https://printer.local/a',
    ])
      await expect(assertSafeExternalUrl(u), u).rejects.toThrow();
    expect((await assertSafeExternalUrl('https://8.8.8.8/a')).hostname).toBe('8.8.8.8');
    expect((await assertSafeExternalUrl('https://[2606:4700:4700::1111]/a')).hostname).toBe(
      '[2606:4700:4700::1111]',
    );
    await expect(fetchSafeExternalUrl('https://169.254.169.254/latest/meta-data/')).rejects.toThrow();
    await expect(fetchSafeExternalUrl('https://[::ffff:7f00:1]/private')).rejects.toThrow();
    await expect(fetchSafeExternalRedirect('https://127.0.0.1/admin')).rejects.toThrow();
    await expect(fetchSafeExternalRedirect('http://maps.app.goo.gl/short')).rejects.toThrow();
  });

  it('CORS production chỉ cho phép origin được khai báo', async () => {
    const old = {
      e: process.env.NODE_ENV,
      t: process.env.STAFF_TOKEN,
      d: process.env.DATABASE_URL,
      a: process.env.ALLOWED_ORIGIN,
    };
    let productionApp: any;
    try {
      process.env.NODE_ENV = 'production';
      process.env.STAFF_TOKEN = 'test-production-secret';
      process.env.DATABASE_URL = 'postgres://localhost/test';
      process.env.ALLOWED_ORIGIN = 'https://allowed.example';
      const property = (await query<any>('select * from svc_shop.properties limit 1')).rows[0];
      productionApp = await buildApp({ initialize: false, property });

      const allowed = await productionApp.inject({
        url: '/',
        headers: { origin: 'https://allowed.example' },
      });
      const blocked = await productionApp.inject({
        url: '/',
        headers: { origin: 'https://attacker.example' },
      });
      const sameOrigin = await productionApp.inject({ url: '/' });
      expect(sameOrigin.statusCode).toBe(200);
      expect(allowed.headers['access-control-allow-origin']).toBe('https://allowed.example');
      expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      await productionApp?.close();
      if (old.e === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = old.e;
      if (old.t === undefined) delete process.env.STAFF_TOKEN;
      else process.env.STAFF_TOKEN = old.t;
      if (old.d === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = old.d;
      if (old.a === undefined) delete process.env.ALLOWED_ORIGIN;
      else process.env.ALLOWED_ORIGIN = old.a;
    }
  });

  it('ID sai định dạng → 400, không phải 500', async () => {
    for (const url of [
      '/api/v1/inbox/conversations/not-a-uuid/messages',
      '/api/v1/inbox/conversations/not-a-uuid/handoff',
      '/api/v1/inbox/conversations/not-a-uuid/fnb',
      '/api/v1/inbox/conversations/not-a-uuid/profile',
    ]) {
      const r = await app.inject({ url, headers: H });
      expect(r.statusCode, url).toBe(400);
      expect(r.json().error).toBe('Mã không hợp lệ.');
    }
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: '/api/v1/inbox/bookings/xyz',
          headers: H,
          payload: { status: 'seated' },
        })
      ).statusCode,
    ).toBe(400);
  });

  it('token sai vẫn bị chặn 401 ở mọi nhóm API', async () => {
    const bad = { 'x-staff-token': 'demo-stafx' };
    for (const url of [
      '/api/v1/inbox/conversations',
      '/api/v1/inbox/menu',
      '/api/v1/inbox/conversations/00000000-0000-4000-8000-000000000000/profile',
    ])
      expect((await app.inject({ url, headers: bad })).statusCode, url).toBe(401);
    expect(
      (await app.inject({ url: '/api/v1/widget/config', headers: { 'x-hostia-key': 'wrong' } })).statusCode,
    ).toBe(401);
  });
});
