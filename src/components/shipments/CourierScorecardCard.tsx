import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import { Btn, Chip, EmptyState, Field, SectionCard, SelectInput, TextInput } from '@/components/erp';
import { ErrorNote, Loading, Notice, useLoad } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { errorText } from '../../lib/v2/erp';
import { formatDateTime } from '../../utils/date';
import {
  BAND_WORDS, LEVEL_WORDS, getAllocationRule, PAYMENT_WORDS, getScorecard, milliPct, runScorecard, tenthsDays,
  type ScorecardFilters,
} from '../../lib/v2/flow';

/**
 * HOW EACH COURIER PERFORMS (program FLOW, plan 35 section 3.3): the scorecard the Best mode reads, as a readable
 * table. A cell is one courier in one place (a PIN code area, a state or all India) for one payment method and
 * one parcel weight, over a rolling window. Filters: courier, place, payment method, weight band. A cell with
 * few parcels is marked thin: its figures swing with one parcel, and the booking then reads the wider cell.
 *
 * Reads `GET /api/v2/ship/scorecard` (`shipments.read`); "Build it now" is `POST /api/v2/ship/scorecard/run`
 * (`shipments.manage`). A courier is left out of the booking on the courier rule above, not here.
 */

const PAGE = 50;
/** Used only until the store's own `min_cell_parcels` (the courier rule) is read. */
const THIN_FALLBACK = 30;

const CourierScorecardCard: React.FC = () => {
  const { hasPerm } = useAuth();
  const canRun = hasPerm('shipments.manage');
  const [courier, setCourier] = useState('');
  const [level, setLevel] = useState('');
  const [key, setKey] = useState('');
  const [payment, setPayment] = useState('');
  const [band, setBand] = useState('');
  const [onlyTrusted, setOnlyTrusted] = useState(false);
  const [offset, setOffset] = useState(0);
  const [couriers, setCouriers] = useState<string[]>([]);
  const [THIN, setThin] = useState(THIN_FALLBACK);
  const [running, setRunning] = useState(false);
  const [runNote, setRunNote] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);

  const filters: ScorecardFilters = { courier, level, key: level && level !== 'national' ? key : '', payment, weight_band: band, min_parcels: onlyTrusted ? THIN : undefined, limit: PAGE, offset };
  const card = useLoad(() => getScorecard(filters), [courier, level, key, payment, band, onlyTrusted, offset]);
  useEffect(() => { setOffset(0); }, [courier, level, key, payment, band, onlyTrusted]);

  useEffect(() => { getAllocationRule().then((r) => { if (r.min_cell_parcels) setThin(r.min_cell_parcels); }).catch(() => undefined); }, []);
  // The courier choices are read once, unfiltered, so narrowing the table never empties the list.
  useEffect(() => {
    getScorecard({ limit: 500 }).then((r) => setCouriers([...new Set(r.rows.map((c) => c.courier_code ?? '').filter(Boolean))].sort())).catch(() => setCouriers([]));
  }, []);

  const rows = card.data?.rows ?? [];
  const total = card.data?.total ?? 0;
  const computed = useMemo(() => rows.map((r) => r.computed_at).filter(Boolean).sort().pop() ?? null, [rows]);

  const run = async () => {
    setRunning(true); setRunNote(null);
    try {
      const r = await runScorecard();
      setRunNote({ tone: r?.status === 'failed' ? 'bad' : 'good', text: r?.status === 'failed' ? (r.error_words ?? 'The scorecard could not be built.') : 'The scorecard is being rebuilt from your parcels. Refresh in a minute.' });
      void card.reload();
    } catch (e) { setRunNote({ tone: 'bad', text: errorText(e) }); } finally { setRunning(false); }
  };

  return (
    <SectionCard
      title={<span className="inline-flex items-center gap-2"><BarChart3 className="h-4 w-4" aria-hidden />How each courier performs</span>}
      description="Built from your own delivered and returned parcels, every night. Delivered and returned are shares of the parcels in each row."
      action={canRun ? <Btn variant="outline" size="sm" onClick={() => void run()} disabled={running}><RefreshCw className={`h-4 w-4 ${running ? 'animate-spin' : ''}`} />Build it now</Btn> : undefined}
    >
      <div className="space-y-4">
        {runNote && <Notice tone={runNote.tone}>{runNote.text}</Notice>}
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Courier">
            <SelectInput value={courier} onChange={(e) => setCourier(e.target.value)} aria-label="Courier">
              <option value="">All couriers</option>
              {couriers.map((c) => <option key={c} value={c}>{c}</option>)}
            </SelectInput>
          </Field>
          <Field label="Place">
            <SelectInput value={level} onChange={(e) => { setLevel(e.target.value); setKey(''); }} aria-label="Place">
              <option value="">Every place</option>
              <option value="national">All India</option>
              <option value="state">By state</option>
              <option value="pin_prefix">By PIN code area</option>
            </SelectInput>
          </Field>
          {(level === 'state' || level === 'pin_prefix') && (
            <Field label={level === 'state' ? 'State code, for example IN-MH' : 'First digits of the PIN code'}>
              <TextInput value={key} onChange={(e) => setKey(e.target.value.trim())} className="w-36" aria-label="Which state or PIN code area" />
            </Field>
          )}
          <Field label="Payment">
            <SelectInput value={payment} onChange={(e) => setPayment(e.target.value)} aria-label="Payment method">
              <option value="">Any payment</option>
              <option value="prepaid">{PAYMENT_WORDS.prepaid}</option>
              <option value="cod">{PAYMENT_WORDS.cod}</option>
            </SelectInput>
          </Field>
          <Field label="Parcel weight">
            <SelectInput value={band} onChange={(e) => setBand(e.target.value)} aria-label="Parcel weight">
              <option value="">Any weight</option>
              {Object.entries(BAND_WORDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </SelectInput>
          </Field>
          <label className="flex items-center gap-2 pb-2 text-sm text-gray-700">
            <input type="checkbox" checked={onlyTrusted} onChange={(e) => setOnlyTrusted(e.target.checked)} />
            Hide thin rows (under {THIN} parcels)
          </label>
        </div>

        {card.loading && !card.data ? <Loading label="Reading the courier scorecard" /> : card.error ? (
          <ErrorNote error={card.error} what="The courier scorecard" onRetry={() => void card.reload()} />
        ) : rows.length === 0 ? (
          <EmptyState icon={BarChart3} title="No rows for these filters"
            description={courier || level || payment || band || onlyTrusted ? 'Clear a filter to see more.' : 'The scorecard is empty until your couriers have delivered or returned some parcels. Press Build it now after the first deliveries.'} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[52rem] text-sm">
                <thead>
                  <tr className="border-b border-gray-200 text-left text-xs text-gray-500">
                    <th className="py-2 pr-3 font-medium">Courier</th>
                    <th className="px-2 font-medium">Place</th>
                    <th className="px-2 font-medium">Payment</th>
                    <th className="px-2 font-medium">Weight</th>
                    <th className="px-2 text-right font-medium">Parcels</th>
                    <th className="px-2 text-right font-medium">Delivered</th>
                    <th className="px-2 text-right font-medium">Returned to you</th>
                    <th className="px-2 text-right font-medium">Picked up on time</th>
                    <th className="px-2 text-right font-medium">Middle time</th>
                    <th className="pl-2 text-right font-medium">9 in 10 within</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const thin = (r.parcels ?? 0) < THIN;
                    return (
                      <tr key={`${r.courier_code}-${r.zone_level}-${r.zone_key}-${r.payment}-${r.weight_band}-${i}`} className="border-b border-gray-100 last:border-0">
                        <td className="py-2 pr-3 font-medium text-gray-900">{r.courier_name ?? r.courier_code}{r.service_code ? <span className="ml-1 text-xs font-normal text-gray-500">{r.service_code}</span> : null}</td>
                        <td className="px-2 text-gray-700">{r.zone_level === 'national' ? 'All India' : `${LEVEL_WORDS[r.zone_level ?? ''] ?? r.zone_level ?? ''} ${r.zone_key ?? ''}`.trim()}</td>
                        <td className="px-2 text-gray-700">{r.payment ? (PAYMENT_WORDS[r.payment] ?? r.payment) : 'Any'}</td>
                        <td className="px-2 text-gray-700">{r.weight_band ? (BAND_WORDS[r.weight_band] ?? r.weight_band) : 'Any'}</td>
                        <td className="px-2 text-right tabular-nums">{r.parcels ?? 0}{thin && <Chip tone="amber" className="ml-2">thin</Chip>}</td>
                        <td className="px-2 text-right tabular-nums">{milliPct(r.delivered_pct_milli)}</td>
                        <td className={`px-2 text-right tabular-nums ${(r.rto_pct_milli ?? 0) >= 20000 ? 'font-medium text-red-700' : ''}`}>{milliPct(r.rto_pct_milli)}</td>
                        <td className="px-2 text-right tabular-nums">{milliPct(r.pickup_on_time_pct_milli)}</td>
                        <td className="px-2 text-right tabular-nums">{tenthsDays(r.median_days_tenths)}</td>
                        <td className="pl-2 text-right tabular-nums">{tenthsDays(r.p90_days_tenths)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
              <span>Rows {offset + 1} to {offset + rows.length} of {total}.{computed ? ` Built ${formatDateTime(computed, 'at an unknown time')}.` : ''}</span>
              <span className="flex gap-2">
                <Btn variant="outline" size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Earlier rows</Btn>
                <Btn variant="outline" size="sm" disabled={offset + rows.length >= total} onClick={() => setOffset(offset + PAGE)}>More rows</Btn>
              </span>
            </div>
          </>
        )}
        <p className="text-xs text-gray-500">To stop using a courier, leave it out on the courier rule above.</p>
      </div>
    </SectionCard>
  );
};

export default CourierScorecardCard;
