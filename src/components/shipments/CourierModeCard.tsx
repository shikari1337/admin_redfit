import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Save, Scale, X } from 'lucide-react';
import { Btn, Chip, Field, SectionCard, TextInput } from '@/components/erp';
import { ErrorNote, Loading, Notice, useLoad, whyDisabled } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { formatDay } from '../../utils/date';
import { getAllocationRule, putAllocationRule, type AllocationRule } from '../../lib/v2/flow';

/**
 * HOW THE COURIER IS CHOSEN (program FLOW, plan 35 section 3.3): the store's courier rule as a choice in words
 * (Best, Cheapest, Fastest, Fixed order), the couriers left out, the limits (COD value, share of parcels that
 * may come back) and the scoring numbers Best reads. One rule, kept on Growcord Ship and read by the courier
 * booking of the order run: `GET` and `PUT /api/v2/ship/allocation-rule` (`shipments.read`, `shipments.manage`).
 * The rule is saved whole, so every field goes back as it came.
 */

const MODES: Array<{ key: string; label: string; text: string }> = [
  { key: 'best_performance', label: 'Best', text: 'The lowest expected cost: the freight, plus what a return would cost weighted by how often each courier\'s parcels really come back to you, plus a penalty for late delivery. Reads the courier scorecard.' },
  { key: 'cheapest', label: 'Cheapest', text: 'The lowest freight price. It does not look at how often a courier\'s parcels come back.' },
  { key: 'fastest', label: 'Fastest', text: 'The courier that promises the earliest delivery.' },
  { key: 'custom_order', label: 'Fixed order', text: 'Your own list. The first courier on it that can take the parcel is used.' },
];

const rupees = (minor: number | null | undefined) => (minor === null || minor === undefined ? '' : String(minor / 100));
const toMinor = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 100));
const noneIfBlank = (v: string) => (v.trim() === '' ? null : v.trim());

const CourierModeCard: React.FC = () => {
  const { hasPerm } = useAuth();
  const canSave = hasPerm('shipments.manage');
  const rule = useLoad(getAllocationRule, []);
  const [mode, setMode] = useState('cheapest');
  const [order, setOrder] = useState<string[]>([]);
  const [left, setLeft] = useState<string[]>([]);
  const [cod, setCod] = useState('');
  const [rto, setRto] = useState('');
  const [late, setLate] = useState('');
  const [risk, setRisk] = useState('');
  const [minParcels, setMinParcels] = useState('');
  const [windowDays, setWindowDays] = useState('');
  const [halfLife, setHalfLife] = useState('');
  const [addOrder, setAddOrder] = useState('');
  const [addLeft, setAddLeft] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  const load = (r: AllocationRule) => {
    setMode(r.mode ?? 'cheapest'); setOrder(r.courier_order ?? []); setLeft(r.exclusions ?? []);
    setCod(rupees(r.cod_limit_minor)); setRto(r.max_rto_pct === null || r.max_rto_pct === undefined ? '' : String(r.max_rto_pct));
    setLate(rupees(r.late_penalty_minor_per_day)); setRisk(r.goods_at_risk_pct === null || r.goods_at_risk_pct === undefined ? '' : String(r.goods_at_risk_pct));
    setMinParcels(r.min_cell_parcels === null || r.min_cell_parcels === undefined ? '' : String(r.min_cell_parcels));
    setWindowDays(r.window_days === null || r.window_days === undefined ? '' : String(r.window_days));
    setHalfLife(r.recency_half_life_days === null || r.recency_half_life_days === undefined ? '' : String(r.recency_half_life_days));
    setDirty(false);
  };
  useEffect(() => { if (rule.data) load(rule.data); }, [rule.data]);

  const touch = () => { setDirty(true); setSaved(false); };
  const code = (v: string) => v.trim().toLowerCase();
  const blockers = useMemo(() => [
    !dirty && 'Nothing has changed.',
    mode === 'custom_order' && order.length === 0 && 'A fixed order needs at least one courier on the list.',
    rto !== '' && (!Number.isFinite(Number(rto)) || Number(rto) < 0 || Number(rto) > 100) && 'The most returns allowed is a percent from 0 to 100.',
    cod !== '' && (!Number.isFinite(Number(cod)) || Number(cod) < 0) && 'The cash on delivery limit must be an amount in rupees.',
  ], [dirty, mode, order, rto, cod]);
  const off = whyDisabled(canSave, blockers, 'Manage shipments');

  const save = async () => {
    setBusy(true); setError(null); setSaved(false);
    try {
      const next = await putAllocationRule({
        mode, courier_order: order, exclusions: left,
        cod_limit_minor: toMinor(cod), max_rto_pct: noneIfBlank(rto), late_penalty_minor_per_day: toMinor(late), goods_at_risk_pct: noneIfBlank(risk),
        min_cell_parcels: minParcels.trim() === '' ? null : Number(minParcels), window_days: windowDays.trim() === '' ? null : Number(windowDays),
        recency_half_life_days: halfLife.trim() === '' ? null : Number(halfLife),
      });
      setSaved(true); load(next); await rule.reload();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  const chips = (list: string[], set: (l: string[]) => void, label: string, move?: boolean) => (
    <ul className="flex flex-wrap gap-2" aria-label={label}>
      {list.map((c, i) => (
        <li key={c} className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white py-1 pl-2.5 pr-1 text-xs">
          {move && <span className="tabular-nums text-gray-400">{i + 1}</span>}
          <span className="font-medium text-gray-900">{c}</span>
          {move && (
            <>
              <button type="button" disabled={!canSave || i === 0} aria-label={`Move ${c} up`} className="rounded p-0.5 text-gray-500 hover:text-gray-900 disabled:opacity-30"
                onClick={() => { const l = [...list]; [l[i - 1], l[i]] = [l[i], l[i - 1]]; set(l); touch(); }}><ArrowUp className="h-3 w-3" /></button>
              <button type="button" disabled={!canSave || i === list.length - 1} aria-label={`Move ${c} down`} className="rounded p-0.5 text-gray-500 hover:text-gray-900 disabled:opacity-30"
                onClick={() => { const l = [...list]; [l[i + 1], l[i]] = [l[i], l[i + 1]]; set(l); touch(); }}><ArrowDown className="h-3 w-3" /></button>
            </>
          )}
          <button type="button" disabled={!canSave} aria-label={`Remove ${c}`} className="rounded p-0.5 text-gray-500 hover:text-red-700 disabled:opacity-30"
            onClick={() => { set(list.filter((x) => x !== c)); touch(); }}><X className="h-3 w-3" /></button>
        </li>
      ))}
    </ul>
  );

  return (
    <SectionCard
      title={<span className="inline-flex items-center gap-2"><Scale className="h-4 w-4" aria-hidden />How the courier is chosen</span>}
      description="One rule for every order. The automatic booking uses it, and so do the rates shown when you book by hand."
    >
      {rule.loading && !rule.data ? <Loading label="Reading the courier rule" /> : rule.error ? (
        <ErrorNote error={rule.error} what="The courier rule" onRetry={() => void rule.reload()} />
      ) : (
        <div className="space-y-5">
          {rule.data && rule.data.source !== 'own' && <Notice tone="info">You have not saved your own rule yet. Growcord's standard rule is in force; saving here makes this one yours.</Notice>}
          <fieldset>
            <legend className="mb-2 text-xs font-medium text-gray-600">Choose the courier by</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {MODES.map((m) => (
                <label key={m.key} className={`flex cursor-pointer gap-3 rounded-lg border p-3 text-sm ${mode === m.key ? 'border-gray-900 bg-gray-50' : 'border-gray-200 bg-white hover:bg-gray-50'} ${canSave ? '' : 'cursor-not-allowed opacity-70'}`}>
                  <input type="radio" name="courier-mode" value={m.key} checked={mode === m.key} disabled={!canSave} onChange={() => { setMode(m.key); touch(); }} className="mt-1" />
                  <span><span className="block font-semibold text-gray-900">{m.label}</span><span className="mt-0.5 block text-xs text-gray-600">{m.text}</span></span>
                </label>
              ))}
            </div>
            {mode === 'best_performance' && rule.data && !rule.data.scoring_ready && (
              <Notice tone="warn" className="mt-2">The courier scorecard has not been built yet, so Best has no history to read. Build it below.</Notice>
            )}
          </fieldset>

          {mode === 'custom_order' && (
            <div className="space-y-2">
              <div className="text-xs font-medium text-gray-600">Your order, first choice first</div>
              {order.length === 0 ? <p className="text-sm text-gray-500">No courier on the list yet. Add the courier codes, for example delhivery.</p> : chips(order, setOrder, 'Couriers in your order', true)}
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Add a courier code"><TextInput value={addOrder} disabled={!canSave} onChange={(e) => setAddOrder(e.target.value)} placeholder="delhivery" /></Field>
                <Btn variant="outline" size="sm" disabled={!canSave || !code(addOrder) || order.includes(code(addOrder))}
                  onClick={() => { setOrder((l) => [...l, code(addOrder)]); setAddOrder(''); touch(); }}><Plus className="h-4 w-4" />Add</Btn>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="text-xs font-medium text-gray-600">Couriers never used</div>
            {left.length === 0 ? <p className="text-sm text-gray-500">None. Every courier that can take the parcel is looked at.</p> : chips(left, setLeft, 'Couriers left out')}
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Leave a courier out (its code)"><TextInput value={addLeft} disabled={!canSave} onChange={(e) => setAddLeft(e.target.value)} placeholder="shiprocket" /></Field>
              <Btn variant="outline" size="sm" disabled={!canSave || !code(addLeft) || left.includes(code(addLeft))}
                onClick={() => { setLeft((l) => [...l, code(addLeft)]); setAddLeft(''); touch(); }}><Plus className="h-4 w-4" />Leave out</Btn>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="No cash on delivery above this order value, Rs (empty is no limit)">
              <TextInput type="number" min={0} inputMode="decimal" value={cod} disabled={!canSave} onChange={(e) => { setCod(e.target.value); touch(); }} />
            </Field>
            <Field label="Skip a courier if more than this percent of its parcels come back (empty is no limit)">
              <TextInput type="number" min={0} max={100} inputMode="decimal" value={rto} disabled={!canSave} onChange={(e) => { setRto(e.target.value); touch(); }} />
            </Field>
          </div>

          <details className="rounded-lg border border-gray-200 p-3">
            <summary className="cursor-pointer text-sm font-medium text-gray-800">The numbers Best reads</summary>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <Field label="Late delivery costs this much per day, Rs"><TextInput type="number" min={0} inputMode="decimal" value={late} disabled={!canSave} onChange={(e) => { setLate(e.target.value); touch(); }} /></Field>
              <Field label="Share of the goods value lost when a parcel comes back, percent"><TextInput type="number" min={0} max={100} inputMode="decimal" value={risk} disabled={!canSave} onChange={(e) => { setRisk(e.target.value); touch(); }} /></Field>
              <Field label="Fewest parcels to trust a courier's own history here"><TextInput type="number" min={1} inputMode="numeric" value={minParcels} disabled={!canSave} onChange={(e) => { setMinParcels(e.target.value); touch(); }} /></Field>
              <Field label="Look back this many days"><TextInput type="number" min={7} inputMode="numeric" value={windowDays} disabled={!canSave} onChange={(e) => { setWindowDays(e.target.value); touch(); }} /></Field>
              <Field label="A parcel counts half as much after this many days"><TextInput type="number" min={1} inputMode="numeric" value={halfLife} disabled={!canSave} onChange={(e) => { setHalfLife(e.target.value); touch(); }} /></Field>
            </div>
            <p className="mt-2 text-xs text-gray-500">Empty boxes use Growcord's standard numbers.</p>
          </details>

          <div className="flex flex-wrap items-center gap-3">
            <Btn onClick={() => void save()} disabled={!!off || busy} title={off ?? undefined}><Save className="h-4 w-4" />Save the courier rule</Btn>
            {off && (dirty || !canSave) && <span className="text-xs text-amber-700">{off}</span>}
            {saved && <span className="text-sm text-emerald-700" role="status">Saved.</span>}
            {rule.data?.updated_at && <Chip>Last saved {formatDay(rule.data.updated_at, 'before')}</Chip>}
          </div>
          {error ? <ErrorNote error={error} /> : null}
        </div>
      )}
    </SectionCard>
  );
};

export default CourierModeCard;
