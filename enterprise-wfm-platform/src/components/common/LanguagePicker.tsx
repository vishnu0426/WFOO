/**
 * Choose the language of the screens. Every language the server has a catalogue for is offered, each named in itself, so someone who cannot read the current one can still find
 * theirs, with how much of the product it covers. "Organisation's choice" forgets the person's own choice. Kept on this device.
 */
import React from 'react';
import { clearPersonalLanguage, hasPersonalLanguage, setLanguage, useT } from '../../i18n';
import { SettingRow } from './DisplaySettings';

export const LanguagePicker: React.FC = () => {
  const { t, lang, languages } = useT();
  const personal = hasPersonalLanguage();
  return (
    <SettingRow label={t('lang.label')}>
      <select aria-label={t('lang.label')} value={personal ? lang : '__org'} onChange={(e) => (e.target.value === '__org' ? clearPersonalLanguage() : setLanguage(e.target.value))}
        className="w-64 max-w-full p-1.5 border border-[#E5E5E0] rounded text-[12px] bg-white text-[#171717]">
        <option value="__org">{t('display.orgChoice')}</option>
        {languages.map((l) => <option key={l.id} value={l.id} lang={l.id}>{l.label}{l.coverage < 100 ? ` · ${l.coverage}%` : ''}</option>)}
      </select>
    </SettingRow>
  );
};
