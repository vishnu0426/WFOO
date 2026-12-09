/**
 * Data Management › Data Feeds: the places forecast history comes from (and only those: agent state, HR and CRM connectors are in
 * Configuration › Integration Station). A source is one of five kinds, chosen by what the customer has rather than by vendor or category.
 */
import React, { useEffect, useState } from 'react';
import { ChevronRight, Database, FileText, Globe, Plug, Radio, Plus } from 'lucide-react';
import { api, Connector, ConnectorCreated, IntegrationCatalog, IntegrationField, IntegrationPreset, when } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from '../forecasting/hooks';
import { Banner, Btn, Card, Field, Input, Pill, Select } from '../forecasting/ui';
import { ConnectorDetail, FieldInput, fieldShown, NextSteps } from '../configuration/IntegrationStationPanel';
import { NewSwitches, choiceBody, newChoice, switchKind } from './VolumeSwitches';
import { describeSchedule } from './ScheduleEditor';

import { t as tr, tx } from '../../i18n';
export type SourceKind = 'PUSH' | 'DATABASE' | 'DATABASE_RELAY' | 'API' | 'FILES';
export type FeedState = 'WAITING' | 'HEALTHY' | 'LATE' | 'REJECTING' | 'FAILING' | 'PAUSED' | 'NOT_SET_UP' | 'CLOSED';
export type FeedConnector = {
  id: string; name: string; kind: SourceKind; category: string; method: string; preset: string; status: string; backfillStatus: string; nextStep: string | null;
  lastReceivedAt: string | null; lastError: string | null; state: FeedState; scheduleMin: number | null; scheduleAt: string | null; scheduleDays: number[] | null;
  nextRunAt: string | null; lastRunAt: string | null; lastRunStatus: string | null; filesNeedAttention: number;
};

export const FEED_TONE: Record<FeedState, 'good' | 'warn' | 'bad' | 'info' | 'neutral'> = { HEALTHY: 'good', WAITING: 'info', LATE: 'warn', REJECTING: 'warn', FAILING: 'bad', PAUSED: 'neutral', NOT_SET_UP: 'neutral', CLOSED: 'neutral' };
export const FEED_LABEL: Record<FeedState, string> = { HEALTHY: 'Healthy', WAITING: 'Waiting for first data', LATE: 'Late', REJECTING: 'Rejecting rows', FAILING: 'Failing', PAUSED: 'Paused', NOT_SET_UP: 'Not started', CLOSED: 'Closed now' };

const KIND: Record<SourceKind, { label: string; icon: React.ReactNode }> = {
  PUSH: { label: 'Pushed to us', icon: <Radio className="w-4 h-4" /> },
  DATABASE: { label: 'Database we read', icon: <Database className="w-4 h-4" /> },
  DATABASE_RELAY: { label: 'Database read by a relay', icon: <Database className="w-4 h-4" /> },
  API: { label: 'REST API we call', icon: <Globe className="w-4 h-4" /> },
  FILES: { label: 'Exported files', icon: <FileText className="w-4 h-4" /> },
};

/** "12 minutes ago" beside the exact time, so a planner can tell at a glance whether a source is current. */
export const ago = (iso: string | null) => {
  if (!iso) return 'never';
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

// ---------------------------------------------------------------- the list of sources

export const SourceCard: React.FC<{
  icon: React.ReactNode; kindLabel: string; name: string; state: FeedState; lastData: string | null; schedule?: string; detail?: React.ReactNode; hint?: string | null;
  action: { label: string; onClick: () => void }; selected?: boolean;
}> = ({ icon, kindLabel, name, state, lastData, schedule, detail, hint, action, selected }) => (
  <div className={`grid grid-cols-[32px_minmax(0,1fr)] md:grid-cols-[32px_minmax(0,1fr)_minmax(0,1.7fr)_160px_150px] items-center gap-x-4 gap-y-2 px-4 py-3 ${selected ? 'bg-[#FAFAF8]' : ''}`}>
    <span className="w-8 h-8 rounded bg-[#F5F5F2] flex items-center justify-center text-[#525252]">{icon}</span>
    <div className="min-w-0"><div className="font-semibold text-[14px] truncate">{name}</div><div className="text-[12px] text-[#6B6B6B]">{kindLabel}</div></div>
    <div className="col-start-2 md:col-start-auto min-w-0 text-[12px] text-[#525252] space-y-0.5">
      <div>{tr("a.HistorySources.lastData")}{' '}<span className="font-semibold">{lastData ? `${ago(lastData)}` : tr("a.HistorySources.noneYet")}</span>{lastData && <span className="text-[#6B6B6B]"> · {when(lastData)}</span>}</div>
      {state === 'LATE' && <div className="text-[#8F6200]">{tx('Live coverage is using older numbers until data arrives.')}</div>}
      {schedule && <div className="text-[#6B6B6B]">{schedule}</div>}
      {detail}
      {hint && <div className="text-[#8F6200]">{tr("a.HistorySources.next", { hint })}</div>}
    </div>
    <div className="col-start-2 md:col-start-auto"><Pill tone={FEED_TONE[state]}>{FEED_LABEL[state]}</Pill></div>
    <div className="col-start-2 md:col-start-auto md:justify-self-end"><Btn onClick={action.onClick}>{tx(action.label)}</Btn></div>
  </div>
);

export const connectorCard = (c: FeedConnector, onManage: () => void, selected: boolean, tz: string) => (
  <SourceCard key={c.id} icon={KIND[c.kind].icon} kindLabel={KIND[c.kind].label} name={tx(c.name)} state={c.state} lastData={c.lastReceivedAt} selected={selected}
    schedule={c.scheduleMin ? `${describeSchedule({ scheduleMin: c.scheduleMin, scheduleAt: c.scheduleAt, scheduleDays: c.scheduleDays })}${c.nextRunAt && c.status === 'ACTIVE' ? ` · next ${when(c.nextRunAt)} (${tz})` : ''}` : undefined}
    detail={<>
      {c.state === 'FAILING' && c.lastError && <div className="text-[#B42318] font-semibold">{c.lastError}</div>}
      {c.filesNeedAttention > 0 && <div className="text-[#8F6200] font-semibold">{c.filesNeedAttention} file{c.filesNeedAttention === 1 ? '' : 's'} need{c.filesNeedAttention === 1 ? 's' : ''} attention</div>}
    </>}
    hint={c.nextStep} action={{ label: selected ? 'Close' : 'Settings', onClick: onManage }} />
);

// ---------------------------------------------------------------- adding a source

type Choice = { id: string; title: string; text: string; defaultName: string; icon: React.ReactNode; category: string; preset: string };
const FETCHED: Choice[] = [
  { id: 'genesys', title: 'Genesys Cloud', text: 'Queue totals, with an OAuth client you create', defaultName: 'Genesys Cloud', icon: <Radio className="w-4 h-4" />, category: 'ACD', preset: 'GENESYS_CLOUD' },
  { id: 'database', title: 'Database', text: 'PostgreSQL, SQL Server, Oracle and others', defaultName: 'Database', icon: <Database className="w-4 h-4" />, category: 'DATABASE', preset: 'DATABASE_POSTGRES_PULL' },
  { id: 'api', title: 'REST API', text: 'Your address and key', defaultName: 'REST API', icon: <Globe className="w-4 h-4" />, category: 'ACD', preset: 'GENERIC_ACD_API' },
  { id: 'files', title: 'CSV files on SFTP', text: 'New files are picked up from your server', defaultName: 'Exported files', icon: <FileText className="w-4 h-4" />, category: 'SFTP', preset: 'GENERIC_SFTP' },
];
const SENT: Choice[] = [
  { id: 'script', title: 'Your own script', text: 'We give you a key; the script posts the figures', defaultName: 'Script feed', icon: <Plug className="w-4 h-4" />, category: 'ACD', preset: 'GENERIC_ACD_RELAY' },
];

/** Which databases can be picked, and how each is reached. Informix and "another" have no connection of ours: their own script sends the figures. */
const ENGINES = [
  { id: 'postgres', label: 'PostgreSQL', preset: 'DATABASE_POSTGRES_PULL' },
  { id: 'sqlserver', label: 'SQL Server', preset: 'DATABASE_SQLSERVER_PULL' },
  { id: 'oracle', label: 'Oracle', preset: 'DATABASE_ORACLE_PULL' },
  { id: 'informix', label: 'Informix', preset: 'GENERIC_DATABASE' },
  { id: 'other', label: 'Another database', preset: 'GENERIC_DATABASE' },
];

const ChoiceList: React.FC<{ heading: string; choices: Choice[]; onPick: (c: Choice) => void }> = ({ heading, choices, onPick }) => (
  <div className="space-y-2">
    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B6B6B]">{tx(heading)}</div>
    <div className="border border-[#E5E5E0] rounded-lg divide-y divide-[#E5E5E0] overflow-hidden">
      {choices.map((c) => (
        <button key={c.id} type="button" onClick={() => onPick(c)} className="w-full text-start flex items-center gap-3 px-3 py-2.5 bg-white hover:bg-[#FAFAF8]">
          <span className="w-8 h-8 rounded bg-[#F5F5F2] flex items-center justify-center text-[#525252] shrink-0">{c.icon}</span>
          <span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold">{tx(c.title)}</span><span className="block text-[12px] text-[#6B6B6B]">{tx(c.text)}</span></span>
          <ChevronRight className="w-4 h-4 text-[#A3A3A3] shrink-0 rtl:rotate-180" />
        </button>
      ))}
    </div>
  </div>
);

const Chooser: React.FC<{ catalog: IntegrationCatalog; groups: { id: string; name: string }[]; onPush: () => void; onCreated: (c: ConnectorCreated) => void; onCancel: () => void; onError: (m: string) => void }> = ({ catalog, groups, onPush, onCreated, onCancel, onError }) => {
  const { session } = useForecast();
  const [picked, setPicked] = useState<Choice | null>(null);
  const [name, setName] = useState('');
  const [groupId, setGroupId] = useState('');
  const [config, setConfig] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [engine, setEngine] = useState('postgres');
  const [unreachable, setUnreachable] = useState(false);        // SQL Server only: our reader runs inside their network instead
  const isDatabase = picked?.id === 'database';
  const presetId = !picked ? '' : !isDatabase ? picked.preset : engine === 'sqlserver' && unreachable ? 'GENERIC_DATABASE' : ENGINES.find((e) => e.id === engine)!.preset;
  const category = picked?.category ?? '';
  const preset: IntegrationPreset | undefined = picked ? (catalog[category] ?? []).find((p) => p.id === presetId) : undefined;
  const kind = switchKind(preset);
  const [choice, setChoice] = useState(newChoice(null));
  useEffect(() => { setConfig({}); setName(''); setEngine('postgres'); setUnreachable(false); }, [picked?.id]);
  useEffect(() => setChoice(newChoice(kind)), [picked?.id, kind]);
  // the details typed so far are kept when the engine is changed; only the encryption choice differs between them
  const pickEngine = (id: string) => { setEngine(id); setUnreachable(false); setConfig(({ ssl: _ssl, ...rest }) => rest); };
  const relaySql = isDatabase && engine === 'sqlserver' && unreachable;
  // for our reader the details only fill in its commands: the password stays with them
  const relayFields: IntegrationField[] = [{ key: 'host', label: 'Host', kind: 'text' }, { key: 'port', label: 'Port', kind: 'text' }, { key: 'database', label: 'Database name', kind: 'text' }, { key: 'username', label: 'Read-only username', kind: 'text' }];
  const fields = relaySql ? relayFields : preset?.fields ?? [];

  const create = async () => {
    if (!picked) return;
    setBusy(true);
    try {
      const c = await api<ConnectorCreated>('/integrations', { method: 'POST', body: { category, preset: presetId, name: name.trim() || (isDatabase ? `${ENGINES.find((e) => e.id === engine)!.label} database` : picked.defaultName), wfmGroupId: groupId || null, config: presetId === 'GENERIC_DATABASE' ? { ...config, engine } : config, ...choiceBody(kind, choice) } });
      onCreated(c);
    } catch (e: any) { onError(e.message); } finally { setBusy(false); }
  };

  return (
    <Card title={picked ? tx(picked.title) : tr("a.HistorySources.addASource")} sub={picked ? undefined : tx('Where should the call numbers come from?')}
      actions={<>{picked && <Btn onClick={() => setPicked(null)}>{tx('Back')}</Btn>}<Btn onClick={onCancel}>{tr("a.HistorySources.cancel")}</Btn></>}>
      <div className="space-y-4">
        {!picked && (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
              <ChoiceList heading="We fetch it" choices={FETCHED} onPick={setPicked} />
              <ChoiceList heading="You send it to us" choices={SENT} onPick={setPicked} />
            </div>
            <p className="text-[12px] text-[#6B6B6B]">{tx('Phone system that can post to a web address? Use the Direct feed; there is nothing to add.')}{' '}<button type="button" className="underline text-[#525252]" onClick={onPush}>{tx('Address and test')}</button></p>
          </>
        )}

        {picked && preset && (
          <div className="space-y-4">
            {preset.note && !(isDatabase && presetId === 'GENERIC_DATABASE' && !relaySql) && <p className="text-[12px] text-[#525252] bg-[#FAFAF8] border border-[#E5E5E0] rounded p-2">{preset.note}</p>}
            {preset.guide && (
              <div className="text-[12px] text-[#525252] bg-[#FAFAF8] border border-[#E5E5E0] rounded p-2 space-y-1">
                <p>{preset.guide.what}</p>
                <p className="font-semibold">You need</p><ul className="list-disc ps-4">{preset.guide.needs.map((n) => <li key={n}>{n}</li>)}</ul>
                <p className="font-semibold">Good to know</p><ul className="list-disc ps-4">{preset.guide.limits.map((n) => <li key={n}>{n}</li>)}</ul>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label={tr("a.HistorySources.name")}><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("a.HistorySources.eGNightlyCallHistory")} /></Field>
              <Field label={tr("a.HistorySources.whichGroupSQueues")} hint={tr("a.HistorySources.leaveOnAllGroupsUnless")}><Select value={groupId} onChange={(e) => setGroupId(e.target.value)}><option value="">{tr("a.HistorySources.allGroups")}</option>{groups.map((g) => <option key={g.id} value={g.id}>{tx(g.name)}</option>)}</Select></Field>
            </div>
            {isDatabase && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                <Field label={tx('Database engine')}><Select value={engine} onChange={(e) => pickEngine(e.target.value)}>{ENGINES.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}</Select></Field>
                {engine === 'sqlserver' && <label className="md:col-span-2 flex items-center gap-2 text-[12px] pb-2"><input type="checkbox" checked={unreachable} onChange={(e) => { setUnreachable(e.target.checked); setConfig(({ password: _p, query: _q, ssl: _s, ...rest }) => rest); }} />{tx('This platform cannot reach the database: run our reader inside our network')}</label>}
              </div>
            )}
            {isDatabase && presetId === 'GENERIC_DATABASE' && !relaySql && <p className="text-[12px] text-[#8F6200]">{tx('We cannot connect to this one ourselves, so there are no connection details to enter. You get a key, and your own script sends the figures.')}</p>}
            {fields.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {fields.filter((f) => f.key !== 'backfillWeeks' && fieldShown(fields, config, f)).map((f) => (
                  <div key={f.key} className={f.kind === 'textarea' ? 'md:col-span-3' : ''}>
                    <Field label={f.label + (f.required ? ' *' : '')} hint={f.help}><FieldInput f={f} value={config[f.key] ?? ''} onChange={(v) => setConfig((s) => ({ ...s, [f.key]: v }))} /></Field>
                  </div>
                ))}
              </div>
            )}
            {kind && <NewSwitches kind={kind} value={choice} onChange={setChoice} timezone={session.tenant.timezone} />}
            {!isDatabase && fields.length === 0 && <p className="text-[12px] text-[#6B6B6B]">{tr("a.HistorySources.noDetailsToEnterWe")}</p>}
            <Btn variant="primary" disabled={busy} onClick={create}>{busy ? tr("a.HistorySources.creating") : tr("a.HistorySources.createSource")}</Btn>
          </div>
        )}
      </div>
    </Card>
  );
};

// ---------------------------------------------------------------- the whole panel

export const SourcesManager: React.FC<{
  connectors: FeedConnector[]; timezone: string; phoneCard: React.ReactNode; /** shown under the list, not while adding */ footer?: React.ReactNode; onShowPush: () => void; onChanged: () => void;
}> = ({ connectors, timezone, phoneCard, footer, onShowPush, onChanged }) => {
  const { groups, can } = useForecast();
  const canWrite = can('config:write');
  const catalog = useApi<IntegrationCatalog>('/integrations/catalog');
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState('');
  const [created, setCreated] = useState<ConnectorCreated | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const detail = useApi<Connector>(selected ? `/integrations/${selected}` : null, [selected, tick]);

  const run = async (fn: () => Promise<void>) => { setError(''); try { await fn(); setTick((t) => t + 1); onChanged(); } catch (e: any) { setError(e.message); } };

  return (
    <div className="space-y-4">
      {created && (
        <Banner kind="ok" onClose={() => setCreated(null)}>
          <div className="space-y-1">
            <div className="font-semibold">{tr("a.HistorySources.created", { name: created.name })}{created.apiKey ? tr("a.HistorySources.saveThisKeyNowIt") : ''}</div>
            {created.apiKey && <div className="font-mono text-[12px] bg-white/60 rounded px-2 py-1 select-all">{created.apiKey}</div>}
            {created.apiKey && created.preset === 'GENERIC_DATABASE' && <NextSteps created={created} preset={catalog.data ? Object.values(catalog.data).flat().find((p) => p.id === created.preset) : undefined} />}
            {created.apiKey && created.preset !== 'GENERIC_DATABASE' && <div className="text-[12px]">{tr("a.HistorySources.yourTeamPostsTo")}{' '}<span className="font-mono">/api/v1/integrations/{created.id}/live</span>{' '}{tr("a.HistorySources.and")}{' '}<span className="font-mono">/backfill</span>{' '}{tr("a.HistorySources.forHistoryWith")}{' '}<span className="font-mono">{tr("a.HistorySources.authorizationBearerKey")}</span>.</div>}
          </div>
        </Banner>
      )}
      {error && <Banner kind="err" onClose={() => setError('')}>{error}</Banner>}

      {adding && catalog.data ? (
        <Chooser catalog={catalog.data} groups={groups} onError={setError} onCancel={() => setAdding(false)} onPush={() => { setAdding(false); onShowPush(); }}
          onCreated={(c) => { setAdding(false); setCreated(c); setSelected(c.id); onChanged(); }} />
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-[14px] font-semibold">{tx('Sources')}</div>
            {canWrite && <Btn variant="primary" onClick={() => { setAdding(true); setSelected(''); }}><Plus className="w-3.5 h-3.5" />{tr("a.HistorySources.addASource")}</Btn>}
          </div>
          <div className="border border-[#E5E5E0] rounded-lg bg-white divide-y divide-[#E5E5E0] overflow-hidden">
            {phoneCard}
            {connectors.map((c) => connectorCard(c, () => setSelected(selected === c.id ? '' : c.id), selected === c.id, timezone))}
          </div>
          {footer}
        </div>
      )}

      {selected && detail.data && (
        <div id="source-detail">
          <ConnectorDetail feeds connector={detail.data} catalog={catalog.data ?? null} canWrite={canWrite} onChanged={() => { setTick((t) => t + 1); onChanged(); }}
            onDeleted={() => { setSelected(''); onChanged(); }} onError={setError} run={run} />
        </div>
      )}
    </div>
  );
};
