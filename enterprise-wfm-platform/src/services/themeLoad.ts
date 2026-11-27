/** Loads the signed-in organisation's theme from the gateway and puts it on the page. Returns a cleanup so it can be used straight from an effect. */
import { api } from './api';
import { applyTheme } from './themeApply';
import type { Effective, FontId, ModeId, SizeId, Theme } from './theme';

export interface ThemeResponse {
  effective: Effective; saved: Theme | null;
  platformDefault: { brand: string | null; font: FontId | null; preset: string | null; mode: ModeId | null; textSize: SizeId | null; language: string | null };
  locked: boolean; lockedBy: string | null; lockedAt: string | null; logo: string | null; canEdit: boolean; readOnlyReason: string | null;
  fonts: { id: FontId; label: string; note: string }[]; presets: { id: string; label: string; brand: string | null }[];
  modes: { id: ModeId; label: string }[]; sizes: { id: SizeId; label: string; note: string }[];
}

export function reloadOrgTheme(): () => void {
  let live = true;
  api<ThemeResponse>('/theme').then((t) => {
    if (live) applyTheme({ brand: t.effective.brand, font: t.effective.font, productName: t.effective.productName, logo: t.logo, mode: t.effective.mode, textSize: t.effective.textSize, language: t.effective.language });
  }).catch(() => {});
  return () => { live = false; };
}
