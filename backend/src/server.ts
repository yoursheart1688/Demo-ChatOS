// API Gateway của ChatOS: khởi động Fastify, đăng ký API của từng service (backend/src/svc/*/routes.ts),
// phục vụ trang web (frontend/index.html), giao diện nhân viên (/chatos.js, /chatos.css) và file tĩnh (frontend/public).
// Chạy: npm run dev (bản chạy thử, cổng 3000) hoặc npm start (bản chính thức).
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import stat from '@fastify/static';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { initDb, closeDb, query } from './db.js';
import { registerAuthRoutes } from './svc/auth/index.js';
import { registerApiRoutes } from './svc/inbox/index.js';
import { registerInboxRoutes } from './svc/inbox/index.js';
import { registerAiRoutes } from './svc/ai/index.js';
import { registerChannelRoutes } from './svc/channel/index.js';
import { registerIntegrationRoutes } from './svc/customer/index.js';
import { registerGatewayRoutes } from './gateway/composite-routes.js';
import { registerShopRoutes } from './svc/shop/index.js';
import { registerShippingRoutes } from './svc/shipping/index.js';
import { registerOrderRoutes } from './svc/order/index.js';
import { registerPaymentRoutes } from './svc/payment/index.js';
import { registerBookingRoutes } from './svc/booking/index.js';
import fs from 'node:fs/promises';
import { findMedia, seedInbox, resetInbox } from './svc/inbox/index.js';
import { getPropertyBySlug } from './svc/shop/index.js';
import { safeEqual } from './shared/security.js';
import { readFileRow } from './shared/file-store.js';
import { chatosAsset } from './gateway/frontend-assets.js';
import { currentTenantContext, runWithTenantContext } from './shared/request-context.js';
import { registerTenantRoutes } from './svc/tenant/index.js';

export async function buildApp(
  options: { property?: any; initialize?: boolean; logger?: boolean } = {},
): Promise<FastifyInstance> {
  // Không cho bất kỳ cách khởi tạo production nào rơi về PGlite trên filesystem tạm.
  if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL)
    throw new Error('DATABASE_URL is required in production (cấu hình Supabase/Postgres trước khi deploy)');
  if (options.initialize !== false) await initDb();
  if (
    process.env.NODE_ENV === 'production' &&
    (!process.env.STAFF_TOKEN || process.env.STAFF_TOKEN === 'demo-staff')
  )
    throw new Error('STAFF_TOKEN is required in production (đặt mã riêng, không dùng demo-staff)');
  // Trên hosting, web đứng sau 1 lớp proxy → lấy IP thật của khách từ lớp đó (dùng cho giới hạn gửi tin)
  const app = Fastify({
    logger: options.logger ?? false,
    trustProxy: process.env.NODE_ENV === 'production' ? (_ip: string, hop: number) => hop === 0 : false,
  });
  // Mã/ID sai định dạng (vd. "abc" thay vì UUID) → Postgres báo 22P02 → trả 400 thay vì lỗi máy chủ 500.
  app.setErrorHandler((error: any, _req, reply) => {
    if (error?.code === '22P02') return reply.code(400).send({ error: 'Mã không hợp lệ.' });
    throw error;
  });
  app.addContentTypeParser(
    [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'audio/webm',
      'audio/ogg',
      'audio/mp4',
      'audio/mpeg',
    ],
    { parseAs: 'buffer', bodyLimit: 20 * 1024 * 1024 },
    (_req, body, done) => done(null, body),
  );
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) =>
    done(null, body),
  );
  app.removeContentTypeParser('application/json');
  app.decorateRequest('rawBody', null);
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as any).rawBody = body;
    try {
      done(null, JSON.parse(body as string));
    } catch (error) {
      done(error as Error, undefined);
    }
  });
  const originCache = new Map<string, { allowed: boolean; expiresAt: number }>();
  const isTenantWidgetOrigin = async (origin: string) => {
    try {
      const url = new URL(origin);
      if (url.origin !== origin || url.protocol !== 'https:') return false;
      const cached = originCache.get(origin);
      if (cached && cached.expiresAt > Date.now()) return cached.allowed;
      const found = await runWithTenantContext({ source: 'system' }, () =>
        query<any>(`select 1 from svc_shop.properties where $1=any(coalesce(allowed_origins,'{}'::text[])) limit 1`, [origin]),
      );
      const allowed = found.rows.length > 0;
      originCache.set(origin, { allowed, expiresAt: Date.now() + 15_000 });
      if (originCache.size > 5_000) {
        const now = Date.now();
        for (const [key, value] of originCache) if (value.expiresAt <= now) originCache.delete(key);
      }
      return allowed;
    } catch { return false; }
  };
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (process.env.NODE_ENV !== 'production') return cb(null, true);
      const configured = (process.env.ALLOWED_ORIGIN || '').split(',').map((v) => v.trim()).filter(Boolean);
      if (configured.includes(origin)) return cb(null, true);
      void isTenantWidgetOrigin(origin).then((allowed) => cb(null, allowed)).catch(() => cb(null, false));
    },
  });
  const sourceRoot = path.dirname(fileURLToPath(import.meta.url));
  const publicRoot = path.resolve(sourceRoot, '../../frontend/public');
  const chatosRoot = path.resolve(sourceRoot, '../../frontend/chatos'); // nguồn giao diện nhân viên (nhiều file nhỏ, server ghép lại)
  await app.register(stat, { root: publicRoot, prefix: '/public/', decorateReply: false });
  app.get('/chatos.css', async (_req, reply) =>
    reply
      .header('cache-control', 'no-cache')
      .type('text/css; charset=utf-8')
      .send(await chatosAsset(chatosRoot, 'css')),
  );
  app.get('/chatos.js', async (_req, reply) =>
    reply
      .header('cache-control', 'no-cache')
      .type('text/javascript; charset=utf-8')
      .send(await chatosAsset(chatosRoot, 'js')),
  );
  app.get('/widget.js', async (_req, reply) =>
    reply
      .header('cache-control', 'no-cache')
      .type('text/javascript; charset=utf-8')
      .send(await readFile(path.join(publicRoot, 'widget.js'))),
  );

  app.get('/platform', async (_request, reply) => {
    const platformRoot = path.resolve(sourceRoot, '../../frontend/platform');
    return reply.header('cache-control', 'no-cache').type('text/html; charset=utf-8').send(await readFile(path.join(platformRoot, 'index.html')));
  });
  app.get('/platform.js', async (_request, reply) => {
    const platformRoot = path.resolve(sourceRoot, '../../frontend/platform');
    return reply.header('cache-control', 'no-cache').type('text/javascript; charset=utf-8').send(await readFile(path.join(platformRoot, 'platform.js')));
  });
  app.get('/platform.css', async (_request, reply) => {
    const platformRoot = path.resolve(sourceRoot, '../../frontend/platform');
    return reply.header('cache-control', 'no-cache').type('text/css; charset=utf-8').send(await readFile(path.join(platformRoot, 'platform.css')));
  });
  app.get('/invite', async (_request, reply) => {
    const inviteRoot = path.resolve(sourceRoot, '../../frontend/invite');
    return reply.header('cache-control', 'no-cache').type('text/html; charset=utf-8').send(await readFile(path.join(inviteRoot, 'index.html')));
  });
  app.get('/invite.js', async (_request, reply) => {
    const inviteRoot = path.resolve(sourceRoot, '../../frontend/invite');
    return reply.header('cache-control', 'no-cache').type('text/javascript; charset=utf-8').send(await readFile(path.join(inviteRoot, 'invite.js')));
  });
  app.get('/invite.css', async (_request, reply) => {
    const inviteRoot = path.resolve(sourceRoot, '../../frontend/invite');
    return reply.header('cache-control', 'no-cache').type('text/css; charset=utf-8').send(await readFile(path.join(inviteRoot, 'invite.css')));
  });
  app.get('/workspace', async (_request, reply) => {
    const workspaceRoot = path.resolve(sourceRoot, '../../frontend/workspace');
    return reply.header('cache-control', 'no-cache').type('text/html; charset=utf-8').send(await readFile(path.join(workspaceRoot, 'index.html')));
  });
  app.get('/workspace.js', async (_request, reply) => {
    const workspaceRoot = path.resolve(sourceRoot, '../../frontend/workspace');
    return reply.header('cache-control', 'no-cache').type('text/javascript; charset=utf-8').send(await readFile(path.join(workspaceRoot, 'workspace.js')));
  });
  app.get('/workspace.css', async (_request, reply) => {
    const workspaceRoot = path.resolve(sourceRoot, '../../frontend/workspace');
    return reply.header('cache-control', 'no-cache').type('text/css; charset=utf-8').send(await readFile(path.join(workspaceRoot, 'workspace.css')));
  });
  app.get('/brand/:name', async (req: any, reply) => {
    const name = path.basename(String((req.params as any).name || ''));
    const filename = path.join(publicRoot, 'brand', name);
    try {
      const body = await fs.readFile(filename);
      const mime = name.endsWith('.svg')
        ? 'image/svg+xml'
        : name.endsWith('.png')
          ? 'image/png'
          : 'application/octet-stream';
      return reply.type(mime).send(body);
    } catch {
      return reply.code(404).send({ error: 'Not found' });
    }
  });
  app.get('/flags/:name', async (req: any, reply) => {
    const name = path.basename(String((req.params as any).name || ''));
    if (!/^([a-z]{2})\.svg$/.test(name)) return reply.code(404).send({ error: 'Not found' });
    try {
      const body = await fs.readFile(path.join(publicRoot, 'flags', name));
      return reply.type('image/svg+xml').header('cache-control', 'public, max-age=86400').send(body);
    } catch {
      return reply.code(404).send({ error: 'Not found' });
    }
  });
  app.get('/media/:name', async (req: any, reply) => {
    // The URL token is a 256-bit bearer capability; resolve only that token in trusted context.
    const media = await runWithTenantContext({ source: 'system' }, () => findMedia(String(req.params.name || '')));
    if (!media) return reply.code(404).send({ error: 'Not found' });
    try {
      const ascii = String(media.original_filename)
        .replace(/[^\x20-\x7E]/g, '_')
        .replace(/["\\]/g, '_');
      const disposition =
        /^(image|audio)\//.test(media.mime) || media.mime === 'application/pdf' ? 'inline' : 'attachment';
      return reply
        .header('cache-control', 'private, no-store')
        .header('x-robots-tag', 'noindex, nofollow')
        .header('x-content-type-options', 'nosniff')
        .header(
          'content-disposition',
          `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(media.original_filename)}`,
        )
        .type(media.mime)
        .send(await readFileRow(media));
    } catch {
      return reply.code(404).send({ error: 'Not found' });
    }
  });
  const baseProperty = options.property || (await runWithTenantContext({ source: 'system' }, () =>
    getPropertyBySlug('hostia-demo-homestay'),
  ));
  if (!baseProperty) throw new Error('Demo property missing');
  // Legacy business routes keep their existing `property` argument; its getters resolve against
  // the authenticated organization/branch stored in AsyncLocalStorage for the current request.
  const property = new Proxy(baseProperty, {
    get(target, key, receiver) {
      const scoped = currentTenantContext()?.property as Record<string, any> | null | undefined;
      if (scoped && Object.prototype.hasOwnProperty.call(scoped, key)) return scoped[String(key)];
      return Reflect.get(target, key, receiver);
    },
  });
  if (process.env.NODE_ENV !== 'production') {
    await runWithTenantContext({ source: 'system' }, () => seedInbox(property.id));
    // Bản chạy thử: mỗi lần tải lại trang (F5) ChatOS gọi API này để làm lại demo từ đầu.
    app.post('/api/v1/inbox/dev/reset', async (req: any, reply) => {
      if (!safeEqual(req.headers['x-staff-token'], process.env.STAFF_TOKEN || 'demo-staff'))
        return reply.code(401).send({ error: 'Unauthorized' });
      await runWithTenantContext({ source: 'system' }, () => resetInbox(property.id));
      return { ok: true };
    });
  }
  app.get('/health', async (_request, reply) => {
    try {
      await query('select 1');
      return { status: 'ok' };
    } catch {
      return reply.code(503).send({ status: 'unavailable' });
    }
  });
  app.get('/version', async () => {
    const { aiHealth, aiProvider } = await import('./svc/ai/index.js');
    return { commit: (process.env.RENDER_GIT_COMMIT || 'local').slice(0, 7), ai: aiProvider(), ...aiHealth };
  }); // web thật đang chạy bản nào (Render tự gán RENDER_GIT_COMMIT)
  app.get('/robots.txt', async (request: any, reply) => {
    const baseUrl = publicSiteUrl(request);
    const body = [
      'User-agent: *',
      'Allow: /',
      'Disallow: /api/',
      'Disallow: /media/',
      `Sitemap: ${baseUrl}/sitemap.xml`,
      '',
    ].join('\n');
    return reply.header('cache-control', 'public, max-age=3600').type('text/plain; charset=utf-8').send(body);
  });
  app.get('/sitemap.xml', async (request: any, reply) => {
    const baseUrl = publicSiteUrl(request);
    const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${baseUrl}/</loc></url></urlset>`;
    return reply.header('cache-control', 'public, max-age=3600').type('application/xml; charset=utf-8').send(body);
  });
  app.get('/', async (_request, reply) =>
    reply
      .header('cache-control', 'no-cache')
      .type('text/html')
      .send(await indexPage(property.public_api_key)),
  );
  app.get('/inbox', async (_request, reply) => reply.redirect('/'));
  await registerAuthRoutes(app); // phân giải session → tenant/branch context trước các route nghiệp vụ
  await registerTenantRoutes(app);
  await registerApiRoutes(app, property);
  await registerInboxRoutes(app, property);
  await registerAiRoutes(app, property);
  await registerChannelRoutes(app);
  await registerIntegrationRoutes(app, property);
  await registerShopRoutes(app, property);
  await registerShippingRoutes(app);
  await registerOrderRoutes(app, property);
  await registerPaymentRoutes(app, property);
  await registerBookingRoutes(app, property);
  await registerGatewayRoutes(app, property);
  return app;
}

// URL chuẩn cho sitemap: ưu tiên cấu hình PUBLIC_BASE_URL / hosting URL; chỉ dùng host request khi chưa cấu hình.
function publicSiteUrl(request: any) {
  const configured = process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL;
  // Không lấy Host header do client gửi để tạo canonical URL trong production (tránh Host-header poisoning).
  const fallback =
    process.env.NODE_ENV === 'production'
      ? 'http://localhost:3000'
      : `${request.protocol || 'http'}://${request.hostname || 'localhost'}`;
  try {
    const url = new URL(configured || fallback);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Unsupported public URL protocol');
    return url.origin.replace(/\/$/, '');
  } catch {
    return 'http://localhost:3000';
  }
}

// The website lives in ./index.html. The server fills in the booking widget key and, outside production,
// the demo staff token for ChatOS. Read per request so edits to index.html show up on refresh.
async function indexPage(key: string) {
  const html = await readFile(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/index.html'),
    'utf8',
  );
  return html
    .replaceAll('__HOSTIA_WIDGET_KEY__', escapeAttr(String(key)))
    .replaceAll('__CHATOS_ATTRS__', chatosAttrs());
}
function escapeAttr(value: string) {
  return value.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!);
}

// The login screen is the default in every environment. A local demo bypass is available only by explicit opt-in.
function chatosAttrs() {
  if (process.env.NODE_ENV === 'production' || process.env.CHATOS_DEV_BYPASS !== '1') return '';
  return ` data-dev="1" data-staff-token="${escapeAttr(String(process.env.STAFF_TOKEN || 'demo-staff'))}"`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.includes('--production')) process.env.NODE_ENV = 'production'; // npm start: luôn là bản chính thức
  try {
    process.loadEnvFile();
  } catch {
    /* chưa có file .env → chạy không có khoá AI */
  }
  // Render dùng filesystem tạm: không cho production chạy PGlite cục bộ rồi mất dữ liệu khi restart/deploy.
  if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL)
    throw new Error('DATABASE_URL is required in production (cấu hình Supabase/Postgres trước khi deploy)');
  if (
    process.env.NODE_ENV === 'production' &&
    (!process.env.STAFF_TOKEN || process.env.STAFF_TOKEN === 'demo-staff')
  )
    throw new Error('STAFF_TOKEN is required in production (đặt mã riêng, không dùng demo-staff)');
  if (!process.env.PUBLIC_BASE_URL && process.env.RENDER_EXTERNAL_URL)
    process.env.PUBLIC_BASE_URL = process.env.RENDER_EXTERNAL_URL; // Render tự cho biết địa chỉ web
  await initDb();
  const app = await buildApp({ initialize: false, logger: true });
  const port = Number(process.env.PORT || 3000);
  await app.listen({ port, host: '0.0.0.0' });
  // Ctrl+C / tắt máy: đóng server rồi đóng DB cho xong việc ghi (tắt ngang lúc đang ghi là cách DB PGlite bị hỏng)
  let closing = false;
  const shutdown = async (sig: string) => {
    if (closing) return;
    closing = true;
    app.log.info(`${sig}: đóng server và DB…`);
    try {
      await app.close();
      await closeDb();
    } finally {
      process.exit(0);
    }
  };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) process.on(sig, () => void shutdown(sig));
  app.log.info(`OSTAI ${process.env.DATABASE_URL ? 'Postgres' : 'PGlite'} listening on ${port}`);
  // Render bản miễn phí cho web ngủ sau 15 phút không ai vào → web tự gọi địa chỉ công khai của mình 10 phút một lần.
  // Tắt bằng biến KEEP_AWAKE=0 (vd. khi đã lên gói trả tiền).
  const self = process.env.RENDER_EXTERNAL_URL;
  if (self && process.env.KEEP_AWAKE !== '0')
    setInterval(
      () => void fetch(self, { method: 'HEAD', signal: AbortSignal.timeout(30_000) }).catch(() => {}),
      10 * 60_000,
    ).unref();
  // bring every existing conversation up to the current rules (runs once, in the background)
  void import('./svc/inbox/index.js')
    .then((m) => runWithTenantContext({ source: 'system' }, () => m.runBackfillOnce((msg) => app.log.info(msg))))
    .catch((error) => app.log.error(error));
}
