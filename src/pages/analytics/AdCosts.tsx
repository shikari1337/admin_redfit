import { useState } from 'react';
import { fmtNumber, fmtRupeesOrDash } from '../../lib/money';

type Counts = { key?: string; delivered: number; returned: number; open: number };

// The outcomes API classifies an order exactly once. A received return has
// already left 'delivered'. Subtracting it again would understate sales.
export function costEstimate(row: Counts, raw: string) {
  const kept = row.delivered;
  const deliveries = kept + row.returned;
  const text = raw.trim();
  const spend = /^\d{1,10}(\.\d{1,2})?$/.test(text) ? Number(text) : null;
  return {
    kept, deliveries, invalid: text !== '' && spend === null,
    eachDelivery: spend !== null && deliveries > 0 ? spend / deliveries : null,
    eachKept: spend !== null && kept > 0 ? spend / kept : null,
  };
}

function Entry({ rows, label }: { rows: Counts[]; label: string }) {
  const [key, setKey] = useState('');
  const [amount, setAmount] = useState('');
  const row = rows.find(r => r.key === key);
  const estimate = row && costEstimate(row, amount);
  return (
    <fieldset className="min-w-0 space-y-3 rounded-lg border border-gray-200 bg-white p-4">
      <legend className="px-1 text-sm font-semibold">{label}</legend>
      <label className="block text-sm">Order source
        <select value={key} onChange={e => { setKey(e.target.value); setAmount(''); }}
          className="mt-1 block w-full min-w-0 rounded-lg border border-gray-300 bg-white p-2">
          <option value="">Select a row</option>
          {rows.map(r => <option key={r.key} value={r.key}>{r.key}</option>)}
        </select>
      </label>
      <label className="block text-sm">Ad spend for this selection (₹)
        <input className="mt-1 block w-full rounded-lg border border-gray-300 p-2" inputMode="decimal"
          value={amount} disabled={!row} placeholder="Enter spend" aria-invalid={estimate?.invalid}
          onChange={e => setAmount(e.target.value)} />
      </label>
      {row && estimate && <div className="space-y-2 text-sm" aria-live="polite">
        {estimate.invalid && <p role="alert" className="text-red-700">Enter 0 or more, with up to two decimal places.</p>}
        <p>{fmtNumber(estimate.deliveries)} delivered including {fmtNumber(row.returned)} returned</p>
        <p>{fmtNumber(estimate.kept)} kept so far · {fmtNumber(row.open)} still open</p>
        <dl className="space-y-2 border-t pt-2">
          <div className="flex flex-wrap justify-between gap-2"><dt>Cost per delivery</dt><dd>{fmtRupeesOrDash(estimate.eachDelivery)}</dd></div>
          <div className="flex flex-wrap justify-between gap-2 font-semibold"><dt>Cost per order kept</dt><dd>{fmtRupeesOrDash(estimate.eachKept)}</dd></div>
        </dl>
        {!estimate.kept && <p>No kept orders yet. Cost per order kept is unavailable.</p>}
      </div>}
    </fieldset>
  );
}

export default function AdCosts({ rows, byAd }: { rows: Counts[]; byAd: boolean }) {
  const known = rows.filter(r => r.key?.trim() && !['(no campaign)', '(no ad tag)', '(none)', '(unknown)'].includes(r.key));
  const what = byAd ? 'Ad' : 'Campaign';
  return (
    <section aria-label="Compare ad costs" className="space-y-3 rounded-xl border border-blue-100 bg-blue-50 p-4 text-gray-900">
      <h3 className="text-lg font-semibold">Compare costs after returns</h3>
      <p className="text-sm">{byAd
        ? 'Use a unique utm_content tag per ad. The same tag across campaigns is combined unless you filter by campaign.'
        : 'Ads with the same campaign tag are grouped together.'} Orders use the last recorded visit. Untagged orders stay in the table below.</p>
      {known.length ? <>
        <p className="text-sm">Enter spend from your ad account for the same dates and filters. These figures stay on this page. Changes to filters clear them.</p>
        <div className="grid gap-3 md:grid-cols-2">
          <Entry rows={known} label={what + ' A'} />
          <Entry rows={known} label={what + ' B'} />
        </div>
        <p className="text-xs leading-5 text-gray-600">Estimates use orders placed in the selected period. Each accepted return counts once per order, including partial returns. Part deliveries and pending returns may still count as kept. Check again after the return window closes.</p>
      </> : <p className="text-sm">No tagged orders to compare. Check the date range, minimum orders and tracking links.</p>}
    </section>
  );
}
