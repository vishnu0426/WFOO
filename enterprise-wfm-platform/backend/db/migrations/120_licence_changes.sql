-- A plan change that takes something away waits for the end of the term; every change to a licence is written down.
ALTER TABLE wfm.licenses ADD COLUMN IF NOT EXISTS pending_plan text;
ALTER TABLE wfm.licenses ADD COLUMN IF NOT EXISTS pending_from timestamptz;

CREATE TABLE IF NOT EXISTS wfm.license_history (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES wfm.tenants(id) ON DELETE CASCADE,
  license_id    uuid NOT NULL REFERENCES wfm.licenses(id) ON DELETE CASCADE,
  changed_at    timestamptz NOT NULL DEFAULT now(),
  action        text NOT NULL,
  from_plan     text,
  to_plan       text,
  before_terms  jsonb,
  after_terms   jsonb NOT NULL,
  actor_kind    text NOT NULL CHECK (actor_kind IN ('PROVIDER', 'CUSTOMER', 'SYSTEM')),
  actor_name    text NOT NULL DEFAULT '',
  note          text NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS license_history_tenant ON wfm.license_history (tenant_id, changed_at DESC);

-- Extras are what was granted on top of the plan. They are recorded when granted, because subtracting the plan's limits cannot recover them from a licence
-- whose own limits sit below its plan's.
ALTER TABLE wfm.licenses ADD COLUMN IF NOT EXISTS extras jsonb NOT NULL DEFAULT '{}';

-- Existing licences: what approved requests added since the last approved plan change (which replaced everything before it), and, where we agreed
-- exceptions, whatever sits above the plan.
WITH last_move AS (
  SELECT tenant_id, max(reviewed_at) AS at FROM wfm.license_capacity_requests WHERE resource_type = 'PLAN' AND status = 'APPROVED' GROUP BY tenant_id
), granted AS (
  SELECT r.tenant_id, r.resource_type, r.additional_needed, r.requested_modules
  FROM wfm.license_capacity_requests r LEFT JOIN last_move m ON m.tenant_id = r.tenant_id
  WHERE r.status = 'APPROVED' AND r.resource_type <> 'PLAN' AND (m.at IS NULL OR r.reviewed_at > m.at)
)
UPDATE wfm.licenses l SET extras = jsonb_build_object(
  'maxEmployees', GREATEST((SELECT coalesce(sum(additional_needed), 0) FROM granted g WHERE g.tenant_id = l.tenant_id AND g.resource_type = 'EMPLOYEES'),
                           CASE WHEN l.custom_terms AND NOT p.is_custom THEN l.max_employees - p.seats_max ELSE 0 END, 0),
  'maxUsers',     GREATEST((SELECT coalesce(sum(additional_needed), 0) FROM granted g WHERE g.tenant_id = l.tenant_id AND g.resource_type = 'USERS'),
                           CASE WHEN l.custom_terms AND NOT p.is_custom THEN l.max_users - p.max_users ELSE 0 END, 0),
  'maxSites',     GREATEST((SELECT coalesce(sum(additional_needed), 0) FROM granted g WHERE g.tenant_id = l.tenant_id AND g.resource_type = 'SITES'),
                           CASE WHEN l.custom_terms AND NOT p.is_custom THEN l.max_sites - p.max_sites ELSE 0 END, 0),
  'maxWorkspaces', GREATEST((SELECT coalesce(sum(additional_needed), 0) FROM granted g WHERE g.tenant_id = l.tenant_id AND g.resource_type = 'WORKSPACES'),
                           CASE WHEN l.custom_terms AND NOT p.is_custom THEN l.max_workspaces - p.max_workspaces ELSE 0 END, 0),
  'modules', to_jsonb(ARRAY(
      SELECT unnest(g.requested_modules) FROM granted g WHERE g.tenant_id = l.tenant_id AND g.resource_type = 'MODULES'
      UNION
      SELECT m.module_code FROM wfm.license_modules m WHERE l.custom_terms AND NOT p.is_custom AND m.license_id = l.id AND m.enabled AND NOT (m.module_code = ANY(p.modules))
  )))
FROM wfm.plans p WHERE p.code = l.plan_tier;
