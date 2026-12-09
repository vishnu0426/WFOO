-- For people who live on another clock than their group's: whether their pay days (and so pay weeks, overtime, night, weekend and holiday hours) and their days of
-- time off are counted on their own clock. Off by default: the group's clock, as before.
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS person_clock boolean NOT NULL DEFAULT false;
