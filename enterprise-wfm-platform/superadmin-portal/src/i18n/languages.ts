/**
 * The languages we know by name, and which way they are written. A language on the server that is not in this list still works (it is shown under its code, left to right):
 * this list only makes the common ones read well. Each language is named in itself, so someone who cannot read the current one can still find theirs.
 * Identical copies live in the gateway, the employee portal and the mobile app; a test keeps them in step.
 */
export interface LanguageInfo { id: string; label: string; dir: 'ltr' | 'rtl' }

export const KNOWN_LANGUAGES: LanguageInfo[] = [
  { id: 'en', label: 'English', dir: 'ltr' }, { id: 'hi', label: 'हिन्दी', dir: 'ltr' }, { id: 'ar', label: 'العربية', dir: 'rtl' },
  { id: 'es', label: 'Español', dir: 'ltr' }, { id: 'fr', label: 'Français', dir: 'ltr' }, { id: 'de', label: 'Deutsch', dir: 'ltr' }, { id: 'pt', label: 'Português', dir: 'ltr' },
  { id: 'it', label: 'Italiano', dir: 'ltr' }, { id: 'nl', label: 'Nederlands', dir: 'ltr' }, { id: 'sv', label: 'Svenska', dir: 'ltr' }, { id: 'da', label: 'Dansk', dir: 'ltr' },
  { id: 'nb', label: 'Norsk bokmål', dir: 'ltr' }, { id: 'fi', label: 'Suomi', dir: 'ltr' }, { id: 'pl', label: 'Polski', dir: 'ltr' }, { id: 'cs', label: 'Čeština', dir: 'ltr' },
  { id: 'sk', label: 'Slovenčina', dir: 'ltr' }, { id: 'sl', label: 'Slovenščina', dir: 'ltr' }, { id: 'hu', label: 'Magyar', dir: 'ltr' }, { id: 'ro', label: 'Română', dir: 'ltr' },
  { id: 'bg', label: 'Български', dir: 'ltr' }, { id: 'el', label: 'Ελληνικά', dir: 'ltr' }, { id: 'ru', label: 'Русский', dir: 'ltr' }, { id: 'uk', label: 'Українська', dir: 'ltr' },
  { id: 'tr', label: 'Türkçe', dir: 'ltr' }, { id: 'he', label: 'עברית', dir: 'rtl' }, { id: 'fa', label: 'فارسی', dir: 'rtl' }, { id: 'ur', label: 'اردو', dir: 'rtl' },
  { id: 'bn', label: 'বাংলা', dir: 'ltr' }, { id: 'ta', label: 'தமிழ்', dir: 'ltr' }, { id: 'te', label: 'తెలుగు', dir: 'ltr' }, { id: 'mr', label: 'मराठी', dir: 'ltr' },
  { id: 'gu', label: 'ગુજરાતી', dir: 'ltr' }, { id: 'kn', label: 'ಕನ್ನಡ', dir: 'ltr' }, { id: 'ml', label: 'മലയാളം', dir: 'ltr' }, { id: 'pa', label: 'ਪੰਜਾਬੀ', dir: 'ltr' },
  { id: 'ne', label: 'नेपाली', dir: 'ltr' }, { id: 'si', label: 'සිංහල', dir: 'ltr' }, { id: 'th', label: 'ไทย', dir: 'ltr' }, { id: 'vi', label: 'Tiếng Việt', dir: 'ltr' },
  { id: 'id', label: 'Bahasa Indonesia', dir: 'ltr' }, { id: 'ms', label: 'Bahasa Melayu', dir: 'ltr' }, { id: 'tl', label: 'Filipino', dir: 'ltr' },
  { id: 'zh', label: '简体中文', dir: 'ltr' }, { id: 'zt', label: '繁體中文', dir: 'ltr' }, { id: 'ja', label: '日本語', dir: 'ltr' }, { id: 'ko', label: '한국어', dir: 'ltr' },
  { id: 'sw', label: 'Kiswahili', dir: 'ltr' }, { id: 'af', label: 'Afrikaans', dir: 'ltr' }, { id: 'am', label: 'አማርኛ', dir: 'ltr' }, { id: 'ha', label: 'Hausa', dir: 'ltr' },
  { id: 'yo', label: 'Yorùbá', dir: 'ltr' }, { id: 'zu', label: 'isiZulu', dir: 'ltr' }, { id: 'ca', label: 'Català', dir: 'ltr' }, { id: 'et', label: 'Eesti', dir: 'ltr' },
  { id: 'lv', label: 'Latviešu', dir: 'ltr' }, { id: 'lt', label: 'Lietuvių', dir: 'ltr' }, { id: 'ga', label: 'Gaeilge', dir: 'ltr' }, { id: 'sq', label: 'Shqip', dir: 'ltr' },
  { id: 'az', label: 'Azərbaycanca', dir: 'ltr' }, { id: 'eo', label: 'Esperanto', dir: 'ltr' },
];

const BY_ID = new Map(KNOWN_LANGUAGES.map((l) => [l.id, l]));
/** A language id as the server and browsers write it: "pt", "pt-BR", "zh-Hant". */
export const validLanguageId = (v: unknown): v is string => typeof v === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(v);
export const languageInfo = (id: string): LanguageInfo => BY_ID.get(id) ?? BY_ID.get(id.split('-')[0]) ?? { id, label: id, dir: 'ltr' };
