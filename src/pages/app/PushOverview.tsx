import React, { useMemo, useState } from 'react';
import { Field, SectionCard, SelectInput } from '@/components/erp';
import DateRangeBar, { DASHBOARD_PRESETS, previousRange, useDateRange } from '@/components/panelAnalytics/DateRangeBar';
import { ChartCard, KpiTile, TimeSeries, TwinTable, Unavailable, type TileDelta } from '@/components/panelAnalytics/Kit';
import { SERIES } from '@/components/panelAnalytics/vizTheme';
import { ErrorNote, Loading, useLoad } from '@/pages/panels/erp/shared';
import { cn } from '@/lib/utils';
import { formatDateTime, storeDateTimeInput } from '@/utils/date';
import {
  appWords, listPushSends, openRate, pushDays, pushFigures, pushKinds, sendKindWords, type PushApp, type PushFigures,
} from '@/lib/v2/push';

/**
 * What notifications did in a period: who has them on, what went out, what was opened. Every figure is Push's own
 * (`GET /api/v2/push/analytics`, `/push/sends`), the same the suite's push page reads, and covers the store's automatic
 * order and account notifications too. This page only adds up days and works out shares.
 */

const n = (v: number) => v.toLocaleString('en-IN');
/** How many of the newest sends "Most opened" looks through. */
const LATEST = 100;
const COUNT = (v: unknown) => n(Number(v ?? 0));
/** The store's own day now, and the day `back` days before `day`. */
const today = () => storeDateTimeInput(new Date().toISOString()).slice(0, 10);
const dayBefore = (day: string, back: number) => new Date(Date.parse(`${day}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);

const PushOverview: React.FC<{ apps: PushApp[]; round: number }> = ({ apps, round }) => {
  const { range, preset, setPreset, custom, setCustom } = useDateRange('30d', DASHBOARD_PRESETS);
  const [appId, setAppId] = useState('');
  const before = useMemo(() => previousRange(range), [range]);
  const cur = useLoad(() => pushFigures(appId, range), [appId, range.from, range.to, round]);
  const prev = useLoad(() => (before ? pushFigures(appId, before) : Promise.resolve(null)), [appId, before?.from, before?.to, round]);
  const each = useLoad(
    () => Promise.all(apps.map(async (a) => ({ app: a, f: await pushFigures(a.id, range) }))),
    [apps.map((a) => a.id).join(), range.from, range.to, round],
  );
  const latest = useLoad(() => listPushSends(appId || undefined, 1, LATEST), [appId, round]);

  const f = cur.data;
  const known = f?.sends_by_day !== undefined;
  const days = useMemo(() => {
    if (!f) return [];
    // A period typed with one end open: what the server takes for the other (today, and 30 days).
    const to = range.to ?? today();
    return pushDays(f, range.from ?? dayBefore(to, 29), to);
  }, [f, range.from, range.to]);
  const kinds = f ? pushKinds(f) : [];
  const best = (latest.data?.rows ?? []).filter((s) => s.sent > 0 && s.clicked > 0 && s.kind === 'campaign')
    .sort((a, b) => b.clicked / b.sent - a.clicked / a.sent || b.sent - a.sent).slice(0, 5);

  const delta = (pick: (x: PushFigures) => number): TileDelta | null => (f && prev.data && before && !cur.loading && !prev.loading
    ? { current: pick(f), previous: pick(prev.data), label: `vs ${before.from} to ${before.to}`, previousText: n(pick(prev.data)) } : null);
  const missed = (x: PushFigures) => x.failed + x.gone + x.held + x.refused;
  const dim = cur.loading && !!f;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <DateRangeBar preset={preset} onPreset={setPreset} custom={custom} onCustom={setCustom} presets={DASHBOARD_PRESETS} />
        {apps.length > 1 && (
          <Field label="Show" className="w-48">
            <SelectInput value={appId} onChange={(e) => setAppId(e.target.value)}>
              <option value="">Website and apps</option>
              {apps.map((a) => <option key={a.id} value={a.id}>{appWords(a)}</option>)}
            </SelectInput>
          </Field>
        )}
      </div>

      {cur.error ? <ErrorNote error={cur.error} what="The figures" onRetry={() => void cur.reload()} /> : !f ? <Loading label="Reading your figures" /> : (
        <>
          <div className={cn('grid grid-cols-2 gap-3 transition-opacity lg:grid-cols-5', dim && 'opacity-50')} aria-busy={dim || undefined}>
            <KpiTile label="Notifications on now" value={n(f.subscribers_active)} sub={`of ${n(f.subscribers_total)} devices that ever said yes`} />
            <KpiTile label="Newly on" value={n(f.new_subscriptions)} delta={delta((x) => x.new_subscriptions)} sub={`${n(f.unsubscribes)} turned off`} spark={known ? days.map((d) => d.joined) : null} />
            <KpiTile label="Sent" value={n(f.sent)} delta={delta((x) => x.sent)} sub={`from ${n(f.sends)} ${f.sends === 1 ? 'notification' : 'notifications'} written`} spark={known ? days.map((d) => d.sent) : null} />
            <KpiTile label="Opened" value={n(f.clicked)} delta={delta((x) => x.clicked)} sub={openRate(f) ? `${openRate(f)} of those sent` : 'Nothing was sent'} spark={known ? days.map((d) => d.clicked) : null} />
            <KpiTile label="Did not go out" value={n(missed(f))} sub={missed(f) ? `${n(f.held + f.refused)} by consent, limit or quiet hours, ${n(f.failed + f.gone)} not delivered` : undefined} />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <ChartCard title="Sent and opened" dim={dim} table={known ? {
              columns: [{ key: 'day', label: 'Day' }, { key: 'sent', label: 'Sent', format: COUNT }, { key: 'clicked', label: 'Opened', format: COUNT }, { key: 'missed', label: 'Did not go out', format: COUNT }],
              rows: days.filter((d) => d.sent || d.clicked || d.missed).reverse(), empty: 'Nothing was sent in these days.',
            } : undefined}>
              {!known ? <Unavailable>The day by day figures arrive with the next server update.</Unavailable>
                : f.sent === 0 && f.clicked === 0 ? <Unavailable>Nothing was sent in these days.</Unavailable> : (
                  <TimeSeries data={days} xKey="day" granularity="day" series={[
                    { key: 'sent', name: 'Sent', color: SERIES[0], kind: 'bar' },
                    { key: 'clicked', name: 'Opened', color: SERIES[1], kind: 'line' },
                  ]} />
                )}
            </ChartCard>
            <ChartCard title="People turning notifications on and off" dim={dim} table={known ? {
              columns: [{ key: 'day', label: 'Day' }, { key: 'joined', label: 'On', format: COUNT }, { key: 'left', label: 'Off', format: COUNT }],
              rows: days.filter((d) => d.joined || d.left).reverse(), empty: 'Nobody in these days.',
            } : undefined}>
              {!known ? <Unavailable>The day by day figures arrive with the next server update.</Unavailable>
                : f.new_subscriptions === 0 && f.unsubscribes === 0 ? <Unavailable>Nobody in these days.</Unavailable> : (
                  <TimeSeries data={days} xKey="day" granularity="day" series={[
                    { key: 'joined', name: 'On', color: SERIES[0], kind: 'bar' },
                    { key: 'left', name: 'Off', color: SERIES[1], kind: 'bar' },
                  ]} />
                )}
            </ChartCard>
          </div>

          <div className={cn('grid gap-6 transition-opacity lg:grid-cols-2', (dim || each.loading) && 'opacity-50')}>
            <SectionCard title="By kind">
              {known ? (
                <TwinTable empty="Nothing was sent in these days."
                  columns={[
                    { key: 'kind', label: 'Kind', format: (v) => sendKindWords(String(v)) }, { key: 'sends', label: 'Notifications', format: COUNT },
                    { key: 'sent', label: 'Sent', format: COUNT }, { key: 'clicked', label: 'Opened', format: COUNT },
                    { key: 'rate', label: 'Open rate', format: (_v, r) => openRate(r) ?? '' }, { key: 'missed', label: 'Did not go out', format: COUNT },
                  ]} rows={kinds} />
              ) : <Unavailable>This arrives with the next server update.</Unavailable>}
            </SectionCard>
            <SectionCard title="Website and apps" description="Phones report an opened notification from app version 1.5.0.">
              {each.error ? <ErrorNote error={each.error} what="This table" onRetry={() => void each.reload()} /> : !each.data ? <Loading label="Reading each one" /> : (
                <TwinTable
                  columns={[
                    { key: 'name', label: 'Where' }, { key: 'on', label: 'On now', format: COUNT }, { key: 'joined', label: 'Newly on', format: COUNT },
                    { key: 'sent', label: 'Sent', format: COUNT }, { key: 'clicked', label: 'Opened', format: COUNT }, { key: 'rate', label: 'Open rate', format: (_v, r) => openRate(r) ?? '' },
                  ]}
                  rows={each.data.map(({ app, f: x }) => ({ name: appWords(app), on: x.subscribers_active, joined: x.new_subscriptions, sent: x.sent, clicked: x.clicked }))} />
              )}
            </SectionCard>
          </div>
        </>
      )}

      <SectionCard title="Most opened offers" description={`Among the latest ${LATEST} notifications, whatever the dates above.`}>
        {latest.error ? <ErrorNote error={latest.error} what="This list" onRetry={() => void latest.reload()} /> : !latest.data ? <Loading label="Reading what was sent" /> : (
          <TwinTable empty="No offer has been opened yet."
            columns={[
              { key: 'title', label: 'Notification', format: (_v, r) => <span className="block max-w-[24rem] truncate">{r.message?.title}</span> },
              { key: 'created_at', label: 'When', align: 'left', format: (v) => formatDateTime(v, '') },
              { key: 'sent', label: 'Sent', format: COUNT }, { key: 'clicked', label: 'Opened', format: COUNT },
              { key: 'rate', label: 'Open rate', format: (_v, r) => openRate(r) ?? '' },
            ]} rows={best} />
        )}
      </SectionCard>
    </div>
  );
};

export default PushOverview;
