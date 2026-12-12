/**
 * Payments (INTL-ADMIN-CHK-1, design D5; INTL-ADMIN-BASIS-1 adds the first), five sections over the payments routes of a country store's checkout
 * (inventory `A-CHK-1-routes.md`, rows 12 to 19; payments apps/payments/core/src/api/country.rs):
 *   Live payments       whether country stores take real money on the home store's own gateway (country-live)
 *   Payment methods     per country store: provider, methods, capture window; set by a person with a reason
 *   3-D Secure          what counts as 3-D Secure on each gateway account of this store; recording is a person's act
 *   Country payments    every country payment of this store's account, with the 3-D Secure result it was judged on
 *   Payments with no order   captured payments that paid no order, refunded only by a person, behind a confirm
 * The providers, methods and window limits come from `GET /store/country-stores/rules` (B-CHK-2 contract R4) as the
 * form's choices; until that read answers (or while it is not live) the form keeps typed words and shows the server's
 * own refusal, which names what it accepts.
 * Every section reads only while this tab is shown, and only what the person's permissions allow.
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Btn, Chip, EmptyRow, Field, SectionCard, SelectInput, StatusChip, TableShell, TBody, Td, TextInput, Th, THead, Tr,
} from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { useCountryPayments } from '@/hooks/useCountryPayments';
import { useStoreNames } from '@/hooks/useOrganisation';
import { intlApi, REASON, type CountryLive, type CountryDefaultPayments, type ThreeDsBasis, type UnmatchedPayment } from '@/lib/v2/intlCheckout';
import type { OrgStore } from '@/lib/v2/org';
import { formatDateTime } from '@/utils/date';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import { statusWords } from './intlWords';
import { useAmounts } from './useAmounts';

/** Who did a thing: the server names a person as `staff:<id>`, which is never shown; a person reads as "a staff member" (one helper for the live decision and the 3-D Secure table). */
const whoWords = (_who: string | null | undefined, capital = false): string => (capital ? 'A staff member' : 'a staff member');

const NEEDS = (what: string) => (
  <p className="px-5 py-4 text-sm text-gray-600">You do not have permission to {what}.</p>
);

/* ── live payments for country stores ────────────────────────────────────── */

const LiveSection: React.FC = () => {
  const { hasPerm } = useAuth();
  const allowed = hasPerm('settings.manage');
  const read = useLoad(() => intlApi.countryLive(), [], allowed);
  const [asking, setAsking] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');
  const v: CountryLive | null = read.data;
  const live = v?.operating_mode === 'live';

  const save = async (reason: string) => {
    if (asking === null) return;
    setBusy(true);
    setFailure(null);
    try {
      const out = await intlApi.setCountryLive({ on: asking, reason });
      setDone(out.on ? 'Country stores now take live payments.' : 'Country stores no longer take live payments. New payments are refused; payments already opened finish as usual.');
      setAsking(null);
      await read.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title={<>Live payments for country stores <InfoTip text="Until this is on, a home store that runs live takes no country payments at all. In test mode nothing changes. Switching it off refuses new payments at once; a payment already opened is not touched." /></>}
      description="Whether country stores take real money."
    >
      {!allowed ? NEEDS('read or change live payments') : read.loading ? (
        <Loading label="Reading the live payments decision" />
      ) : read.error ? (
        <ReadFailure error={read.error} what="The live payments decision" onRetry={() => void read.reload()} />
      ) : v && (
        <div className="space-y-3">
          {done && <Notice tone="good">{done}</Notice>}
          {v.problem && <Notice tone="warn" title="The stored decision is ignored, so live payments read as off">{v.problem}</Notice>}
          <div className="flex flex-wrap items-center gap-3">
            <Chip tone={v.on ? 'green' : 'neutral'}>{v.on ? 'On' : 'Off'}</Chip>
            <span className="text-sm text-gray-700">
              This home store runs <span className="font-medium">{live ? 'live' : 'in test mode'}</span>
              {live ? '' : ', so the decision does not matter yet'}.
            </span>
            <Btn size="sm" variant={v.on ? 'dangerOutline' : 'primary'} onClick={() => { setFailure(null); setDone(''); setAsking(!v.on); }}>
              {v.on ? 'Switch off' : 'Switch on'}
            </Btn>
          </div>
          {(v.decided_by || v.decided_at || v.reason) && (
            <p className="text-sm text-gray-700">
              Decided by {whoWords(v.decided_by)}{v.decided_at ? `, ${formatDateTime(v.decided_at)}` : ''}.
              {v.reason ? ` Reason: ${v.reason}` : ''}
            </p>
          )}
          {!v.decided_at && !v.decided_by && !v.reason && !v.problem && <p className="text-xs text-gray-600">No decision has been recorded yet.</p>}
          {(v.history ?? []).length === 0 ? (
            (v.decided_at || v.decided_by || v.reason) && <p className="text-xs text-gray-600">{v.changes > 0 ? 'The earlier decisions are kept but cannot be listed here.' : 'No earlier decision.'}</p>
          ) : (
            <div>
              <div className="text-xs font-medium text-gray-600">Earlier decisions, newest first</div>
              <ul className="space-y-0.5 text-sm text-gray-800">
                {(v.history ?? []).map((h, i) => (
                  <li key={`${h.at ?? ''}-${i}`}>
                    {h.on ? 'Switched on' : 'Switched off'}, by {whoWords(h.who)}{h.at ? `, ${formatDateTime(h.at)}` : ''}: {h.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <ReasonDialog
        open={asking !== null}
        title={asking ? 'Switch on live payments for country stores' : 'Switch off live payments for country stores'}
        confirmLabel={asking ? 'Switch on' : 'Switch off'}
        label="Why this is changed"
        min={REASON.min}
        max={REASON.max}
        danger={asking === false}
        busy={busy}
        onClose={() => { if (!busy) setAsking(null); }}
        onConfirm={(reason) => void save(reason)}
      >
        {asking ? (
          <>
            <p>Once this home store runs live, real cards will be charged, on its own gateway account.</p>
            <p>The 3-D Secure section below must hold a record for the live account, or every payment is still refused.</p>
          </>
        ) : (
          <p>New country payments are refused at once. A payment already opened is not touched: it is still checked, captured or released as usual.</p>
        )}
        {failure ? <OrgFailure error={failure} /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};

/* ── payment methods of each country store ───────────────────────────────── */

interface MethodsForm { provider: string; methods: string; hours: string }

const MethodsSection: React.FC<{ stores: readonly OrgStore[] }> = ({ stores }) => {
  const { hasPerm } = useAuth();
  const allowed = hasPerm('settings.manage');
  const answer = useLoad(() => intlApi.countryStores(), [], allowed);
  // `list` keeps the shape the rest of this section reads; the default, the switched off stores and the note exist only on a
  // server with default payment methods (an older answer holds `stores` alone and reads exactly as before).
  const list = { ...answer, data: answer.data?.stores ?? null };
  const forAll: CountryDefaultPayments | null = answer.data?.default ?? null;
  const offIds = useMemo(() => new Set((answer.data?.off ?? []).map((o) => o.store_id)), [answer.data]);
  // The answer of today's live server holds `stores` alone; one with default methods always sends `default` and `off`.
  // The controls that need the new server wait for it, with one calm line; everything that works today stays as it is.
  const newServer = !!answer.data && ('default' in answer.data || Array.isArray(answer.data.off));
  const [asking, setAsking] = useState<{ kind: 'remove' | 'follow'; id: string; name: string } | null>(null);
  // The providers, methods and window limits the server accepts (B-CHK-2 contract R4). Until it answers, or when it
  // fails (404 before the release), the form keeps its typed fields and the server's refusal says what it accepts.
  const rules = useLoad(() => intlApi.countryStoreRules(), [], allowed).data;
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [note, setNote] = useState('');
  const [form, setForm] = useState<MethodsForm>({ provider: '', methods: '', hours: '' });
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');
  const byStore = useMemo(() => new Map((list.data ?? []).map((s) => [s.store_id, s])), [list.data]);

  const open = (s: { id: string; name: string }, entry: { provider: string | null; methods: string[]; capture_window_hours: number | null } | null | undefined) => {
    setForm({
      provider: entry?.provider ?? '',
      methods: (entry?.methods ?? []).join(', '),
      hours: entry?.capture_window_hours != null ? String(entry.capture_window_hours) : '',
    });
    setFormError('');
    setFailure(null);
    setDone('');
    setNote('');
    setEditing(s);
  };

  // Switch a store (or the default) off, or make a store follow the default again; a person's reason each time.
  const act = async (reason: string) => {
    if (!asking) return;
    setBusy(true);
    setFailure(null);
    try {
      const out = asking.kind === 'remove'
        ? await intlApi.removeCountryStore(asking.id, reason)
        : await intlApi.followDefaultMethods(asking.id, reason);
      setDone(asking.kind === 'follow' ? `${asking.name} now uses the methods set for all country stores.`
        : asking.id === 'default' ? 'The methods for all country stores were removed.' : `${asking.name} was switched off: it takes no payments.`);
      setNote(out?.note ?? '');
      setAsking(null);
      await answer.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  // Names for the two dialogs that change what stores without methods of their own do.
  const followers = forAll ? stores.filter((s) => !byStore.has(s.store_id) && !offIds.has(s.store_id)) : [];
  const withoutOwn = stores.filter((s) => !byStore.has(s.store_id) && !offIds.has(s.store_id));

  const save = async (reason: string) => {
    if (!editing) return;
    const methods = form.methods.split(',').map((m) => m.trim()).filter(Boolean);
    const hours = Number(form.hours);
    const least = rules?.capture_window_min_hours ?? 1;
    const most = rules?.capture_window_max_hours;
    if (!form.provider.trim() || methods.length === 0 || !Number.isInteger(hours) || hours < least || (most !== undefined && hours > most)) {
      setFormError(most !== undefined
        ? `Give the provider, at least one method and a capture window of ${least} to ${most} whole hours.`
        : 'Give the provider, at least one method and the capture window as a whole number of hours.');
      return;
    }
    setFormError('');
    setBusy(true);
    setFailure(null);
    try {
      await intlApi.setCountryStore(editing.id, { provider: form.provider.trim(), methods, capture_window_hours: hours, reason });
      setDone(editing.id === 'default' ? 'The payment methods for all country stores were saved.' : `The payment methods of ${editing.name} were saved.`);
      setNote('');
      setEditing(null);
      await answer.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title="Payment methods"
      description="How each country store takes payment. The payment is taken on this store's own merchant account; the store's currency is its own."
      flush
    >
      {!allowed ? NEEDS('read or change payment settings') : list.loading ? (
        <Loading label="Reading the payment methods" className="px-5" />
      ) : list.error ? (
        <ReadFailure error={list.error} what="The payment methods" onRetry={() => void list.reload()} className="m-4" />
      ) : (
        <>
          {done && <Notice tone="good" className="m-4">{done}</Notice>}
          {note && <Notice tone="warn" className="m-4">{note}</Notice>}
          {!newServer && <p className="px-5 pt-3 text-xs text-gray-600">Methods for all country stores, switching a store off and following those methods arrive with the next update of the server. Each store's own methods work as before.</p>}
          {newServer && <div className="flex flex-wrap items-center gap-3 px-5 py-3">
            <span className="text-sm font-medium text-gray-900">Payment methods for all country stores <InfoTip text="Every country store with no methods of its own, and not switched off, takes payments through these. A store's own methods always win." /></span>
            <span className="text-sm text-gray-700">
              {forAll ? `${forAll.provider ?? ''} ${forAll.methods.join(', ')}${forAll.capture_window_hours != null ? `, capture window ${forAll.capture_window_hours} hours` : ''}`.trim() : 'None set yet.'}
              {forAll?.problem && <span className="text-red-700"> {forAll.problem}</span>}
            </span>
            <Btn size="sm" variant="outline" onClick={() => open({ id: 'default', name: 'all country stores' }, forAll)}>{forAll ? 'Change' : 'Set the methods for all stores'}</Btn>
            {forAll && <Btn size="sm" variant="dangerOutline" onClick={() => { setFailure(null); setAsking({ kind: 'remove', id: 'default', name: 'all country stores' }); }}>Remove</Btn>}
          </div>}
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead>
                <Th>Country store</Th><Th>Provider</Th><Th>Methods</Th>
                <Th num>Capture window <InfoTip text="Hours the gateway holds a card authorisation. A first order must be checked inside it, else the authorisation lapses and the order is cancelled." /></Th>
                <Th>State</Th><Th><span className="sr-only">Action</span></Th>
              </THead>
              <TBody>
                {stores.length === 0 && <EmptyRow colSpan={6}>No country store under this store yet.</EmptyRow>}
                {stores.map((s) => {
                  const e = byStore.get(s.store_id);
                  const off = !e && offIds.has(s.store_id);
                  const follows = !e && !off && !!forAll;
                  const shown = e ?? (follows ? forAll : undefined);
                  return (
                    <Tr key={s.store_id}>
                      <Td className="font-medium text-gray-900">{s.name}</Td>
                      <Td muted>{shown?.provider ?? ''}</Td>
                      <Td muted>{(shown?.methods ?? []).join(', ')}</Td>
                      <Td num>{shown?.capture_window_hours != null ? `${shown.capture_window_hours} hours` : ''}</Td>
                      <Td>
                        {off ? <Chip tone="neutral">Switched off: this store takes no payments</Chip>
                          : follows ? (forAll?.problem ? <Chip tone="red">{forAll.problem}</Chip> : <Chip tone="blue">Uses the methods for all stores</Chip>)
                          : !e ? <Chip tone="amber">Not set: this store takes no payments</Chip>
                          : e.problem ? <Chip tone="red">{e.problem}</Chip> : <Chip tone="green">{forAll ? 'Its own methods' : 'In use'}</Chip>}
                      </Td>
                      <Td className="space-x-1 whitespace-nowrap text-right">
                        <Btn size="sm" variant="outline" onClick={() => open({ id: s.store_id, name: s.name }, e)}>{e ? 'Change' : 'Set methods'}</Btn>
                        {newServer && !off && <Btn size="sm" variant="dangerOutline" onClick={() => { setFailure(null); setAsking({ kind: 'remove', id: s.store_id, name: s.name }); }}>Switch off</Btn>}
                        {newServer && forAll && (e || off) && <Btn size="sm" variant="outline" onClick={() => { setFailure(null); setAsking({ kind: 'follow', id: s.store_id, name: s.name }); }}>Use the set for all stores</Btn>}
                      </Td>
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
        title={editing?.id === 'default' ? 'Payment methods for all country stores' : `Payment methods of ${editing?.name ?? 'the store'}`}
        confirmLabel="Save"
        label="Why this is changed"
        min={REASON.min}
        max={REASON.max}
        busy={busy}
        onClose={() => { if (!busy) setEditing(null); }}
        onConfirm={(reason) => void save(reason)}
      >
        <div className="grid gap-3 sm:grid-cols-3">
          {rules ? (
            <>
              <Field label="Provider">
                <SelectInput value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })}>
                  <option value="">Choose a provider</option>
                  {rules.providers.map((p) => <option key={p} value={p}>{p}</option>)}
                </SelectInput>
              </Field>
              <Field label="Methods">
                <div className="flex flex-wrap gap-3 pt-1.5">
                  {rules.methods.map((m) => {
                    const on = form.methods.split(',').map((x) => x.trim()).includes(m);
                    return (
                      <label key={m} className="flex items-center gap-1.5 text-sm text-gray-800">
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={(e) => {
                            const now = form.methods.split(',').map((x) => x.trim()).filter((x) => x && x !== m);
                            setForm({ ...form, methods: (e.target.checked ? [...now, m] : now).join(', ') });
                          }}
                        />
                        {m}
                      </label>
                    );
                  })}
                </div>
              </Field>
              <Field label={<>Capture window, hours <InfoTip text={`From ${rules.capture_window_min_hours} to ${rules.capture_window_max_hours} hours.`} /></>}>
                <TextInput
                  type="number" min={rules.capture_window_min_hours} max={rules.capture_window_max_hours}
                  value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })}
                />
              </Field>
            </>
          ) : (
            <>
              <Field label="Provider"><TextInput value={form.provider} onChange={(e) => setForm({ ...form, provider: e.target.value })} /></Field>
              <Field label={<>Methods <InfoTip text="Separate several with commas. If the server does not accept a provider or method it says which it accepts." /></>}>
                <TextInput value={form.methods} onChange={(e) => setForm({ ...form, methods: e.target.value })} />
              </Field>
              <Field label="Capture window, hours"><TextInput inputMode="numeric" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} /></Field>
            </>
          )}
        </div>
        <p>The store's payments change from now on; a payment already authorised finishes as it is.</p>
        {editing?.id === 'default' && (
          withoutOwn.length > 0
            ? <p className="text-amber-700">These stores have no methods of their own and are not switched off, so they take payments through this set from now on: {withoutOwn.map((s) => s.name).join(', ')}. Switch a store off first if it must stay stopped.</p>
            : <p>No store is left without methods of its own, so no other store starts taking payments through this set.</p>
        )}
        {formError && <p className="text-amber-700">{formError}</p>}
        {failure ? <OrgFailure error={failure} /> : null}
      </ReasonDialog>
      <ReasonDialog
        open={!!asking}
        title={asking?.kind === 'follow' ? `${asking.name} uses the methods for all stores` : asking?.id === 'default' ? 'Remove the methods for all country stores' : `Switch off ${asking?.name ?? 'the store'}`}
        confirmLabel={asking?.kind === 'follow' ? 'Use the set for all stores' : asking?.id === 'default' ? 'Remove' : 'Switch off'}
        label="Why this is changed"
        min={REASON.min}
        max={REASON.max}
        danger={asking?.kind === 'remove'}
        busy={busy}
        onClose={() => { if (!busy) setAsking(null); }}
        onConfirm={(reason) => void act(reason)}
      >
        {asking?.kind === 'follow' ? (
          <p>The store's own entry is deleted and it takes payments through the methods set for all country stores. If none are set, the server says so and nothing changes.</p>
        ) : asking?.id === 'default' ? (
          <>
            <p>Every country store that has no methods of its own then takes no payments.</p>
            {followers.length > 0 ? <p className="text-amber-700">These stores follow the set today and stop: {followers.map((s) => s.name).join(', ')}.</p> : <p>No store follows the set today.</p>}
          </>
        ) : (
          <p>The store takes no payments from now on, and stays stopped even if methods for all stores are set later. A payment already authorised finishes as it is.</p>
        )}
        {failure ? <OrgFailure error={failure} /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};

/* ── what counts as 3-D Secure ───────────────────────────────────────────── */

const BasisSection: React.FC = () => {
  const { hasPerm } = useAuth();
  const allowed = hasPerm('settings.manage');
  const list = useLoad(async () => (await intlApi.threeDsBases()).accounts, [], allowed);
  const [editing, setEditing] = useState<ThreeDsBasis | null>(null);
  const [basis, setBasis] = useState('per_payment');
  const [decision, setDecision] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');

  const open = (a: ThreeDsBasis) => {
    setBasis(a.recorded ?? a.basis);
    setDecision(a.decision ?? '');
    setFailure(null);
    setDone('');
    setEditing(a);
  };

  const save = async (reason: string) => {
    if (!editing) return;
    setBusy(true);
    setFailure(null);
    try {
      await intlApi.recordThreeDsBasis(editing.provider, editing.mode, {
        basis, reason, ...(decision.trim() ? { decision: decision.trim() } : {}),
      });
      setDone(`What counts as 3-D Secure on the ${editing.provider} ${editing.mode} account was recorded.`);
      setEditing(null);
      await list.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title={<>3-D Secure <InfoTip text="Every country payment must be proved 3-D Secure. Per payment means the gateway proves it on each payment. Account rules means the account itself always enforces it; that is recorded only for the store's own account, with the owner's decision it rests on." /></>}
      description="What counts as 3-D Secure on each gateway account of this store."
      flush
    >
      {!allowed ? NEEDS('read or change what counts as 3-D Secure') : list.loading ? (
        <Loading label="Reading the 3-D Secure basis" className="px-5" />
      ) : list.error ? (
        <ReadFailure error={list.error} what="The 3-D Secure basis" onRetry={() => void list.reload()} className="m-4" />
      ) : (
        <>
          {done && <Notice tone="good" className="m-4">{done}</Notice>}
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead>
                <Th>Gateway</Th><Th>Mode</Th><Th>Applies now</Th><Th>Recorded</Th><Th>Decision</Th><Th>Recorded by</Th><Th>Problem</Th>
                <Th><span className="sr-only">Action</span></Th>
              </THead>
              <TBody>
                {(list.data ?? []).length === 0 && <EmptyRow colSpan={8}>No gateway account of this store is listed yet.</EmptyRow>}
                {(list.data ?? []).map((a) => (
                  <Tr key={`${a.provider}/${a.mode}`}>
                    <Td className="font-medium text-gray-900">{a.provider}</Td>
                    <Td muted>{a.mode}</Td>
                    <Td>{statusWords(a.basis)}</Td>
                    <Td muted>{a.recorded ? statusWords(a.recorded) : 'Nothing recorded'}</Td>
                    <Td muted className="max-w-xs truncate" title={a.decision ?? undefined}>{a.decision ?? ''}</Td>
                    <Td muted>{a.recorded_by ? `${whoWords(a.recorded_by, true)}${a.recorded_at ? `, ${formatDateTime(a.recorded_at)}` : ''}` : ''}</Td>
                    <Td className="max-w-xs text-amber-700">{a.problem ?? ''}</Td>
                    <Td className="text-right"><Btn size="sm" variant="outline" onClick={() => open(a)}>Record</Btn></Td>
                  </Tr>
                ))}
              </TBody>
            </table>
          </TableShell>
        </>
      )}
      <ReasonDialog
        open={!!editing}
        title={`Record the 3-D Secure basis of ${editing?.provider ?? ''} ${editing?.mode ?? ''}`}
        confirmLabel="Record"
        label="Why this is recorded"
        min={REASON.min}
        max={REASON.max}
        busy={busy}
        onClose={() => { if (!busy) setEditing(null); }}
        onConfirm={(reason) => void save(reason)}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Basis">
            <SelectInput value={basis} onChange={(e) => setBasis(e.target.value)}>
              <option value="per_payment">Per payment</option>
              <option value="account_rules">Account rules</option>
            </SelectInput>
          </Field>
          <Field label={<>Owner's decision <InfoTip text="Required for account rules: name the owner's decision it rests on, with its date." /></>}>
            <TextInput value={decision} onChange={(e) => setDecision(e.target.value)} />
          </Field>
        </div>
        <p>This changes how every later country payment of this account is judged. The record it replaces is kept.</p>
        {failure ? <OrgFailure error={failure} /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};

/* ── every country payment ───────────────────────────────────────────────── */

const PaymentsListSection: React.FC<{ stores: readonly OrgStore[] }> = ({ stores }) => {
  const fmt = useAmounts();
  const { hasPerm } = useAuth();
  const allowed = hasPerm('orders.read');
  const nameOf = useStoreNames(stores);
  const [status, setStatus] = useState('');
  const pay = useCountryPayments(status || undefined, allowed);
  // The statuses seen so far offer the filter, so no list of them is typed here.
  const [seen, setSeen] = useState<string[]>([]);
  useEffect(() => {
    setSeen((old) => Array.from(new Set([...old, ...pay.rows.map((r) => r.status), ...(status ? [status] : [])])).sort());
  }, [pay.rows, status]);

  return (
    <SectionCard
      title="Country payments"
      description="Every country payment this store's account took, newest first, with the 3-D Secure result it was judged on."
      action={allowed ? (
        <Field label="Status">
          <SelectInput value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {seen.map((s) => <option key={s} value={s}>{statusWords(s)}</option>)}
          </SelectInput>
        </Field>
      ) : undefined}
      flush
    >
      {!allowed ? NEEDS('read country payments') : pay.error ? (
        <ReadFailure error={pay.error} what="Country payments" onRetry={pay.reload} className="m-4" />
      ) : pay.loading && pay.rows.length === 0 ? (
        <Loading label="Reading the country payments" className="px-5" />
      ) : (
        <>
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead>
                <Th>Order</Th><Th>Country store</Th><Th>Status</Th><Th num>Amount</Th><Th num>Captured</Th><Th num>Refunded</Th>
                <Th>Method</Th><Th>3-D Secure</Th><Th>Opened</Th>
              </THead>
              <TBody>
                {pay.rows.length === 0 && <EmptyRow colSpan={9}>No country payment yet. Each one appears here when a buyer pays in a country store.</EmptyRow>}
                {pay.rows.map((p) => (
                  <Tr key={p.intent_id}>
                    <Td className="font-medium text-gray-900">{p.order_number ?? 'No order'}</Td>
                    <Td muted>{p.country_store_id ? nameOf(p.country_store_id) : ''}</Td>
                    <Td><StatusChip status={p.status} />{p.cancel_reason && <div className="text-xs text-gray-500">{statusWords(p.cancel_reason)}</div>}</Td>
                    <Td num>{fmt.text(p.amount_minor, p.currency)}</Td>
                    <Td num>{fmt.text(p.captured_minor, p.currency)}</Td>
                    <Td num>{fmt.text(p.refunded_minor, p.currency)}</Td>
                    <Td muted>{p.method ?? ''}</Td>
                    <Td muted>
                      {p.three_ds ? statusWords(p.three_ds) : 'Not recorded'}
                      {p.three_ds_basis && <div className="text-xs">Judged on: {statusWords(p.three_ds_basis)}</div>}
                      {p.three_ds_basis_problem && <div className="text-xs text-amber-700">{p.three_ds_basis_problem}</div>}
                    </Td>
                    <Td muted className="whitespace-nowrap">{formatDateTime(p.created_at, 'Not given')}</Td>
                  </Tr>
                ))}
              </TBody>
            </table>
          </TableShell>
          {pay.hasMore && (
            <div className="p-4"><Btn variant="outline" size="sm" onClick={pay.more} disabled={pay.loading}>{pay.loading ? 'Reading' : 'Show older payments'}</Btn></div>
          )}
        </>
      )}
    </SectionCard>
  );
};

/* ── captured payments that paid no order ────────────────────────────────── */

const UnmatchedSection: React.FC<{ stores: readonly OrgStore[] }> = ({ stores }) => {
  const fmt = useAmounts();
  const { hasPerm } = useAuth();
  const allowed = hasPerm('orders.read');
  const canRefund = hasPerm('orders.approve');
  const nameOf = useStoreNames(stores);
  const list = useLoad(async () => (await intlApi.unmatched()).payments, [], allowed);
  const [asking, setAsking] = useState<UnmatchedPayment | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');

  const refund = async (reason: string) => {
    if (!asking) return;
    setBusy(true);
    setFailure(null);
    try {
      const r = await intlApi.refundUnmatched(asking.intent_id, reason);
      setDone(`${fmt.text(r.amount_minor, r.currency)} was refunded (reference ${r.refund_ref}, ${statusWords(r.status).toLowerCase()}).`);
      setAsking(null);
      await list.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title="Payments with no order"
      description="Money the gateway captured that paid no order. Nothing refunds it by itself: a person does."
      flush
    >
      {!allowed ? NEEDS('read these payments') : list.loading ? (
        <Loading label="Reading the payments with no order" className="px-5" />
      ) : list.error ? (
        <ReadFailure error={list.error} what="Payments with no order" onRetry={() => void list.reload()} className="m-4" />
      ) : (
        <>
          {done && <Notice tone="good" className="m-4">{done}</Notice>}
          {!canRefund && <p className="px-5 pt-3 text-xs text-gray-500">You do not have permission to refund payments.</p>}
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead>
                <Th>Country store</Th><Th>Captured</Th><Th num>Captured amount</Th><Th num>Refunded</Th><Th num>Left to refund</Th>
                <Th num>In the books</Th><Th>Method</Th><Th><span className="sr-only">Action</span></Th>
              </THead>
              <TBody>
                {(list.data ?? []).length === 0 && <EmptyRow colSpan={8}>None. A payment appears here if a buyer's card was charged and no order followed.</EmptyRow>}
                {(list.data ?? []).map((p) => (
                  <Tr key={p.intent_id}>
                    <Td muted>{p.country_store_id ? nameOf(p.country_store_id) : 'Not given'}</Td>
                    <Td muted className="whitespace-nowrap">{formatDateTime(p.captured_at, 'Not given')}</Td>
                    <Td num>{fmt.text(p.captured_minor, p.currency)}</Td>
                    <Td num>{fmt.text(p.refunded_minor, p.currency)}</Td>
                    <Td num className="font-medium">{fmt.text(p.refundable_minor, p.currency)}</Td>
                    <Td num muted>{p.books_currency ? fmt.text(p.books_minor, p.books_currency) : ''}</Td>
                    <Td muted>{p.method ?? ''}</Td>
                    <Td className="text-right">
                      <Btn size="sm" variant="dangerOutline" disabled={!canRefund || p.refundable_minor <= 0} onClick={() => { setFailure(null); setDone(''); setAsking(p); }}>Refund</Btn>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </table>
          </TableShell>
        </>
      )}
      <ReasonDialog
        open={!!asking}
        title="Refund this payment"
        confirmLabel="Refund"
        label="Why this payment is refunded"
        min={REASON.min}
        max={REASON.max}
        danger
        busy={busy}
        onClose={() => { if (!busy) setAsking(null); }}
        onConfirm={(reason) => void refund(reason)}
      >
        <p>{asking ? `${fmt.text(asking.refundable_minor, asking.currency)}, all that is left of this payment, goes back to the buyer's card in its own currency, on the account that took it. This cannot be undone.` : ''}</p>
        {failure ? <OrgFailure error={failure} /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};

export const Payments: React.FC<{ stores: readonly OrgStore[] }> = ({ stores }) => (
  <div className="space-y-6">
    <LiveSection />
    <MethodsSection stores={stores} />
    <BasisSection />
    <PaymentsListSection stores={stores} />
    <UnmatchedSection stores={stores} />
  </div>
);

export default Payments;
