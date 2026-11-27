-- A user can be limited to organizational groups, as they can already be limited to regions and sites (075_user_scopes.sql).
-- A user limited to an organizational group sees the scheduling groups in it, and the people, schedules, forecasts and queues that belong to those groups.
-- Limits of different kinds add up: someone limited to a site and an organizational group sees both.
ALTER TABLE user_scopes DROP CONSTRAINT IF EXISTS user_scopes_scope_type_check;
ALTER TABLE user_scopes ADD CONSTRAINT user_scopes_scope_type_check CHECK (scope_type IN ('REGION', 'SITE', 'ORG_GROUP'));
