-- Leave year rules: when the year starts (MM-DD; the year is named after the calendar year it starts in), pro-rata for people who join part way through,
-- extra days for length of service ([{"type":"VACATION","afterYears":5,"days":2}]), and closing a finished year by itself.
ALTER TABLE self_service_policy ADD COLUMN IF NOT EXISTS leave_year_start text NOT NULL DEFAULT '01-01' CHECK (leave_year_start ~ '^(0[1-9]|1[0-2])-(0[1-9]|1[0-9]|2[0-8])$');
ALTER TABLE self_service_policy ADD COLUMN IF NOT EXISTS pro_rata_joiners boolean NOT NULL DEFAULT false;
ALTER TABLE self_service_policy ADD COLUMN IF NOT EXISTS service_bonus jsonb NOT NULL DEFAULT '[]';
ALTER TABLE self_service_policy ADD COLUMN IF NOT EXISTS auto_close_after_days int CHECK (auto_close_after_days IS NULL OR auto_close_after_days BETWEEN 0 AND 180);
