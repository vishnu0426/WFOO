-- The two switches a call-volume source has: "Load past history" and "Keep today up to date".
-- today_on NULL means the usual behaviour for that kind of source: rows sent to us are accepted, picked-up files wait for review.
ALTER TABLE integration_connectors ADD COLUMN IF NOT EXISTS history_on boolean NOT NULL DEFAULT true;
ALTER TABLE integration_connectors ADD COLUMN IF NOT EXISTS today_on boolean;

-- A picked-up file can now also be saved straight in, or left unread because history is switched off.
ALTER TABLE integration_files DROP CONSTRAINT IF EXISTS integration_files_status_check;
ALTER TABLE integration_files ADD CONSTRAINT integration_files_status_check CHECK (status IN ('STAGED', 'NEEDS_ATTENTION', 'SAVED', 'SKIPPED'));
