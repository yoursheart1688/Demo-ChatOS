// Shared authorization and typed business errors.
import { safeEqual } from './security.js';
import { FnbError } from './errors.js';

export function isStaffRequest(req: any) {
  const ctx = req?.tenantContext;
  if (ctx?.userId && ctx?.propertyId && ctx?.role) {
    if (ctx.role === 'viewer' && !['GET','HEAD','OPTIONS'].includes(String(req.method || 'GET').toUpperCase())) return false;
    return true;
  }
  const token = String(req?.headers?.['x-staff-token'] || '');
  const devToken = process.env.STAFF_TOKEN || 'demo-staff';
  return process.env.NODE_ENV !== 'production' && process.env.CHATOS_DEV_BYPASS === '1' && !!token && safeEqual(token, devToken);
}

export const staffOnly = (r: any, p: any) => {
  if (!isStaffRequest(r)) {
    p.code(401).send({ error: 'Unauthorized' });
    return false;
  }
  return true;
};

export const run = async (p: any, fn: () => Promise<any>) => {
  try {
    return await fn();
  } catch (e: any) {
    if (e instanceof FnbError) return p.code(e.statusCode).send({ error: e.message });
    throw e;
  }
};
