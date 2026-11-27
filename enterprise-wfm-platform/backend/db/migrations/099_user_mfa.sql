-- Two-step sign-in (an authenticator app) for the people who sign in to an organisation, as the platform administrators already have.
--   users.totp_secret_enc / totp_enabled / totp_enabled_at / recovery_codes   the person's own enrolment: the secret is encrypted, recovery codes are stored hashed and each works once.
--   tenants.require_mfa   an administrator can require it for everyone who signs in with a password: until a person has set it up they can only reach the set-up screen.
--                         (With single sign-on the identity provider's own two-step sign-in is the control.)
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret_enc text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_codes jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS require_mfa boolean NOT NULL DEFAULT false;
