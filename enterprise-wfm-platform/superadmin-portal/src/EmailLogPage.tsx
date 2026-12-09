/**
 * Everything the platform's mail server sent: to whom, what kind of mail, for which organisation, and whether the server accepted it.
 * The message text is never kept, so there is nothing here that could be used to sign in as somebody.
 */
import React, { useEffect, useState } from 'react';

type Api = <T>(path: string, options?: RequestInit) => Promise<T>;
interface Entry { id: string; sentAt: string; to: string; organisation: string | null; kind: string; subject: string; ok: boolean; error: string | null }
interface Page { items: Entry[]; total: number; page: number; pageSize: number; keepDays: number; organisations: { id: string; name: string }[] }

const KINDS: [string, string][] = [['INVITATION', 'Invitation'], ['PASSWORD_RESET', 'Password reset'], ['FORGOT_PASSWORD', 'Forgot password code'], ['SIGN_IN_CODE', 'Sign-in code'], ['RELEASE_NOTES', 'Release notes'], ['PLATFORM_NOTICE', 'Notice to Super Admins'], ['TEST', 'Test']];
const kindName = (k: string) => KINDS.find(([id]) => id === k)?.[1] ?? k;
const inputCls = 'h-9 px-3 border border-[#D4D4CF] rounded text-[13px] bg-white text-[#171717] focus:outline-none focus:border-[#171717] focus:ring-1 focus:ring-[#171717]';
const btn2 = 'px-4 py-2 rounded border border-[#E5E5E0] bg-white hover:bg-[#FAFAF8] disabled:opacity-50 text-[13px] font-semibold text-[#171717]';

export const EmailLogPage: React.FC<{ api: Api }> = ({ api }) => {
  const [typed, setTyped] = useState('');
  const [filters, setFilters] = useState({ search: '', result: '', kind: '', organizationId: '', page: 1 });
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  // wait for a pause in typing before searching
  useEffect(() => { const t = setTimeout(() => setFilters((f) => (f.search === typed.trim() ? f : { ...f, search: typed.trim(), page: 1 })), 300); return () => clearTimeout(t); }, [typed]);
  useEffect(() => {
    let live = true;
    const q = new URLSearchParams(Object.entries(filters).filter(([, v]) => v !== '').map(([k, v]) => [k, String(v)]));
    api<Page>(`/email-log?${q}`).then((d) => { if (live) { setData(d); setError(''); } }).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [filters, tick]);

  const set = (change: Partial<typeof filters>) => setFilters((f) => ({ ...f, page: 1, ...change }));
  const filtered = !!(filters.search || filters.result || filters.kind || filters.organizationId);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${inputCls} w-64`} type="search" aria-label="Search by address or subject" placeholder="Search address or subject" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <select className={inputCls} aria-label="Organisation" value={filters.organizationId} onChange={(e) => set({ organizationId: e.target.value })}>
          <option value="">All organisations</option>
          {data?.organisations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <select className={inputCls} aria-label="Kind of email" value={filters.kind} onChange={(e) => set({ kind: e.target.value })}>
          <option value="">All kinds</option>
          {KINDS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <select className={inputCls} aria-label="Result" value={filters.result} onChange={(e) => set({ result: e.target.value })}>
          <option value="">Sent and failed</option><option value="sent">Sent</option><option value="failed">Failed</option>
        </select>
        <button className={`${btn2} ms-auto`} onClick={() => setTick((n) => n + 1)}>Refresh</button>
      </div>

      {error && <p role="alert" className="text-[13px] text-[#BC3F3F]">{error}</p>}
      <div className="bg-white border border-[#E5E5E0] rounded-lg shadow-xs overflow-x-auto">
        {!data ? <p className="p-4 text-[13px] text-[#6B6B6B]">Loading…</p> : data.items.length === 0 ? <p className="p-4 text-[13px] text-[#6B6B6B]">{filtered ? 'Nothing matches.' : 'No emails yet.'}</p> : (
          <table className="w-full text-[12px] text-[#171717]">
            <thead className="bg-[#FAFAF8] border-b border-[#E5E5E0] text-[#737373]">
              <tr>{['When', 'To', 'Organisation', 'Kind', 'Subject', 'Result'].map((h) => <th key={h} scope="col" className="text-start font-semibold px-3 py-2">{h}</th>)}</tr>
            </thead>
            <tbody>
              {data.items.map((e) => (
                <tr key={e.id} className="border-t border-[#E5E5E0] align-top">
                  <td className="px-3 py-2 whitespace-nowrap">{new Date(e.sentAt).toLocaleString()}</td>
                  <td className="px-3 py-2 break-all">{e.to}</td>
                  <td className="px-3 py-2">{e.organisation ?? '–'}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{kindName(e.kind)}</td>
                  <td className="px-3 py-2">{e.subject}</td>
                  <td className="px-3 py-2 max-w-[260px]">
                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${e.ok ? 'bg-[#EAF5EF] text-[#2A7553]' : 'bg-[#FBECEC] text-[#A33535]'}`}>{e.ok ? 'Sent' : 'Failed'}</span>
                    {e.error && <span className="block mt-1 text-[#A33535] break-words">{e.error}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {data && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[12px] text-[#6B6B6B]">“Sent” means the mail server accepted it, not that it reached the inbox. Message text is not kept. Entries are removed after {data.keepDays} days.</p>
          {data.total > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-[#525252]">{data.total} email{data.total === 1 ? '' : 's'} · page {data.page} of {pages}</span>
              <button className={btn2} disabled={data.page <= 1} onClick={() => set({ page: data.page - 1 })}>Previous</button>
              <button className={btn2} disabled={data.page >= pages} onClick={() => set({ page: data.page + 1 })}>Next</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
