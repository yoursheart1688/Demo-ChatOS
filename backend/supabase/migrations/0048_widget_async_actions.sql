-- Persist structured AI actions so async widget replies can render order/booking cards after polling.
BEGIN;
ALTER TABLE svc_inbox.messages ADD COLUMN IF NOT EXISTS assistant_action jsonb;
ALTER TABLE svc_inbox.messages ADD COLUMN IF NOT EXISTS assistant_action_at timestamptz;
CREATE INDEX IF NOT EXISTS messages_assistant_action_idx
  ON svc_inbox.messages(conversation_id, id)
  WHERE assistant_action IS NOT NULL;
COMMIT;
