-- Database-level tenant isolation + AI usage ledger + durable inbox delivery.
-- The application uses SET LOCAL ROLE chatos_app for every Postgres transaction.
BEGIN;

DO $$
DECLARE
  v_table record;
  v_policy text;
  v_has_property boolean;
  v_has_conversation boolean;
  v_has_guest_profile boolean;
  v_has_room_type boolean;
  v_has_reservation boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'chatos_app') THEN
    CREATE ROLE chatos_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
  EXECUTE format('GRANT chatos_app TO %I', current_user);

  -- Tenant-owned operational data. Anything without a valid tenant predicate remains denied.
  FOR v_table IN
    SELECT n.nspname AS schema_name, c.relname AS table_name
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE c.relkind='r'
       AND n.nspname IN ('public','svc_shop','svc_order','svc_booking','svc_inbox','svc_customer','svc_channel','svc_ai')
  LOOP
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=v_table.schema_name AND table_name=v_table.table_name AND column_name='property_id') INTO v_has_property;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=v_table.schema_name AND table_name=v_table.table_name AND column_name='conversation_id') INTO v_has_conversation;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=v_table.schema_name AND table_name=v_table.table_name AND column_name='guest_profile_id') INTO v_has_guest_profile;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=v_table.schema_name AND table_name=v_table.table_name AND column_name='room_type_id') INTO v_has_room_type;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=v_table.schema_name AND table_name=v_table.table_name AND column_name='reservation_id') INTO v_has_reservation;

    IF v_table.schema_name='svc_shop' AND v_table.table_name='properties' THEN
      EXECUTE 'ALTER TABLE svc_shop.properties ENABLE ROW LEVEL SECURITY';
      EXECUTE 'ALTER TABLE svc_shop.properties FORCE ROW LEVEL SECURITY';
      EXECUTE 'DROP POLICY IF EXISTS chatos_tenant_isolation ON svc_shop.properties';
      EXECUTE $p$CREATE POLICY chatos_tenant_isolation ON svc_shop.properties
        USING (current_setting('app.is_system',true)='true'
          OR current_setting('app.is_platform_admin',true)='true'
          OR id::text=NULLIF(current_setting('app.property_id',true),'')
          OR (NULLIF(current_setting('app.widget_key',true),'') IS NOT NULL AND public_api_key::text=current_setting('app.widget_key',true))
          OR EXISTS (
            SELECT 1 FROM svc_tenant.organization_properties op
            JOIN svc_tenant.memberships m ON m.organization_id=op.organization_id
            WHERE op.property_id=id AND m.user_id::text=NULLIF(current_setting('app.user_id',true),'')
              AND m.status='active' AND (m.role IN ('owner','admin') OR EXISTS (
                SELECT 1 FROM svc_tenant.membership_properties mp
                 WHERE mp.membership_id=m.id AND mp.property_id=id
              ))
          ))
        WITH CHECK (current_setting('app.is_system',true)='true'
          OR current_setting('app.is_platform_admin',true)='true'
          OR id::text=NULLIF(current_setting('app.property_id',true),'')
          OR EXISTS (
            SELECT 1 FROM svc_tenant.memberships m
             WHERE m.organization_id::text=NULLIF(current_setting('app.organization_id',true),'')
               AND m.user_id::text=NULLIF(current_setting('app.user_id',true),'')
               AND m.status='active' AND m.role IN ('owner','admin')
          ))$p$;
    ELSIF v_has_property THEN
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
      EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
      EXECUTE format('DROP POLICY IF EXISTS chatos_tenant_isolation ON %I.%I', v_table.schema_name, v_table.table_name);
      v_policy := format(
        'CREATE POLICY chatos_tenant_isolation ON %I.%I USING (current_setting(''app.is_system'',true)=''true'' OR current_setting(''app.is_platform_admin'',true)=''true'' OR property_id::text=NULLIF(current_setting(''app.property_id'',true),'''')) WITH CHECK (current_setting(''app.is_system'',true)=''true'' OR current_setting(''app.is_platform_admin'',true)=''true'' OR property_id::text=NULLIF(current_setting(''app.property_id'',true),''''))',
        v_table.schema_name, v_table.table_name
      );
      EXECUTE v_policy;
    ELSIF v_has_conversation THEN
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
      EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
      EXECUTE format('DROP POLICY IF EXISTS chatos_tenant_isolation ON %I.%I', v_table.schema_name, v_table.table_name);
      v_policy := format(
        'CREATE POLICY chatos_tenant_isolation ON %I.%I USING (current_setting(''app.is_system'',true)=''true'' OR current_setting(''app.is_platform_admin'',true)=''true'' OR EXISTS (SELECT 1 FROM svc_inbox.conversations c WHERE c.id=conversation_id AND c.property_id::text=NULLIF(current_setting(''app.property_id'',true),''''))) WITH CHECK (current_setting(''app.is_system'',true)=''true'' OR current_setting(''app.is_platform_admin'',true)=''true'' OR EXISTS (SELECT 1 FROM svc_inbox.conversations c WHERE c.id=conversation_id AND c.property_id::text=NULLIF(current_setting(''app.property_id'',true),'''')))',
        v_table.schema_name, v_table.table_name
      );
      EXECUTE v_policy;
    ELSIF v_has_guest_profile THEN
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
      EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
      EXECUTE format('DROP POLICY IF EXISTS chatos_tenant_isolation ON %I.%I', v_table.schema_name, v_table.table_name);
      v_policy := format(
        'CREATE POLICY chatos_tenant_isolation ON %I.%I USING (current_setting(''app.is_system'',true)=''true'' OR current_setting(''app.is_platform_admin'',true)=''true'' OR EXISTS (SELECT 1 FROM svc_customer.guest_profiles gp WHERE gp.id=guest_profile_id AND gp.property_id::text=NULLIF(current_setting(''app.property_id'',true),''''))) WITH CHECK (current_setting(''app.is_system'',true)=''true'' OR current_setting(''app.is_platform_admin'',true)=''true'' OR EXISTS (SELECT 1 FROM svc_customer.guest_profiles gp WHERE gp.id=guest_profile_id AND gp.property_id::text=NULLIF(current_setting(''app.property_id'',true),'''')))',
        v_table.schema_name, v_table.table_name
      );
      EXECUTE v_policy;
    ELSIF v_has_room_type THEN
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
      EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
      EXECUTE format('DROP POLICY IF EXISTS chatos_tenant_isolation ON %I.%I', v_table.schema_name, v_table.table_name);
      v_policy := format(
        'CREATE POLICY chatos_tenant_isolation ON %I.%I USING (current_setting(''app.is_system'',true)=''true'' OR current_setting(''app.is_platform_admin'',true)=''true'' OR EXISTS (SELECT 1 FROM public.room_types rt WHERE rt.id=room_type_id AND rt.property_id::text=NULLIF(current_setting(''app.property_id'',true),''''))) WITH CHECK (current_setting(''app.is_system'',true)=''true'' OR current_setting(''app.is_platform_admin'',true)=''true'' OR EXISTS (SELECT 1 FROM public.room_types rt WHERE rt.id=room_type_id AND rt.property_id::text=NULLIF(current_setting(''app.property_id'',true),'''')))',
        v_table.schema_name, v_table.table_name
      );
      EXECUTE v_policy;
    ELSIF v_has_reservation THEN
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
      EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
      EXECUTE format('DROP POLICY IF EXISTS chatos_tenant_isolation ON %I.%I', v_table.schema_name, v_table.table_name);
      v_policy := format(
        'CREATE POLICY chatos_tenant_isolation ON %I.%I USING (current_setting(''app.is_system'',true)=''true'' OR current_setting(''app.is_platform_admin'',true)=''true'' OR EXISTS (SELECT 1 FROM public.reservations r WHERE r.id=reservation_id AND r.property_id::text=NULLIF(current_setting(''app.property_id'',true),''''))) WITH CHECK (current_setting(''app.is_system'',true)=''true'' OR current_setting(''app.is_platform_admin'',true)=''true'' OR EXISTS (SELECT 1 FROM public.reservations r WHERE r.id=reservation_id AND r.property_id::text=NULLIF(current_setting(''app.property_id'',true),'''')))',
        v_table.schema_name, v_table.table_name
      );
      EXECUTE v_policy;
    ELSIF v_table.schema_name='public' AND v_table.table_name='webhook_events' THEN
      EXECUTE 'ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY';
      EXECUTE 'ALTER TABLE public.webhook_events FORCE ROW LEVEL SECURITY';
      EXECUTE 'DROP POLICY IF EXISTS chatos_system_only ON public.webhook_events';
      EXECUTE 'CREATE POLICY chatos_system_only ON public.webhook_events USING (current_setting(''app.is_system'',true)=''true'') WITH CHECK (current_setting(''app.is_system'',true)=''true'')';
    ELSIF NOT (v_table.schema_name='public' AND v_table.table_name='hostia_migrations') THEN
      -- Fail closed for future tables that do not declare a tenant locator.
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
      EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
      EXECUTE format('DROP POLICY IF EXISTS chatos_system_only ON %I.%I', v_table.schema_name, v_table.table_name);
      EXECUTE format('CREATE POLICY chatos_system_only ON %I.%I USING (current_setting(''app.is_system'',true)=''true'') WITH CHECK (current_setting(''app.is_system'',true)=''true'')', v_table.schema_name, v_table.table_name);
    END IF;
  END LOOP;

  -- Tenant registry and access-control rows. Identity records remain global in svc_auth,
  -- but organization membership, branch grants and invitations are DB-isolated as well.
  ALTER TABLE svc_auth.staff_users ENABLE ROW LEVEL SECURITY;
  ALTER TABLE svc_auth.staff_users FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS chatos_system_only ON svc_auth.staff_users;
  DROP POLICY IF EXISTS chatos_staff_users_read ON svc_auth.staff_users;
  DROP POLICY IF EXISTS chatos_staff_users_system_write ON svc_auth.staff_users;
  -- Identity rows are global, but tenant staff can only see accounts that have a
  -- membership in the active organization. Account creation/password/session writes
  -- remain restricted to the trusted system context.
  CREATE POLICY chatos_staff_users_read ON svc_auth.staff_users
    FOR SELECT
    USING (current_setting('app.is_system',true)='true'
      OR current_setting('app.is_platform_admin',true)='true'
      OR EXISTS (SELECT 1 FROM svc_tenant.memberships m
          WHERE m.user_id=staff_users.id AND m.organization_id::text=NULLIF(current_setting('app.organization_id',true),'')
            AND m.status='active'));
  CREATE POLICY chatos_staff_users_system_write ON svc_auth.staff_users
    FOR ALL
    USING (current_setting('app.is_system',true)='true')
    WITH CHECK (current_setting('app.is_system',true)='true');

  ALTER TABLE svc_auth.staff_sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE svc_auth.staff_sessions FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS chatos_system_only ON svc_auth.staff_sessions;
  CREATE POLICY chatos_system_only ON svc_auth.staff_sessions
    USING (current_setting('app.is_system',true)='true')
    WITH CHECK (current_setting('app.is_system',true)='true');

  ALTER TABLE svc_tenant.organizations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE svc_tenant.organizations FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS chatos_tenant_isolation ON svc_tenant.organizations;
  CREATE POLICY chatos_tenant_isolation ON svc_tenant.organizations
    USING (current_setting('app.is_system',true)='true'
      OR current_setting('app.is_platform_admin',true)='true'
      OR id::text=NULLIF(current_setting('app.organization_id',true),''))
    WITH CHECK (current_setting('app.is_system',true)='true'
      OR current_setting('app.is_platform_admin',true)='true'
      OR id::text=NULLIF(current_setting('app.organization_id',true),''));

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

  ALTER TABLE svc_tenant.memberships ENABLE ROW LEVEL SECURITY;
  ALTER TABLE svc_tenant.memberships FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS chatos_tenant_isolation ON svc_tenant.memberships;
  CREATE POLICY chatos_tenant_isolation ON svc_tenant.memberships
    USING (current_setting('app.is_system',true)='true'
      OR current_setting('app.is_platform_admin',true)='true'
      OR organization_id::text=NULLIF(current_setting('app.organization_id',true),''))
    WITH CHECK (current_setting('app.is_system',true)='true'
      OR current_setting('app.is_platform_admin',true)='true'
      OR organization_id::text=NULLIF(current_setting('app.organization_id',true),''));

  ALTER TABLE svc_tenant.membership_properties ENABLE ROW LEVEL SECURITY;
  ALTER TABLE svc_tenant.membership_properties FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS chatos_tenant_isolation ON svc_tenant.membership_properties;
  CREATE POLICY chatos_tenant_isolation ON svc_tenant.membership_properties
    USING (current_setting('app.is_system',true)='true'
      OR current_setting('app.is_platform_admin',true)='true'
      OR EXISTS (SELECT 1 FROM svc_tenant.memberships m
          WHERE m.id=membership_id AND m.organization_id::text=NULLIF(current_setting('app.organization_id',true),'')))
    WITH CHECK (current_setting('app.is_system',true)='true'
      OR current_setting('app.is_platform_admin',true)='true'
      OR EXISTS (SELECT 1 FROM svc_tenant.memberships m
          WHERE m.id=membership_id AND m.organization_id::text=NULLIF(current_setting('app.organization_id',true),'')));

  ALTER TABLE svc_platform.platform_admins ENABLE ROW LEVEL SECURITY;
  ALTER TABLE svc_platform.platform_admins FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS chatos_platform_admin_only ON svc_platform.platform_admins;
  CREATE POLICY chatos_platform_admin_only ON svc_platform.platform_admins
    USING (current_setting('app.is_system',true)='true' OR current_setting('app.is_platform_admin',true)='true')
    WITH CHECK (current_setting('app.is_system',true)='true' OR current_setting('app.is_platform_admin',true)='true');

  -- Plan catalogue is readable by all tenants but mutable only by trusted platform code.
  ALTER TABLE svc_platform.plans ENABLE ROW LEVEL SECURITY;
  ALTER TABLE svc_platform.plans FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS chatos_plans_read ON svc_platform.plans;
  DROP POLICY IF EXISTS chatos_plans_system_write ON svc_platform.plans;
  CREATE POLICY chatos_plans_read ON svc_platform.plans FOR SELECT USING (true);
  CREATE POLICY chatos_plans_system_write ON svc_platform.plans FOR ALL
    USING (current_setting('app.is_system',true)='true' OR current_setting('app.is_platform_admin',true)='true')
    WITH CHECK (current_setting('app.is_system',true)='true' OR current_setting('app.is_platform_admin',true)='true');

  ALTER TABLE svc_tenant.invitations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE svc_tenant.invitations FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS chatos_tenant_isolation ON svc_tenant.invitations;
  CREATE POLICY chatos_tenant_isolation ON svc_tenant.invitations
    USING (current_setting('app.is_system',true)='true'
      OR current_setting('app.is_platform_admin',true)='true'
      OR organization_id::text=NULLIF(current_setting('app.organization_id',true),''))
    WITH CHECK (current_setting('app.is_system',true)='true'
      OR current_setting('app.is_platform_admin',true)='true'
      OR organization_id::text=NULLIF(current_setting('app.organization_id',true),''));

  -- SaaS control-plane rows that contain tenant billing/usage data.
  FOR v_table IN
    SELECT * FROM (VALUES
      ('svc_platform','subscriptions','organization_id'),
      ('svc_platform','invoices','organization_id'),
      ('svc_platform','usage_events','organization_id'),
      ('svc_platform','audit_logs','organization_id'),
      ('svc_platform','outbox_events','organization_id'),
      ('svc_platform','jobs','organization_id')
    ) AS t(schema_name,table_name,tenant_column)
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
    EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', v_table.schema_name, v_table.table_name);
    EXECUTE format('DROP POLICY IF EXISTS chatos_tenant_isolation ON %I.%I', v_table.schema_name, v_table.table_name);
    v_policy := format(
      'CREATE POLICY chatos_tenant_isolation ON %I.%I USING (current_setting(''app.is_system'',true)=''true'' OR current_setting(''app.is_platform_admin'',true)=''true'' OR (%I)::text=NULLIF(current_setting(''app.organization_id'',true),'''')) WITH CHECK (current_setting(''app.is_system'',true)=''true'' OR current_setting(''app.is_platform_admin'',true)=''true'' OR (%I)::text=NULLIF(current_setting(''app.organization_id'',true),''''))',
      v_table.schema_name, v_table.table_name, v_table.tenant_column, v_table.tenant_column
    );
    EXECUTE v_policy;
  END LOOP;

  -- Let the runtime role operate only in application schemas; it is deliberately not an owner.
  GRANT USAGE ON SCHEMA public,svc_auth,svc_shop,svc_order,svc_booking,svc_inbox,svc_customer,svc_channel,svc_ai,svc_tenant,svc_platform TO chatos_app;
  GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public,svc_auth,svc_shop,svc_order,svc_booking,svc_inbox,svc_customer,svc_channel,svc_ai,svc_tenant,svc_platform TO chatos_app;
  GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public,svc_auth,svc_shop,svc_order,svc_booking,svc_inbox,svc_customer,svc_channel,svc_ai,svc_tenant,svc_platform TO chatos_app;
  -- The application only needs to read the migration marker after bootstrap; it must not
  -- be able to alter migration history through a normal request path.
  REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON public.hostia_migrations FROM chatos_app;
  GRANT SELECT ON public.hostia_migrations TO chatos_app;
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO chatos_app', current_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO chatos_app', current_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA svc_auth GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO chatos_app', current_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA svc_shop GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO chatos_app', current_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA svc_order GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO chatos_app', current_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA svc_booking GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO chatos_app', current_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA svc_inbox GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO chatos_app', current_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA svc_customer GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO chatos_app', current_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA svc_channel GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO chatos_app', current_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA svc_ai GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO chatos_app', current_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA svc_tenant GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO chatos_app', current_user);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA svc_platform GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO chatos_app', current_user);
END $$;

ALTER TABLE svc_inbox.messages ADD COLUMN IF NOT EXISTS inbound_idempotency_key text;
ALTER TABLE svc_inbox.messages ADD COLUMN IF NOT EXISTS outbound_idempotency_key text;
ALTER TABLE svc_inbox.messages ADD COLUMN IF NOT EXISTS send_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE svc_inbox.messages ADD COLUMN IF NOT EXISTS send_started_at timestamptz;
ALTER TABLE svc_inbox.messages DROP CONSTRAINT IF EXISTS messages_delivery_status_check;
ALTER TABLE svc_inbox.messages ADD CONSTRAINT messages_delivery_status_check
  CHECK (delivery_status IN ('queued','sending','sent','delivered','read','failed','unknown'));
CREATE UNIQUE INDEX IF NOT EXISTS messages_inbound_key_idx
  ON svc_inbox.messages(conversation_id,inbound_idempotency_key) WHERE inbound_idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS messages_outbound_key_idx
  ON svc_inbox.messages(conversation_id,outbound_idempotency_key) WHERE outbound_idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS messages_delivery_queue_idx
  ON svc_inbox.messages(delivery_status,send_started_at) WHERE direction='out';

CREATE TABLE IF NOT EXISTS svc_platform.ai_usage_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES svc_tenant.organizations(id) ON DELETE CASCADE,
  property_id uuid REFERENCES svc_shop.properties(id) ON DELETE SET NULL,
  conversation_id uuid,
  message_id bigint,
  operation text NOT NULL CHECK (operation IN ('reply','translation','transcription','embedding','other')),
  provider text NOT NULL,
  model text NOT NULL,
  input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens>=0),
  output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens>=0),
  audio_bytes bigint NOT NULL DEFAULT 0 CHECK (audio_bytes>=0),
  estimated_cost_usd numeric(18,8),
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','settled','failed','unknown')),
  idempotency_key text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  UNIQUE(organization_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS ai_usage_org_time_idx ON svc_platform.ai_usage_events(organization_id,created_at DESC);
CREATE INDEX IF NOT EXISTS ai_usage_property_time_idx ON svc_platform.ai_usage_events(property_id,created_at DESC);

CREATE TABLE IF NOT EXISTS svc_platform.ai_budgets (
  organization_id uuid PRIMARY KEY REFERENCES svc_tenant.organizations(id) ON DELETE CASCADE,
  monthly_limit_usd numeric(18,6),
  hard_limit boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (monthly_limit_usd IS NULL OR monthly_limit_usd>=0)
);
ALTER TABLE svc_platform.ai_usage_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE svc_platform.ai_usage_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chatos_tenant_isolation ON svc_platform.ai_usage_events;
CREATE POLICY chatos_tenant_isolation ON svc_platform.ai_usage_events
  USING (current_setting('app.is_system',true)='true' OR current_setting('app.is_platform_admin',true)='true'
    OR organization_id::text=NULLIF(current_setting('app.organization_id',true),''))
  WITH CHECK (current_setting('app.is_system',true)='true' OR current_setting('app.is_platform_admin',true)='true'
    OR organization_id::text=NULLIF(current_setting('app.organization_id',true),''));
ALTER TABLE svc_platform.ai_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE svc_platform.ai_budgets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chatos_tenant_isolation ON svc_platform.ai_budgets;
DROP POLICY IF EXISTS chatos_ai_budget_read ON svc_platform.ai_budgets;
DROP POLICY IF EXISTS chatos_ai_budget_manage ON svc_platform.ai_budgets;
CREATE POLICY chatos_ai_budget_read ON svc_platform.ai_budgets FOR SELECT
  USING (current_setting('app.is_system',true)='true' OR current_setting('app.is_platform_admin',true)='true'
    OR organization_id::text=NULLIF(current_setting('app.organization_id',true),''));
CREATE POLICY chatos_ai_budget_manage ON svc_platform.ai_budgets FOR ALL
  USING (current_setting('app.is_system',true)='true' OR current_setting('app.is_platform_admin',true)='true'
    OR (organization_id::text=NULLIF(current_setting('app.organization_id',true),'')
      AND current_setting('app.role',true) IN ('owner','admin')))
  WITH CHECK (current_setting('app.is_system',true)='true' OR current_setting('app.is_platform_admin',true)='true'
    OR (organization_id::text=NULLIF(current_setting('app.organization_id',true),'')
      AND current_setting('app.role',true) IN ('owner','admin')));
GRANT SELECT,INSERT,UPDATE,DELETE ON svc_platform.ai_usage_events,svc_platform.ai_budgets TO chatos_app;
GRANT USAGE,SELECT ON SEQUENCE svc_platform.ai_usage_events_id_seq TO chatos_app;

COMMIT;
