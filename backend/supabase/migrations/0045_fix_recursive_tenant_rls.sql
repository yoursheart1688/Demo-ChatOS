-- Remove the widget-key exception from the organization/property mapping policy.
-- svc_shop.properties already has the widget-key capability check. Referencing properties
-- from organization_properties creates a circular RLS policy dependency.
BEGIN;
ALTER TABLE svc_tenant.organization_properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE svc_tenant.organization_properties FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chatos_tenant_isolation ON svc_tenant.organization_properties;
CREATE POLICY chatos_tenant_isolation ON svc_tenant.organization_properties
  USING (current_setting('app.is_system',true)='true'
    OR current_setting('app.is_platform_admin',true)='true'
    OR organization_id::text=NULLIF(current_setting('app.organization_id',true),''))
  WITH CHECK (current_setting('app.is_system',true)='true'
    OR current_setting('app.is_platform_admin',true)='true'
    OR organization_id::text=NULLIF(current_setting('app.organization_id',true),''));
COMMIT;
