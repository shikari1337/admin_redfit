import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Inbox } from 'lucide-react';
import { EmptyState, BlockSkeleton } from '@/components/erp';
import { ChartCard, TimeSeries, TwinTable } from '@/components/panelAnalytics/Kit';
import { SERIES, STATUS } from '@/components/panelAnalytics/vizTheme';
import DateRangeBar, { previousRange, useDateRange, type PanelRange } from '@/components/panelAnalytics/DateRangeBar';
import { AreaFigures, type AreaFigure } from '@/components/panelAnalytics/AreaFigures';
import InfoTip from '@/components/common/InfoTip';
import { fmtRupeesOrDash } from '@/lib/money';
import { formatDayShort } from '@/utils/date';
import {
  messagingAPI, fmtCount, fmtShare, MSG_CHANNEL_LABEL,
  type MessagingAnalytics, type MsgCh,
} from '@/lib/v2/messaging';
import { ErrorNotice, GapNotice, failureOf, type LoadFailure } from './common';

/**
 * A channel's Overview tab: what went out over a period, and what became of
 * it — sent / delivered / read / failed tiles, the daily series, the messages
 * that sent most, and why sends failed. Every number is the server's, counted
 * from the dispatch rows (`GET /comms/analytics`, contract §4.3); this screen
 * adds nothing up beyond a share of two of them.
 *
 * "Read" means a WhatsApp read receipt or an email open; SMS has no such
 * signal, so its tile is left out rather than shown as a zero.
 *
 * The numbers are always shown as the server counts them — never hidden or
 * estimated. WhatsApp delivered/read come from the receipts the WhatsApp
 * Platform reports back (MSG-5/MSG-7): while sends exist but no receipt has
 * arrived, a hint says so instead of the zero reading as "nothing delivered".
 *
 * Lane L10 MARKETING-1: the four tiles are the figure strip. Each keeps its meaning and gets its change against the
 * previous period of the same length (the same read asked for those days) and opens this channel's Sent log at the
 * rows behind it, for the days the counts really cover; an (i) says where the log holds more rows than the figure.
 */
const READ_WORD: Partial<Record<MsgCh, string>> = { whatsapp: 'Read', email: 'Opened' };

/** This channel page's Sent log tab at `status` (none: every message) for the days `from` to `to`. */
function logLink(channel: MsgCh, status: string, from: string | null, to: string | null): string {
  const q = new URLSearchParams({ tab: 'log' });
  if (status) q.set('status', status);
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  return `/messaging/${channel}?${q.toString()}`;
}

/** The figure's name with its (i); the link's spoken name follows the name. */
const named = (name: string, tip: string, where: string): Pick<AreaFigure, 'label' | 'linkLabel'> => ({
  label: <>{name} <InfoTip text={tip} where={where} /></>,
  linkLabel: `${name}: open the sent log`,
});

const ChannelOverview: React.FC<{ channel: MsgCh }> = ({ channel }) => {
  const { range, preset, setPreset, custom, setCustom } = useDateRange('30d');
  const [data, setData] = useState<MessagingAnalytics | null>(null);
  /** The same read for the previous period of the same length; null for all time, while in flight, or when it failed. */
  const [before, setBefore] = useState<MessagingAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<LoadFailure | null>(null);
  const readWord = READ_WORD[channel];
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true); setFailure(null); setBefore(null);
    const prev: PanelRange | null = range.from && range.to && range.from <= range.to ? previousRange(range) : null;
    const earlier = prev
      ? messagingAPI.analytics({ channel, from: prev.from, to: prev.to }).catch(() => null)
      : Promise.resolve(null);
    try {
      const now = await messagingAPI.analytics({ channel, from: range.from, to: range.to });
      const then = await earlier;
      if (mine !== seq.current) return;
      setData(now); setBefore(then);
    } catch (e: any) {
      if (mine !== seq.current) return;
      setFailure(failureOf(e, `Could not load the ${MSG_CHANNEL_LABEL[channel]} numbers.`));
    } finally { if (mine === seq.current) setLoading(false); }
    // `range` is compared by its two days.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, range.from, range.to]);
  useEffect(() => { load(); }, [load]);

  const series = useMemo(() => {
    const s = [
      { key: 'sent', name: 'Sent', color: SERIES[0] },
      { key: 'delivered', name: 'Delivered', color: SERIES[1] },
    ];
    if (readWord) s.push({ key: 'read', name: readWord, color: SERIES[2] });
    s.push({ key: 'failed', name: 'Failed', color: STATUS.critical });
    return s;
  }, [readWord]);

  const topKeys = useMemo(() => [...(data?.by_key ?? [])].sort((a, b) => b.sent - a.sent).slice(0, 10), [data]);
  const t = data?.totals;

  // The strip: the four tiles as they were, each with its change and the Sent log rows behind it.
  const figures: AreaFigure[] = [];
  if (t && data) {
    const name = MSG_CHANNEL_LABEL[channel];
    const b = before?.totals;
    const days = (st: string) => logLink(channel, st, data.from ?? range.from ?? null, data.to ?? range.to ?? null);
    const spark = (k: 'sent' | 'delivered' | 'read' | 'failed') => data.series.map((p) => p[k]);
    figures.push({
      key: 'sent', value: t.sent, previous: b?.sent, to: days(''), spark: spark('sent'),
      ...named('Sent',
        readWord
          ? `${name} messages a provider took in these days: the ones only sent, the delivered and the ${readWord.toLowerCase()} ones.`
          : `${name} messages a provider took in these days: the ones only sent and the delivered ones.`,
        `Opens every ${name} message of these days, so failed, not sent and held back ones show there too.`),
      sub: t.cost !== null ? `Cost ${fmtRupeesOrDash(t.cost)}` : undefined,
    });
    figures.push({
      key: 'delivered', value: t.delivered, previous: b?.delivered, to: days('delivered'), spark: spark('delivered'),
      ...named('Delivered',
        readWord
          ? `Messages that reached the phone or inbox in these days, ${readWord.toLowerCase()} ones included.`
          : 'Messages that reached the phone in these days.',
        readWord
          ? `Opens the messages marked Delivered; the ${readWord.toLowerCase()} ones are counted here too and show under ${readWord === 'Opened' ? 'Read' : 'Read and Replied'}.`
          : 'Opens exactly these messages.'),
      sub: `${fmtShare(t.delivered, t.sent)} of sent`,
    });
    if (readWord) {
      figures.push({
        key: 'read', value: t.read, previous: b?.read, to: days('read'), spark: spark('read'),
        ...named(readWord,
          channel === 'whatsapp' ? 'WhatsApp messages read or answered in these days.' : 'Emails opened in these days.',
          channel === 'whatsapp'
            ? 'Opens the messages marked Read; answered ones are counted here too and show under Replied.'
            : 'Opens the messages marked Read.'),
        sub: `${fmtShare(t.read, t.delivered)} of delivered`,
      });
    }
    figures.push({
      key: 'failed', value: t.failed, previous: b?.failed, to: days('failed'), spark: spark('failed'), goodWhen: 'down',
      ...named('Failed',
        `${name} messages the provider refused in these days, bounced ones and the ones the person unsubscribed from included.`,
        'Opens the messages marked Failed; bounced and unsubscribed ones are counted here too and show under their own status.'),
      sub: `${fmtShare(t.failed, t.sent)} of sent`,
    });
  }
  // All time is the message log's own window: say which days the figures cover.
  const shownDays = !range.from && !range.to && data?.from && data?.to
    ? `These figures cover ${formatDayShort(data.from)} to ${formatDayShort(data.to)}, the message log's own window when no days are picked.`
    : null;

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto pb-1">
        <DateRangeBar preset={preset} onPreset={setPreset} custom={custom} onCustom={setCustom} />
      </div>

      {failure?.gap ? (
        <GapNotice what={`${MSG_CHANNEL_LABEL[channel]} numbers come from the comms analytics route, which this server does not serve yet.`} />
      ) : failure ? (
        <ErrorNotice message={failure.message} onRetry={load} />
      ) : loading && !data ? (
        <div className="space-y-4" aria-busy="true"><BlockSkeleton lines={2} /><BlockSkeleton lines={6} /></div>
      ) : t && (
        <>
          <AreaFigures testId={`${channel}-figures`} range={range} figures={figures} loading={loading} />
          {shownDays && <p className="text-[11px] text-ink-soft">{shownDays}</p>}
          {channel === 'whatsapp' && t.sent > 0 && t.delivered === 0 && (
            <p role="note" data-testid="wa-receipts-hint" className="rounded-md border border-info bg-info-bg px-3 py-2 text-xs text-info-ink">
              Receipts appear once the WhatsApp Platform reports them.
            </p>
          )}
          {data.note && <p className="text-[11px] text-ink-soft">{data.note}{data.timezone ? ` Days in ${data.timezone}.` : ''}</p>}

          {t.sent === 0 && !data.series.some((p) => p.sent > 0) ? (
            <div className="rounded-xl border border-line bg-surface">
              <EmptyState icon={Inbox} title={`No ${MSG_CHANNEL_LABEL[channel]} messages in this period`}
                description="Pick a longer period, or check the Notifications page that this channel is switched on." />
            </div>
          ) : (
            <>
              <ChartCard title="Per day" sub="Counted in the store's time zone." dim={loading}
                table={{
                  columns: [
                    { key: 'date', label: 'Day', align: 'left' },
                    { key: 'sent', label: 'Sent', format: fmtCount },
                    { key: 'delivered', label: 'Delivered', format: fmtCount },
                    ...(readWord ? [{ key: 'read', label: readWord, format: fmtCount }] : []),
                    { key: 'failed', label: 'Failed', format: fmtCount },
                  ],
                  rows: data.series,
                  empty: 'Nothing sent in this period.',
                }}>
                <TimeSeries data={data.series} series={series} granularity="day" xKey="date" />
              </ChartCard>

              <div className="grid gap-4 lg:grid-cols-2">
                <ChartCard title="Messages that sent most" sub="Top ten in this period.">
                  <TwinTable
                    columns={[
                      { key: 'label', label: 'Message', align: 'left' },
                      { key: 'sent', label: 'Sent', format: fmtCount },
                      { key: 'delivered', label: 'Delivered', format: fmtCount },
                      ...(readWord ? [{ key: 'read', label: readWord, format: fmtCount }] : []),
                      { key: 'failed', label: 'Failed', format: fmtCount },
                    ]}
                    rows={topKeys} empty="Nothing sent in this period." maxHeight={360} />
                </ChartCard>
                <ChartCard title="Why sends failed" sub="As the provider or the store's rules said it.">
                  <TwinTable
                    columns={[
                      { key: 'reason', label: 'Reason', align: 'left', format: (v: string) => String(v).replace(/_/g, ' ') },
                      { key: 'count', label: 'Messages', format: fmtCount },
                    ]}
                    rows={data.failures} empty="No failures in this period." maxHeight={360} />
                </ChartCard>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
};

export default ChannelOverview;
