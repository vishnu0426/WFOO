-- Automatic unpaid-meal deduction. When switched on, a day worked longer than meal_after_hours whose punches show no break has the shift's unpaid meal (or meal_minutes where
-- there is no shift) taken off. Off by default: nobody's pay changes until someone switches it on. A meal_waivers row says the meal was worked that day, so nothing is taken off.
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS meal_auto boolean NOT NULL DEFAULT false;
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS meal_after_hours numeric NOT NULL DEFAULT 6 CHECK (meal_after_hours BETWEEN 0 AND 20);
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS meal_minutes int NOT NULL DEFAULT 30 CHECK (meal_minutes BETWEEN 0 AND 180);
CREATE TABLE IF NOT EXISTS meal_waivers (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id  uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  day          date NOT NULL,
  reason       text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  waived_by    text NOT NULL,
  waived_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, employee_id, day)
);
