/**
 * My profile (/profile, from the account menu): who you are signed in as, your password and two-step sign-in, and how the screens look on this device.
 */
import React, { useEffect, useState } from 'react';
import { useT } from '../../i18n';
import { api, storeSession, Session } from '../../services/api';
import { Banner, Btn, Card, PageHeader, Pill } from '../forecasting/ui';
import { DisplaySettings, SettingRow } from '../common/DisplaySettings';
import { LanguagePicker } from '../common/LanguagePicker';
import { PasswordInput } from '../common/PasswordInput';
import { PasswordStrength } from '../common/PasswordStrength';
import { MfaSettings } from './MfaPanels';

export const ROLE_LABEL: Record<string, string> = {
  WFM_ADMIN: 'WFM Administrator', SCHEDULER: 'Workforce Scheduler', FORECAST_PLANNER: 'Forecast Planner', SUPERVISOR_RTA: 'Supervisor / RTA', ANALYST: 'Analyst', AGENT: 'Agent',
};

const field = 'w-full p-2 border border-[#E5E5E0] rounded text-[13px] font-normal';
const label = 'block text-[12px] font-semibold text-[#171717] space-y-1';

const PasswordForm: React.FC<{ session: Session; onDone: (changed: boolean) => void }> = ({ session, onDone }) => {
  const { t } = useT();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (next !== again) { setError(t('a.ChangePasswordView.theTwoNewPasswordsDo')); return; }
    setBusy(true);
    try {
      const { token, ...fresh } = await api<{ token: string } & Session>('/auth/change-password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
      storeSession(token, fresh);
      onDone(true);
    } catch (x: any) { setError(x.message); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="max-w-sm space-y-3 pb-1">
      <label className={label}>{t('profile.currentPassword')}<PasswordInput value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus autoComplete="current-password" className={field} /></label>
      <label className={label}>{t('a.ChangePasswordView.newPassword')}<PasswordInput value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" className={field} />
        <PasswordStrength value={next} username={session.user.username} current={current} />
      </label>
      <label className={label}>{t('a.ChangePasswordView.newPasswordAgain')}<PasswordInput value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" className={field} /></label>
      <p className="text-[11px] text-[#6B6B6B]">{t('profile.passwordRules')} {t('profile.companySignIn')}</p>
      {error && <Banner kind="err">{error}</Banner>}
      <div className="flex gap-2">
        <button disabled={busy || !current || next.length < 8 || !again} className="px-4 py-2 rounded bg-brand hover:bg-brand-hover text-white text-[13px] font-semibold disabled:opacity-50">{busy ? t('a.ChangePasswordView.saving') : t('profile.savePassword')}</button>
        <Btn onClick={() => onDone(false)}>{t('a.MfaPanels.cancel')}</Btn>
      </div>
    </form>
  );
};

export const ProfileView: React.FC<{ session: Session }> = ({ session }) => {
  const { t } = useT();
  const { user, permissions } = session;
  const [showPermissions, setShowPermissions] = useState(false);
  const [changing, setChanging] = useState(false);
  const [changed, setChanged] = useState(false);
  const [mfaOpen, setMfaOpen] = useState(false);
  const [mfaOn, setMfaOn] = useState<boolean | null>(session.mfa?.enabled ?? null);
  // asked again when the two-step box closes, so the row says what is true now
  useEffect(() => { if (!mfaOpen) api<{ enabled: boolean }>('/auth/mfa/status').then((s) => setMfaOn(s.enabled)).catch(() => {}); }, [mfaOpen]);

  return (
    <div className="flex-1 h-[calc(100vh-3.5rem)] overflow-y-auto bg-[#FFFFFF] p-6 space-y-6">
      <PageHeader title={t('profile.title')} />
      <div className="max-w-3xl space-y-4">
        <Card title={t('profile.account')}>
          <div className="space-y-3 text-[13px] text-[#171717]">
            <SettingRow label={t('profile.name')}>{user.userName}</SettingRow>
            <SettingRow label={t('profile.userName')}>{user.username}</SettingRow>
            {user.email && <SettingRow label={t('profile.email')}>{user.email}</SettingRow>}
            <SettingRow label={t('profile.role')}>{user.roleName ?? ROLE_LABEL[user.role] ?? user.role}</SettingRow>
            <SettingRow label={t('profile.permissions')}>
              {permissions.length}{' '}<button type="button" className="ms-2 text-[12px] underline font-semibold" aria-expanded={showPermissions} onClick={() => setShowPermissions((v) => !v)}>{showPermissions ? t('profile.hide') : t('profile.seeWhatICanDo')}</button>
            </SettingRow>
            {showPermissions && <div className="flex flex-wrap gap-1">{[...permissions].sort().map((p) => <Pill key={p}>{p}</Pill>)}</div>}
          </div>
        </Card>

        <Card title={t('profile.security')}>
          <div className="space-y-3 text-[13px] text-[#171717]">
            {changed && <Banner kind="ok" onClose={() => setChanged(false)}>{t('profile.passwordChanged')}</Banner>}
            <SettingRow label={t('profile.password')}>
              <span aria-hidden="true">••••••••</span>{' '}{!changing && <span className="ms-3 inline-block"><Btn onClick={() => { setChanged(false); setChanging(true); }}>{t('profile.change')}</Btn></span>}
            </SettingRow>
            {changing && <PasswordForm session={session} onDone={(ok) => { setChanging(false); setChanged(ok); }} />}
            <SettingRow label={t('mfa.menu')}>
              {mfaOn === null ? '…' : <Pill tone={mfaOn ? 'good' : 'neutral'}>{mfaOn ? t('profile.on') : t('profile.off')}</Pill>}
              <span className="ms-3 inline-block"><Btn onClick={() => setMfaOpen(true)}>{mfaOn ? t('profile.manage') : t('mfa.setUp')}</Btn></span>
            </SettingRow>
          </div>
        </Card>

        <Card title={t('profile.display')} sub={t('display.savedHere')}>
          <div className="space-y-3">
            <LanguagePicker />
            <DisplaySettings />
          </div>
        </Card>
      </div>

      {mfaOpen && (
        <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={t('mfa.menu')} onClick={() => setMfaOpen(false)}>
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white rounded-lg border border-[#E5E5E0] shadow-lg p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3"><h2 className="text-[15px] font-semibold text-[#171717]">{t('mfa.menu')}</h2><button className="text-[13px] text-[#6B6B6B] hover:text-[#171717]" onClick={() => setMfaOpen(false)}>{t('common.close')}</button></div>
            <MfaSettings />
          </div>
        </div>
      )}
    </div>
  );
};
