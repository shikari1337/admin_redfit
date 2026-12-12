/**
 * Small shared parts of the Prices tab (INTL-ADMIN-4): the quarter choice, the calm lines for an older server, the read of
 * the overview every section shares, and a failed write. Nothing is kept in the browser: the server's answer is the state.
 */
import React from 'react';
import { Field, SelectInput } from '@/components/erp';
import { Notice } from '@/pages/panels/erp/shared';
import { OrgFailure } from '@/components/organisation/OrgParts';
import { isNotServed } from '@/lib/v2/erp';
import { fieldRefusals, lostConnection, refusalOf } from '@/lib/v2/productFacts';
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

/** The code the server answers (503) while the price tables of country stores do not exist (errors.rs `PRICING_UNAVAILABLE`). */
const PRICING_UNAVAILABLE = 'commerce.pricing_unavailable';
export const pricesNotSetUp = (e: unknown): boolean => refusalOf(e).code === PRICING_UNAVAILABLE;

/** The server refused a quarter on a write (422, field `quarter`): the days the screen offered are no longer the server's. */
export const quarterRefused = (e: unknown): boolean => fieldRefusals(e).some((r) => r.field === 'quarter');

/** The price sources save was refused because someone saved after this was read (409, field `based_on`). */
export const staleSave = (e: unknown): boolean => refusalOf(e).status === 409 && fieldRefusals(e).some((r) => r.field === 'based_on');

/** One calm line for prices that are not set up on this server. */
export const PricesNotSetUp: React.FC = () => (
  <p className="px-1 py-2 text-sm text-gray-700">Prices for country stores are not set up on this server yet. Nothing is wrong with your data and there is nothing to do yet.</p>
);

/**
 * A failed write: an older server, prices not set up, a lost connection (what was typed is kept), or the server's own words with
 * the reason it gave for each field it refused.
 */
export const PriceWriteFailure: React.FC<{ error: unknown; what: string }> = ({ error, what }) => {
  if (isNotServed(error)) return <NextRelease what={what} />;
  if (pricesNotSetUp(error)) return <PricesNotSetUp />;
  if (lostConnection(error)) return <Notice tone="warn">The server could not be reached. What you typed is kept; try again when the connection is back.</Notice>;
  const why = fieldRefusals(error);
  return (
    <div className="space-y-1">
      <OrgFailure error={error} />
      {why.length > 0 && <div className="text-sm text-red-700">{why.map((r, i) => <p key={`${r.field}-${i}`}>{r.message}</p>)}</div>}
    </div>
  );
};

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
