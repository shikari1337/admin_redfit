/**
 * Where a store's prices come from (INTL-ADMIN-4, part 7): `GET /pricing/store-prices/sources` (sources.rs `list`, view
 * `StorePriceSourcesView`) and `PUT` of the WHOLE record (sources.rs `set`, `SourcesBody`: `default` {currency: source store
 * id}, `stores` {store id: "own" | source store id}, `reason`).
 *
 * The record sent is the record AS STORED (`stored`, INTL-PRICE-3 round 3) plus exactly what the person changed, and nothing
 * else: no entry is ever written that the person did not choose. A currency's first default therefore makes every store of that
 * currency with no entry of its own follow it, and the confirm names each of them. A store with a stored "own" stays on its own
 * prices. When the server does not send `stored` the section is read only (the record cannot be rebuilt without guessing).
 * Entries the rows cannot show (a store no longer in the organisation, a store without a currency, a currency no store sells in)
 * are listed with a Remove that sends the stored record minus that one entry. A record that cannot be read closes every country
 * store; saving then writes a whole new record, and the confirm lists every store with where its prices will come from.
 */
import React, { useMemo, useState } from 'react';
import { Btn, EmptyRow, Field, SectionCard, SelectInput, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { ReadFailure } from '@/components/organisation/OrgParts';
import { useAuth } from '@/contexts/AuthContext';
import { intlApi, SOURCES_REASON_MAX, type PriceSourceStore } from '@/lib/v2/intlCheckout';
import { isNotServed } from '@/lib/v2/erp';
import { formatDateTime } from '@/utils/date';
import { SOURCE_FAULT_TODO, SOURCE_STATE_WORDS, sourceFaultWords } from '../intlWords';
import { fieldRefusals } from '@/lib/v2/productFacts';
import { NextRelease, PriceWriteFailure, PricesNotSetUp, pricesNotSetUp, staleSave } from './parts';

const OWN = 'own';

/** What a store takes its prices from: the word `own` or a source store's id. */
type Source = string;
type Record_ = { default: Record<string, string>; stores: Record<string, string> };

/** The person's changes, and nothing more. `null` removes a stored entry. */
interface Ops { stores: Record<string, string | null>; defaults: Record<string, string | null> }
const NO_OPS: Ops = { stores: {}, defaults: {} };

const cleanOps = (o: Ops): boolean => Object.keys(o.stores).length === 0 && Object.keys(o.defaults).length === 0;

/** The source in force now, from the server's answer. */
const currentOf = (s: PriceSourceStore): Source => (s.state === 'own' || !s.source_store_id ? OWN : s.source_store_id);

/** The record to send: as stored (an unreadable record starts empty) with the person's changes only. */
function recordFrom(stored: Record_, unreadable: boolean, ops: Ops): Record_ {
  const out: Record_ = unreadable ? { default: {}, stores: {} } : { default: { ...stored.default }, stores: { ...stored.stores } };
  Object.entries(ops.defaults).forEach(([cur, id]) => { if (id === null) delete out.default[cur]; else out.default[cur] = id; });
  Object.entries(ops.stores).forEach(([sid, v]) => { if (v === null) delete out.stores[sid]; else out.stores[sid] = v; });
  return out;
}

/** Where each store's prices come from once the record is applied (the server's own order: entry, then currency default, then own). */
function effectiveOf(stores: readonly PriceSourceStore[], rec: Record_): Record<string, Source> {
  const out: Record<string, Source> = {};
  stores.forEach((s) => {
    const cur = (s.currency ?? '').toUpperCase();
    const entry = rec.stores[s.store_id];
    const dflt = cur ? rec.default[cur] : undefined;
    // An entry naming the store itself means its own prices, as the server reads it.
    out[s.store_id] = entry === OWN || entry === s.store_id ? OWN : entry ? entry : dflt && dflt !== s.store_id ? dflt : OWN;
  });
  return out;
}

export const Sources: React.FC<{ onWritten: () => void }> = ({ onWritten }) => {
  const { hasPerm } = useAuth();
  const canRead = hasPerm('products.read');
  const canWrite = hasPerm('products.manage');
  const read = useLoad(() => intlApi.priceSources(), [], canRead);
  const data = read.data;
  const [ops, setOps] = useState<Ops>(NO_OPS);
  // What is being confirmed: the person's changes, or the removal of one stored entry.
  const [asking, setAsking] = useState<null | { ops: Ops; what: string; entry?: string }>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');

  const rawStored = data?.stored ?? null;
  const stored: Record_ | null = rawStored ? { default: rawStored.default ?? {}, stores: rawStored.stores ?? {} } : null;
  const unreadable = !!data && (!!data.problem || data.stores.some((s) => s.fault === 'record_malformed'));
  const editable = canWrite && !!stored;
  const nameOf = (id: string): string => data?.stores.find((s) => s.store_id === id)?.code ?? 'a store that is not in this organisation';

  /** The record, who changes, and whether the result is a chain, for a set of changes. */
  const plan = (o: Ops) => {
    if (!data || !stored) return null;
    const body = recordFrom(stored, unreadable, o);
    const after = effectiveOf(data.stores, body);
    const changed = data.stores.flatMap((s) => (unreadable || after[s.store_id] !== currentOf(s) ? [{ s, from: unreadable ? null : currentOf(s), to: after[s.store_id] }] : []));
    const chain = data.stores.some((s) => after[s.store_id] !== OWN && after[after[s.store_id]] !== undefined && after[after[s.store_id]] !== OWN);
    return { body, after, changed, chain };
  };
  const mine = useMemo(() => plan(ops), [data, ops]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = !cleanOps(ops) || unreadable;

  // Stored entries the rows cannot show.
  const storeCurrencies = new Set((data?.stores ?? []).map((s) => (s.currency ?? '').toUpperCase()).filter(Boolean));
  const orphans = useMemo(() => {
    if (!stored || !data || unreadable) return [] as Array<{ key: string; text: string; ops: Ops }>;
    const list: Array<{ key: string; text: string; ops: Ops }> = [];
    Object.entries(stored.stores).forEach(([sid, v]) => {
      const row = data.stores.find((s) => s.store_id === sid);
      if (!row) list.push({ key: `s-${sid}`, text: `A saved entry for a store that is no longer in this organisation (${v === OWN ? 'its own prices' : `the same as ${nameOf(v)}`}).`, ops: { ...NO_OPS, stores: { [sid]: null } } });
      else if (!row.currency) list.push({ key: `s-${sid}`, text: `${row.code} names no selling currency but has a saved entry (${v === OWN ? 'its own prices' : `the same as ${nameOf(v)}`}).`, ops: { ...NO_OPS, stores: { [sid]: null } } });
    });
    Object.entries(stored.default).forEach(([cur, id]) => {
      const src = data.stores.find((s) => s.store_id === id);
      if (!storeCurrencies.has(cur.toUpperCase())) list.push({ key: `d-${cur}`, text: `A saved choice for ${cur}, a currency no country store sells in (${nameOf(id)}).`, ops: { ...NO_OPS, defaults: { [cur]: null } } });
      else if (!src || (src.currency ?? '').toUpperCase() !== cur.toUpperCase()) list.push({ key: `d-${cur}`, text: `The saved choice for ${cur} names ${src ? `${src.code}, which sells in another currency` : 'a store that is not in this organisation'}.`, ops: { ...NO_OPS, defaults: { [cur]: null } } });
    });
    return list;
  }, [data, stored]); // eslint-disable-line react-hooks/exhaustive-deps
  const currencies = useMemo(() => Array.from(storeCurrencies).sort(), [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (reason: string) => {
    if (!asking || !data || !stored || busy) return;
    const p = plan(asking.ops);
    if (!p) return;
    setBusy(true);
    setFailure(null);
    try {
      await intlApi.setPriceSources({ default: p.body.default, stores: p.body.stores, ...(reason ? { reason } : {}), ...(typeof data.version === 'number' ? { based_on: data.version } : {}) });
      setAsking(null);
      setOps(NO_OPS);
      setDone('The price sources were saved. They are read again below.');
      await read.reload();
      onWritten();
    } catch (e) {
      // A stale save is shown outside the confirm, with its own Read again button.
      if (staleSave(e)) setAsking(null);
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const readAgain = async () => {
    setFailure(null);
    setOps(NO_OPS);
    setDone('');
    await read.reload();
  };

  const askPlan = asking ? plan(asking.ops) : null;
  const optionsFor = (s: PriceSourceStore): PriceSourceStore[] =>
    (data?.stores ?? []).filter((o) => o.store_id !== s.store_id && !!o.currency && o.currency.toUpperCase() === (s.currency ?? '').toUpperCase()
      && !(mine && mine.body.stores[o.store_id] && mine.body.stores[o.store_id] !== OWN));
  const wordsFor = (id: Source): string => (id === OWN ? 'its own prices' : `the same as ${nameOf(id)}`);

  return (
    <SectionCard
      title={<>Where a store's prices come from <InfoTip text="A country store can sell at the prices of another store of the same currency instead of its own. A store that takes its prices from another one sells at that store's prices, rounded as that store rounds them. Orders already placed keep the price they were placed at." /></>}
      description="Every country store, its currency and where its prices come from."
    >
      {!canRead ? (
        <p className="text-sm text-gray-600">You do not have permission to read the price sources.</p>
      ) : read.loading && !data ? (
        <Loading label="Reading the price sources" />
      ) : read.error ? (
        isNotServed(read.error) ? <NextRelease what="The price sources" />
          : pricesNotSetUp(read.error) ? <PricesNotSetUp />
          : <ReadFailure error={read.error} what="The price sources" onRetry={() => void read.reload()} />
      ) : data ? (
        <div className="space-y-4">
          {unreadable && (
            <Notice tone="bad" title="No country store sells until the price sources are saved again">
              <p>The saved choice of where prices come from cannot be read{data.problem ? ` (${data.problem})` : ''}. Every country store is closed until it is saved again. Choose below where each store's prices come from if you want something other than its own prices, then save.</p>
            </Notice>
          )}
          {canWrite && !stored && (
            <p className="text-sm text-gray-700">Where prices come from cannot be changed on this server yet. What is shown below is read only.</p>
          )}
          <TableShell>
            <table className="w-full text-sm">
              <THead><Th>Store</Th><Th>Currency</Th><Th>Now</Th>{editable && <Th>Prices come from</Th>}</THead>
              <TBody>
                {data.stores.length === 0 && <EmptyRow colSpan={editable ? 4 : 3}>The organisation has no country store.</EmptyRow>}
                {data.stores.map((s) => {
                  const cur = (s.currency ?? '').toUpperCase();
                  const entry = ops.stores[s.store_id] !== undefined ? ops.stores[s.store_id] : stored?.stores[s.store_id] ?? null;
                  const resultingDefault = mine && cur ? mine.body.default[cur] : undefined;
                  const storedOwn = stored?.stores[s.store_id] === OWN;
                  return (
                    <Tr key={s.store_id}>
                      <Td className="font-medium text-gray-900">{s.name ?? s.code} <span className="text-xs text-gray-500">{s.code}</span></Td>
                      <Td muted>{s.currency ?? 'Not named'}</Td>
                      <Td muted>
                        {SOURCE_STATE_WORDS[s.state] ?? s.state}{s.source_code && s.state !== 'own' ? `: ${s.source_code}` : ''}
                        {storedOwn && <div className="text-xs text-gray-500">Set to its own prices.</div>}
                        {s.fault && <div className="text-xs text-red-700">{sourceFaultWords(s.fault)} {SOURCE_FAULT_TODO}</div>}
                      </Td>
                      {editable && (
                        <Td>
                          <SelectInput
                            value={entry ?? ''} disabled={busy} aria-label={`Prices of ${s.code} come from`}
                            onChange={(e) => { setDone(''); setOps((o) => ({ ...o, stores: { ...o.stores, [s.store_id]: e.target.value === '' ? null : e.target.value } })); }}
                          >
                            <option value="">{resultingDefault && resultingDefault !== s.store_id ? `Follows the choice for ${cur}` : 'No choice saved: its own prices'}</option>
                            <option value={OWN}>Set to its own prices</option>
                            {optionsFor(s).map((o) => <option key={o.store_id} value={o.store_id}>The same as {o.code}</option>)}
                            {entry && entry !== OWN && !optionsFor(s).some((o) => o.store_id === entry) && <option value={entry}>The same as {nameOf(entry)}</option>}
                          </SelectInput>
                        </Td>
                      )}
                    </Tr>
                  );
                })}
              </TBody>
            </table>
          </TableShell>
          {editable && currencies.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-gray-600">By currency</p>
              <div className="flex flex-wrap items-end gap-3">
                {currencies.map((cur) => {
                  const same = data.stores.filter((s) => (s.currency ?? '').toUpperCase() === cur);
                  const value = ops.defaults[cur] !== undefined ? ops.defaults[cur] ?? '' : stored?.default[cur] ?? '';
                  return (
                    <Field key={cur} label={`Stores in ${cur} take their prices from`}>
                      <SelectInput value={value} disabled={busy} onChange={(e) => { setDone(''); setOps((o) => ({ ...o, defaults: { ...o.defaults, [cur]: e.target.value === '' ? null : e.target.value } })); }}>
                        <option value="">No store</option>
                        {same.filter((s) => !(mine?.body.stores[s.store_id] && mine.body.stores[s.store_id] !== OWN)).map((s) => <option key={s.store_id} value={s.store_id}>{s.name ?? s.code}, {s.code}</option>)}
                      </SelectInput>
                    </Field>
                  );
                })}
              </div>
              <p className="text-xs text-gray-600">Every store of the currency with no choice saved for itself takes its prices from the store named here. A store set to its own prices keeps them. The store named here keeps its own prices.</p>
            </div>
          )}
          {orphans.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-gray-600">Saved entries the table above cannot show</p>
              <p className="text-xs text-gray-600">While one of these stays, saving may be refused. Remove it to continue.</p>
              {orphans.map((x) => (
                <div key={x.key} className="flex flex-wrap items-center gap-3 text-sm text-gray-800">
                  <span className="max-w-2xl">{x.text}</span>
                  {editable && <Btn variant="outline" size="sm" disabled={busy || !cleanOps(ops)} onClick={() => { setFailure(null); setAsking({ ops: x.ops, what: 'Remove a saved entry', entry: x.text }); }}>Remove</Btn>}
                </div>
              ))}
              {editable && !cleanOps(ops) && <p className="text-xs text-gray-600">Save or undo your changes first to remove an entry.</p>}
            </div>
          )}
          {data.decided_at && (
            <p className="text-xs text-gray-500">Last saved {formatDateTime(data.decided_at, 'at a time not given')}{data.reason ? `, reason: ${data.reason}` : ''}. {data.changes} earlier {data.changes === 1 ? 'record is' : 'records are'} kept.</p>
          )}
          {mine?.chain && <p className="text-sm text-amber-700">A store that others take prices from cannot itself take prices from another store. Change one of them before saving.</p>}
          {done && <Notice tone="good">{done}</Notice>}
          {failure && !asking ? (
            staleSave(failure) ? (
              <Notice tone="warn">
                {fieldRefusals(failure).filter((r) => r.field === 'based_on').map((r, i) => <p key={i}>{r.message}</p>)}
                <p>Nothing was saved.</p>
                <Btn variant="outline" size="sm" disabled={read.loading} onClick={() => void readAgain()}>Read again</Btn>
              </Notice>
            ) : <PriceWriteFailure error={failure} what="Saving the price sources" />
          ) : null}
          {editable ? (
            <div className="flex items-center gap-3">
              <Btn disabled={!dirty || !!mine?.chain || busy || (!!failure && staleSave(failure))} onClick={() => { setFailure(null); setAsking({ ops, what: 'Save price sources' }); }}>Save price sources</Btn>
              {!cleanOps(ops) && <Btn variant="outline" disabled={busy} onClick={() => { setOps(NO_OPS); setDone(''); }}>Undo my changes</Btn>}
            </div>
          ) : !canWrite ? <p className="text-xs text-gray-500">You do not have permission to change where prices come from.</p> : null}
        </div>
      ) : null}
      <ReasonDialog
        open={!!asking}
        title={asking?.what ?? 'Save price sources'}
        confirmLabel={asking?.what === 'Remove a saved entry' ? 'Remove' : 'Save'}
        label="Reason"
        optional
        max={SOURCES_REASON_MAX}
        busy={busy}
        onClose={() => { if (!busy) setAsking(null); }}
        onConfirm={(reason) => void save(reason)}
      >
        {asking?.entry && <p>This removes: {asking.entry}</p>}
        {unreadable && (askPlan?.changed.length ?? 0) > 0 && <p>The saved choice cannot be read, so every country store sells nothing now. Saving writes a whole new record. After it, each store sells from:</p>}
        {unreadable && (askPlan?.changed.length ?? 0) === 0 && <p>The saved choice cannot be read. Saving writes a whole new record. There is no country store, so none changes.</p>}
        {askPlan && askPlan.changed.length > 0 ? (
          <>
            {!unreadable && <p>The prices of these stores will come from a different place from now on:</p>}
            <ul className="list-disc pl-5">
              {askPlan.changed.map(({ s, from, to }) => (
                <li key={s.store_id}>{s.code}: {from === null ? wordsFor(to) : `${wordsFor(from)} becomes ${wordsFor(to)}`}</li>
              ))}
            </ul>
          </>
        ) : unreadable ? null : <p>No store changes where its prices come from.</p>}
        <p>Orders already placed keep the prices they were placed at. A store whose source cannot price sells nothing.</p>
        {failure ? <PriceWriteFailure error={failure} what="Saving the price sources" /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};
