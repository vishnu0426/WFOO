-- A queue can need several skills, each at a minimum level.
--   queue_skills        what a queue's contacts need: every skill listed, at least the level given (1 = any level). A person qualifies for the queue when they hold all of them.
--   queues.skill_id     stays as a mirror of the first skill, for anything that still reads one skill per queue; queue_skills is the truth.
-- Queues that already name a skill keep it, at level 1 (any level), so nothing changes for them.
CREATE TABLE IF NOT EXISTS queue_skills (
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  queue_id        uuid NOT NULL REFERENCES queues(id) ON DELETE CASCADE,
  skill_id        uuid NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  min_proficiency int  NOT NULL DEFAULT 1 CHECK (min_proficiency BETWEEN 1 AND 5),
  PRIMARY KEY (queue_id, skill_id)
);
CREATE INDEX IF NOT EXISTS queue_skills_skill ON queue_skills (tenant_id, skill_id);
INSERT INTO queue_skills (tenant_id, queue_id, skill_id, min_proficiency)
  SELECT tenant_id, id, skill_id, 1 FROM queues WHERE skill_id IS NOT NULL
  ON CONFLICT DO NOTHING;
