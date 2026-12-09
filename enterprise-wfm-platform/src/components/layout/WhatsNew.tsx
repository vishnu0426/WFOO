/** "What's new": the button in the header and the panel of published release notes. */
import React, { useEffect, useState } from 'react';
import { ChevronRight, Gift, X } from 'lucide-react';
import { t, useT } from '../../i18n';
import { AREAS, canShow, loadReleases, markSeen, setReleaseEmail, takeNewsRequest, useReleases, type Release, type ReleaseItem } from '../../services/releases';

const chip: Record<ReleaseItem['kind'], string> = { NEW: 'bg-[#EAF5EF] text-[#2A7553]', IMPROVED: 'bg-[#EAF0F7] text-[#33597F]', FIXED: 'bg-[#F5F5F2] text-[#525252]' };
const ORDER = ['NEW', 'IMPROVED', 'FIXED'];
const heading = 'text-[11px] font-semibold uppercase tracking-wider news-accent';
const link = 'shrink-0 text-[12px] font-semibold news-accent underline';
const firstSentence = (s: string) => s.split(/(?<=[.!?])\s/)[0] ?? '';

/** One release, short first: what to check, up to three highlights, then everything folded away by area. */
const ReleaseCard: React.FC<{ release: Release; unread: boolean; state: ReturnType<typeof useReleases>; go: (screen: string) => void }> = ({ release: r, unread, state, go }) => {
  const items = r.items.filter((i) => canShow(state, i)).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
  const marked = r.items.filter((i) => i.highlight && canShow(state, i));
  const top = (marked.length ? marked : items).slice(0, 3);
  const areas = AREAS.map((area) => ({ area, items: items.filter((i) => (i.area ?? 'OTHER') === area) })).filter((g) => g.items.length);
  return (
    <article className="space-y-4 pb-5 border-b border-[#E5E5E0] last:border-0">
      <div>
        <div className="text-[11px] text-[#6B6B6B]">{r.version} · {new Date(r.publishedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}{unread && <span className="ms-2 font-semibold text-[#BC3F3F]">{t('news.unread')}</span>}</div>
        <h3 className="text-[15px] font-semibold text-[#171717] mt-0.5">{r.title}</h3>
      </div>
      {r.checks.length > 0 && (
        <section className="rounded border border-[#E9D9B4] bg-[#FFF8E6] p-3">
          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#8F6200]">{t('news.checks')} ({r.checks.length})</h4>
          <ul className="mt-1.5 space-y-1.5">
            {r.checks.map((c, n) => (
              <li key={n} className="flex items-start justify-between gap-3 text-[12px] text-[#8F6200] leading-relaxed">
                <span>• {c.text}</span>
                {c.screen && canShow(state, c) && <button type="button" className="shrink-0 text-[12px] font-semibold underline" onClick={() => go(c.screen)}>{t('news.view')}</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {top.length > 0 && (
        <section className="space-y-2">
          <h4 className={heading}>{t('news.highlights')}</h4>
          {top.map((i, n) => (
            <div key={n} className="news-card rounded border border-[#E5E5E0] p-2.5 flex items-start justify-between gap-3">
              <div>
                <div className="text-[13px] font-semibold text-[#171717]">{i.title}</div>
                {i.body && <p className="text-[12px] text-[#525252] leading-relaxed">{firstSentence(i.body)}</p>}
              </div>
              {i.screen && <button type="button" className={link} onClick={() => go(i.screen)}>{t('news.view')}</button>}
            </div>
          ))}
        </section>
      )}
      <section>
        <h4 className={heading}>{t('news.all')}</h4>
        <div className="mt-1 divide-y divide-[#E5E5E0] border-y border-[#E5E5E0]">
          {areas.map((g) => (
            <details key={g.area} className="group">
              <summary className="flex items-center gap-2 py-2 cursor-pointer text-[13px] font-semibold text-[#171717] list-none [&::-webkit-details-marker]:hidden">
                <ChevronRight className="w-3.5 h-3.5 text-[#6B6B6B] transition-transform group-open:rotate-90 rtl:rotate-180" />
                <span className="flex-1">{t(`news.area.${g.area}`)}</span>
                <span className="text-[12px] font-normal text-[#6B6B6B]">{g.items.length}</span>
              </summary>
              <ul className="space-y-2.5 pb-3 ps-5">
                {g.items.map((i, n) => <Change key={n} item={i} go={go} />)}
              </ul>
            </details>
          ))}
        </div>
      </section>
      <a href={r.pdfUrl} className="inline-block text-[12px] font-semibold news-accent underline">{t('news.pdf')}</a>
    </article>
  );
};

const Change: React.FC<{ item: ReleaseItem; go: (screen: string) => void }> = ({ item: i, go }) => (
  <li>
    <div className="flex items-start gap-2">
      <span className={`shrink-0 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${chip[i.kind]}`}>{t(`news.kind.${i.kind}`)}</span>
      <span className="text-[13px] font-semibold text-[#171717]">{i.title}</span>
    </div>
    {i.body && <p className="text-[12px] text-[#525252] mt-1 leading-relaxed">{i.body}</p>}
    {i.screen && <button type="button" className="text-[12px] font-semibold news-accent underline mt-0.5" onClick={() => go(i.screen)}>{t('news.open')}</button>}
  </li>
);

export const WhatsNew: React.FC<{ userId: string; workspaceId?: string; onNavigate: (module: string, sub?: string) => void }> = ({ userId, workspaceId, onNavigate }) => {
  useT();
  const state = useReleases();
  const [open, setOpen] = useState(false);
  const [unreadAtOpen, setUnreadAtOpen] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  useEffect(() => { void loadReleases(userId); }, [userId, workspaceId]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  const unread = state.releases.filter((r) => !state.seen.has(`r:${r.id}`));
  useEffect(() => { if (state.releases.length && takeNewsRequest()) show(); }, [state.releases.length]);
  const show = () => {
    setUnreadAtOpen(new Set(unread.map((r) => r.id)));
    setOpen(true); setError('');
    markSeen(state.releases.map((r) => `r:${r.id}`));
  };

  return (
    <>
      <button type="button" onClick={show} className="p-2 text-[#525252] hover:text-[#171717] hover:bg-[#F5F5F2] rounded relative transition-colors" title={t('news.title')} aria-label={unread.length ? `${t('news.title')} (${t('news.unread')})` : t('news.title')}>
        <Gift className="w-4 h-4" />
        {unread.length > 0 && <span className="absolute top-1.5 end-1.5 w-2 h-2 rounded-full bg-[#C84A4A] ring-2 ring-white" />}
      </button>
      {open && (
        <div className="fixed inset-0 z-[60] bg-black/30 flex justify-end" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label={t('news.title')} className="w-full max-w-md h-full bg-white border-s border-[#E5E5E0] shadow-xl flex flex-col select-text" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-[#E5E5E0]">
              <h2 className="text-[15px] font-semibold text-[#171717]">{t('news.title')}</h2>
              <button type="button" onClick={() => setOpen(false)} aria-label={t('common.close')} className="p-1 rounded hover:bg-[#F5F5F2] text-[#525252]"><X className="w-4 h-4" /></button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
              {state.releases.length === 0 && <p className="text-[13px] text-[#6B6B6B]">{t('news.none')}</p>}
              {state.releases.map((r) => <ReleaseCard key={r.id} release={r} unread={unreadAtOpen.has(r.id)} state={state} go={(screen) => { const [m, sub] = screen.split('/'); setOpen(false); onNavigate(m, sub); }} />)}
            </div>
            {state.email && (
              <label className="flex items-center gap-2 px-5 py-3 border-t border-[#E5E5E0] text-[12px] text-[#525252]">
                <input type="checkbox" checked={!state.email.off} onChange={(e) => { setError(''); setReleaseEmail(!e.target.checked).catch((x) => setError(x.message)); }} />
                {t('news.emailMe')}
                {error && <span className="text-[#BC3F3F]">{error}</span>}
              </label>
            )}
          </div>
        </div>
      )}
    </>
  );
};
