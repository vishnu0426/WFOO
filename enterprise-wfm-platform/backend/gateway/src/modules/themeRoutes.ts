/**
 * Organisation theme.
 *   GET    /theme            what this organisation sees now, what it saved, the platform default, whether the Super Admin locked it, and its logo
 *   PUT    /theme            change the brand colour, font, product name and logo (refused while locked); a reason is recorded
 *   DELETE /theme?reason=    forget the organisation's own choices: back to the platform default, or today's look
 * The people who sign in to the organisation all read GET /theme; only administrators who see the whole organisation can change it.
 */
import { Router } from 'express';
import { z } from 'zod';
import { raw, withTenant } from '../db.ts';
import { me, permissionsFor, requires } from '../auth.ts';
import { audit } from '../audit.ts';
import { bad, HttpError, parse } from '../http.ts';
import { checkBrand, effectiveTheme, FONT_IDS, FONTS, MODE_IDS, MODES, PRESETS, SIZE_IDS, SIZES, type Effective, type Theme } from './theme.ts';
import { getPlatformTheme } from './platform/settings.ts';
import { languageExists } from './i18nStore.ts';
import { validLanguageId } from './languages.ts';

export const themeRoutes = Router();

const LOGO = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const MAX_LOGO = 300_000;                                // characters of the data URL: a small logo, not a photograph

export interface Loaded { saved: Theme | null; locked: boolean; lockedBy: string | null; lockedAt: string | null; logo: string | null; name: string }

export async function loadOrg(orgId: string): Promise<Loaded> {
  const [t] = await raw<any>('SELECT name, logo, theme_locked, theme_locked_by, theme_locked_at FROM tenants WHERE id = $1', [orgId]);
  const [s] = await raw<any>('SELECT brand, font, product_name, preset, mode, text_size, language FROM org_themes WHERE tenant_id = $1', [orgId]);
  return {
    saved: s ? { brand: s.brand ?? null, font: s.font ?? null, productName: s.productName ?? s.product_name ?? null, preset: s.preset ?? null, mode: s.mode ?? null, textSize: s.textSize ?? s.text_size ?? null, language: s.language ?? null } : null,
    locked: !!(t?.themeLocked ?? t?.theme_locked), lockedBy: t?.themeLockedBy ?? t?.theme_locked_by ?? null, lockedAt: (t?.themeLockedAt ?? t?.theme_locked_at ?? null) as string | null,
    logo: t?.logo ?? null, name: t?.name ?? '',
  };
}

/** The theme an organisation sees, for the sign-in page and for the app. */
export async function effectiveFor(orgId: string): Promise<{ effective: Effective; logo: string | null; name: string }> {
  const [o, platform] = await Promise.all([loadOrg(orgId), getPlatformTheme()]);
  return { effective: effectiveTheme(o.saved, platform, o.locked), logo: o.logo, name: o.name };
}

themeRoutes.get('/theme', async (req, res) => {
  const p = me(req);
  const [o, platform] = await Promise.all([loadOrg(p.tenantId), getPlatformTheme()]);
  const mayEdit = (await permissionsFor(p.tenantId, p.role)).has('config:write') && !p.groupScope;
  res.json({
    effective: effectiveTheme(o.saved, platform, o.locked), saved: o.saved, platformDefault: { brand: platform.brand ?? null, font: platform.font ?? null, preset: platform.preset ?? null, mode: platform.mode ?? null, textSize: platform.textSize ?? null, language: platform.language ?? null },
    locked: o.locked, lockedBy: o.locked ? o.lockedBy : null, lockedAt: o.locked ? o.lockedAt : null, logo: o.logo,
    canEdit: mayEdit && !o.locked, readOnlyReason: o.locked ? 'Your appearance is set by your provider.' : !mayEdit ? 'Only administrators who can see the whole organisation can change the appearance.' : null,
    fonts: Object.entries(FONTS).map(([id, f]) => ({ id, label: f.label, note: f.note })), presets: PRESETS,
    modes: Object.entries(MODES).map(([id, label]) => ({ id, label })), sizes: Object.entries(SIZES).map(([id, x]) => ({ id, label: x.label, note: x.note })),
  });
});

const Body = z.object({
  brand: z.string().nullable(), font: z.enum(FONT_IDS as [string, ...string[]]).nullable(), productName: z.string().trim().max(40).nullable(), preset: z.string().max(20).nullable(),
  language: z.string().refine(validLanguageId, 'Choose a language from the list.').nullable().default(null),
  mode: z.enum(MODE_IDS as [string, ...string[]]).nullable().default(null), textSize: z.enum(SIZE_IDS as [string, ...string[]]).nullable().default(null),
  logo: z.string().nullable().optional(),             // left out = unchanged, null = remove it
  reason: z.string().trim().min(3, 'Say why the appearance is changing.').max(300),
});

themeRoutes.put('/theme', requires('config:write'), async (req, res) => {
  const p = me(req);
  if (p.groupScope) throw new HttpError(403, 'FORBIDDEN', 'Your access is limited to some sites. Ask someone with access to the whole organisation to change the appearance.');
  const b = parse(Body, req.body);
  const o = await loadOrg(p.tenantId);
  if (o.locked) throw new HttpError(403, 'THEME_LOCKED', 'Your appearance is set by your provider and cannot be changed here.');
  let brand: string | null = null;
  if (b.brand) {
    const c = checkBrand(b.brand);
    if (!c.ok) throw bad(c.suggestion ? `${c.message} A darker shade that works: ${c.suggestion}.` : c.message);
    brand = c.brand;
  }
  if (b.logo) {
    if (!LOGO.test(b.logo)) throw bad('The logo must be a PNG or JPEG picture.');
    if (b.logo.length > MAX_LOGO) throw bad('The logo is too large. Use a small picture, under about 200 KB.');
  }
  if (b.language && !(await languageExists(b.language))) throw bad('That language is not available. Choose one from the list.');
  const name = b.productName && b.productName.length ? b.productName : null;
  const preset = b.preset && PRESETS.some((x) => x.id === b.preset) ? b.preset : null;
  await raw(
    `INSERT INTO org_themes (tenant_id, brand, font, product_name, preset, mode, text_size, language, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (tenant_id) DO UPDATE SET brand = EXCLUDED.brand, font = EXCLUDED.font, product_name = EXCLUDED.product_name, preset = EXCLUDED.preset, mode = EXCLUDED.mode, text_size = EXCLUDED.text_size, language = EXCLUDED.language, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [p.tenantId, brand, b.font, name, preset, b.mode, b.textSize, b.language, p.name]);
  if (b.logo !== undefined) await raw('UPDATE tenants SET logo = $2 WHERE id = $1', [p.tenantId, b.logo]);
  await withTenant(p.tenantId, (tx) => audit(tx, p, req, {
    action: 'UPDATE', entityType: 'ORG_THEME', entityId: p.tenantId, entityName: 'Appearance', reason: b.reason,
    before: o.saved ?? {}, after: { brand, font: b.font, productName: name, preset, mode: b.mode, textSize: b.textSize, language: b.language, logo: b.logo === undefined ? 'unchanged' : b.logo ? 'set' : 'removed' },
    diffSummary: [brand !== (o.saved?.brand ?? null) && `brand colour ${brand ?? 'default'}`, b.font !== (o.saved?.font ?? null) && `font ${b.font ?? 'default'}`, b.mode !== (o.saved?.mode ?? null) && `mode ${b.mode ?? 'default'}`, b.textSize !== (o.saved?.textSize ?? null) && `text size ${b.textSize ?? 'default'}`, b.language !== (o.saved?.language ?? null) && `language ${b.language ?? 'default'}`, name !== (o.saved?.productName ?? null) && 'product name', b.logo !== undefined && 'logo'].filter(Boolean).join(', ') || 'no change',
  }));
  res.json({ ok: true });
});

themeRoutes.delete('/theme', requires('config:write'), async (req, res) => {
  const p = me(req);
  if (p.groupScope) throw new HttpError(403, 'FORBIDDEN', 'Your access is limited to some sites. Ask someone with access to the whole organisation to change the appearance.');
  const reason = parse(z.string().trim().min(3, 'Say why the appearance is being reset.').max(300), req.query.reason);
  const o = await loadOrg(p.tenantId);
  if (o.locked) throw new HttpError(403, 'THEME_LOCKED', 'Your appearance is set by your provider and cannot be changed here.');
  await raw('DELETE FROM org_themes WHERE tenant_id = $1', [p.tenantId]);
  await withTenant(p.tenantId, (tx) => audit(tx, p, req, { action: 'DELETE', entityType: 'ORG_THEME', entityId: p.tenantId, entityName: 'Appearance', reason, before: o.saved ?? {}, diffSummary: 'back to the default appearance' }));
  res.json({ ok: true });
});
