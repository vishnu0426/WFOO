-- Plan for a fixed allocation. Off by default, so no group's people-needed moves unless someone turns it on.
-- When on (and allocation is on), the Staffing screen's people needed is between "everyone shared" and "each queue on its own":
-- the more of the allocated time sits with people who work two or more queues, the closer it stays to the shared number.
ALTER TABLE wfm_groups ADD COLUMN IF NOT EXISTS allocation_adjust boolean NOT NULL DEFAULT false;
