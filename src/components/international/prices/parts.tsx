/**
 * Small shared parts of the Prices tab (INTL-ADMIN-4): the quarter choice, the calm lines for an older server, the read of
 * the overview every section shares, and a failed write. Nothing is kept in the browser: the server's answer is the state.
 */
import React from 'react';
import { Field, SelectInput } from '@/components/erp';
import { Notice } from '@/pages/panels/erp/shared';
import { OrgFailure } from '@/components/organisation/OrgParts';
import { isNotServed } from '@/lib/v2/erp';
import { lostConnection } from '@/lib/v2/productFacts';
import type { PricesOverview } from '@/lib/v2/intlCheckout';
import { formatDay } from '@/utils/date';

/** The overview as every section receives it (null data = not read, an older server, or failed). */
export interface OverviewRead { data: PricesOverview | null; error: unknown; loading: boolean; reload: () => Promise<void> }

/** Which quarter. Empty = no choice made yet (a write needs one; a read may fall back to this quarter). */
export type QuarterChoice = '' | 'this' | 'next';

/** One calm line for a route this server does not serve. */
export const NextRelease: React.FC<{ what: string }> = ({ what }) => (
  <p className="px-1 py-2 text-sm text-gray-700">{what} arrives with the next update of the server. Nothing is wrong and there is nothing to do yet.</p>
);

/** A failed write: an older server, a lost connection (what was typed is kept) or the server's own words. */
export const PriceWriteFailure: React.FC<{ error: unknown; what: string }> = ({ error, what }) => (
  isNotServed(error) ? <NextRelease what={what} /> : lostConnection(error)
    ? <Notice tone="warn">The server could not be reached. What you typed is kept; try again when the connection is back.</Notice>
    : <OrgFailure error={error} />
);

/** "the quarter starting 1 Oct 2026". */
export const quarterWords = (date: string | null | undefined): string => `the quarter starting ${formatDay(date, 'on a date not given')}`;

/** The first day of the chosen quarter, from the overview; undefined when there is no choice or the overview cannot say. */
export const quarterDate = (o: PricesOverview | null | undefined, choice: QuarterChoice): string | undefined =>
  choice === 'next' ? o?.next_quarter?.quarter ?? o?.rollover.starts_on ?? undefined : choice === 'this' ? o?.quarter.quarter : undefined;

/** This quarter or next quarter. `required` shows "Choose a quarter" first; nothing is chosen for the person. */
export const QuarterPicker: React.FC<{
  overview: PricesOverview | null; value: QuarterChoice; onChange: (c: QuarterChoice) => void; required?: boolean; disabled?: boolean; label?: string;
}> = ({ overview, value, onChange, required, disabled, label = 'Quarter' }) => {
  const next = overview?.next_quarter?.quarter ?? overview?.rollover.starts_on ?? null;
  return (
    <Field label={label} className="w-72">
      <SelectInput value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as QuarterChoice)}>
        {required && <option value="">Choose a quarter</option>}
        <option value="this">This quarter{overview ? `, starting ${formatDay(overview.quarter.quarter, '')}` : ''}</option>
        <option value="next" disabled={!next}>Next quarter{next ? `, starting ${formatDay(next, '')}` : ', not known yet'}</option>
      </SelectInput>
    </Field>
  );
};
