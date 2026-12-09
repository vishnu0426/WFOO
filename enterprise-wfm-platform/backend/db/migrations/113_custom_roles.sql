-- Roles a customer creates, and permissions for reports and pay.
--
-- A custom role sits on a built-in "base" role: users.role keeps the base (which decides built-in behaviour, such as the employee portal for AGENT), and
-- users.custom_role, when set, decides the permissions. role_permissions holds the rows for both kinds, keyed by the role's code.
CREATE TABLE IF NOT EXISTS custom_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code        text NOT NULL,
  name        text NOT NULL,
  description text NOT NULL DEFAULT '',
  base_role   text NOT NULL CHECK (base_role IN ('WFM_MANAGER','FORECAST_PLANNER','SCHEDULER','SUPERVISOR_RTA','ANALYST','AGENT')),
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);
CREATE UNIQUE INDEX IF NOT EXISTS custom_roles_name ON custom_roles (tenant_id, lower(name));

ALTER TABLE users ADD COLUMN IF NOT EXISTS custom_role text;

-- Existing organisations keep what they could do before: each new permission goes to the roles that held the permission which allowed the same thing until now.
INSERT INTO role_permissions (tenant_id, role, permission)
SELECT DISTINCT p.tenant_id, p.role, n.perm
  FROM role_permissions p
  JOIN (VALUES ('workforce:read', 'report:read'), ('workforce:read', 'report:build'),
               ('config:write', 'report:share'), ('config:write', 'report:schedule'), ('config:write', 'report:manage'), ('config:write', 'report:bi'),
               ('schedule:approve', 'pay:read')) AS n(old, perm) ON n.old = p.permission
ON CONFLICT DO NOTHING;
