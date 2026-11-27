-- Video and SMS as their own channels, and the capacity for work worked later.
--   queues.channel gains VIDEO (live, one at a time, like a call) and SMS (live text: several conversations at once, with its own capacity).
--   wfm_groups.sms_concurrency: conversations one person holds at once in a NEW SMS queue (default 4).
--   wfm_groups.deferrable_concurrency: items one person works in parallel in a NEW email or work-item queue (default 1 = one at a time, which is how staffing has always worked).
--   Each queue can still differ, and queues that already exist keep what they have.
ALTER TABLE queues DROP CONSTRAINT IF EXISTS queues_channel_check;
ALTER TABLE queues ADD CONSTRAINT queues_channel_check CHECK (channel IN ('VOICE', 'VIDEO', 'CHAT', 'MESSAGING', 'SMS', 'EMAIL', 'BACKOFFICE'));
ALTER TABLE wfm_groups ADD COLUMN IF NOT EXISTS sms_concurrency numeric NOT NULL DEFAULT 4 CHECK (sms_concurrency >= 1 AND sms_concurrency <= 10);
ALTER TABLE wfm_groups ADD COLUMN IF NOT EXISTS deferrable_concurrency numeric NOT NULL DEFAULT 1 CHECK (deferrable_concurrency >= 1 AND deferrable_concurrency <= 10);
