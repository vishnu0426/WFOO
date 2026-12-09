-- A group's answer-time target per live channel, e.g. {"MESSAGING":{"answerSec":300,"serviceLevelGoal":80}}. A channel (or a half of it) left out uses the group's own target.
ALTER TABLE wfm_groups ADD COLUMN IF NOT EXISTS channel_targets jsonb NOT NULL DEFAULT '{}';
