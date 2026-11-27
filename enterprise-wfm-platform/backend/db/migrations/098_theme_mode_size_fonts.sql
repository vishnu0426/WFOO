-- Organisation themes: light/dark mode, text size, and more fonts (see 097_org_themes.sql).
--   org_themes.mode        light, dark or system (follow the person's computer). Null = not chosen: the platform default, then light.
--   org_themes.text_size   compact, comfortable (today's) or large. Null = not chosen.
--   org_themes.font        now also source-sans, atkinson and noto (typefaces shipped with the apps).
ALTER TABLE org_themes ADD COLUMN IF NOT EXISTS mode text CHECK (mode IS NULL OR mode IN ('light', 'dark', 'system'));
ALTER TABLE org_themes ADD COLUMN IF NOT EXISTS text_size text CHECK (text_size IS NULL OR text_size IN ('compact', 'comfortable', 'large'));
ALTER TABLE org_themes DROP CONSTRAINT IF EXISTS org_themes_font_check;
ALTER TABLE org_themes ADD CONSTRAINT org_themes_font_check CHECK (font IS NULL OR font IN ('inter', 'system', 'source-sans', 'atkinson', 'noto'));
