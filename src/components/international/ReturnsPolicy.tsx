/**
 * Returns policy (INTL-ADMIN-CHK-1, design D6; INTL-ADMIN-2 part 2 adds the policy for all country stores): one row per country store, the policy in force, and the form that
 * sets it. A country store with no policy sells nothing (`commerce.returns_policy_missing`). The list route holds only
 * stores that have a policy (`GET /country-returns/policies`, country_returns.rs:116), so the stores without one come
 * from the organisation's own list. A store with no policy of its own follows the one for all country stores when it
 * is set (answer field `source`); an older answer without `source` reads as before (every item is a store's own). The write REPLACES the whole entry (country_returns.rs:866), so the form starts
 * from what is stored and a field left empty takes the server's default. Rupee amounts are the policy's own rupees.
 */
import React, { useMemo, useState } from 'react';
import { Undo2 } from 'lucide-react';
import { Btn, Chip, EmptyRow, Field, SectionCard, TableShell, TBody, Td, TextInput, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { intlApi, REASON, type CountryPolicy, type PolicyBody, type PolicyEntry } from '@/lib/v2/intlCheckout';
import { formatMoney, toMoney } from '@/lib/v2/money';
import type { OrgStore } from '@/lib/v2/org';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';

const NO_POLICY = 'No policy: this store cannot sell yet';

// Rupees by the route's own definition ("an amount in rupees", commerce api country_returns.rs:845-851, domain/country_returns.rs:358), not a store currency.
const rupees = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return 'Server default';
  const m = toMoney(String(v), 'INR');
  return m ? formatMoney(m) : String(v);
};
const plain = (v: unknown, unit = ''): string => (v === null || v === undefined || v === '' ? 'Server default' : `${v}${unit}`);

interface Form {
  window_days: string; fast_lane_hours: string; auto_approve_photo_max: string; evidenced_named_person_max: string;
  auto_approve_evidenced: boolean; returnless_per_customer_12m: string; b2b_return_min_fob: string;
}
const text = (v: unknown): string => (v === null || v === undefined ? '' : String(v));
const formOf = (e: PolicyEntry | undefined): Form => ({
  window_days: text(e?.window_days), fast_lane_hours: text(e?.fast_lane_hours),
  auto_approve_photo_max: text(e?.auto_approve_photo_max), evidenced_named_person_max: text(e?.evidenced_named_person_max),
  auto_approve_evidenced: e?.auto_approve_evidenced === true, returnless_per_customer_12m: text(e?.returnless_per_customer_12m),
  b2b_return_min_fob: text(e?.b2b_return_min_fob),
});

const WHOLE = /^\d{1,6}$/;
const RUPEES = /^\d{1,8}(\.\d{1,2})?$/;

/** The body a form makes, or the plain sentence saying which field cannot be read. */
function bodyOf(f: Form, reason: string): PolicyBody | string {
  if (!WHOLE.test(f.window_days.trim())) return 'Give the change of mind days as a whole number (0 or more).';
  const body: PolicyBody = { window_days: Number(f.window_days), reason, auto_approve_evidenced: f.auto_approve_evidenced };
  const whole = (v: string, label: string, put: (n: number) => void): string | null => {
    if (!v.trim()) return null;
    if (!WHOLE.test(v.trim())) return `${label} is a whole number.`;
    put(Number(v));
    return null;
  };
  const money = (v: string, label: string, put: (s: string) => void): string | null => {
    if (!v.trim()) return null;
    if (!RUPEES.test(v.trim())) return `${label} is an amount in rupees, such as 2500 or 2500.50.`;
    put(v.trim());
    return null;
  };
  return whole(f.fast_lane_hours, 'The fast lane hours', (n) => { body.fast_lane_hours = n; })
    ?? money(f.auto_approve_photo_max, 'The photo refund limit', (s) => { body.auto_approve_photo_max = s; })
    ?? money(f.evidenced_named_person_max, 'The evidenced refund limit', (s) => { body.evidenced_named_person_max = s; })
    ?? whole(f.returnless_per_customer_12m, 'The refunds without a return per buyer', (n) => { body.returnless_per_customer_12m = n; })
    ?? money(f.b2b_return_min_fob, 'The business return floor', (s) => { body.b2b_return_min_fob = s; })
    ?? body;
}

export const ReturnsPolicy: React.FC<{ stores: readonly OrgStore[] }> = ({ stores }) => {
  const { hasPerm } = useAuth();
  const canRead = hasPerm('settings.read');
  const canSet = hasPerm('settings.manage');
  const list = useLoad(() => intlApi.policies(), [], canRead);
  const byStore = useMemo(() => new Map((list.data?.items ?? []).filter((p) => p.store_id).map((p) => [p.store_id as string, p])), [list.data]);
  const forAll = list.data?.default ?? null;
  // What is edited: a country store, or all country stores (the id `default`).
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [form, setForm] = useState<Form>(formOf(undefined));
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');

  const open = (s: { id: string; name: string }, p: CountryPolicy | undefined | null) => {
    setForm(formOf(p?.entry));
    setFormError('');
    setFailure(null);
    setDone('');
    setEditing(s);
  };
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const save = async (reason: string) => {
    if (!editing) return;
    const body = bodyOf(form, reason);
    if (typeof body === 'string') { setFormError(body); return; }
    setFormError('');
    setBusy(true);
    setFailure(null);
    try {
      await intlApi.setPolicy(editing.id, body);
      setDone(editing.id === 'default' ? 'The returns policy for all country stores was saved.' : `The returns policy of ${editing.name} was saved.`);
      setEditing(null);
      await list.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const allStores = !canRead ? null : (
    <SectionCard
      title={<>Policy for all country stores <InfoTip text="A country store with no policy of its own follows this one. A store's own policy always wins, and a store with neither sells nothing." /></>}
      description="Set once; every country store without a policy of its own sells under it."
    >
      {list.data && !list.data.newShape ? (
        <p className="text-sm text-gray-600">One policy for all country stores arrives with the next update of the server. Each store's own policy works as before.</p>
      ) : list.loading || list.error ? null : (
        <div className="flex flex-wrap items-center gap-3">
          {forAll ? (
            <p className="text-sm text-gray-700">
              Change of mind days: {plain(forAll.entry.window_days)}. Fast lane hours: {plain(forAll.entry.fast_lane_hours)}. Photo refund limit: {rupees(forAll.entry.auto_approve_photo_max)}.
              {forAll.problem && <span className="text-red-700"> {forAll.problem}</span>}
            </p>
          ) : <p className="text-sm text-gray-700">No policy is set for all country stores yet.</p>}
          <Btn size="sm" variant="outline" disabled={!canSet} onClick={() => open({ id: 'default', name: 'all country stores' }, forAll)}>
            {forAll ? 'Change' : 'Set policy for all stores'}
          </Btn>
        </div>
      )}
    </SectionCard>
  );

  return (
    <div className="space-y-6">
    {allStores}
    <SectionCard
      title={<span className="inline-flex items-center gap-1.5"><Undo2 className="h-4 w-4 text-gray-400" aria-hidden />Returns policy</span>}
      description="The terms each country store sells under. A store without them sells nothing."
      flush
    >
      {!canRead ? (
        <p className="px-5 py-4 text-sm text-gray-600">You do not have permission to read the returns policy.</p>
      ) : list.loading ? (
        <Loading label="Reading the returns policies" className="px-5" />
      ) : list.error ? (
        <ReadFailure error={list.error} what="The returns policies" onRetry={() => void list.reload()} className="m-4" />
      ) : (
        <>
          {done && <Notice tone="good" className="m-4">{done}</Notice>}
          {!canSet && <p className="px-5 pt-3 text-xs text-gray-500">You do not have permission to change the returns policy.</p>}
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead>
                <Th>Country store</Th>
                <Th num>Change of mind days</Th>
                <Th num>Fast lane hours</Th>
                <Th num>Photo refund limit</Th>
                <Th num>Evidenced refund limit</Th>
                <Th>Evidenced refunds automatic</Th>
                <Th num>Refunds without a return, per buyer</Th>
                <Th num>Business return floor</Th>
                <Th><span className="sr-only">Action</span></Th>
              </THead>
              <TBody>
                {stores.length === 0 && <EmptyRow colSpan={9}>No country store under this store yet.</EmptyRow>}
                {stores.map((s) => {
                  const p = byStore.get(s.store_id);
                  return (
                    <Tr key={s.store_id}>
                      <Td className="font-medium text-gray-900">
                        {s.name}
                        {!p && <div><Chip tone="amber">{NO_POLICY}</Chip></div>}
                        {p?.source === 'default' && <div><Chip tone="blue">Follows the policy for all stores</Chip></div>}
                        {p?.source === 'own' && forAll && <div><Chip tone="green">Has its own policy</Chip></div>}
                        {p?.problem && <div className="text-xs text-red-700">{p.problem}</div>}
                      </Td>
                      {p ? (
                        <>
                          <Td num>{plain(p.entry.window_days)}</Td>
                          <Td num>{plain(p.entry.fast_lane_hours)}</Td>
                          <Td num>{rupees(p.entry.auto_approve_photo_max)}</Td>
                          <Td num>{rupees(p.entry.evidenced_named_person_max)}</Td>
                          <Td muted>{p.entry.auto_approve_evidenced === true ? 'Yes' : 'No'}</Td>
                          <Td num>{plain(p.entry.returnless_per_customer_12m)}</Td>
                          <Td num>{rupees(p.entry.b2b_return_min_fob)}</Td>
                        </>
                      ) : <Td colSpan={7} />}
                      <Td className="text-right"><Btn size="sm" variant="outline" disabled={!canSet} onClick={() => open({ id: s.store_id, name: s.name }, p)}>{p?.source === 'default' ? 'Set its own policy' : p ? 'Change' : 'Set policy'}</Btn></Td>
                    </Tr>
                  );
                })}
              </TBody>
            </table>
          </TableShell>
        </>
      )}
      <ReasonDialog
        open={!!editing}
        title={editing?.id === 'default' ? 'Returns policy for all country stores' : `Returns policy of ${editing?.name ?? 'the store'}`}
        confirmLabel="Save policy"
        label="Why this is set"
        min={REASON.min}
        max={REASON.max}
        busy={busy}
        onClose={() => { if (!busy) setEditing(null); }}
        onConfirm={(reason) => void save(reason)}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={<>Change of mind days <InfoTip text="The days a buyer has to return a pack only because they changed their mind. 0 allows none. Required." /></>}>
            <TextInput inputMode="numeric" value={form.window_days} onChange={set('window_days')} />
          </Field>
          <Field label={<>Fast lane hours <InfoTip text="The automatic fast lane after delivery, in hours. Empty takes the server's default." /></>}>
            <TextInput inputMode="numeric" value={form.fast_lane_hours} onChange={set('fast_lane_hours')} />
          </Field>
          <Field label={<>Photo refund limit, rupees <InfoTip text="A claim with photos up to this amount is approved automatically. It may not be above the evidenced limit. Empty takes the server's default." /></>}>
            <TextInput inputMode="decimal" value={form.auto_approve_photo_max} onChange={set('auto_approve_photo_max')} />
          </Field>
          <Field label={<>Evidenced refund limit, rupees <InfoTip text="Above the photo or evidenced limit the finance head decides. Empty takes the server's default." /></>}>
            <TextInput inputMode="decimal" value={form.evidenced_named_person_max} onChange={set('evidenced_named_person_max')} />
          </Field>
          <Field label={<>Refunds without a return, per buyer, 12 months <InfoTip text="How many refunds a buyer may have without sending the pack back. Empty takes the server's default." /></>}>
            <TextInput inputMode="numeric" value={form.returnless_per_customer_12m} onChange={set('returnless_per_customer_12m')} />
          </Field>
          <Field label={<>Business return floor, rupees <InfoTip text="The business return floor in rupees (minimum FOB value). Empty takes the server's default." /></>}>
            <TextInput inputMode="decimal" value={form.b2b_return_min_fob} onChange={set('b2b_return_min_fob')} />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-800">
          <input
            type="checkbox"
            checked={form.auto_approve_evidenced}
            onChange={(e) => setForm({ ...form, auto_approve_evidenced: e.target.checked })}
          />
          Approve evidenced refunds automatically
          <InfoTip text="Leave off until the authorised dealer bank confirms the write-off headroom." />
        </label>
        <p>The whole policy is replaced by what is shown here. Orders already sold keep the terms they were sold under.</p>
        {formError && <p className="text-amber-700">{formError}</p>}
        {failure ? <OrgFailure error={failure} /> : null}
      </ReasonDialog>
    </SectionCard>
    </div>
  );
};

export default ReturnsPolicy;
