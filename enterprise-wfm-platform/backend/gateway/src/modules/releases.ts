/**
 * Release notes. The Super Admin writes a release and publishes it; everyone using the admin app then sees it under "What's new" (with "New" tags on the screens
 * it names), and the Super Admin can email it to organisation administrators through the platform's mail server, as a short summary. The PDF is a download in the app.
 *
 *   Super Admin   GET/POST /platform/releases, GET /recipients (who an email would go to), PUT/DELETE /:id, POST /:id/publish | unpublish | send, POST /preview | /preview/test (what is typed, nothing saved), GET/PUT /branding
 *   Signed in     GET /releases, POST /releases/seen, PUT /releases/email
 *   Links in the email (signed, no sign-in)   GET /public/releases/:id/pdf, /public/releases/logo, GET|POST /public/releases/unsubscribe
 */
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { raw, withTenant } from '../db.ts';
import { me } from '../auth.ts';
import { config } from '../config.ts';
import { bad, conflict, notFound, parse } from '../http.ts';
import { ACCENT, emailFor, pdfFor, type Branding, type ReleaseDoc } from './releaseDoc.ts';
import { getPlatformUrls, platformEmailOn, sendPlatformEmail, type AuditFn } from './platform/settings.ts';
import { BRAND_LOGO } from './brandLogo.ts';
import { ReleaseBody as Body, ReleaseCheck, ReleaseItem as Item } from './releaseBody.ts';
import { loadReleaseFiles } from './releaseFiles.ts';

const uuid = z.string().uuid();

// ---------------------------------------------------------------- branding

const DEFAULT_BRANDING: Branding = { companyName: 'AgnoWFM', logo: BRAND_LOGO };
export async function branding(): Promise<Branding> {
  const [r] = await raw<any>(`SELECT value FROM wfm.platform_settings WHERE key = 'release_branding'`);
  return { ...DEFAULT_BRANDING, ...(r?.value ?? {}) };
}


/** The same fields while still being typed: nothing is required yet, and a change with no title is left out. */
const Typed = Body.extend({ version: z.string().trim().max(30).default(''), title: z.string().trim().max(140).default(''), checks: z.array(ReleaseCheck.extend({ text: z.string().trim().max(300).default('') })).max(10).default([]), items: z.array(Item.extend({ title: z.string().trim().max(120).default('') })).max(40) });
const Preview = z.object({ id: uuid.nullish(), release: Typed });

const columns = 'id, version, title, summary, checks, items, service_notice, status, published_at, published_by, updated_at';
const one = async (id: string) => (await raw<any>(`SELECT ${columns} FROM wfm.releases WHERE id = $1`, [parse(uuid, id)]))[0] as (ReleaseDoc & { id: string; status: string }) | undefined;
const need = async (id: string) => { const r = await one(id); if (!r) throw notFound('Release'); return r; };

const pdfName = (r: ReleaseDoc) => `release-notes-${r.version.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;
async function sendPdf(res: any, r: ReleaseDoc) {
  const file = await pdfFor(r, await branding());
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${pdfName(r)}"`);
  res.send(file);
}

// ---------------------------------------------------------------- signed links (they carry no role, so they can never be used to sign in)

const link = (audience: string, subject: string, extra: object, days: number) => jwt.sign(extra, config.jwtSecret, { audience, subject, expiresIn: `${days}d` });
function readLink(token: unknown, audience: string): jwt.JwtPayload {
  try { return jwt.verify(String(token ?? ''), config.jwtSecret, { audience }) as jwt.JwtPayload; }
  catch { throw bad('This link has expired or is not complete.'); }
}
const pdfPath = (id: string) => `/api/v1/public/releases/${id}/pdf?t=${link('release-pdf', id, {}, 180)}`;

// ---------------------------------------------------------------- emailing

/** The email's button opens the app with the "What's new" panel showing. */
const appLink = (base: string) => `${base.replace(/\/+$/, '')}/?news=1`;

interface Recipient { organizationId: string; organisation: string; userId: string; name: string; email: string }
type LeftOut = Omit<Recipient, 'email'> & { email: string | null; reason: 'NO_EMAIL' | 'SWITCHED_OFF' | 'SAME_ADDRESS' };
/**
 * Active administrators of active organisations: who a release email goes to, one per address, and who is left out and why. People who opted out are left out
 * unless it is a service notice.
 */
async function audience(serviceNotice: boolean): Promise<{ send: Recipient[]; leftOut: LeftOut[] }> {
  const send = new Map<string, Recipient>(), leftOut: LeftOut[] = [];
  for (const t of await raw<any>('SELECT * FROM tenants ORDER BY name')) {
    if (t.status && t.status !== 'ACTIVE') continue;
    const users = await withTenant(t.id, (tx) => tx.q<{ id: string; username: string; displayName: string | null; email: string | null; releaseEmailOff: boolean }>(
      `SELECT id, username, display_name, email, release_email_off FROM users WHERE tenant_id = :t AND role = 'WFM_ADMIN' AND status = 'ACTIVE' ORDER BY username`));
    for (const u of users) {
      const who = { organizationId: t.id as string, organisation: t.name as string, userId: u.id, name: u.displayName || u.username };
      const email = u.email?.includes('@') ? u.email : null;
      if (!email) leftOut.push({ ...who, email: u.email, reason: 'NO_EMAIL' });
      else if (u.releaseEmailOff && !serviceNotice) leftOut.push({ ...who, email, reason: 'SWITCHED_OFF' });
      else if (send.has(email.toLowerCase())) leftOut.push({ ...who, email, reason: 'SAME_ADDRESS' });
      else send.set(email.toLowerCase(), { ...who, email });
    }
  }
  return { send: [...send.values()], leftOut };
}

async function message(r: ReleaseDoc & { id: string }, userId: string | null, organizationId: string | null) {
  const urls = await getPlatformUrls(), b = await branding();
  const base = urls.tenantApp;
  return emailFor(r, b, {
    app: appLink(base),
    logo: b.logo ? `${base}/api/v1/public/releases/logo` : null,
    unsubscribe: userId && !r.serviceNotice ? `${base}/api/v1/public/releases/unsubscribe?t=${link('release-unsubscribe', userId, { tid: organizationId }, 365)}` : null,
  });
}

const sending = new Set<string>();
/** Works through everyone still waiting, one at a time. Runs after the request has been answered; the table says how far it got. */
async function deliverPending(releaseId: string) {
  if (sending.has(releaseId)) return;
  sending.add(releaseId);
  try {
    const r = await need(releaseId);
    const waiting = await raw<any>(`SELECT organization_id, user_id, email FROM wfm.release_emails WHERE release_id = $1 AND status = 'PENDING'`, [releaseId]);
    for (const w of waiting) {
      const m = await message(r, w.userId, w.organizationId);
      const sent = await sendPlatformEmail({ kind: 'RELEASE_NOTES', organizationId: w.organizationId }, w.email, m.subject, m.text, m.html);
      await raw(`UPDATE wfm.release_emails SET status = $3, error = $4, sent_at = CASE WHEN $3 = 'SENT' THEN now() END WHERE release_id = $1 AND user_id = $2`,
        [releaseId, w.userId, sent.ok ? 'SENT' : 'FAILED', sent.ok ? null : String(sent.error).slice(0, 300)]);
    }
  } catch (e) { console.error('[releases]', (e as Error).message); } finally { sending.delete(releaseId); }
}

// ---------------------------------------------------------------- Super Admin

export function releaseAdminRouter(audit: AuditFn, ipOf: (req: any) => string): Router {
  const r = Router();
  const log = (req: any, action: string, name: string, id?: string, details?: Record<string, unknown>) =>
    audit({ adminId: req.platformAdmin!.id, adminEmail: req.platformAdmin!.email, action, targetEntityType: 'RELEASE', targetEntityId: id ?? null, targetEntityName: name, ipAddress: ipOf(req), userAgent: (req.headers['user-agent'] as string) || 'Unknown', details, status: 'SUCCESS' });

  r.get('/', async (_req, res) => {
    await loadReleaseFiles().catch((e) => console.error('[releases]', e.message));   // a file added since the server started shows up too
    const rows = await raw<any>(`SELECT ${columns},
        EXISTS (SELECT 1 FROM wfm.release_files f WHERE f.release_id = r.id) AS automatic,
        (SELECT count(*)::int FROM wfm.release_emails e WHERE e.release_id = r.id AND e.status = 'SENT') AS emailed,
        (SELECT count(*)::int FROM wfm.release_emails e WHERE e.release_id = r.id AND e.status = 'FAILED') AS failed,
        (SELECT count(*)::int FROM wfm.release_emails e WHERE e.release_id = r.id AND e.status = 'PENDING') AS waiting,
        (SELECT e.error FROM wfm.release_emails e WHERE e.release_id = r.id AND e.status = 'FAILED' LIMIT 1) AS last_error
      FROM wfm.releases r ORDER BY (r.status = 'DRAFT') DESC, coalesce(r.published_at, r.updated_at) DESC`);
    res.json({ releases: rows, emailReady: await platformEmailOn(), administrators: (await audience(false)).send.length });
  });

  /** The list shown before sending. `state` says what Send would do: SENT is skipped, FAILED is tried again. */
  r.get('/recipients', async (req, res) => {
    const q = parse(z.object({ releaseId: uuid.optional(), serviceNotice: z.enum(['true', 'false']).default('false') }), req.query);
    const { send, leftOut } = await audience(q.serviceNotice === 'true');
    const before = new Map((q.releaseId ? await raw<any>('SELECT user_id, status FROM wfm.release_emails WHERE release_id = $1', [q.releaseId]) : []).map((e) => [e.userId, e.status as string]));
    res.json({ send: send.map((p) => ({ organisation: p.organisation, name: p.name, email: p.email, state: before.get(p.userId) ?? 'NEW' })), leftOut: leftOut.map((p) => ({ organisation: p.organisation, name: p.name, email: p.email, reason: p.reason })) });
  });

  r.get('/branding', async (_req, res) => { res.json(await branding()); });
  r.put('/branding', async (req, res) => {
    const b = parse(z.object({
      companyName: z.string().trim().min(2).max(60),
      logo: z.string().max(400_000, 'The logo is too large. Use a picture under 280 KB.').regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/, 'Choose a PNG or JPEG picture.').nullable(),
    }), req.body);
    await raw(`INSERT INTO wfm.platform_settings (key, value, updated_by) VALUES ('release_branding', $1::jsonb, $2)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(b), req.platformAdmin!.email]);
    await log(req, 'UPDATE_SETTINGS', 'Release branding', undefined, { companyName: b.companyName, logo: !!b.logo });
    res.json({ ok: true });
  });

  const values = (b: z.infer<typeof Body>) => [b.version, b.title, b.summary, JSON.stringify(b.checks), JSON.stringify(b.items), b.serviceNotice];
  r.post('/', async (req, res) => {
    const b = parse(Body, req.body);
    const [row] = await raw<any>('INSERT INTO wfm.releases (version, title, summary, checks, items, service_notice, created_by) VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7) RETURNING id', [...values(b), req.platformAdmin!.email]);
    await log(req, 'CREATE_RELEASE', b.title, row.id);
    res.status(201).json({ id: row.id });
  });
  r.put('/:id', async (req, res) => {
    const cur = await need(req.params.id), b = parse(Body, req.body);
    if (cur.status === 'PUBLISHED' && !b.items.length) throw bad('A published release needs at least one change.');
    await raw('UPDATE wfm.releases SET version = $2, title = $3, summary = $4, checks = $5::jsonb, items = $6::jsonb, service_notice = $7, updated_at = now() WHERE id = $1', [cur.id, ...values(b)]);
    await log(req, 'UPDATE_RELEASE', b.title, cur.id, { published: cur.status === 'PUBLISHED' });
    res.json({ ok: true });
  });
  r.delete('/:id', async (req, res) => {
    const cur = await need(req.params.id);
    if (cur.status === 'PUBLISHED') throw conflict('Take the release back to a draft before deleting it.');
    await raw('DELETE FROM wfm.releases WHERE id = $1', [cur.id]);
    await log(req, 'DELETE_RELEASE', cur.title, cur.id);
    res.json({ ok: true });
  });
  r.post('/:id/publish', async (req, res) => {
    const cur = await need(req.params.id);
    if (!cur.items.length) throw bad('Add at least one change before publishing.');
    await raw(`UPDATE wfm.releases SET status = 'PUBLISHED', published_at = coalesce(published_at, now()), published_by = $2, updated_at = now() WHERE id = $1`, [cur.id, req.platformAdmin!.email]);
    await log(req, 'PUBLISH_RELEASE', cur.title, cur.id);
    res.json({ ok: true });
  });
  r.post('/:id/unpublish', async (req, res) => {
    const cur = await need(req.params.id);
    await raw(`UPDATE wfm.releases SET status = 'DRAFT', updated_at = now() WHERE id = $1`, [cur.id]);
    await log(req, 'UNPUBLISH_RELEASE', cur.title, cur.id);
    res.json({ ok: true });
  });
  /** What is on the screen as a release, whether or not any of it has been saved. */
  const unsaved = async (b: z.infer<typeof Preview>): Promise<ReleaseDoc> => {
    const kept = b.id ? await one(b.id) : undefined;
    return { ...b.release, version: b.release.version || 'No version yet', title: b.release.title || 'Untitled release', items: b.release.items.filter((i) => i.title), checks: b.release.checks.filter((c) => c.text), publishedAt: kept?.publishedAt ?? null };
  };
  r.post('/preview', async (req, res) => {
    const doc = await unsaved(parse(Preview, req.body)), b = await branding();
    // links go nowhere in a preview, and the logo is inlined so it shows without the public address
    const m = emailFor(doc, b, { app: '#', logo: b.logo, unsubscribe: doc.serviceNotice ? null : '#' });
    res.json({ subject: m.subject, html: m.html, pdf: (await pdfFor(doc, b)).toString('base64'), fileName: pdfName(doc) });
  });
  r.post('/preview/test', async (req, res) => {
    const body = parse(Preview.extend({ to: z.string().trim().email() }), req.body);
    const doc = await unsaved(body), b = await branding(), urls = await getPlatformUrls();
    const m = emailFor(doc, b, { app: appLink(urls.tenantApp), logo: b.logo ? `${urls.tenantApp}/api/v1/public/releases/logo` : null, unsubscribe: null });
    res.json(await sendPlatformEmail({ kind: 'TEST' }, body.to, `[Test] ${m.subject}`, m.text, m.html));
  });
  r.post('/:id/send', async (req, res) => {
    const cur = await need(req.params.id);
    if (cur.status !== 'PUBLISHED') throw bad('Publish the release before emailing it.');
    if (!(await platformEmailOn())) throw bad('Email is not set up. Add a mail server under Settings, then Email.');
    // new administrators and failed sends are queued; anyone already sent to is left alone
    for (const p of (await audience(cur.serviceNotice)).send) {
      await raw(`INSERT INTO wfm.release_emails (release_id, organization_id, user_id, email) VALUES ($1, $2, $3, $4)
        ON CONFLICT (release_id, user_id) DO UPDATE SET status = 'PENDING', error = NULL, email = EXCLUDED.email WHERE wfm.release_emails.status = 'FAILED'`, [cur.id, p.organizationId, p.userId, p.email]);
    }
    const [n] = await raw<any>(`SELECT count(*)::int AS n FROM wfm.release_emails WHERE release_id = $1 AND status = 'PENDING'`, [cur.id]);
    await log(req, 'EMAIL_RELEASE', cur.title, cur.id, { queued: n.n });
    res.json({ queued: n.n });
    void deliverPending(cur.id);
  });
  return r;
}

// ---------------------------------------------------------------- the admin app

export const releaseRoutes = Router();

releaseRoutes.get('/releases', async (req, res) => {
  const p = me(req);
  const rows = await raw<any>(`SELECT ${columns} FROM wfm.releases WHERE status = 'PUBLISHED' ORDER BY published_at DESC LIMIT 12`);
  const mine = await withTenant(p.tenantId, async (tx) => ({
    seen: (await tx.q<{ key: string }>('SELECT key FROM user_release_seen WHERE tenant_id = :t AND user_id = $1', [p.userId])).map((x) => x.key),
    user: await tx.one<{ releaseEmailOff: boolean; role: string }>('SELECT release_email_off, role FROM users WHERE tenant_id = :t AND id = $1', [p.userId]),
  }));
  res.json({
    releases: rows.map((x) => ({ id: x.id, version: x.version, title: x.title, summary: x.summary, checks: x.checks, items: x.items, publishedAt: x.publishedAt, pdfUrl: pdfPath(x.id) })),
    seen: mine.seen,
    /** only organisation administrators are emailed, so only they get the switch */
    email: mine.user?.role === 'WFM_ADMIN' ? { off: !!mine.user.releaseEmailOff } : null,
  });
});

releaseRoutes.post('/releases/seen', async (req, res) => {
  const p = me(req), b = parse(z.object({ keys: z.array(z.string().regex(/^[rs]:[0-9a-f-]{36}(:[a-z-]+(\/[a-z-]+)?)?$/).max(130)).min(1).max(100) }), req.body);
  await withTenant(p.tenantId, (tx) => tx.exec('INSERT INTO user_release_seen (tenant_id, user_id, key) SELECT :t, $1, unnest($2::text[]) ON CONFLICT DO NOTHING', [p.userId, b.keys]));
  res.json({ ok: true });
});

releaseRoutes.put('/releases/email', async (req, res) => {
  const p = me(req), b = parse(z.object({ off: z.boolean() }), req.body);
  await withTenant(p.tenantId, (tx) => tx.exec('UPDATE users SET release_email_off = $2 WHERE tenant_id = :t AND id = $1', [p.userId, b.off]));
  res.json({ ok: true });
});

// ---------------------------------------------------------------- links in the email

export const releasePublic = Router();

releasePublic.get('/public/releases/logo', async (_req, res) => {
  const m = /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec((await branding()).logo ?? '');
  if (!m) throw notFound('Logo');
  res.setHeader('Content-Type', m[1]);
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');          // so a web mail client can show it
  res.send(Buffer.from(m[2], 'base64'));
});

releasePublic.get('/public/releases/:id/pdf', async (req, res) => {
  const t = readLink(req.query.t, 'release-pdf');
  const r = await need(req.params.id);
  if (t.sub !== r.id || r.status !== 'PUBLISHED') throw notFound('Release');
  await sendPdf(res, r);
});

const page = (title: string, inner: string) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="font-family:Arial,Helvetica,sans-serif;background:#F5F5F2;color:#171717;margin:0;padding:48px 16px"><div style="max-width:420px;margin:0 auto;background:#fff;border:1px solid #E5E5E0;border-radius:8px;padding:24px"><h1 style="font-size:18px;margin-top:0">${title}</h1>${inner}</div></body></html>`;

// opening the link only asks; the change needs the button, so a mail scanner that follows links cannot unsubscribe anyone
releasePublic.get('/public/releases/unsubscribe', async (req, res) => {
  readLink(req.query.t, 'release-unsubscribe');
  res.type('html').send(page('Stop release emails?', `<p style="font-size:14px">You will no longer be emailed about new releases. They still appear under "What's new" in the app, and service notices are still sent.</p>
<form method="post" action="?t=${encodeURIComponent(String(req.query.t))}"><button style="background:${ACCENT};color:#fff;border:0;border-radius:5px;padding:10px 18px;font-weight:bold;cursor:pointer">Stop these emails</button></form>`));
});
releasePublic.post('/public/releases/unsubscribe', async (req, res) => {
  const t = readLink(req.query.t, 'release-unsubscribe');
  await withTenant(String(t.tid), (tx) => tx.exec('UPDATE users SET release_email_off = true WHERE tenant_id = :t AND id = $1', [String(t.sub)]));
  res.type('html').send(page('Done', '<p style="font-size:14px">You will not get release emails any more. You can switch them on again in the app, under "What\'s new".</p>'));
});
