-- Planned hiring classes: a group of new hires who train together, then ramp up to full productivity. They are counted in the headcount plan month by month.
CREATE TABLE IF NOT EXISTS hiring_classes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  wfm_group_id  uuid NOT NULL REFERENCES wfm_groups(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  start_day     date NOT NULL,
  size          int  NOT NULL CHECK (size BETWEEN 1 AND 5000),
  training_weeks int NOT NULL DEFAULT 4 CHECK (training_weeks BETWEEN 0 AND 26),
  ramp_weeks    int  NOT NULL DEFAULT 8 CHECK (ramp_weeks BETWEEN 0 AND 52),
  start_productivity_pct int NOT NULL DEFAULT 50 CHECK (start_productivity_pct BETWEEN 0 AND 100),
  training_dropout_pct   int NOT NULL DEFAULT 10 CHECK (training_dropout_pct BETWEEN 0 AND 90),
  created_by    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hiring_classes_group ON hiring_classes (tenant_id, wfm_group_id, start_day);
