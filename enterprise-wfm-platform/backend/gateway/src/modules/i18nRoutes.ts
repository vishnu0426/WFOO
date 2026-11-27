/**
 * What the apps download to speak a language. No sign-in: the sign-in screen needs it too, and it holds only the product's own interface text.
 *   GET /i18n/languages            the languages offered (a catalogue exists and the platform has not switched it off), with how much of the product each covers
 *   GET /i18n/:language?apps=a,p   that language's text, for the apps asked for (a = administrator app, p = employee portal, m = phone app, s = Super Admin portal); ETag, so a device that has it is told 304
 */
import { Router } from 'express';
import { HttpError } from '../http.ts';
import { catalogue, forApps, languages, versionOf } from './i18nStore.ts';
import { validLanguageId } from './languages.ts';

export const i18nRoutes = Router();

i18nRoutes.get('/i18n/languages', async (_req, res) => {
  const rows = await languages();
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json({ languages: rows.filter((l) => l.enabled).map((l) => ({ id: l.id, label: l.label, dir: l.dir, coverage: l.coverage, machine: l.machine })) });
});

i18nRoutes.get('/i18n/:lang', async (req, res) => {
  const lang = String(req.params.lang);
  if (!validLanguageId(lang)) throw new HttpError(404, 'NOT_FOUND', 'Language not found');
  const apps = String(req.query.apps ?? 'a').split(',').filter((x) => /^[apms]$/.test(x));
  if (lang !== 'en' && !(await languages()).some((l) => l.id === lang && l.enabled)) throw new HttpError(404, 'NOT_FOUND', 'Language not found');
  const strings = forApps(await catalogue(lang), apps.length ? apps : ['a']);
  const version = versionOf(strings);
  res.setHeader('ETag', version);
  res.setHeader('Cache-Control', 'public, max-age=300');
  if (req.headers['if-none-match'] === version) { res.status(304).end(); return; }
  res.json({ language: lang, version, strings });
});
