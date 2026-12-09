-- Whether a queue's listed skills are all needed (the default, as before) or any one of them is enough.
ALTER TABLE queues ADD COLUMN IF NOT EXISTS skill_match text NOT NULL DEFAULT 'ALL' CHECK (skill_match IN ('ALL', 'ANY'));
