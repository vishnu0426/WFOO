/**
 * Platform settings the Super Admin controls: the mail server and operator security. (The public addresses of the apps come from backend/.env.)
 * Stored one row per setting in wfm.platform_settings. Secrets (the mail password) are encrypted and are never sent back to the browser.
 */
import { Router } from 'express';
import { z } from 'zod';
import { raw } from '../../db.ts';
import { bad, notFound, parse } from '../../http.ts';
import { checkTranslations, english, languages as listLanguages, languageExists, catalogue } from '../i18nStore.ts';
import { languageInfo, validLanguageId } from '../languages.ts';
import { checkBrand, FONT_IDS, MODE_IDS, PRESETS, SIZE_IDS, type Theme } from '../theme.ts';
import { lockFields, openFields } from '../../secrets.ts';
import { emailProvider, emailProviders, type Attachment, type ProviderInfo, type Settings } from '../providers.ts';
import { checkSide, deliver, mergeValues, secretKeys } from '../channels.ts';
import { recordEmail, type EmailAbout } from './emailLog.ts';

type Values = Record<string, string>;
export interface EmailSetting { enabled: boolean; provider: string; from: string; values: Values; lastTest?: { at: string; ok: boolean; error?: string; to: string; by: string } }
export interface UrlSetting { tenantApp: string; employeePortal: string; superAdminPortal: string }
export interface SecuritySetting { requireMfa: boolean; sessionHours: number }

export type AuditFn = (p: {
  adminId?: string | null; adminEmail: string; action: string; targetEntityType: string; targetEntityId?: string | null; targetEntityName?: string | null;
  targetTenantId?: string | null; targetTenantName?: string | null; targetTenantCode?: string | null;
  ipAddress?: string | null; userAgent?: string | null; details?: Record<string, any>; status?: 'SUCCESS' | 'FAILURE' | 'WARNING';
}) => Promise<void>;

async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const [r] = await raw<any>('SELECT value FROM wfm.platform_settings WHERE key = $1', [key]);
  return r ? ({ ...fallback, ...(r.value as object) } as T) : fallback;
}
async function putSetting(key: string, value: unknown, by: string): Promise<void> {
  await raw(
    `INSERT INTO wfm.platform_settings (key, value, updated_by) VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [key, JSON.stringify(value), by]
  );
}

const NO_EMAIL: EmailSetting = { enabled: false, provider: 'SMTP', from: '', values: {} };
const emailInfo = (id: string): ProviderInfo | undefined => emailProvider(id)?.info;

/** The saved mail settings with the password opened, for sending. Server-side only. */
export async function loadEmailSetting(): Promise<EmailSetting> {
  const s = await getSetting<EmailSetting>('email', NO_EMAIL);
  return { ...s, values: openFields(s.values || {}, secretKeys(emailInfo(s.provider))) };
}

/** Whether the platform's own mail server is switched on. Sign-in and password-reset codes are sent only through it. */
export const platformEmailOn = async (): Promise<boolean> => (await getSetting<EmailSetting>('email', NO_EMAIL)).enabled;

/** Send one email from the platform and note it in the email log. Never throws: the reason for a failure comes back as text. */
export async function sendPlatformEmail(about: EmailAbout, to: string, subject: string, body: string, html?: string, attachment?: Attachment): Promise<{ ok: boolean; error?: string }> {
  const result = await send(to, subject, body, html, attachment);
  await recordEmail(about, to, subject, result);
  return result;
}

async function send(to: string, subject: string, body: string, html?: string, attachment?: Attachment): Promise<{ ok: boolean; error?: string }> {
  const e = await loadEmailSetting();
  if (!e.enabled) return { ok: false, error: 'Email is not set up. Add a mail server under Settings, then Email.' };
  const s: Settings = { email: { enabled: true, provider: e.provider, from: e.from, values: e.values }, sms: { enabled: false, provider: 'HTTP', values: {} }, defaults: {} };
  return deliver('platform', s, { channel: 'EMAIL', to, subject, body, html, attachment });
}

/** Email every active Super Admin. Best effort: it never fails the request that caused it (the request also shows in the portal). */
export async function notifyPlatformAdmins(subject: string, body: string): Promise<void> {
  const admins = await raw<any>(`SELECT email FROM wfm.platform_admins WHERE status = 'ACTIVE'`);
  for (const a of admins) sendPlatformEmail({ kind: 'PLATFORM_NOTICE' }, a.email, subject, body).catch(() => {});
}

const envUrl = (k: string) => (process.env[k] || '').replace(/\/+$/, '');
/** The public addresses of the apps. They are deployment settings, so they come from the environment (backend/.env), not from a screen. */
export async function getPlatformUrls(): Promise<UrlSetting> {
  return {
    tenantApp: envUrl('APP_URL') || envUrl('PUBLIC_URL') || 'http://localhost:3000',
    employeePortal: envUrl('PORTAL_URL') || 'http://localhost:3001',
    superAdminPortal: envUrl('SUPERADMIN_URL') || 'http://localhost:3002',
  };
}

/** The default appearance for every organisation that has not chosen its own, and what a locked organisation sees. */
export const getPlatformTheme = () => getSetting<Partial<Theme>>('theme', {});
export const getSecuritySetting = () => getSetting<SecuritySetting>('security', { requireMfa: false, sessionHours: 8 });

const EmailBody = z.object({
  enabled: z.boolean(),
  provider: z.string().max(40),
  from: z.string().trim().max(200).default(''),
  values: z.record(z.string().max(60), z.string().max(4000)).default({}),
});
const ThemeBody = z.object({ brand: z.string().nullable(), font: z.enum(FONT_IDS as [string, ...string[]]).nullable(), preset: z.string().max(20).nullable(), mode: z.enum(MODE_IDS as [string, ...string[]]).nullable().default(null), textSize: z.enum(SIZE_IDS as [string, ...string[]]).nullable().default(null), language: z.string().refine(validLanguageId, 'Choose a language from the list.').nullable().default(null) });
const LockBody = z.object({ organizationId: z.string().uuid(), locked: z.boolean(), reason: z.string().trim().min(3, 'Say why.').max(300) });
const SecurityBody = z.object({ requireMfa: z.boolean(), sessionHours: z.number().int().min(1).max(24) });

export function settingsRouter(audit: AuditFn, ipOf: (req: any) => string): Router {
  const r = Router();
  const who = (req: any) => req.platformAdmin!.email as string;
  const ua = (req: any) => (req.headers['user-agent'] as string) || 'Unknown';

  // ---- email
  r.get('/email', async (_req, res) => {
    const s = await getSetting<EmailSetting>('email', NO_EMAIL);
    const secrets = secretKeys(emailInfo(s.provider));
    res.json({
      providers: emailProviders(),
      enabled: s.enabled, provider: s.provider, from: s.from,
      values: Object.fromEntries(Object.entries(s.values || {}).filter(([k]) => !secrets.has(k))),
      saved: Object.fromEntries([...secrets].map((k) => [k, !!(s.values || {})[k]])),
      lastTest: s.lastTest ?? null,
    });
  });

  r.put('/email', async (req, res) => {
    const b = parse(EmailBody, req.body);
    const before = await loadEmailSetting();
    const info = emailInfo(b.provider);
    const values = info ? mergeValues(info, b.values, before) : {};
    await checkSide('email', info, values, b.enabled);
    if (b.enabled && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$|^.+<[^\s@<>]+@[^\s@<>]+>$/.test(b.from)) throw bad('Enter the address the email is sent from, for example "Enterprise WFM <noreply@yourcompany.com>".');
    const next: EmailSetting = { enabled: b.enabled, provider: b.provider, from: b.from, values: lockFields(values, secretKeys(info)) };
    await putSetting('email', next, who(req));
    await audit({ adminId: req.platformAdmin!.id, adminEmail: who(req), action: 'UPDATE_SETTINGS', targetEntityType: 'PLATFORM_SETTINGS', targetEntityName: 'Email', ipAddress: ipOf(req), userAgent: ua(req), details: { enabled: b.enabled, provider: b.provider, from: b.from }, status: 'SUCCESS' });
    res.json({ ok: true });
  });

  r.post('/email/test', async (req, res) => {
    const b = parse(z.object({ to: z.string().trim().email() }), req.body);
    const result = await sendPlatformEmail({ kind: 'TEST' }, b.to, 'Test from Enterprise WFM Platform', 'This is a test message from the platform settings. If you can read it, the mail server works.');
    const s = await getSetting<EmailSetting>('email', NO_EMAIL);
    await putSetting('email', { ...s, lastTest: { at: new Date().toISOString(), ok: result.ok, error: result.error, to: b.to, by: who(req) } }, who(req));
    await audit({ adminId: req.platformAdmin!.id, adminEmail: who(req), action: 'TEST_EMAIL', targetEntityType: 'PLATFORM_SETTINGS', targetEntityName: 'Email', ipAddress: ipOf(req), userAgent: ua(req), details: { to: b.to, error: result.error }, status: result.ok ? 'SUCCESS' : 'FAILURE' });
    res.json(result);
  });

  // ---- public addresses (read-only: set APP_URL, PORTAL_URL and SUPERADMIN_URL in backend/.env)
  r.get('/urls', async (_req, res) => { res.json({ effective: await getPlatformUrls() }); });

  // ---- operator security
  r.get('/security', async (_req, res) => { res.json(await getSecuritySetting()); });
  r.put('/security', async (req, res) => {
    const b = parse(SecurityBody, req.body);
    if (b.requireMfa) {
      // Requiring two-factor sign-in before the person turning it on has set it up themselves would lock them out.
      const [a] = await raw<any>('SELECT totp_enabled FROM wfm.platform_admins WHERE id = $1', [req.platformAdmin!.id]);
      if (!(a?.totpEnabled ?? a?.totp_enabled)) throw bad('Set up two-factor sign-in on your own account first (Account page), then require it for everyone.');
    }
    await putSetting('security', b, who(req));
    await audit({ adminId: req.platformAdmin!.id, adminEmail: who(req), action: 'UPDATE_SETTINGS', targetEntityType: 'PLATFORM_SETTINGS', targetEntityName: 'Security', ipAddress: ipOf(req), userAgent: ua(req), details: b, status: 'SUCCESS' });
    res.json({ ok: true });
  });

  // ---- appearance: the default for every organisation, and which organisations are locked to it
  r.get('/theme', async (_req, res) => {
    const def = await getPlatformTheme();
    const orgs = await raw<any>(
      `SELECT t.id, t.name, t.code, t.theme_locked, t.theme_locked_by, t.theme_locked_at, o.brand, o.font, o.product_name, (o.tenant_id IS NOT NULL) AS has_own
         FROM tenants t LEFT JOIN org_themes o ON o.tenant_id = t.id ORDER BY t.name`);
    res.json({
      default: { brand: def.brand ?? null, font: def.font ?? null, preset: def.preset ?? null, mode: def.mode ?? null, textSize: def.textSize ?? null, language: def.language ?? null },
      organisations: orgs.map((o) => ({ id: o.id, name: o.name, code: o.code, locked: !!(o.themeLocked ?? o.theme_locked), lockedBy: o.themeLockedBy ?? o.theme_locked_by ?? null, lockedAt: o.themeLockedAt ?? o.theme_locked_at ?? null,
        hasOwnTheme: !!(o.hasOwn ?? o.has_own), brand: o.brand ?? null })),
    });
  });
  r.put('/theme', async (req, res) => {
    const b = parse(ThemeBody, req.body);
    if (b.language && !(await languageExists(b.language))) throw bad('That language is not available. Add its catalogue under Languages first.');
    let brand: string | null = null;
    if (b.brand) { const c = checkBrand(b.brand); if (!c.ok) throw bad(c.suggestion ? `${c.message} A darker shade that works: ${c.suggestion}.` : c.message); brand = c.brand; }
    const value = { brand, font: b.font, preset: b.preset && PRESETS.some((x) => x.id === b.preset) ? b.preset : null, mode: b.mode, textSize: b.textSize, language: b.language };
    await putSetting('theme', value, who(req));
    await audit({ adminId: req.platformAdmin!.id, adminEmail: who(req), action: 'UPDATE_SETTINGS', targetEntityType: 'PLATFORM_SETTINGS', targetEntityName: 'Default appearance', ipAddress: ipOf(req), userAgent: ua(req), details: value, status: 'SUCCESS' });
    res.json({ ok: true });
  });
  r.put('/theme/lock', async (req, res) => {
    const b = parse(LockBody, req.body);
    const [t] = await raw<any>('SELECT id, name, code FROM tenants WHERE id = $1', [b.organizationId]);
    if (!t) throw notFound('Organisation');
    await raw('UPDATE tenants SET theme_locked = $2, theme_locked_by = CASE WHEN $2 THEN $3 ELSE NULL END, theme_locked_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id = $1', [b.organizationId, b.locked, who(req)]);
    await audit({ adminId: req.platformAdmin!.id, adminEmail: who(req), action: 'UPDATE_SETTINGS', targetEntityType: 'ORGANISATION_APPEARANCE', targetEntityId: t.id, targetEntityName: t.name, targetTenantId: t.id, targetTenantName: t.name, targetTenantCode: t.code,
      ipAddress: ipOf(req), userAgent: ua(req), details: { locked: b.locked, reason: b.reason }, status: 'SUCCESS' });
    res.json({ ok: true });
  });

  // ---- languages: what exists, adding and correcting translations from a file, switching one off
  const LangBody = z.object({ strings: z.record(z.string().max(200), z.unknown()), reason: z.string().trim().max(300).optional() });
  const langId = (v: unknown) => { if (!validLanguageId(v) || v === 'en') throw bad('Use a language code such as hi, es or pt-BR.'); return v as string; };
  r.get('/languages', async (_req, res) => { res.json({ languages: await listLanguages() }); });
  r.get('/languages/:lang/export', async (req, res) => {
    const lang = langId(req.params.lang);
    const [en, have] = [english(), await catalogue(lang)];
    // for a translator: every English text next to what the language has now (empty where it has nothing)
    res.json({ language: lang, label: languageInfo(lang).label, texts: Object.fromEntries(Object.entries(en).map(([k, v]) => [k, { english: v, translation: have[k] ?? '' }])) });
  });
  r.post('/languages/:lang/import', async (req, res) => {
    const lang = langId(req.params.lang), b = parse(LangBody, req.body);
    const { ok, rejected } = checkTranslations(b.strings);
    const keys = Object.keys(ok);
    if (!keys.length) throw bad(rejected.length ? `Nothing could be used. For example: ${rejected[0].key}: ${rejected[0].why}.` : 'The file has no translations.');
    for (let i = 0; i < keys.length; i += 500) {
      const part = keys.slice(i, i + 500);
      await raw('INSERT INTO wfm.i18n_overrides (lang, key, value, updated_by) SELECT $1, k, v, $4 FROM unnest($2::text[], $3::text[]) AS x(k, v) ON CONFLICT (lang, key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()', [lang, part, part.map((k) => ok[k]), who(req)]);
    }
    await audit({ adminId: req.platformAdmin!.id, adminEmail: who(req), action: 'UPDATE_SETTINGS', targetEntityType: 'PLATFORM_LANGUAGE', targetEntityName: lang, ipAddress: ipOf(req), userAgent: ua(req), details: { imported: keys.length, rejected: rejected.length, reason: b.reason }, status: 'SUCCESS' });
    res.json({ ok: true, imported: keys.length, rejected: rejected.slice(0, 50), rejectedCount: rejected.length });
  });
  r.put('/languages/:lang/enabled', async (req, res) => {
    const lang = langId(req.params.lang), b = parse(z.object({ enabled: z.boolean() }), req.body);
    await raw('INSERT INTO wfm.i18n_languages (lang, enabled, updated_by) VALUES ($1, $2, $3) ON CONFLICT (lang) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()', [lang, b.enabled, who(req)]);
    await audit({ adminId: req.platformAdmin!.id, adminEmail: who(req), action: 'UPDATE_SETTINGS', targetEntityType: 'PLATFORM_LANGUAGE', targetEntityName: lang, ipAddress: ipOf(req), userAgent: ua(req), details: { enabled: b.enabled }, status: 'SUCCESS' });
    res.json({ ok: true });
  });
  r.delete('/languages/:lang/overrides', async (req, res) => {
    const lang = langId(req.params.lang);
    const n = await raw<any>('DELETE FROM wfm.i18n_overrides WHERE lang = $1 RETURNING key', [lang]);
    await audit({ adminId: req.platformAdmin!.id, adminEmail: who(req), action: 'UPDATE_SETTINGS', targetEntityType: 'PLATFORM_LANGUAGE', targetEntityName: lang, ipAddress: ipOf(req), userAgent: ua(req), details: { removedOverrides: n.length }, status: 'SUCCESS' });
    res.json({ ok: true, removed: n.length });
  });

  return r;
}
