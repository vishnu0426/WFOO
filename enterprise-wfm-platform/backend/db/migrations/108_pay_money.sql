-- Payroll in money, and a premium for split shifts.
--   hourly_rate on payroll_settings is the organisation's default; employee_pay_rates holds a person's own rate from a date. With neither, a run gives hours only.
--   multipliers: what an hour of each kind is worth as a multiple of the rate. split_premium: nothing, extra paid hours, or a flat amount per split shift worked.
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT '';
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS default_hourly_rate numeric CHECK (default_hourly_rate IS NULL OR default_hourly_rate >= 0);
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS multipliers jsonb NOT NULL DEFAULT '{"OVERTIME":1.5,"NIGHT":1,"WEEKEND":1,"HOLIDAY":1}';
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS split_premium_kind text NOT NULL DEFAULT 'NONE' CHECK (split_premium_kind IN ('NONE', 'HOURS', 'AMOUNT'));
ALTER TABLE payroll_settings ADD COLUMN IF NOT EXISTS split_premium_value numeric NOT NULL DEFAULT 0 CHECK (split_premium_value >= 0);

CREATE TABLE IF NOT EXISTS employee_pay_rates (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id    uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  effective_from date NOT NULL,
  hourly_rate    numeric NOT NULL CHECK (hourly_rate >= 0),
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, employee_id, effective_from)
);
