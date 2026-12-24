import { AsyncLocalStorage } from 'node:async_hooks';

export type TenantRequestContext = {
  userId?: string;
  username?: string;
  email?: string;
  name?: string;
  organizationId?: string;
  membershipId?: string;
  organizationName?: string;
  role?: 'owner' | 'admin' | 'manager' | 'agent' | 'viewer' | 'platform_admin';
  propertyId?: string;
  property?: Record<string, any> | null;
  isPlatformAdmin?: boolean;
  subscriptionActive?: boolean;
  subscriptionStatus?: string | null;
  memberships?: Array<Record<string, any>>;
  source?: 'session' | 'widget' | 'development' | 'webhook' | 'worker' | 'system';
  widgetKey?: string;
};

const storage = new AsyncLocalStorage<TenantRequestContext>();
export const runWithTenantContext = <T>(context: TenantRequestContext, fn: () => T): T =>
  storage.run(context, fn);
export const currentTenantContext = () => storage.getStore() ?? null;
