/**
 * The full-screen states that are not a normal screen: address not found, no access, and a screen that crashed.
 * One look for all three (the card the app already used for "your role cannot open this screen"), so they read as part of the product.
 */
import React, { useState } from 'react';
import { Copy, SearchX, ShieldAlert, TriangleAlert } from 'lucide-react';

const ICON = { notfound: SearchX, forbidden: ShieldAlert, crash: TriangleAlert };
const TONE = { notfound: 'bg-[#F1F1EC] text-[#6B6B6B]', forbidden: 'bg-[#FEE2E2] text-[#B91C1C]', crash: 'bg-[#FEE2E2] text-[#B91C1C]' };

export const StatePage: React.FC<{
  kind: 'notfound' | 'forbidden' | 'crash';
  title: string;
  children: React.ReactNode;
  /** small print under the card: the address, the reason code */
  detail?: string;
  actions: { label: string; onClick: () => void; primary?: boolean }[];
  /** text the person can copy to send to support */
  copyText?: string;
}> = ({ kind, title, children, detail, actions, copyText }) => {
  const Icon = ICON[kind];
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex-1 flex items-center justify-center p-8 bg-[#FAFAF8]" role={kind === 'crash' ? 'alert' : undefined}>
      <div className="max-w-md w-full bg-white border border-[#E5E5E0] rounded-xl p-8 text-center space-y-4">
        <div className={`w-12 h-12 rounded-full flex items-center justify-center mx-auto ${TONE[kind]}`}><Icon className="w-6 h-6" /></div>
        <div className="space-y-1.5">
          <h3 className="text-[17px] font-bold text-[#171717]">{title}</h3>
          <div className="text-[13px] text-[#6B6B6B] leading-relaxed">{children}</div>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          {actions.map((a) => (
            <button key={a.label} onClick={a.onClick} className={a.primary ? 'px-4 py-2 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded' : 'px-4 py-2 border border-[#E5E5E0] bg-white text-xs font-semibold rounded hover:bg-[#FAFAF8]'}>{a.label}</button>
          ))}
        </div>
        {copyText && (
          <button onClick={() => { void navigator.clipboard?.writeText(copyText).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }); }} className="inline-flex items-center gap-1.5 text-[12px] text-[#6B6B6B] hover:text-[#171717]">
            <Copy className="w-3.5 h-3.5" />{copied ? 'Copied' : 'Copy details for support'}
          </button>
        )}
        {detail && <p className="text-[11px] text-[#9A9A94] break-all">{detail}</p>}
      </div>
    </div>
  );
};

export const NotFoundPage: React.FC<{ path: string; onHome: () => void; onSearch: () => void; onBack: () => void }> = ({ path, onHome, onSearch, onBack }) => (
  <StatePage kind="notfound" title="We can't find that page" detail={path}
    actions={[{ label: 'Go to Overview', onClick: onHome, primary: true }, { label: 'Search screens', onClick: onSearch }, { label: 'Go back', onClick: onBack }]}>
    The address may be old, mistyped or for a screen that has moved. Try the search (Ctrl or ⌘ + K) to find it by name.
  </StatePage>
);
