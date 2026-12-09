/**
 * Send an organisation administrator their invitation again: a one-time link to set a password, valid for a week.
 * When the email cannot go out (no mail server, no address, the server refused it), the link is shown to pass on by hand.
 */
import React, { useEffect, useState } from 'react';
import { t as tr } from './i18n';

export interface Invite { link: string; expiresAt: string; email: { sent: boolean; error?: string } | null }
export interface InviteTarget { orgId: string; orgName: string; userId: string; username: string; email?: string | null }

export const InviteDialog: React.FC<{ target: InviteTarget; send: () => Promise<Invite>; onClose: () => void }> = ({ target, send, onClose }) => {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Invite | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = async () => {
    setBusy(true); setError('');
    try { setResult(await send()); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  const copy = () => { navigator.clipboard?.writeText(result!.link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {}); };

  const plain = 'px-3 py-1.5 border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] text-[#171717] rounded text-[12px] font-semibold';
  const dark = 'px-4 py-1.5 bg-[#171717] hover:bg-[#333333] text-white rounded text-[12px] font-semibold disabled:opacity-50';

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
      <div role="dialog" aria-modal="true" aria-labelledby="invite-title" className="bg-white border border-[#E5E5E0] rounded-lg shadow-2xl max-w-md w-full p-6 space-y-4">
        <div className="border-b border-[#E5E5E0] pb-3">
          <h3 id="invite-title" className="text-[16px] font-bold text-[#171717]">{tr("s.InviteDialog.resendInvitation")}</h3>
          <p className="text-[12px] text-[#737373]">{target.username} · {target.orgName}</p>
        </div>

        {!result && <p className="text-[13px] text-[#171717]">{target.email ? tr("s.InviteDialog.aNewLinkWillBeEmailed", { email: target.email }) : tr("s.InviteDialog.noAddressSoCreateALink")}</p>}
        {result?.email?.sent && <p role="status" className="text-[13px] text-[#2F7D5A] font-semibold">{tr("s.InviteDialog.invitationSentTo", { email: target.email ?? '' })}</p>}
        {result && !result.email?.sent && (
          <div className="space-y-2">
            <p role="status" className="text-[13px] text-[#8F6200]">{result.email ? tr("s.InviteDialog.couldNotBeEmailed", { error: result.email.error ?? '' }) : tr("s.InviteDialog.nothingWasEmailed")}</p>
            <p className="text-[13px] text-[#171717]">{tr("s.InviteDialog.sendThisLinkYourself")}</p>
            <input readOnly aria-label={tr("s.InviteDialog.oneTimeLink")} value={result.link} onFocus={(e) => e.currentTarget.select()} className="w-full h-9 px-3 border border-[#D4D4CF] rounded text-[12px] bg-white text-[#171717] font-mono" />
            <button type="button" onClick={copy} className={plain}>{copied ? tr("s.InviteDialog.copied") : tr("s.InviteDialog.copyLink")}</button>
          </div>
        )}
        {error && <p role="alert" className="text-[13px] text-[#B42318]">{error}</p>}

        <div className="flex justify-end gap-2 pt-3 border-t border-[#E5E5E0]">
          {result ? <button type="button" autoFocus onClick={onClose} className={dark}>{tr("s.InviteDialog.done")}</button> : (
            <>
              <button type="button" onClick={onClose} className={plain}>{tr("s.InviteDialog.cancel")}</button>
              <button type="button" autoFocus disabled={busy} onClick={() => void run()} className={dark}>{busy ? tr("s.InviteDialog.sending") : target.email ? tr("s.InviteDialog.sendInvitation") : tr("s.InviteDialog.createLink")}</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
