/**
 * What is missing (INTL-ADMIN-4, part 1): one read of `GET /pricing/store-prices/overview` (overview.rs `get`, contract
 * docs/PORT_NOTES/INTL-PRICE-3.md section E). Counts only. This quarter, then the next quarter and what stops on its first day.
 * The next quarter's lines are always shown, in the warning tone only when something is missing for it and it starts within 30
 * days. Read when the tab opens and again after a write of this tab (the parent reloads it).
 */
import React from 'react';
import { Btn, Chip, EmptyRow, SectionCard, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice } from '@/pages/panels/erp/shared';
import { ReadFailure } from '@/components/organisation/OrgParts';
import { isNotServed } from '@/lib/v2/erp';
import type { OverviewBases, OverviewStore } from '@/lib/v2/intlCheckout';
import { formatDay } from '@/utils/date';
import { daysUntil, packsCount, SOURCE_STATE_WORDS, sourceFaultWords } from '../intlWords';
import { NextRelease, type OverviewRead } from './parts';

const NEXT_WARN_DAYS = 30;

const basesLine = (b: OverviewBases): string => {
  if (!b.available) return 'Base prices cannot be counted yet: the price tables are not set up on this server.';
  const cannot = Math.max(0, b.without_base - b.would_freeze);
  return `${packsCount(b.frozen)} of ${b.packs} hold a frozen base price (a signed cost-plus base is not counted here). ${packsCount(b.without_base)} hold none: up to ${b.would_freeze} could be frozen now` +
    (cannot > 0 ? `, and at least ${cannot} cannot (${b.no_selling_price} without a selling price and ${b.no_tax_rate} without a tax rate; a pack can lack both).` : '.');
};

const sourceWords = (s: OverviewStore): string =>
  s.source_state === 'own' ? SOURCE_STATE_WORDS.own
    : `${s.source_state === 'follows_default' ? 'The same as' : 'Takes its prices from'} ${s.source_code ?? 'a store not named'}`;

export const MissingPanel: React.FC<{ overview: OverviewRead; allowed: boolean }> = ({ overview, allowed }) => {
  const o = overview.data;
  const rollover = o?.rollover;
  const nextBases = o?.next_quarter?.bases;
  const nextKnown = !!nextBases?.available;
  const days = daysUntil(rollover?.starts_on);
  const soon = days !== null && days <= NEXT_WARN_DAYS;
  // Something is only lost when a store that sells now loses its rate and holds prices, or a store holds prices worked by a factor.
  const byCode = new Map((o?.stores ?? []).map((s) => [s.code, s]));
  const losesRate = (rollover?.stores_without_rate ?? []).some((c) => (byCode.get(c)?.priced_packs ?? 0) > 0);
  const losesFactor = nextKnown && (rollover?.packs_without_base ?? 0) > 0 && (o?.stores ?? []).some((s) => s.multiplier_packs > 0);
  const soonWarn = soon && (losesRate || losesFactor);
  const nextLines = o && (
    <>
      <p>
        {rollover!.stores_without_rate.length > 0
          ? `From ${formatDay(rollover!.starts_on, 'the first day of next quarter')}, ${rollover!.stores_without_rate.join(', ')} sell nothing until next quarter's rate is locked.`
          : `Every store whose currency has a rate now also has one for next quarter${rollover!.starts_on ? ` (from ${formatDay(rollover!.starts_on)})` : ''}.`}
      </p>
      <p>
        {!nextKnown
          ? "Next quarter's base prices cannot be counted yet: the price tables are not set up on this server."
          : rollover!.packs_without_base > 0
            ? `${packsCount(rollover!.packs_without_base)} hold no base price for next quarter: a price worked out by a factor stops for them on ${formatDay(rollover!.starts_on, 'the first day of next quarter')}. Fixed prices are not affected.`
            : 'Every pack holds a base price for next quarter.'}
      </p>
    </>
  );
  return (
    <SectionCard
      title={<>What is missing <InfoTip text="A country store sells a pack only when it holds a price. This counts what stands in the way, for this quarter and the next. It changes nothing." /></>}
      description="Counts only. A currency without a locked rate, packs without a base price, and stores without prices sell nothing."
      action={<Btn variant="outline" size="sm" disabled={overview.loading || !allowed} onClick={() => void overview.reload()}>{overview.loading ? 'Reading' : 'Read again'}</Btn>}
    >
      {!allowed ? (
        <p className="text-sm text-gray-600">You do not have permission to read this.</p>
      ) : overview.loading && !o ? (
        <Loading label="Reading what is missing" />
      ) : overview.error ? (
        isNotServed(overview.error)
          ? <NextRelease what="The list of what is missing" />
          : <ReadFailure error={overview.error} what="What is missing" onRetry={() => void overview.reload()} />
      ) : o ? (
        <div className="space-y-5">
          <div className="space-y-2">
            <p className="text-xs font-semibold text-gray-600">This quarter, starting {formatDay(o.quarter.quarter)}</p>
            <div className="flex flex-wrap gap-2 text-sm">
              {o.quarter.rates.length === 0 && <span className="text-gray-600">No country store has a currency yet.</span>}
              {o.quarter.rates.map((r) => (
                <Chip key={r.currency} tone={r.locked ? 'green' : 'amber'}>{r.currency}: {r.locked ? 'rate locked' : 'no rate locked'}{r.stores.length ? `, ${r.stores.join(', ')}` : ''}</Chip>
              ))}
            </div>
            <p className="text-sm text-gray-800">{basesLine(o.quarter.bases)}</p>
          </div>
          <TableShell>
            <table className="w-full text-sm">
              <THead><Th>Store</Th><Th>Currency</Th><Th>Rate this quarter</Th><Th>Rate next quarter</Th><Th>Prices come from</Th><Th num>Packs with a price</Th></THead>
              <TBody>
                {o.stores.length === 0 && <EmptyRow colSpan={6}>The organisation has no country store.</EmptyRow>}
                {o.stores.map((s) => (
                  <Tr key={s.store_id}>
                    <Td className="font-medium text-gray-900">{s.name ?? s.code} <span className="text-xs text-gray-500">{s.code}</span></Td>
                    <Td muted>{s.currency ?? 'Not named'}</Td>
                    <Td muted>{s.rate_locked ? 'Locked' : 'Not locked'}</Td>
                    <Td muted>{s.next_rate_locked ? 'Locked' : 'Not locked'}</Td>
                    <Td muted>
                      {sourceWords(s)}
                      {s.source_fault && <div className="text-xs text-red-700">{sourceFaultWords(s.source_fault)} It sells nothing until this is fixed.</div>}
                    </Td>
                    <Td num>{s.prices_available ? s.priced_packs : 'Not counted'}</Td>
                  </Tr>
                ))}
              </TBody>
            </table>
          </TableShell>
          <div className="space-y-2">
            <p className="text-xs font-semibold text-gray-600">Next quarter{rollover?.starts_on ? `, starting ${formatDay(rollover.starts_on)}` : ''}</p>
            {o.next_quarter && (
              <div className="flex flex-wrap gap-2 text-sm">
                {o.next_quarter.rates.map((r) => (
                  <Chip key={r.currency} tone={r.locked ? 'green' : 'neutral'}>{r.currency}: {r.locked ? 'rate locked' : 'no rate locked yet'}</Chip>
                ))}
              </div>
            )}
            {o.next_quarter && <p className="text-sm text-gray-800">{basesLine(o.next_quarter.bases)}</p>}
            {soonWarn
              ? <Notice tone="warn">{nextLines}</Notice>
              : <div className="space-y-1 text-sm text-gray-800">{nextLines}</div>}
          </div>
        </div>
      ) : null}
    </SectionCard>
  );
};
