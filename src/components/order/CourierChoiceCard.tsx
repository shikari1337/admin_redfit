import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDateTime } from '../../utils/date';
import { errorText, isNotServed } from '../../lib/v2/erp';
import {
  getCourierChoice, milliPct, paiseText, LEVEL_WORDS, SOURCE_WORDS, MODE_WORDS,
  type CourierChoice,
} from '../../lib/v2/flow';

/**
 * WHY THIS COURIER (program FLOW, plan 35 section 3.3): for a parcel the courier rule booked, every courier that was
 * looked at with its price, where the price came from (the store's own account or a panel), its expected cost
 * (freight, the COD fee, the cost of a return weighted by how often this courier's parcels come back, and a late
 * penalty), the filters that removed a courier in words, and the one that was chosen.
 *
 * Reads `GET /api/v2/ship/shipments/{id}/courier-choice` (`shipments.read`). A parcel booked by hand has no
 * choice on record: the card says so and stays small.
 */

const One: React.FC<{ shipmentId: string; label?: string }> = ({ shipmentId, label }) => {
  const [data, setData] = useState<CourierChoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    setLoading(true); setError(null);
    getCourierChoice(shipmentId).then((d) => { if (live) setData(d); }).catch((e) => { if (live) setError(e); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [shipmentId]);

  if (loading) return <p className="flex items-center gap-2 text-slate-500" role="status"><Loader2 className="h-4 w-4 animate-spin" />Reading how the courier was chosen</p>;
  if (error) {
    const status = (error as any)?.response?.status;
    if (status === 404) return <p className="text-slate-600">{label ? `${label}: ` : ''}No choice is recorded for this parcel. It was booked by hand, or before the courier rule ran.</p>;
    return <p className="text-slate-600">{isNotServed(error) ? 'The courier choice is not available on this server yet.' : errorText(error)}</p>;
  }
  if (!data) return null;

  const rows = [...(data.candidates ?? [])].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const chosen = rows.find((r) => r.offer_id && r.offer_id === data.chosen_offer_id) ?? rows.find((r) => !r.filtered && r.rank === 1);
  return (
    <div className="space-y-3">
      {label && <div className="text-xs font-semibold text-slate-700">{label}</div>}
      <p className="text-slate-700">
        {data.words ?? ''}{' '}
        <span className="text-slate-500">
          Mode: {data.mode ? (MODE_WORDS[data.mode] ?? data.mode_words ?? data.mode) : 'not recorded'}.
          {data.decided_at ? ` Decided ${formatDateTime(data.decided_at, 'time not recorded')}.` : ''}
          {data.attempts && data.attempts > 1 ? ` ${data.attempts} couriers were tried before one accepted.` : ''}
        </span>
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-xs">
          <thead>
            <tr className="border-b border-line text-left text-slate-500">
              <th className="py-1.5 pr-2 font-medium">Courier</th>
              <th className="px-2 font-medium">Price from</th>
              <th className="px-2 text-right font-medium">Freight</th>
              <th className="px-2 text-right font-medium">Returns cost</th>
              <th className="px-2 text-right font-medium">Expected cost</th>
              <th className="px-2 text-right font-medium">Returned</th>
              <th className="pl-2 font-medium">Result</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const isChosen = chosen === r;
              return (
                <tr key={`${r.offer_id ?? r.courier_code}-${i}`} className={`border-b border-line last:border-0 ${isChosen ? 'bg-emerald-50' : ''}`}>
                  <td className="py-1.5 pr-2 font-medium text-slate-900">{r.courier_code ?? 'unnamed'}{r.service_code ? ` ${r.service_code}` : ''}</td>
                  <td className="px-2 text-slate-600">{r.rate_source ? (SOURCE_WORDS[r.rate_source] ?? r.rate_source) : 'not recorded'}{r.panel_code ? ` (${r.panel_code})` : ''}</td>
                  <td className="px-2 text-right tabular-nums">{paiseText(r.freight_minor)}</td>
                  <td className="px-2 text-right tabular-nums">{paiseText(r.rto_cost_minor)}</td>
                  <td className="px-2 text-right tabular-nums font-medium">{paiseText(r.expected_cost_minor)}</td>
                  <td className="px-2 text-right tabular-nums" title={r.cell_level ? `Judged on ${r.cell_parcels ?? 0} parcels, ${LEVEL_WORDS[r.cell_level] ?? r.cell_level}${r.cell_key ? ` ${r.cell_key}` : ''}` : 'No history for this courier here'}>
                    {milliPct(r.rto_pct_milli)}{(r.cell_parcels ?? 0) < 30 && r.cell_level ? <span className="ml-1 text-amber-700">thin data</span> : null}
                  </td>
                  <td className="pl-2">
                    {isChosen ? <span className="font-medium text-emerald-700">Chosen</span>
                      : r.filtered ? <span className="text-red-700">Left out: {r.filtered_words ?? r.filtered.replace(/_/g, ' ')}</span>
                        : <span className="text-slate-500">Not the lowest expected cost{r.rank ? `, number ${r.rank}` : ''}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {(data.refusals ?? []).length > 0 && (
        <div>
          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Couriers that refused the booking</h4>
          <ul className="space-y-0.5 text-xs text-slate-700">
            {data.refusals.map((f, i) => <li key={i}>{f.courier_code ?? 'A courier'}: {f.words ?? f.code ?? 'refused'}{f.at ? ` (${formatDateTime(f.at, 'time not recorded')})` : ''}</li>)}
          </ul>
        </div>
      )}
      {rows.length === 0 && <p className="text-slate-500">The record holds no candidates.</p>}
    </div>
  );
};

/** One card for the order; each parcel with a booking record gets its own table. */
const CourierChoiceCard: React.FC<{ shipments: Array<{ id?: string; _id?: string; shipment_number?: string }> }> = ({ shipments }) => {
  const ids = shipments.map((s) => String(s.id ?? s._id ?? '')).filter(Boolean);
  if (ids.length === 0) return null;
  return (
    <Card className="shadow-sm">
      <CardHeader className="border-b border-line px-4 py-2.5">
        <CardTitle className="text-sm font-semibold uppercase tracking-wide text-slate-700">Why this courier</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 p-4 text-sm">
        {ids.map((id, i) => <One key={id} shipmentId={id} label={ids.length > 1 ? `Parcel ${shipments[i].shipment_number ?? i + 1}` : undefined} />)}
      </CardContent>
    </Card>
  );
};

export default CourierChoiceCard;
