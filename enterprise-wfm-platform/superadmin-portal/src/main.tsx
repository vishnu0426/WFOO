import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import '@fontsource-variable/inter';
import './index.css';
import { initLanguage, useLanguageKey } from './i18n';
import './themeOverrides.css';       // generated dark-mode colours (scripts/make-theme-css.ts)
import { applyMode } from './displayMode';
applyMode();

initLanguage();          // the person's language (or the browser's), and right-to-left where it is written that way, before anything is drawn

/** The whole portal is drawn again when the language (or its text) changes. */
function Root() { return <App key={useLanguageKey()} />; }

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
);
