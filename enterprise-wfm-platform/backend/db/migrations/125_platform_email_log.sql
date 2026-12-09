-- Every email sent through the platform's mail server: who it went to, what kind it was and whether the server accepted it. The message itself is never kept,
-- because these emails carry password links and sign-in codes. A platform table: it spans organisations. Entries are removed after 90 days.
CREATE TABLE IF NOT EXISTS platform_email_log (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sent_at         timestamptz NOT NULL DEFAULT now(),
  to_address      text NOT NULL,
  organization_id uuid REFERENCES tenants(id) ON DELETE SET NULL,
  kind            text NOT NULL,
  subject         text NOT NULL DEFAULT '',
  ok              boolean NOT NULL,
  error           text
);
CREATE INDEX IF NOT EXISTS platform_email_log_when ON platform_email_log (sent_at DESC);
