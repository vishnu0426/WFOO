-- Some databases record 056 as applied but have no adherence_days (the table joined that file after it had already run there). Without it adherence history,
-- and the adherence and shrinkage reports, fail. Does nothing where the table exists.
CREATE TABLE IF NOT EXISTS adherence_days (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  wfm_group_id uuid NOT NULL REFERENCES wfm_groups(id) ON DELETE CASCADE,
  day          date NOT NULL,
  built_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (wfm_group_id, day)
);
