-- Telling an HR / payroll system about absences, and the history of changes to an approved absence.
--   hr_connections  where messages go (one per organisation) and whether it is switched on; the token is stored encrypted
--   hr_leave_map    our activity (vacation, sick, ...) -> the HR system's leave code
--   hr_links        a person -> their id in the HR system
--   hr_outbox       one message per recorded / changed / cancelled absence, with its state and attempts (these four are organisation-wide, read by the sender with the organisation id)
--   time_off_changes  each change of the activity on an approved request: old and new activity, reason, who, when, and the HR message it caused
CREATE TABLE IF NOT EXISTS hr_connections (
  org_id uuid PRIMARY KEY, provider text NOT NULL DEFAULT 'GENERIC' CHECK (provider IN ('GENERIC')), url text NOT NULL DEFAULT '', token text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT false, updated_by text, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS hr_leave_map (
  org_id uuid NOT NULL, time_off_type text NOT NULL CHECK (time_off_type IN ('VACATION','SICK','PERSONAL','HOLIDAY','TRAINING','LEAVE','OTHER')),
  code text NOT NULL CHECK (length(code) BETWEEN 1 AND 40), PRIMARY KEY (org_id, time_off_type));
CREATE TABLE IF NOT EXISTS hr_links (
  org_id uuid NOT NULL, employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE, external_id text NOT NULL CHECK (length(external_id) BETWEEN 1 AND 80),
  PRIMARY KEY (org_id, employee_id), UNIQUE (org_id, external_id));
CREATE TABLE IF NOT EXISTS hr_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, time_off_id uuid, employee_id uuid, action text NOT NULL CHECK (action IN ('CREATE','CHANGE','CANCEL')),
  payload jsonb NOT NULL DEFAULT '{}', state text NOT NULL CHECK (state IN ('PENDING','SENT','FAILED','NOT_LINKED','NOT_MAPPED')), why text,
  attempts int NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(), last_error text, created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz);
CREATE INDEX IF NOT EXISTS hr_outbox_due ON hr_outbox (state, next_attempt_at);
CREATE INDEX IF NOT EXISTS hr_outbox_org ON hr_outbox (org_id, created_at DESC);
CREATE TABLE IF NOT EXISTS time_off_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE, time_off_id uuid NOT NULL REFERENCES time_off(id) ON DELETE CASCADE,
  old_type text NOT NULL, new_type text NOT NULL, reason text NOT NULL, actor text NOT NULL, at timestamptz NOT NULL DEFAULT now(), hr_outbox_id uuid);
CREATE INDEX IF NOT EXISTS time_off_changes_req ON time_off_changes (tenant_id, time_off_id, at);
-- who recorded an absence on someone's behalf, and when it was recorded after the fact
ALTER TABLE time_off ADD COLUMN IF NOT EXISTS recorded_after_the_fact boolean NOT NULL DEFAULT false;
