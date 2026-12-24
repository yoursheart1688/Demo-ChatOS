// Auth-service: username/password login, session lifecycle and request-scoped tenant resolution.
import type { FastifyInstance } from 'fastify';
import { distributedRateLimit } from '../../shared/database-rate-limit.js';
import { runWithTenantContext } from '../../shared/request-context.js';
import { login, logout, resolveSessionContext, sessionUser } from './staff-auth.js';
import { propertyByPublicKey } from '../tenant/index.js';

export const staffKey = () => process.env.STAFF_TOKEN || (process.env.NODE_ENV === 'production' ? '' : 'demo-staff');

// Agents may carry out day-to-day conversation work, but cannot administer channels,
// workspace settings, staff, quick replies, or destructive inbox operations.
function canAgentMutate(method: string, path: string) {
  if (method === 'PATCH' && /^\/api\/v1\/inbox\/(orders|bookings)\/[^/]+$/.test(path)) return true;
  if (method !== 'POST') return false;
  return [
    /^\/api\/v1\/inbox\/conversations\/[^/]+\/(analyze|attachments|bookings|handoff|messages|orders|pin|read|release|takeover|translate)$/,
    /^\/api\/v1\/inbox\/open-questions\/[^/]+\/(answer|send)$/,
    /^\/api\/v1\/inbox\/orders\/[^/]+\/(paid|send-bill|send-qr)$/,
  ].some((pattern) => pattern.test(path));
}

export async function registerAuthRoutes(app: FastifyInstance) {

  // Run the rest of the Fastify lifecycle inside AsyncLocalStorage. Legacy route modules receive a
  // request-scoped `property` proxy, so the same route definitions work for every tenant/branch.
  app.addHook('onRequest', (req: any, reply: any, done: (error?: Error) => void) => {
    void (async () => {
      const token = String(req.headers['x-staff-token'] || '');
      let context: any = {};
      if (token && token !== staffKey()) {
        const resolved = await resolveSessionContext(token);
        if (resolved) {
          context = {
            userId: resolved.user.id,
            username: resolved.user.username,
            email: resolved.user.email,
            name: resolved.user.name,
            organizationId: resolved.organizationId,
            organizationName: resolved.organizationName,
            role: resolved.role,
            membershipId: resolved.membershipId,
            propertyId: resolved.propertyId,
            property: resolved.property,
            isPlatformAdmin: resolved.isPlatformAdmin,
            subscriptionActive: resolved.subscriptionActive,
            subscriptionStatus: resolved.subscriptionStatus,
            memberships: resolved.memberships,
            source: 'session',
          };
          req.tenantContext = context;
          // Viewer memberships are read-only across legacy F&B routes as well as SaaS APIs.
          // Keep session lifecycle, branch switching and invitation acceptance available.
          const path = String(req.url || '').split('?')[0];
          const viewerWriteExceptions = new Set([
            '/api/v1/auth/login',
            '/api/v1/auth/logout',
            '/api/v1/tenant/switch-property',
            '/api/v1/invitations/accept',
          ]);
          const method = String(req.method).toUpperCase();
          const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
          if (isMutation && !context.isPlatformAdmin && !context.subscriptionActive && !viewerWriteExceptions.has(path)) {
            reply.code(402).send({
              error: 'Gói dịch vụ đã hết hạn. Vui lòng gia hạn để tiếp tục thao tác.',
              code: 'subscription_inactive',
              subscription_status: context.subscriptionStatus || 'inactive',
            });
            return;
          }
          if (isMutation && !viewerWriteExceptions.has(path)) {
            if (context.role === 'viewer') {
              reply.code(403).send({ error: 'Tài khoản chỉ có quyền xem, không thể thay đổi dữ liệu.' });
              return;
            }
            if (context.role === 'agent' && !canAgentMutate(method, path)) {
              reply.code(403).send({ error: 'Tài khoản nhân viên chỉ được xử lý hội thoại, đơn hàng và đặt bàn trong chi nhánh được cấp quyền.' });
              return;
            }
          }
          // Compatibility bridge for route guards still using the historical internal staff key.
          if (req.url.startsWith('/api/v1/inbox/')) req.headers['x-staff-token'] = staffKey();
        }
      } else if (
        token && process.env.NODE_ENV !== 'production' && process.env.CHATOS_DEV_BYPASS === '1' && token === staffKey()
      ) {
        context = { source: 'development', role: 'owner' };
        req.tenantContext = context;
      }
      const publicKey = String(req.headers['x-hostia-key'] || '');
      if (!context.property && publicKey) {
        const property = await propertyByPublicKey(publicKey);
        if (property) {
          context = { ...context, propertyId: property.id, organizationId: property.organization_id || undefined, property, source: 'widget' };
          req.tenantContext = context;
        }
      }
      runWithTenantContext(context, () => done());
    })().catch((error) => done(error));
  });

  app.post('/api/v1/auth/login', async (req: any, reply) => {
    const username = String(req.body?.username ?? '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!username || !password || username.length > 80 || password.length > 1024)
      return reply.code(400).send({ error: 'Vui lòng nhập tên đăng nhập và mật khẩu hợp lệ.' });
    if (!(await distributedRateLimit('auth.login.ip', String(req.ip), 10, 15 * 60_000)) ||
        !(await distributedRateLimit('auth.login.username', username, 5, 15 * 60_000)))
      return reply.code(429).send({ error: 'Thử sai quá nhiều lần, vui lòng đợi 15 phút rồi thử lại.' });
    const result = await login(username, password);
    if (!result) return reply.code(401).send({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
    return result;
  });

  app.get('/api/v1/auth/me', async (req: any, reply) => {
    const token = String(req.headers['x-staff-token'] || '');
    const user = await sessionUser(token);
    if (!user) return reply.code(401).send({ error: 'Unauthorized' });
    const ctx = req.tenantContext || {};
    return {
      user,
      tenant: {
        organization_id: ctx.organizationId || null,
        organization_name: ctx.organizationName || null,
        role: ctx.role || null,
        membership_id: ctx.membershipId || null,
        property_id: ctx.propertyId || null,
        property_name: ctx.property?.name || null,
        is_platform_admin: !!ctx.isPlatformAdmin,
        memberships: ctx.memberships || [],
      },
    };
  });

  app.post('/api/v1/auth/logout', async (req: any) => {
    await logout(String(req.headers['x-staff-token'] || ''));
    return { ok: true };
  });
}
