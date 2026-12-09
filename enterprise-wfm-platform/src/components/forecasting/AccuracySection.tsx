/**
 * Accuracy: how good was the forecast? It opens on the one headline figure (Forecast accuracy: published forecasts against actual, daily, last 28 days), then accuracy over time for the
 * published forecasts, then a test on recent history (forecast the last N days from the history before them and compare with what really happened), labelled as a test.
 */
import React, { useState } from 'react';
import { dayName, dayYear, dec, pct, lean, MODEL_LABEL, Score } from '../../services/api';
import { useForecast } from '../../services/forecastStore';
import { useApi } from './hooks';
import { AccuracyGrid, CHART, LineChart } from './charts';
import { AccuracyTrend } from './AccuracyTrend';
import { AccuracyHero, Define } from './AccuracyHeadline';
import { GroupScope } from './RefScope';
import { OTHER_MEASURES } from '../../services/accuracyTerms';
import { Banner, Busy, Card, Empty, Kpi, KpiRow, Seg, Table } from './ui';

import { t as tx } from '../../i18n';
import { loc } from '../../i18n/locale';
type Metric = { wape: number; bias: number; actual: number; forecast: number };
type Accuracy = {
  window: { from: string; to: string };
  total: { interval: Metric; hourly: Metric; daily: Metric };
  queues: { queueId: string; name: string; model: string; interval: Metric; hourly: Metric; daily: Metric; withinBand: number }[];
  byDay: { day: string; actual: number; forecast: number }[];
  byDayHour: { day: string; hour: number; actual: number; forecast: number }[];
  byHour: { hour: number; wape: number; bias: number; actual: number }[];
  realised: { day: string; actual: number; forecast: number; wape15: number; bias: number; intervals: number }[];
  models: { queueId: string | null; model: string; scores: Score[] }[];
};

const tone = (w: number) => (w < 0.08 ? 'good' : w < 0.15 ? 'warn' : 'bad');

export const AccuracySection: React.FC<{ bare?: boolean }> = ({ bare }) => {
  const { group } = useForecast();
  const [span, setSpan] = useState('14');
  const acc = useApi<Accuracy>(group ? `/forecast/accuracy?groupId=${group.id}&days=${span}` : null);
  if (!group) return <Empty title={tx("a.AccuracySection.noWfmGroupYet")} />;

  const a = acc.data;
  return (
    <GroupScope bare={bare} crumb="Accuracy" title={tx("a.AccuracySection.accuracy")} description={tx("a.AccuracySection.howCloseThePublishedForecasts")}>
    <div className="space-y-6 p-6">
      <AccuracyHero groupId={group.id} />
      <AccuracyTrend />
      <Card
        title={tx("a.AccuracySection.testOnRecentHistory")}
        sub={tx("a.AccuracySection.aTestRunNowNot")}
        actions={<Seg options={[{ id: '7', label: tx("a.AccuracySection.7Days") }, { id: '14', label: tx("a.AccuracySection.14Days") }, { id: '28', label: tx("a.AccuracySection.28Days") }]} value={span} onChange={setSpan} />}
      >
        {acc.loading && <Busy text="Re-forecasting the last days from earlier history…" />}
        {acc.error && <Banner kind="warn">{acc.error}</Banner>}
        {a && (
          <>
            <KpiRow>
              <Kpi label={OTHER_MEASURES.test15.label} value={pct(a.total.interval.wape, 1)} tone={tone(a.total.interval.wape)} sub={`${lean(a.total.interval.bias)} overall`} />
              <Kpi label={OTHER_MEASURES.testHourly.label} value={pct(a.total.hourly.wape, 1)} tone={tone(a.total.hourly.wape)} sub={tx("a.AccuracySection.whatMostSchedulesAreBuilt")} />
              <Kpi label={OTHER_MEASURES.testDaily.label} value={pct(a.total.daily.wape, 1)} tone={tone(a.total.daily.wape)} sub={`${a.total.daily.forecast.toLocaleString(loc())} forecast vs ${a.total.daily.actual.toLocaleString(loc())} actual`} />
              <Kpi label={tx("a.AccuracySection.window")} value={<span className="text-[15px]">{dayYear(a.window.from)} → {dayYear(a.window.to)}</span>} />
            </KpiRow>

            <LineChart
              height={240} leftLabel="Contacts per day" labels={a.byDay.map((d) => d.day.slice(5))}
              series={[{ name: 'Forecast', color: CHART.forecast, area: true, values: a.byDay.map((d) => d.forecast) }, { name: 'Actual', color: CHART.actual, values: a.byDay.map((d) => d.actual) }]}
              tooltip={(i) => { const d = a.byDay[i]; const off = d.actual > 0 ? ((d.forecast - d.actual) / d.actual) * 100 : 0; return <div className="text-[#525252]">{tx("a.AccuracySection.forecastWas")}{' '}<b className="font-mono text-[#171717]">{Math.abs(off).toFixed(1)}%</b> {off > 0 ? 'over' : off < 0 ? 'under' : tx("a.AccuracySection.onTarget")}</div>; }}
            />
          </>
        )}
      </Card>

      {a && (
        <>
          <Card title={tx("a.AccuracySection.dayHour")} sub={tx("a.AccuracySection.eachCellIsHowFar")}>
            <AccuracyGrid cells={a.byDayHour} dayLabel={dayName} />
          </Card>

          <Card title={tx("a.AccuracySection.testOnRecentHistoryBy")}>
            <Table head={['Queue', 'Model used', 'Test miss · 15 min', 'Test miss · hourly', 'Test miss · daily', 'Over / under', 'Actual within range']} right={[2, 3, 4, 5, 6]}>
              {a.queues.map((q) => (
                <tr key={q.queueId}>
                  <td className="p-3 font-medium">{q.name}</td><td className="p-3">{MODEL_LABEL[q.model] ?? q.model}</td>
                  <td className="p-3 text-end font-mono">{pct(q.interval.wape, 1)}</td><td className="p-3 text-end font-mono">{pct(q.hourly.wape, 1)}</td><td className="p-3 text-end font-mono">{pct(q.daily.wape, 1)}</td>
                  <td className="p-3 text-end font-mono">{lean(q.interval.bias)}</td><td className="p-3 text-end font-mono">{pct(q.withinBand)}</td>
                </tr>
              ))}
            </Table>
            <p className="text-[11px] text-[#6B6B6B]">{tx("a.AccuracySection.actualWithinRangeIsHow")}</p>
          </Card>

          <Card title={tx("a.AccuracySection.publishedForecastsVsWhatHappened")} sub={tx("a.AccuracySection.onceAPublishedForecastS")}>
            {a.realised.length === 0 ? <p className="text-[12px] text-[#6B6B6B]">{tx("a.AccuracySection.nothingToCompareYetPublish")}</p> : (
              <Table head={['Day', 'Forecast', 'Actual', 'Miss · 15 min', 'Over / under']} right={[1, 2, 3, 4]}>
                {a.realised.map((r) => (
                  <tr key={r.day}><td className="p-3">{dayName(r.day)}</td><td className="p-3 text-end font-mono">{dec(r.forecast, 0)}</td><td className="p-3 text-end font-mono">{dec(r.actual, 0)}</td><td className="p-3 text-end font-mono">{pct(r.wape15, 1)}</td><td className="p-3 text-end font-mono">{lean(r.bias)}</td></tr>
                ))}
              </Table>
            )}
          </Card>
        </>
      )}
    </div>
    </GroupScope>
  );
};
