-- "Load past history" ticked while setting up a source we fetch from: the day to load from, once the source is first set to Active.
ALTER TABLE integration_connectors ADD COLUMN IF NOT EXISTS history_from date;
