/** Reports › Connect tools: make a key, connect Power BI, Excel, Grafana, ClickHouse and other tools, see what they can read and the record of what was taken out. */
import React, { useState } from 'react';
import { api } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Card, Field, Seg, Select, Table } from '../forecasting/ui';
import { KeyCard } from './KeyCard';
import { whenText } from './shared';

interface DS { id: string; label: string; about: string; sliceBy: string; totals: string[] | null; tracksChanges: boolean }
interface Export { at: string; actor: string; channel: string; report: string; format: string; rowCount: number; error: string | null }

const Snippet: React.FC<{ text: string }> = ({ text }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre dir="ltr" className="rounded bg-[#FAFAF8] border border-[#E5E5E0] p-3 pe-16 text-[12px] overflow-x-auto text-start">{text}</pre>
      <button className="absolute top-2 end-2 text-[12px] underline" onClick={() => void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
};

const guides = (base: string): Record<string, { label: string; steps: string[]; code: string }> => ({
  powerbi: { label: 'Power BI and Excel', steps: ['In Power BI choose Get data, then OData feed. In Excel choose Data, Get data, From OData feed.', 'Paste the address below.', 'Choose Basic sign-in. Put anything as the user name and your API key as the password.'], code: `${base}/odata` },
  grafana: { label: 'Grafana', steps: ['Install the Infinity data source plugin.', 'Add a data source with the header below, then query the live or export addresses as JSON or CSV.'], code: `Header:  Authorization: Bearer <your API key>\nLive staffing:   ${base}/export/live/staffing?groupId=<group id>\nLive adherence:  ${base}/export/live/adherence?groupId=<group id>\nDaily totals:    ${base}/export/history/totals?from=2026-11-01&to=2026-11-30&per=day&by=queue` },
  clickhouse: { label: 'ClickHouse', steps: ['Load a table a slice of days at a time.', 'To keep it up to date, ask which days changed, delete those days on your side and load them again.'], code: `INSERT INTO wfm_shifts\nSELECT * FROM url('${base}/export/shifts?from=2026-11-01&to=2026-11-30&format=csv',\n  CSVWithNames, headers('Authorization' = 'Bearer <your API key>'));\n\n-- which days changed since the last load\n${base}/export/shifts/changes?since=2026-11-30T00:00:00Z` },
  other: { label: 'Superset, Tableau, scripts', steps: ['Superset and Tableau read a database: load the export into one (for example ClickHouse or PostgreSQL) and point them at it.', 'The script below takes one slice as a file.'], code: `curl -H "Authorization: Bearer <your API key>" \\\n  "${base}/export/adherence?from=2026-11-01&to=2026-11-30&format=csv" -o adherence.csv` },
});

export const DataTab: React.FC<{ onNavigate: (module: string, sub?: string) => void }> = ({ onNavigate }) => {
  const { can } = useForecast();
  const base = `${location.origin}/api/v1`;
  const [tool, setTool] = useState('powerbi');
  const data = useApi<{ datasets: DS[] }>('/export/datasets');
  const log = useApi<Export[]>(can('report:manage') ? '/reports/exports' : null);
  const [channel, setChannel] = useState('');
  const g = guides(base)[tool];
  const entries = (log.data ?? []).filter((e) => !channel || e.channel === channel);
  return (
    <div className="space-y-4" data-testid="report-data">
      <KeyCard onNavigate={onNavigate} />
      <Card title="2. Connect your tool">
        <div className="space-y-3">
          <Seg value={tool} onChange={setTool} options={Object.entries(guides(base)).map(([id, x]) => ({ id, label: x.label }))} />
          <ol className="list-decimal ps-5 text-[13px] space-y-1">{g.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          <Snippet text={g.code} />
          <p className="text-[12px] text-[#6B6B6B]">A tool that runs outside your network needs an address it can reach: use your public address in place of {location.origin}.</p>
        </div>
      </Card>
      <Card title="What can be read">
        {data.error ? <Banner kind="err">{data.error}</Banner> : (
          <Table head={['Data', 'What is in it', 'Taken as', 'Daily totals', 'Says what changed']}>
            {data.data?.datasets.map((d) => <tr key={d.id}><td className="p-3 font-medium">{d.label}<div className="text-[11px] text-[#6B6B6B]" dir="ltr">{d.id}</div></td><td className="p-3">{d.about}</td><td className="p-3">{d.sliceBy}</td><td className="p-3">{d.totals ? 'Yes' : 'No'}</td><td className="p-3">{d.tracksChanges ? 'Yes' : 'No'}</td></tr>)}
          </Table>)}
      </Card>
      {can('data:import') && <p className="text-[12px] text-[#525252]">Bringing data in? Phone system results (answered, answered in target) are uploaded under <button type="button" className="underline" onClick={() => onNavigate('data-management', 'staged-imports')}>Data imports</button>.</p>}
      {can('report:manage') && (
        <Card title="What was taken out" sub="The last 200 downloads, emails and tool requests.">
          <Field label="Show"><Select className="!w-48" value={channel} onChange={(e) => setChannel(e.target.value)}><option value="">Everything</option><option value="SCREEN">Downloads</option><option value="JOB">Background downloads</option><option value="EMAIL">Emails</option><option value="API">API</option><option value="ODATA">OData</option></Select></Field>
          {entries.length === 0 ? <p className="text-[12px] text-[#6B6B6B] mt-2">Nothing yet.</p> : (
            <div className="mt-2 max-h-96 overflow-auto"><Table head={['When', 'Who', 'How', 'What', 'Rows']} right={[4]}>
              {entries.map((e, i) => <tr key={i}><td className="p-3">{whenText(e.at)}</td><td className="p-3">{e.actor}</td><td className="p-3">{e.channel}</td><td className="p-3">{e.report} · {e.format}{e.error && <span className="text-[#BC3F3F]"> · {e.error}</span>}</td><td className="p-3 text-end">{e.rowCount}</td></tr>)}
            </Table></div>)}
        </Card>)}
    </div>
  );
};
