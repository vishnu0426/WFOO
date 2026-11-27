-- Languages.
--   org_themes.language     the language an organisation's screens start in (Appearance). Null = not chosen: the platform default, then English. A person's own choice wins.
--   wfm.i18n_overrides      translations added or corrected on the platform (imported from a file in the Super Admin portal). They win over the catalogue files shipped with the gateway,
--                           and a language with no file at all can exist only here. Platform-wide: not tied to one organisation.
--   wfm.i18n_languages      which languages are offered in the pickers (default: every language that has a catalogue).
ALTER TABLE org_themes ADD COLUMN IF NOT EXISTS language text CHECK (language IS NULL OR language ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$');

CREATE TABLE IF NOT EXISTS wfm.i18n_overrides (
  lang       text NOT NULL CHECK (lang ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$'),
  key        text NOT NULL,
  value      text NOT NULL,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lang, key)
);
CREATE TABLE IF NOT EXISTS wfm.i18n_languages (
  lang       text PRIMARY KEY CHECK (lang ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$'),
  enabled    boolean NOT NULL DEFAULT true,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
