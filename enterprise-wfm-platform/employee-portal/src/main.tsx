import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import '@fontsource-variable/inter';
import '@fontsource-variable/source-sans-3';       // the other typefaces an organisation can choose: loaded by the browser only when used
import '@fontsource-variable/atkinson-hyperlegible-next';
import '@fontsource-variable/noto-sans';
import './index.css';
import './themeOverrides.css';       // generated: dark mode, high contrast and text size; changes nothing until the page asks for them
import { applyStoredTheme } from './themeApply';
import { initLanguage, useLanguageKey } from './i18n';

initLanguage();                       // the person's language (or the browser's), and right-to-left where it is written that way, before anything is drawn
applyStoredTheme();                   // the organisation's look from the last visit, before anything is drawn

/** The whole portal is drawn again when the language (or its text) changes. */
function Root() {
  return <App key={useLanguageKey()} />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
