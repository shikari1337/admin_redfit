/**
 * Where a store's prices come from (INTL-ADMIN-4, part 7): `GET /pricing/store-prices/sources` (sources.rs `list`, view
 * `StorePriceSourcesView`) and `PUT` of the WHOLE record (sources.rs `set`, `SourcesBody`: `default` {currency: source store
 * id}, `stores` {store id: "own" | source store id}, `reason`). The GET shows what is in force, not the stored entries, so the
 * record to send is rebuilt here from the server's last answer plus the person's changes (never from an older copy), and the
 * answer is read again after the write. An entry the server would have to keep as "own" while a currency default exists is
 * written as an explicit "own", so a store never starts following a default by accident. Only stores of the same currency are
 * offered as a source, and a source never takes its prices from another store (the server refuses a chain).
 */
import React, { useMemo, useState } from 'react';
import { Btn, EmptyRow, Field, SectionCard, SelectInput, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { ReadFailure } from '@/components/organisation/OrgParts';
import { useAuth } from '@/contexts/AuthContext';
import { intlApi, SOURCES_REASON_MAX, type PriceSources, type PriceSourceStore, type PriceSourcesBody } from '@/lib/v2/intlCheckout';
import { isNotServed } from '@/lib/v2/erp';
import { formatDateTime } from '@/utils/date';
import { SOURCE_FAULT_TODO, SOURCE_STATE_WORDS, sourceFaultWords } from '../intlWords';
import { NextRelease, PriceWriteFailure } from './parts';

const OWN = 'own';

/** What a store takes its prices from: the word `own` or a source store's id. */
type Source = string;

/** The source in force now, from the server's answer. */
const currentOf = (s: PriceSourceStore): Source => (s.state === 'own' || !s.source_store_id ? OWN : s.source_store_id);

interface Draft { stores: Record<string, Source>; defaults: Record<string, string> }

/** The default of each currency as the server holds it, then the person's changes ('' removes it). */
function defaultsAfter(data: PriceSources, d: Draft): Record<string, string> {
  const out: Record<string, string> = {};
  data.default.forEach((x) => { out[x.currency] = x.source_store_id; });
  Object.entries(d.defaults).forEach(([cur, id]) => { if (id) out[cur] = id; else delete out[cur]; });
  return out;
}

/** The record to send: the server's last answer with the person's changes. */
export function recordFrom(data: PriceSources, d: Draft): PriceSourcesBody & { effective: Record<string, Source> } {
  const def = defaultsAfter(data, d);
  const stores: Record<string, string> = {};
  const effective: Record<string, Source> = {};
  data.stores.forEach((s) => {
    const cur = (s.currency ?? '').toUpperCase();
    const dflt = def[cur];
    const chosen: Source = d.stores[s.store_id] ?? (s.state === 'follows_default' ? '' : currentOf(s));
    if (chosen === '') {
      // Follows its currency's default as before (a default that names the store itself leaves it on its own prices).
      effective[s.store_id] = dflt && dflt !== s.store_id ? dflt : OWN;
    } else if (chosen === OWN) {
      if (dflt && dflt !== s.store_id) stores[s.store_id] = OWN;
      effective[s.store_id] = OWN;
    } else {
      stores[s.store_id] = chosen;
      effective[s.store_id] = chosen;
    }
  });
  return { default: def, stores, effective };
}

export const Sources: React.FC<{ onWritten: () => void }> = ({ onWritten }) => {
  const { hasPerm } = useAuth();
  const canRead = hasPerm('products.read');
  const canWrite = hasPerm('products.manage');
  const read = useLoad(() => intlApi.priceSources(), [], canRead);
  const data = read.data;
  const [draft, setDraft] = useState<Draft>({ stores: {}, defaults: {} });
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');

  const built = useMemo(() => (data ? recordFrom(data, draft) : null), [data, draft]);
  const nameOf = (id: string): string => data?.stores.find((s) => s.store_id === id)?.code ?? 'a store not named';
  const changed = useMemo(() => {
    if (!data || !built) return [] as Array<{ s: PriceSourceStore; from: Source; to: Source }>;
    return data.stores.flatMap((s) => (built.effective[s.store_id] !== currentOf(s) ? [{ s, from: currentOf(s), to: built.effective[s.store_id] }] : []));
  }, [data, built]);
  const defaultsChanged = !!data && Object.entries(draft.defaults).some(([cur, id]) => (data.default.find((x) => x.currency === cur)?.source_store_id ?? '') !== id);
  // A store others take prices from cannot itself take prices from another store.
  const chain = !!built && data?.stores.some((s) => built.effective[s.store_id] !== OWN && built.effective[built.effective[s.store_id]] !== undefined && built.effective[built.effective[s.store_id]] !== OWN);
  // A stored record that cannot be read may be saved again as it stands: that replaces it.
  const dirty = changed.length > 0 || defaultsChanged || !!data?.problem;
  const currencies = useMemo(() => Array.from(new Set((data?.stores ?? []).map((s) => (s.currency ?? '').toUpperCase()).filter(Boolean))).sort(), [data]);

  const save = async (reason: string) => {
    if (!data || !built || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await intlApi.setPriceSources({ default: built.default, stores: built.stores, ...(reason ? { reason } : {}) });
      setAsking(false);
      setDraft({ stores: {}, defaults: {} });
      setDone('The price sources were saved. They are read again below.');
      await read.reload();
      onWritten();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const optionsFor = (s: PriceSourceStore): PriceSourceStore[] =>
    (data?.stores ?? []).filter((o) => o.store_id !== s.store_id && !!o.currency && o.currency.toUpperCase() === (s.currency ?? '').toUpperCase() && built?.effective[o.store_id] === OWN);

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
          : <ReadFailure error={read.error} what="The price sources" onRetry={() => void read.reload()} />
      ) : data ? (
        <div className="space-y-4">
          {data.problem && (
            <Notice tone="bad" title="The saved price sources cannot be read">
              <p>{data.problem}</p>
              <p>No country store sells until this is fixed. Choose where each store's prices come from below and save the price sources again; that replaces the saved record.</p>
            </Notice>
          )}
          <TableShell>
            <table className="w-full text-sm">
              <THead><Th>Store</Th><Th>Currency</Th><Th>Now</Th>{canWrite && <Th>Prices come from</Th>}</THead>
              <TBody>
                {data.stores.length === 0 && <EmptyRow colSpan={canWrite ? 4 : 3}>The organisation has no country store.</EmptyRow>}
                {data.stores.map((s) => {
                  const value = built?.effective[s.store_id] ?? OWN;
                  const keepsDefault = s.state === 'follows_default' && draft.stores[s.store_id] === undefined;
                  return (
                    <Tr key={s.store_id}>
                      <Td className="font-medium text-gray-900">{s.name ?? s.code} <span className="text-xs text-gray-500">{s.code}</span></Td>
                      <Td muted>{s.currency ?? 'Not named'}</Td>
                      <Td muted>
                        {SOURCE_STATE_WORDS[s.state] ?? s.state}{s.source_code && s.state !== 'own' ? `: ${s.source_code}` : ''}
                        {s.fault && (
                          <div className="text-xs text-red-700">{sourceFaultWords(s.fault)} {SOURCE_FAULT_TODO}</div>
                        )}
                      </Td>
                      {canWrite && (
                        <Td>
                          <SelectInput
                            value={value} disabled={busy || !s.currency} aria-label={`Prices of ${s.code} come from`}
                            onChange={(e) => { setDone(''); setDraft((d) => ({ ...d, stores: { ...d.stores, [s.store_id]: e.target.value } })); }}
                          >
                            <option value={OWN}>Its own prices</option>
                            {optionsFor(s).map((o) => <option key={o.store_id} value={o.store_id}>The same as {o.code}</option>)}
                            {value !== OWN && !optionsFor(s).some((o) => o.store_id === value) && <option value={value}>The same as {nameOf(value)}</option>}
                          </SelectInput>
                          {keepsDefault && <div className="text-xs text-gray-500">Follows its currency's choice below.</div>}
                        </Td>
                      )}
                    </Tr>
                  );
                })}
              </TBody>
            </table>
          </TableShell>
          {canWrite && currencies.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-gray-600">By currency</p>
              <div className="flex flex-wrap items-end gap-3">
                {currencies.map((cur) => {
                  const same = data.stores.filter((s) => (s.currency ?? '').toUpperCase() === cur);
                  const value = draft.defaults[cur] ?? data.default.find((x) => x.currency === cur)?.source_store_id ?? '';
                  return (
                    <Field key={cur} label={`Stores in ${cur} take their prices from`}>
                      <SelectInput value={value} disabled={busy} onChange={(e) => { setDone(''); setDraft((d) => ({ ...d, defaults: { ...d.defaults, [cur]: e.target.value } })); }}>
                        <option value="">No store: each keeps its own choice</option>
                        {same.filter((s) => built?.effective[s.store_id] === OWN || s.store_id === value).map((s) => <option key={s.store_id} value={s.store_id}>{s.name ?? s.code}, {s.code}</option>)}
                      </SelectInput>
                    </Field>
                  );
                })}
              </div>
              <p className="text-xs text-gray-600">A store that has a choice of its own above keeps it. The store named here keeps its own prices.</p>
            </div>
          )}
          {data.decided_at && (
            <p className="text-xs text-gray-500">Last saved {formatDateTime(data.decided_at, 'at a time not given')}{data.reason ? `, reason: ${data.reason}` : ''}. {data.changes} earlier {data.changes === 1 ? 'record is' : 'records are'} kept.</p>
          )}
          {chain && <p className="text-sm text-amber-700">A store that others take prices from cannot itself take prices from another store. Change one of them before saving.</p>}
          {done && <Notice tone="good">{done}</Notice>}
          {failure && !asking ? <PriceWriteFailure error={failure} what="Saving the price sources" /> : null}
          {canWrite ? (
            <div className="flex items-center gap-3">
              <Btn disabled={!dirty || !!chain || busy} onClick={() => { setFailure(null); setAsking(true); }}>Save price sources</Btn>
              {dirty && <Btn variant="outline" disabled={busy} onClick={() => { setDraft({ stores: {}, defaults: {} }); setDone(''); }}>Undo my changes</Btn>}
            </div>
          ) : <p className="text-xs text-gray-500">You do not have permission to change where prices come from.</p>}
        </div>
      ) : null}
      <ReasonDialog
        open={asking}
        title="Save price sources"
        confirmLabel="Save"
        label="Reason"
        optional
        max={SOURCES_REASON_MAX}
        busy={busy}
        onClose={() => { if (!busy) setAsking(false); }}
        onConfirm={(reason) => void save(reason)}
      >
        {changed.length > 0 ? (
          <>
            <p>The prices of these stores will come from a different place from now on:</p>
            <ul className="list-disc pl-5">
              {changed.map(({ s, from, to }) => (
                <li key={s.store_id}>{s.code}: {from === OWN ? 'its own prices' : `the same as ${nameOf(from)}`} becomes {to === OWN ? 'its own prices' : `the same as ${nameOf(to)}`}</li>
              ))}
            </ul>
          </>
        ) : <p>The choice by currency changes; no store changes where its prices come from.</p>}
        <p>Orders already placed keep the prices they were placed at. A store whose source cannot price sells nothing.</p>
        {failure ? <PriceWriteFailure error={failure} what="Saving the price sources" /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};
