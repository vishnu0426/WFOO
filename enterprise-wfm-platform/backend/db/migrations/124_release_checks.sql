-- "Please note" was one paragraph; it is now a list of things to check, each of which can point at a screen: [{text, screen}].
ALTER TABLE releases ADD COLUMN IF NOT EXISTS checks jsonb NOT NULL DEFAULT '[]'::jsonb;
UPDATE releases SET checks = jsonb_build_array(jsonb_build_object('text', left(notice, 300), 'screen', '')) WHERE notice <> '';
ALTER TABLE releases DROP COLUMN IF EXISTS notice;
