/**
 * Dashboard, Overview tab: Shoppers (DASH-2JAN, owner 2 Jan 2027: "user funnel, bot user"; the owner's answer the
 * same night: the dashboard counts real visitors only, with the automated visits beside them).
 *
 * Read from the commerce panel the Overview already asks for (insights `commerce_traffic`): `summary.real_sessions`,
 * `summary.automated_sessions`, `summary.real_conversion_rate` and `funnel`. A visit is automated when it shows no
 * person (nothing beyond opening pages and products), nobody signed in, it was on a desktop, and its country is known
 * and is not one the store sells to (BOTS-31DEC section 8). `funnel.ready` is false for a while after the server
 * update, while the summary fills its older days again; the tiles then count every visit and say so.
 *
 * An older server answers no `funnel`: the caller passes the marketing panel's funnel instead (all visits), as the
 * dashboard read it before.
 */
import React from 'react';
import { KpiTile, ChartCard, type TileDelta } from '../panelAnalytics/Kit';
import InfoTip from '@/components/common/InfoTip';
import { FunnelBars } from './FunnelBars';
import { BlockTitle, fmtInt, fmtPct } from './shared';
import { shortDay } from './periods';

const AUTOMATED_TIP = 'Visits that look like a program, not a person: nothing beyond opening pages and products, nobody signed in, on a desktop, from a country outside the markets this store sells to. They are left out of visitors, the funnel and conversion.';
const REAL_TIP = 'Sessions of people: every visit in the period except the automated ones.';
const PREPARING = 'Real visitor figures are being worked out for the days kept before the last server update. Until then these tiles count every visit and the funnel waits. It takes one run of the visit summary, about half an hour.';

const FUNNEL_REAL: Array<[string, string]> = [
  ['real_sessions', 'Real visitors'], ['product_viewers', 'Viewed a product'], ['cart_adders', 'Added to cart'],
  ['checkout_starters', 'Began checkout'], ['payment_reached', 'Reached payment'], ['website_orders', 'Website orders'],
];
const FUNNEL_ALL: Array<[string, string]> = [
  ['visitors', 'Sessions'], ['product_viewers', 'Viewed a product'], ['cart_adders', 'Added to cart'],
  ['checkout_starters', 'Began checkout'], ['payment_reached', 'Reached payment'], ['orders', 'Placed an order'],
];

export const Shoppers: React.FC<{
  s: any;
  p: any | null;
  funnel: any | undefined;
  /** The period before's funnel is ready too (real figures are compared only with real figures). */
  prevReady: boolean;
  /** The marketing panel's funnel (all visits), asked for only while the server answers no `funnel`. */
  oldFunnel: Record<string, number> | null;
  vsLabel: string;
  conversionPartial: boolean;
  gaUsers: React.ReactNode;
}> = ({ s, p, funnel, prevReady, oldFunnel, vsLabel, conversionPartial, gaUsers }) => {
  const real = !!funnel?.ready;
  const realBefore = real && prevReady;
  // Real figures are compared only with real ones: while the period before is still being worked out (the refill goes
  // oldest first, so yesterday comes last), the real tiles show no change rather than a drop against every visit.
  const before = (realKey: string, allKey: string): number | null =>
    (!p || (real && !prevReady) ? null : Number((real ? p[realKey] : p[allKey]) ?? 0));
  const visits = real ? Number(s.real_sessions ?? 0) : Number(s.sessions ?? 0);
  const prevVisits = before('real_sessions', 'sessions');
  const rate = real ? Number(s.real_conversion_rate ?? 0) : Number(s.conversion_rate ?? 0);
  const prevRate = before('real_conversion_rate', 'conversion_rate');
  const delta = (cur: number, prev: number | null, goodWhen: TileDelta['goodWhen'] = 'up'): TileDelta | null =>
    (prev === null ? null : { current: cur, previous: prev, label: vsLabel, goodWhen });
  const visitWord = real ? 'real visitors' : 'sessions';

  return (
    <div className="space-y-2" data-testid="shoppers">
      <BlockTitle aside="Visits are recorded only when a shopper allows it">Shoppers</BlockTitle>
      {funnel && !real && <p className="text-xs text-gray-500" role="status">{PREPARING}</p>}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile testId="tile-sessions" label={real ? <>Real visitors <InfoTip text={REAL_TIP} /></> : 'Sessions'}
          value={fmtInt(visits)} delta={delta(visits, prevVisits)} />
        {real && (
          <KpiTile testId="tile-automated" label={<>Automated visits <InfoTip text={AUTOMATED_TIP} /></>}
            value={fmtInt(s.automated_sessions)}
            sub={Number(s.sessions) > 0 ? `${fmtPct((Number(s.automated_sessions) / Number(s.sessions)) * 100)} of all sessions` : undefined}
            delta={p && realBefore ? delta(Number(s.automated_sessions), Number(p.automated_sessions), 'neutral') : null} />
        )}
        <KpiTile testId="tile-page-views" label={real ? 'Page views, all visits' : 'Page views'}
          value={fmtInt(s.page_views)} delta={delta(Number(s.page_views ?? 0), p ? Number(p.page_views ?? 0) : null)} />
        <KpiTile testId="tile-conversion" className={real ? undefined : 'col-span-2 lg:col-span-2'} label="Conversion"
          value={visits > 0 ? fmtPct(rate) : undefined}
          unavailable={visits > 0 ? undefined : 'No visits were recorded in this period, so conversion cannot be worked out.'}
          sub={visits > 0 ? (conversionPartial
            ? `${fmtInt(s.conversion_orders)} orders over ${fmtInt(visits)} ${visitWord}, counting only days with visits recorded (since ${shortDay(s.conversion_since)})`
            : `${fmtInt(s.conversion_orders)} orders over ${fmtInt(visits)} ${visitWord}`) : undefined}
          delta={prevRate !== null && (prevVisits ?? 0) > 0 && visits > 0
            ? { current: rate, previous: prevRate, label: vsLabel, mode: 'points' } : null} />
      </div>
      {gaUsers}
      {real ? (
        <ChartCard title="From visit to order" testId="chart-funnel"
          sub="Real visitors reaching each step; website orders are orders placed on the website on the days with visits">
          <FunnelBars steps={FUNNEL_REAL} values={funnel} />
        </ChartCard>
      ) : oldFunnel ? (
        <ChartCard title="From visit to order" sub="Sessions reaching each step; orders from the orders table" testId="chart-funnel">
          <FunnelBars steps={FUNNEL_ALL} values={oldFunnel} />
        </ChartCard>
      ) : null}
    </div>
  );
};
