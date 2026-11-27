-- Hours the forecast does not decide: a window can carry the kind of staffing it sets.
--   MANUAL  the existing meaning: a schedule built with no forecast at all (Generate Schedule > fixed headcount)
--   DEFAULT hours that are not forecast: the forecast is ignored there and this many people are planned (also ignored on imported forecasts)
--   FLOOR   a minimum: the plan never goes below this many people in these hours, whatever the forecast needs
ALTER TABLE coverage_windows ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'MANUAL' CHECK (kind IN ('MANUAL', 'DEFAULT', 'FLOOR'));
CREATE INDEX IF NOT EXISTS coverage_windows_kind ON coverage_windows (tenant_id, wfm_group_id, kind);
