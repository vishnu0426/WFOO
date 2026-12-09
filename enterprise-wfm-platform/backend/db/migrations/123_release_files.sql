-- Release notes that arrive with the code (backend/releases/<version>.json). One row per file: what was taken from it, and which release it became,
-- so a later copy of the file adds only what is new and never undoes what the Super Admin changed or deleted.
CREATE TABLE IF NOT EXISTS release_files (
  name       text PRIMARY KEY,                                          -- the version, which is also the file name
  hash       text NOT NULL,
  titles     jsonb NOT NULL DEFAULT '[]'::jsonb,                        -- every change title ever read from the file
  release_id uuid REFERENCES releases(id) ON DELETE SET NULL,
  synced_at  timestamptz,                                               -- the release's updated_at as we left it; different = edited by hand
  loaded_at  timestamptz NOT NULL DEFAULT now()
);
