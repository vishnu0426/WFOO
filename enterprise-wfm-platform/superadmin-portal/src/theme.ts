/**
 * Organisation theme: a brand colour, a font, a product name, a light/dark mode and a text size (the logo is kept beside it). Pure, so the rules (what colour is allowed,
 * what the hover shade is, how a colour is turned for dark mode, what a locked organisation sees) are tested without a screen. backend/gateway/src/modules/theme.ts and the
 * portals and the mobile app carry the same code; a test keeps the copies in step.
 *
 * Default = today's look: with nothing chosen nothing is overridden, so the interface is exactly what it was before themes existed.
 */
export type FontId = 'inter' | 'system' | 'source-sans' | 'atkinson' | 'noto';
export type ModeId = 'light' | 'dark' | 'system';
export type SizeId = 'compact' | 'comfortable' | 'large';
export const FONT_IDS: FontId[] = ['inter', 'system', 'source-sans', 'atkinson', 'noto'];
export const MODE_IDS: ModeId[] = ['light', 'dark', 'system'];
export const SIZE_IDS: SizeId[] = ['compact', 'comfortable', 'large'];

/** What is saved: null means "not chosen", so the next level (platform default, then the built-in look) decides. */
export interface Theme { brand: string | null; font: FontId | null; productName: string | null; preset: string | null; mode: ModeId | null; textSize: SizeId | null; /** the language the screens start in, e.g. 'hi' or 'pt-BR' */ language: string | null }
export const DEFAULT_THEME: Theme = { brand: null, font: null, productName: null, preset: null, mode: null, textSize: null, language: null };

/** The colour the interface uses for its main buttons, selected tabs and focus rings today. */
export const BUILT_IN_BRAND = '#171717';
export const BUILT_IN_BRAND_HOVER = '#333333';
/** The page colour in dark mode, and the brand colour dark mode uses when the organisation chose none (black would vanish on it). */
export const DARK_SURFACE = '#121212';
export const DARK_DEFAULT_BRAND = '#e5e5e0';

export const FONTS: Record<FontId, { label: string; stack: string; note: string }> = {
  inter: { label: 'Inter (default)', stack: "'Inter Variable', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif", note: 'The font the product ships with.' },
  system: { label: "The person's own system font", stack: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif", note: 'Loads nothing extra and looks native on every computer.' },
  'source-sans': { label: 'Source Sans 3', stack: "'Source Sans 3 Variable', 'Source Sans 3', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif", note: 'Compact and calm; fits more on a screen.' },
  atkinson: { label: 'Atkinson Hyperlegible', stack: "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif", note: 'Designed for people with low vision: letters that cannot be mistaken for each other.' },
  noto: { label: 'Noto Sans', stack: "'Noto Sans Variable', 'Noto Sans', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif", note: 'Covers many writing systems (Latin, Greek, Cyrillic, Devanagari, Vietnamese).' },
};
export const MODES: Record<ModeId, string> = { light: 'Light', dark: 'Dark', system: "Match the person's computer" };
export const SIZES: Record<SizeId, { label: string; note: string }> = {
  compact: { label: 'Compact', note: 'Slightly smaller text: more on screen.' },
  comfortable: { label: 'Comfortable (default)', note: 'The size the product has today.' },
  large: { label: 'Large', note: 'Text about two points bigger, easier to read.' },
};

/** Starting points. Each passes the contrast check against white. */
export const PRESETS: { id: string; label: string; brand: string | null }[] = [
  { id: 'default', label: 'Default (black)', brand: null },
  { id: 'ocean', label: 'Ocean blue', brand: '#1d4ed8' },
  { id: 'teal', label: 'Teal', brand: '#0f766e' },
  { id: 'forest', label: 'Forest green', brand: '#166534' },
  { id: 'plum', label: 'Plum', brand: '#6b21a8' },
  { id: 'slate', label: 'Slate', brand: '#334155' },
];

const HEX = /^#[0-9a-fA-F]{6}$/;
export const isHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);

// ---------------------------------------------------------------- colour maths

const channel = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const toHex = (c: [number, number, number]) => '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export const luminance = (hex: string): number => { const [r, g, b] = rgb(hex); return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b); };
/** WCAG contrast ratio between two colours, from 1 to 21. */
export const contrast = (a: string, b: string): number => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
export const mix = (hex: string, toward: string, share: number) => { const a = rgb(hex), b = rgb(toward); return toHex([a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share, a[2] + (b[2] - a[2]) * share]); };

export function hexToHsl(hex: string): [number, number, number] {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
export function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return toHex([(r + m) * 255, (g + m) * 255, (b + m) * 255]);
}

/** What a colour is used for, which decides how dark mode and high contrast treat it. */
export type Role = 'text' | 'surface' | 'line';

/**
 * A colour as it should be in dark mode: lightness mirrored (white becomes the near-black page colour, near-black text becomes near-white text), hue kept, so a pale green
 * "success" background becomes a deep green one and dark red text becomes light red text. Contrast between any two colours is kept about the same, mirrored.
 */
export function darkOf(hex: string, role: Role = 'surface'): string {
  const [h, s, l] = hexToHsl(hex);
  // text is mirrored a little brighter than surfaces are mirrored dark, so a mid-tone text colour (a red, a grey) keeps the contrast it had on its light background
  const nl = role === 'text' ? 0.1 + 0.96 * (1 - l) : 0.07 + 0.9 * (1 - l);
  return hslToHex(h, role === 'text' ? s : s * 0.85, Math.max(0, Math.min(1, nl)));
}

/**
 * High contrast: grey text and borders are pushed further from the background so they read clearly. Only greys are touched (a status colour keeps its meaning).
 * `dark` says the page is dark, in which case `hex` is already the dark-mode colour.
 */
export function highContrastOf(hex: string, role: Role, dark: boolean): string {
  const [, s, l] = hexToHsl(hex);
  if (s > 0.2 || role === 'surface') return hex;
  if (role === 'text') return !dark ? (l > 0.25 && l < 0.75 ? '#404040' : hex) : (l > 0.25 && l < 0.85 ? '#e6e6e6' : hex);
  return !dark ? (l > 0.6 ? '#737373' : hex) : (l < 0.45 ? '#8c8c8c' : hex);
}

/** Text size: the pixel size a class of `px` becomes. Comfortable is today's. */
export function sizeOf(px: number, size: SizeId): number {
  if (size === 'large') return px >= 11 ? px + 2 : px + 1;
  if (size === 'compact') return px >= 13 ? px - 1 : px;
  return px;
}

// ---------------------------------------------------------------- brand colour

/** AA for normal text. The brand colour carries white text (buttons) and is also drawn as text and borders on white, so it must read both ways. */
export const MIN_CONTRAST = 4.5;

export type BrandCheck = { ok: true; brand: string; ratio: number } | { ok: false; message: string; suggestion?: string };
export function checkBrand(input: string): BrandCheck {
  if (!isHex(input)) return { ok: false, message: 'Use a colour written as #RRGGBB, for example #1d4ed8.' };
  const brand = input.toLowerCase();
  const ratio = contrast(brand, '#ffffff');
  if (ratio >= MIN_CONTRAST) return { ok: true, brand, ratio };
  // offer the nearest darker shade that does pass
  let s = brand;
  for (let i = 1; i <= 40; i++) { s = mix(brand, '#000000', i * 0.025); if (contrast(s, '#ffffff') >= MIN_CONTRAST) break; }
  return { ok: false, message: `This colour is too light: white text on it has a contrast of ${ratio} to 1, and at least ${MIN_CONTRAST} to 1 is needed so it can be read.`, suggestion: s };
}

/** The shade used while the pointer is over a button in the brand colour: slightly lighter for very dark colours (as today's black becomes #333333), slightly darker otherwise. */
export function hoverOf(brand: string): string {
  if (brand.toLowerCase() === BUILT_IN_BRAND) return BUILT_IN_BRAND_HOVER;
  const lighter = mix(brand, '#ffffff', 0.2);
  return luminance(brand) < 0.05 && contrast(lighter, '#ffffff') >= MIN_CONTRAST ? lighter : mix(brand, '#000000', 0.12);
}

/** The brand colour on a dark page: lightened until it reads against it (a dark green link on near-black cannot be read). No brand chosen: a near-white. */
export function brandForDark(brand: string | null): string {
  if (!brand || brand.toLowerCase() === BUILT_IN_BRAND) return DARK_DEFAULT_BRAND;
  const [h, s, l] = hexToHsl(brand);
  // light enough to read on the page, and light enough that near-black text reads on it (a mid-tone that does neither is no use as a button)
  const reads = (c: string) => contrast(c, DARK_SURFACE) >= MIN_CONTRAST && Math.max(contrast(c, '#ffffff'), contrast(c, '#171717')) >= MIN_CONTRAST;
  let out = brand.toLowerCase();
  for (let i = 0; i < 45 && !reads(out); i++) out = hslToHex(h, s, Math.min(0.95, l + (i + 1) * 0.02));
  return out;
}
/** The text colour on a button in colour `bg`: white when that reads, else near-black. */
export const onBrand = (bg: string): string => (contrast(bg, '#ffffff') >= MIN_CONTRAST ? '#ffffff' : '#171717');

// ---------------------------------------------------------------- what is seen

export interface Effective { brand: string | null; font: FontId; productName: string | null; preset: string | null; mode: ModeId; textSize: SizeId; language: string; source: 'ORGANISATION' | 'PLATFORM_DEFAULT' | 'LOCKED_DEFAULT' | 'BUILT_IN' }

/**
 * What an organisation actually sees. A locked organisation sees the platform default whatever it saved (its product name stays its own). Otherwise its own saved choices,
 * field by field, then the platform default, then the built-in look.
 */
export function effectiveTheme(saved: Partial<Theme> | null, platform: Partial<Theme> | null, locked: boolean): Effective {
  const p = { ...DEFAULT_THEME, ...(platform ?? {}) };
  const platformSet = !!(p.brand || p.font || p.mode || p.textSize || p.language);
  const fin = (o: Partial<Theme> | null, name: string | null, preset: string | null) => ({
    brand: o?.brand ?? p.brand, font: o?.font ?? p.font ?? 'inter', productName: name, preset, mode: o?.mode ?? p.mode ?? 'light', textSize: o?.textSize ?? p.textSize ?? 'comfortable', language: o?.language ?? p.language ?? 'en',
  } as const);
  if (locked) return { ...fin(null, saved?.productName ?? null, p.preset), source: platformSet ? 'LOCKED_DEFAULT' : 'BUILT_IN' };
  if (saved) return { ...fin(saved, saved.productName ?? null, saved.preset ?? p.preset), source: 'ORGANISATION' };
  return { ...fin(null, null, p.preset), source: platformSet ? 'PLATFORM_DEFAULT' : 'BUILT_IN' };
}

/** A person's own display choices, kept on their device. 'org' = use what the organisation chose. */
export interface Personal { mode: ModeId | 'org'; contrast: 'normal' | 'high' | 'system'; textSize: SizeId | 'org' }
export const NO_PERSONAL: Personal = { mode: 'org', contrast: 'system', textSize: 'org' };

export interface Resolved { dark: boolean; high: boolean; size: SizeId }
/** The mode, contrast and size that apply now: the person's own choice, else the organisation's; "match the computer" and "system" read the computer's setting. */
export function resolveDisplay(e: Pick<Effective, 'mode' | 'textSize'>, personal: Personal, env: { systemDark: boolean; systemHighContrast: boolean }): Resolved {
  const mode = personal.mode === 'org' ? e.mode : personal.mode;
  return {
    dark: mode === 'dark' || (mode === 'system' && env.systemDark),
    high: personal.contrast === 'high' || (personal.contrast === 'system' && env.systemHighContrast),
    size: personal.textSize === 'org' ? e.textSize : personal.textSize,
  };
}

/** The CSS custom properties to set on the page. Empty when nothing needs overriding (light, and no brand colour): the look is today's. */
export function cssVars(t: Pick<Theme, 'brand'>, dark = false): Record<string, string> {
  const custom = !!t.brand && t.brand.toLowerCase() !== BUILT_IN_BRAND;
  if (!dark) return custom ? { '--brand': t.brand!, '--brand-hover': hoverOf(t.brand!), '--on-brand': '#ffffff', '--primary': t.brand!, '--ring': t.brand! } : {};
  const b = brandForDark(t.brand);
  const hover = b === DARK_DEFAULT_BRAND ? '#f5f5f2' : mix(b, '#ffffff', 0.12);
  return { '--brand': b, '--brand-hover': hover, '--on-brand': onBrand(b), '--primary': b, '--ring': b };
}
