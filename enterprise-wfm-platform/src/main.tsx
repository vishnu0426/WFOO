import {StrictMode} from 'react';
import { initLanguage, useLanguageKey } from './i18n';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import '@fontsource-variable/inter';      // the typeface is shipped with the app, so text looks the same on every computer
import '@fontsource-variable/source-sans-3';      // the other typefaces an organisation can choose: each is loaded by the browser only when it is used
import '@fontsource-variable/atkinson-hyperlegible-next';
import '@fontsource-variable/noto-sans';
import './index.css';
import './themeOverrides.css';       // generated: dark mode, high contrast and text size (scripts/make-theme-css.ts); changes nothing until the page asks for them
import { installAutoLabels } from './services/a11y';
import { applyStoredTheme } from './services/themeApply';

installAutoLabels();
initLanguage();                       // the person's language (or the browser's), and right-to-left for Arabic, before anything is drawn
applyStoredTheme();                   // the organisation's colours from the last visit, before anything is drawn: no flash of the default

/** The whole app is drawn again when the language (or its text) changes, so every screen, not only the ones that ask, shows the new language. */
function Root() {
  const key = useLanguageKey();
  return <App key={key} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
