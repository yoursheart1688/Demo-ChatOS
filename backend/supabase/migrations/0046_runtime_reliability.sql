-- Runtime reliability: cross-process realtime, distributed rate limits, expiring media, Zalo app identity.
CREATE TABLE IF NOT EXISTS svc_platform.realtime_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_key text NOT NULL UNIQUE,
  organization_id uuid REFERENCES svc_tenant.organizations(id) ON DELETE SET NULL,
  property_id uuid NOT NULL REFERENCES svc_shop.properties(id) ON DELETE CASCADE,
  event_name text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS realtime_events_property_cursor_idx
  ON svc_platform.realtime_events(property_id,id);
ALTER TABLE svc_platform.realtime_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE svc_platform.realtime_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chatos_realtime_tenant ON svc_platform.realtime_events;
CREATE POLICY chatos_realtime_tenant ON svc_platform.realtime_events
  USING (current_setting('app.is_system',true)='true'
      OR current_setting('app.is_platform_admin',true)='true'
      OR property_id::text=NULLIF(current_setting('app.property_id',true),''))
  WITH CHECK (current_setting('app.is_system',true)='true'
      OR current_setting('app.is_platform_admin',true)='true'
      OR property_id::text=NULLIF(current_setting('app.property_id',true),''));

CREATE TABLE IF NOT EXISTS svc_platform.rate_limit_buckets (
  scope text NOT NULL,
  subject_hash text NOT NULL,
  hits integer NOT NULL DEFAULT 0 CHECK (hits >= 0),
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(scope,subject_hash)
);
CREATE INDEX IF NOT EXISTS rate_limit_buckets_expiry_idx ON svc_platform.rate_limit_buckets(expires_at);
ALTER TABLE svc_platform.rate_limit_buckets ENABLE ROW LEVEL SECURITY;
ALTER TABLE svc_platform.rate_limit_buckets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS chatos_rate_limit_system ON svc_platform.rate_limit_buckets;
CREATE POLICY chatos_rate_limit_system ON svc_platform.rate_limit_buckets
  USING (current_setting('app.is_system',true)='true')
  WITH CHECK (current_setting('app.is_system',true)='true');

ALTER TABLE svc_inbox.media_files ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE svc_inbox.media_files ADD COLUMN IF NOT EXISTS revoked_at timestamptz;
CREATE INDEX IF NOT EXISTS media_files_expiry_idx ON svc_inbox.media_files(expires_at) WHERE revoked_at IS NULL;
ALTER TABLE svc_channel.channel_accounts ADD COLUMN IF NOT EXISTS app_id text;

GRANT SELECT,INSERT,UPDATE,DELETE ON svc_platform.realtime_events,svc_platform.rate_limit_buckets TO chatos_app;
GRANT USAGE,SELECT ON SEQUENCE svc_platform.realtime_events_id_seq TO chatos_app;
