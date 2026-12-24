-- Older media links predate expires_at. Give them the same finite lifetime as newly-created links.
-- The migration uses the documented default lifetime; the runtime setting controls new uploads.
BEGIN;
UPDATE svc_inbox.media_files
   SET expires_at = created_at + interval '365 days'
 WHERE expires_at IS NULL
   AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS media_files_active_expiry_idx
  ON svc_inbox.media_files(expires_at, created_at)
  WHERE revoked_at IS NULL AND expires_at IS NOT NULL;
COMMIT;
