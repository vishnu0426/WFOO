-- Two-step sign-in beyond the authenticator app: a code by email, a code by SMS, and passkeys.
-- mfa_email_to / mfa_sms_to hold the address the person proved they can read; NULL = that method is off.
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_email_to text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_sms_to text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS passkey_count int NOT NULL DEFAULT 0;
-- "two-step sign-in is on" = any one of the methods; every check reads this one column
ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_on boolean
  GENERATED ALWAYS AS (totp_enabled OR mfa_email_to IS NOT NULL OR mfa_sms_to IS NOT NULL OR passkey_count > 0) STORED;

CREATE TABLE IF NOT EXISTS user_passkeys (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id text NOT NULL,
  public_key    text NOT NULL,                 -- base64url of the COSE key
  counter       bigint NOT NULL DEFAULT 0,
  transports    jsonb NOT NULL DEFAULT '[]'::jsonb,
  rp_id         text NOT NULL,                 -- the web address it was made on; it works only there
  name          text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  UNIQUE (tenant_id, credential_id)
);
CREATE INDEX IF NOT EXISTS user_passkeys_user ON user_passkeys (tenant_id, user_id);
