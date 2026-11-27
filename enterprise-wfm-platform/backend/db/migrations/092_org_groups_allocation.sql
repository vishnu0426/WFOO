-- Organizational groups, and the allocation of agents' time between queues.
--
--   org_groups          a named bundle that cuts across scheduling (WFM) groups, for organising people and for reporting: "Nairobi site", "Tier 2 support".
--   org_group_groups    the scheduling groups in a bundle. Its queues are the queues of those groups.
--   org_group_people    people added to a bundle by name (supervisors who oversee it, or anyone who belongs to it but is not in one of its groups).
--                       A bundle's agents and supervisors are the people added by name plus everyone eligible for one of its groups, split by the supervisor mark.
--
--   wfm_groups.allocation_enabled   when on, supervisors and admins can say what percentage of a person's planned work goes to each queue of the group.
--   agent_queue_allocation          those percentages. They are information only: they do not change routing, staffing or the schedule.
--                                   A person's percentages in one group add up to at most 100; what is left is simply not assigned.
CREATE TABLE IF NOT EXISTS org_groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS org_group_groups (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  org_group_id uuid NOT NULL REFERENCES org_groups(id) ON DELETE CASCADE,
  wfm_group_id uuid NOT NULL REFERENCES wfm_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (org_group_id, wfm_group_id)
);
CREATE INDEX IF NOT EXISTS org_group_groups_group ON org_group_groups (tenant_id, wfm_group_id);

CREATE TABLE IF NOT EXISTS org_group_people (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  org_group_id uuid NOT NULL REFERENCES org_groups(id) ON DELETE CASCADE,
  employee_id  uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  PRIMARY KEY (org_group_id, employee_id)
);
CREATE INDEX IF NOT EXISTS org_group_people_emp ON org_group_people (tenant_id, employee_id);

ALTER TABLE wfm_groups ADD COLUMN IF NOT EXISTS allocation_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS agent_queue_allocation (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  wfm_group_id uuid NOT NULL REFERENCES wfm_groups(id) ON DELETE CASCADE,
  employee_id  uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  queue_id     uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  percent      numeric(5,2) NOT NULL CHECK (percent > 0 AND percent <= 100),
  updated_by   text,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (employee_id, queue_id)
);
CREATE INDEX IF NOT EXISTS agent_queue_allocation_group ON agent_queue_allocation (tenant_id, wfm_group_id);
