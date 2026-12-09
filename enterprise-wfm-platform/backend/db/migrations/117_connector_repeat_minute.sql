-- Live agent status has to be read every minute or two for adherence to mean anything. Which connectors may repeat that often is checked by the application.
ALTER TABLE integration_connectors DROP CONSTRAINT IF EXISTS integration_connectors_schedule_min_check;
ALTER TABLE integration_connectors ADD CONSTRAINT integration_connectors_schedule_min_check CHECK (schedule_min IS NULL OR schedule_min BETWEEN 1 AND 1440);
