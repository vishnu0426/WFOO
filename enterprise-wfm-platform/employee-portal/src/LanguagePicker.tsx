/** Choose the language of the portal. Every language the server has a catalogue for is offered, each named in itself. "Organisation's choice" forgets the person's own choice. Kept on this device. */
import React from 'react';
import { clearPersonalLanguage, hasPersonalLanguage, setLanguage, t, useT } from './i18n';

export const LanguagePicker: React.FC = () => {
  const { lang, languages } = useT();
  const personal = hasPersonalLanguage();
  return (
    <div className="py-2">
      <label htmlFor="language-picker" className="block text-[12px] text-[#6B6B6B] mb-1.5">{t('lang.label')}</label>
      <select id="language-picker" value={personal ? lang : '__org'} onChange={(e) => (e.target.value === '__org' ? clearPersonalLanguage() : setLanguage(e.target.value))} className="w-full max-w-xs p-2 border border-[#E5E5E0] rounded-md text-[13px] bg-white text-[#171717]">
        <option value="__org">{t('lang.orgChoice')}</option>
        {languages.map((l) => <option key={l.id} value={l.id} lang={l.id}>{l.label}{l.coverage < 100 ? ` · ${l.coverage}%` : ''}</option>)}
      </select>
    </div>
  );
};
