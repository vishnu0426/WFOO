/** What a release holds: the same rules for what is typed on the screen and what arrives in a release file. */
import { z } from 'zod';

const screen = z.string().trim().regex(/^([a-z-]+(\/[a-z-]+)?)?$/).max(80).default('');
export const AREAS = ['PAY', 'SCHEDULING', 'REPORTS', 'FORECASTING', 'ACCOUNT', 'OTHER'] as const;
/** Something that now behaves differently and may need the reader to do something. */
export const ReleaseCheck = z.object({ text: z.string().trim().min(3).max(300), screen });
export const ReleaseItem = z.object({ kind: z.enum(['NEW', 'IMPROVED', 'FIXED']), title: z.string().trim().min(2, 'Give each change a title.').max(120), body: z.string().trim().max(800).default(''), screen, area: z.enum(AREAS).default('OTHER'), highlight: z.boolean().default(false) });
export const ReleaseBody = z.object({
  version: z.string().trim().min(1, 'Give the release a version, for example 2026.12.').max(30),
  title: z.string().trim().min(3, 'Give the release a title.').max(140),
  summary: z.string().trim().max(1000).default(''),
  checks: z.array(ReleaseCheck).max(10).default([]),
  items: z.array(ReleaseItem).max(40),
  serviceNotice: z.boolean().default(false),
});
export type ReleaseContent = z.infer<typeof ReleaseBody>;
