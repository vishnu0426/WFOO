-- Messaging as its own channel, and the group's own capacity defaults.
--   queues.channel gains MESSAGING (asynchronous messaging, SMS and apps like WhatsApp). It is staffed like live chat (several conversations at once, each a little slower
--   than a lone one), but with its own capacity, so a group can hold both. BACKOFFICE keeps its stored name; screens now call it "Work item / Ticket".
--   wfm_groups.chat_concurrency / messaging_concurrency: how many conversations one person holds at once in a NEW chat / messaging queue of the group. Each queue can still differ,
--   and queues that already exist keep what they have.
ALTER TABLE queues DROP CONSTRAINT IF EXISTS queues_channel_check;
ALTER TABLE queues ADD CONSTRAINT queues_channel_check CHECK (channel IN ('VOICE', 'CHAT', 'MESSAGING', 'EMAIL', 'BACKOFFICE'));
ALTER TABLE wfm_groups ADD COLUMN IF NOT EXISTS chat_concurrency numeric NOT NULL DEFAULT 2 CHECK (chat_concurrency >= 1 AND chat_concurrency <= 10);
ALTER TABLE wfm_groups ADD COLUMN IF NOT EXISTS messaging_concurrency numeric NOT NULL DEFAULT 3 CHECK (messaging_concurrency >= 1 AND messaging_concurrency <= 10);
