-- The reporting module: measured contact results, who was in which team when, saved views, sharing, richer timetables, background exports, a record of exports,
-- and a list of which days changed (so a BI tool can reload only those).

-- What the phone system measured, when it can tell us. Empty means "not measured", never zero.
ALTER TABLE interval_history ADD COLUMN IF NOT EXISTS answered int CHECK (answered IS NULL OR answered >= 0);
ALTER TABLE interval_history ADD COLUMN IF NOT EXISTS answered_in_target int CHECK (answered_in_target IS NULL OR answered_in_target >= 0);
ALTER TABLE interval_history ADD COLUMN IF NOT EXISTS asa_sec numeric(9,1) CHECK (asa_sec IS NULL OR asa_sec >= 0);

-- A past month's figures belong to the team the person was in then, not the team they are in now.
CREATE TABLE IF NOT EXISTS employee_team_history (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  from_day    date NOT NULL,
  team_id     uuid,
  PRIMARY KEY (employee_id, from_day)
);
INSERT INTO employee_team_history (tenant_id, employee_id, from_day, team_id)
SELECT tenant_id, id, DATE '1900-01-01', team_id FROM employees ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION record_team_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO wfm.employee_team_history (tenant_id, employee_id, from_day, team_id) VALUES (NEW.tenant_id, NEW.id, DATE '1900-01-01', NEW.team_id) ON CONFLICT DO NOTHING;
  ELSIF NEW.team_id IS DISTINCT FROM OLD.team_id THEN
    INSERT INTO wfm.employee_team_history (tenant_id, employee_id, from_day, team_id) VALUES (NEW.tenant_id, NEW.id, current_date, NEW.team_id)
      ON CONFLICT (employee_id, from_day) DO UPDATE SET team_id = EXCLUDED.team_id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS employees_team_history ON employees;
CREATE TRIGGER employees_team_history AFTER INSERT OR UPDATE OF team_id ON employees FOR EACH ROW EXECUTE FUNCTION record_team_change();

-- A person's saved filters for a report, and the reports they starred.
CREATE TABLE IF NOT EXISTS report_views (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report      text NOT NULL,
  name        text NOT NULL DEFAULT '',            -- '' = the star on the report itself
  params      jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, report, name)
);

-- Saved builder reports: who may open them. Existing ones stay visible to everyone who could see them.
ALTER TABLE adhoc_reports ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'EVERYONE' CHECK (visibility IN ('PRIVATE', 'ROLES', 'EVERYONE'));
ALTER TABLE adhoc_reports ADD COLUMN IF NOT EXISTS shared_roles text[] NOT NULL DEFAULT '{}';
ALTER TABLE adhoc_reports ADD COLUMN IF NOT EXISTS created_by_id uuid;
ALTER TABLE adhoc_reports ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE adhoc_reports DROP CONSTRAINT IF EXISTS adhoc_reports_tenant_id_name_key;

-- Timetables: any report (ready or saved), its filters, "only send when", and where else to post it.
ALTER TABLE report_schedules DROP CONSTRAINT IF EXISTS report_schedules_report_check;
ALTER TABLE report_schedules ADD COLUMN IF NOT EXISTS params jsonb NOT NULL DEFAULT '{}';
ALTER TABLE report_schedules ADD COLUMN IF NOT EXISTS condition jsonb;
ALTER TABLE report_schedules DROP CONSTRAINT IF EXISTS report_schedules_format_check;
ALTER TABLE report_schedules ADD CONSTRAINT report_schedules_format_check CHECK (format IN ('CSV', 'PDF', 'BOTH', 'XLSX'));
ALTER TABLE report_runs DROP CONSTRAINT IF EXISTS report_runs_status_check;
ALTER TABLE report_runs ADD CONSTRAINT report_runs_status_check CHECK (status IN ('OK', 'FAILED', 'SKIPPED'));
ALTER TABLE report_runs ADD COLUMN IF NOT EXISTS xlsx text;                  -- base64
ALTER TABLE report_runs ADD COLUMN IF NOT EXISTS delivery_note text;

-- A large export made in the background.
CREATE TABLE IF NOT EXISTS report_jobs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report      text NOT NULL,
  title       text NOT NULL,
  params      jsonb NOT NULL,
  format      text NOT NULL CHECK (format IN ('CSV', 'XLSX', 'PDF')),
  status      text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'DONE', 'FAILED')),
  row_count   int,
  error       text,
  file        text,                                -- base64
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS report_jobs_user ON report_jobs (tenant_id, user_id, created_at DESC);

-- Who took data out.
CREATE TABLE IF NOT EXISTS report_exports (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  at          timestamptz NOT NULL DEFAULT now(),
  actor       text NOT NULL,
  channel     text NOT NULL,                       -- SCREEN, EMAIL, API, ODATA, JOB
  report      text NOT NULL,
  format      text NOT NULL,
  row_count   int NOT NULL DEFAULT 0,
  error       text
);
CREATE INDEX IF NOT EXISTS report_exports_at ON report_exports (tenant_id, at DESC);

-- Which days of which dataset changed, and when. A BI tool asks "what changed since" and reloads those days, which also covers deleted rows.
CREATE TABLE IF NOT EXISTS bi_changes (
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  dataset     text NOT NULL,
  day         date NOT NULL,                       -- 1900-01-01 for a dataset that is not split by day
  changed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, dataset, day)
);

-- one function for every table: the trigger names the dataset and the column that holds the day ('' when there is none)
CREATE OR REPLACE FUNCTION record_bi_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  day_expr text := CASE WHEN TG_ARGV[1] = '' THEN 'DATE ''1900-01-01''' ELSE quote_ident(TG_ARGV[1]) || '::date' END;
BEGIN
  -- a tenant being deleted takes its rows with it: nothing to record then
  EXECUTE format('INSERT INTO wfm.bi_changes (tenant_id, dataset, day, changed_at) SELECT d.tenant_id, %L, d.day, clock_timestamp() FROM (SELECT DISTINCT c.tenant_id, %s AS day FROM changed c WHERE EXISTS (SELECT 1 FROM wfm.tenants t WHERE t.id = c.tenant_id)) d
                  ON CONFLICT (tenant_id, dataset, day) DO UPDATE SET changed_at = EXCLUDED.changed_at', TG_ARGV[0], day_expr);
  RETURN NULL;
END $$;

DO $$
DECLARE
  s record;
BEGIN
  FOR s IN SELECT * FROM (VALUES ('interval_history', 'history', 'day'), ('schedule_shifts', 'shifts', 'day'), ('time_off', 'time_off', 'start_day'), ('adherence_daily', 'adherence', 'day'),
                                 ('forecast_intervals', 'forecast', 'day'), ('employees', 'employees', ''), ('attendance_punches', 'punches', 'day'), ('agent_state_events', 'agent_states', 'at'),
                                 ('adherence_exceptions', 'exceptions', 'day')) AS v(tbl, dataset, col)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS bi_ins ON %I', s.tbl);
    EXECUTE format('DROP TRIGGER IF EXISTS bi_upd ON %I', s.tbl);
    EXECUTE format('DROP TRIGGER IF EXISTS bi_del ON %I', s.tbl);
    EXECUTE format('DROP TRIGGER IF EXISTS bi_upd_old ON %I', s.tbl);
    EXECUTE format('CREATE TRIGGER bi_ins AFTER INSERT ON %I REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION record_bi_change(%L, %L)', s.tbl, s.dataset, s.col);
    EXECUTE format('CREATE TRIGGER bi_upd AFTER UPDATE ON %I REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION record_bi_change(%L, %L)', s.tbl, s.dataset, s.col);
    -- a row moved to another day changes the day it left as well
    EXECUTE format('CREATE TRIGGER bi_upd_old AFTER UPDATE ON %I REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION record_bi_change(%L, %L)', s.tbl, s.dataset, s.col);
    EXECUTE format('CREATE TRIGGER bi_del AFTER DELETE ON %I REFERENCING OLD TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION record_bi_change(%L, %L)', s.tbl, s.dataset, s.col);
  END LOOP;
END $$;

-- publishing, withdrawing or archiving a version changes what the export shows for its days, though its rows do not move
CREATE OR REPLACE FUNCTION record_bi_version() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  first_day date; last_day date;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'schedule_versions' THEN first_day := NEW.period_start; last_day := NEW.period_end; ELSE first_day := NEW.from_day; last_day := NEW.to_day; END IF;
  IF first_day IS NULL OR last_day IS NULL THEN RETURN NEW; END IF;
  INSERT INTO wfm.bi_changes (tenant_id, dataset, day, changed_at)
    SELECT NEW.tenant_id, TG_ARGV[0], d::date, clock_timestamp() FROM generate_series(first_day, LEAST(last_day, first_day + 800), interval '1 day') d
    ON CONFLICT (tenant_id, dataset, day) DO UPDATE SET changed_at = EXCLUDED.changed_at;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS bi_version ON schedule_versions;
CREATE TRIGGER bi_version AFTER UPDATE OF status ON schedule_versions FOR EACH ROW EXECUTE FUNCTION record_bi_version('shifts');
DROP TRIGGER IF EXISTS bi_version ON forecast_versions;
CREATE TRIGGER bi_version AFTER UPDATE OF status ON forecast_versions FOR EACH ROW EXECUTE FUNCTION record_bi_version('forecast');
