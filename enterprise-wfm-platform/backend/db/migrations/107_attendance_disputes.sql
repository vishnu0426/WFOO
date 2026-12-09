-- An employee can dispute a problem shown on one of their own days (missed punch, late, early leave, still clocked in). A manager, or the supervisor of their team, accepts it (which
-- excuses the day through attendance_exceptions) or rejects it with an answer. One open dispute per person, day and kind.
CREATE TABLE IF NOT EXISTS attendance_disputes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id   uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  day           date NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('missed', 'late', 'early', 'open')),
  note          text NOT NULL CHECK (length(note) BETWEEN 3 AND 500),
  status        text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACCEPTED', 'REJECTED', 'WITHDRAWN')),
  response      text NOT NULL DEFAULT '',
  created_at    timestamptz NOT NULL DEFAULT now(),
  decided_by    text,
  decided_at    timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS attendance_disputes_open ON attendance_disputes (tenant_id, employee_id, day, kind) WHERE status = 'OPEN';
CREATE INDEX IF NOT EXISTS attendance_disputes_status ON attendance_disputes (tenant_id, status, created_at);
