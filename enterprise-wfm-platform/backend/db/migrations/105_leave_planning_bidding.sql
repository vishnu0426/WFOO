-- Planning leave across the year and bidding for it.
--   leave_plan_rules   per group: the safety margin kept above the forecast's need, and the most people (as a share of the team) who may be off in any one week
--   leave_bid_rounds   a vacation bidding round: who may bid, in what order people take turns, how many weeks each may take, and its state
--   leave_bid_picks    a person's ranked choices in a round (each is one or more whole weeks) and, once the round is awarded, what each became and why
CREATE TABLE IF NOT EXISTS leave_plan_rules (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  wfm_group_id uuid NOT NULL REFERENCES wfm_groups(id) ON DELETE CASCADE,
  margin_pct   int NOT NULL DEFAULT 10 CHECK (margin_pct BETWEEN 0 AND 100),
  max_off_pct  int NOT NULL DEFAULT 12 CHECK (max_off_pct BETWEEN 0 AND 100),
  PRIMARY KEY (wfm_group_id)
);
CREATE TABLE IF NOT EXISTS leave_bid_rounds (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  wfm_group_id uuid NOT NULL REFERENCES wfm_groups(id) ON DELETE CASCADE,
  year         int  NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  name         text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  status       text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','OPEN','CLOSED','AWARDED')),
  order_by     text NOT NULL DEFAULT 'SENIORITY' CHECK (order_by IN ('SENIORITY','LOTTERY')),
  seed         int  NOT NULL DEFAULT 1,
  max_weeks    int  NOT NULL DEFAULT 4 CHECK (max_weeks BETWEEN 1 AND 20),
  closes_on    date,
  created_by   text, created_at timestamptz NOT NULL DEFAULT now(), awarded_at timestamptz
);
CREATE INDEX IF NOT EXISTS leave_bid_rounds_group ON leave_bid_rounds (tenant_id, wfm_group_id, year);
CREATE TABLE IF NOT EXISTS leave_bid_picks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  round_id    uuid NOT NULL REFERENCES leave_bid_rounds(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  rank        int  NOT NULL CHECK (rank BETWEEN 1 AND 30),
  weeks       text[] NOT NULL CHECK (cardinality(weeks) BETWEEN 1 AND 8),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  result      text CHECK (result IN ('AWARDED','DENIED')), why text,
  UNIQUE (round_id, employee_id, rank)
);
CREATE INDEX IF NOT EXISTS leave_bid_picks_round ON leave_bid_picks (tenant_id, round_id, employee_id);
