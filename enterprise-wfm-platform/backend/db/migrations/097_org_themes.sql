-- Organisation themes: a brand colour, a font and a product name, per organisation (the logo stays in tenants.logo, which the PDF reports already use).
--   org_themes             what the organisation chose. A null column means "not chosen": the platform default, then the built-in look, decides. No row = nothing chosen.
--   tenants.theme_locked   the Super Admin can lock an organisation's appearance (resellers who want one look for every customer). A locked organisation sees the platform
--                          default (its product name stays its own) and cannot change it. The platform default itself is a platform setting (wfm.platform_settings, key 'theme').
CREATE TABLE IF NOT EXISTS org_themes (
  tenant_id    uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  brand        text CHECK (brand IS NULL OR brand ~ '^#[0-9a-f]{6}$'),
  font         text CHECK (font IS NULL OR font IN ('inter', 'system')),
  product_name text CHECK (product_name IS NULL OR char_length(product_name) BETWEEN 1 AND 40),
  preset       text CHECK (preset IS NULL OR char_length(preset) <= 20),
  updated_by   text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS theme_locked boolean NOT NULL DEFAULT false;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS theme_locked_by text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS theme_locked_at timestamptz;
