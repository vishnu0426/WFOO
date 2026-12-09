/**
 * The locale to format dates and numbers in: the chosen language's, so a French or Arabic screen shows French or Arabic month names and separators. An English screen keeps whatever
 * format the place already used (`english`), so nothing changes there. The language is read from the page's own `lang` attribute, so this has no imports and works in pure modules too.
 */
export function loc(english?: string): string | undefined {
  const lang: string = (globalThis as any).document?.documentElement?.lang ?? '';
  return lang && !lang.startsWith('en') ? lang : english;
}
