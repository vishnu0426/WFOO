-- Release notes written by the Super Admin: shown in the app ("What's new"), emailed to organisation administrators, and downloadable as a PDF.
CREATE TABLE IF NOT EXISTS releases (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version        text NOT NULL,
  title          text NOT NULL,
  summary        text NOT NULL DEFAULT '',
  notice         text NOT NULL DEFAULT '',               -- what behaves differently and needs attention
  items          jsonb NOT NULL DEFAULT '[]'::jsonb,     -- [{kind: NEW|IMPROVED|FIXED, title, body, screen}]
  service_notice boolean NOT NULL DEFAULT false,         -- security or downtime: emailed even to people who opted out
  status         text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED')),
  published_at   timestamptz,
  published_by   text,
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Who each release was emailed to, so nobody gets it twice and a failed send can be tried again. A platform table: it spans organisations.
CREATE TABLE IF NOT EXISTS release_emails (
  release_id      uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email           text NOT NULL,
  status          text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED')),
  error           text,
  sent_at         timestamptz,
  PRIMARY KEY (release_id, user_id)
);

-- What each person has already looked at: a release in the panel (r:<release>) or a screen carrying a "New" tag (s:<release>:<screen>).
CREATE TABLE IF NOT EXISTS user_release_seen (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key       text NOT NULL,
  seen_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS release_email_off boolean NOT NULL DEFAULT false;
