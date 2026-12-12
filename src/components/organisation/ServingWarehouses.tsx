/**
 * Warehouses for country stores, the organisation's link to WMS (INTL-ADMIN-1; INTL-WMS-1 section 2). The home
 * store keeps, per country store, the one warehouse that picks and ships its orders; a country store with none set
 * is not picked at all (the server fails closed). Read with warehouse.read or inventory.read, set with
 * warehouse.manage or inventory.manage, by a person, with a reason of 10 to 300 characters. A change clears the row
 * in force with the new reason; nothing is deleted.
 *
 *   ServingTable          every country store and its serving warehouse (the organisation dashboard's Warehouses
 *                         section shows it when the organisation overview, OrgWarehouses.tsx, does not answer)
 *   ServingWarehouseCard  a store dashboard: its serving warehouse, and Set warehouse for staff who may
 *
 * The rows are the home store's (this admin's store, `X-Store-Key`), so both read only when this admin's store is a
 * home store. The warehouse list for the form is the admin's own (`warehousesAPI.getAll`, the Warehouses page's read).
 */
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, Warehouse } from 'lucide-react';
import {
  Btn, Chip, EmptyRow, Field, SectionCard, SelectInput, TableShell, TBody, Td, Th, THead, Tr,
} from '@/components/erp';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { productUrl } from '@/lib/menu';
import { warehousesAPI } from '@/services/api';
import { orgApi, SERVING_REASON, type OrgStore, type ServingWarehouse } from '@/lib/v2/org';
import { OrgFailure, ReadFailure } from './OrgParts';
import { countryName, wallTimeText } from './orgWords';
import { orgStorePath } from './ScopeSwitcher';

export const NOT_SET = 'No warehouse set: orders of this store are not picked';

export function useWarehousePerms(): { canRead: boolean; canManage: boolean } {
  const { hasPerm } = useAuth();
  return {
    canRead: hasPerm('warehouse.read') || hasPerm('inventory.read'),
    canManage: hasPerm('warehouse.manage') || hasPerm('inventory.manage'),
  };
}

/** The WMS panel, by the admin's one sibling rule (`productUrl`, as the header's product tabs); null when it has none. */
function wmsLink(): string | null {
  const url = productUrl('wms');
  return /^https?:\/\//.test(url) ? url : null;
}

export const OpenWms: React.FC = () => {
  const href = wmsLink();
  if (!href) return null;
  return (
    <Btn asChild variant="outline" size="sm">
      <a href={href}><ExternalLink aria-hidden />Open WMS</a>
    </Btn>
  );
};

/** The row that serves every country store with none of its own: the server marks it; a row naming the home store itself is the same. */
const isDefaultRow = (r: ServingWarehouse, home: OrgStore | null): boolean =>
  r.is_default === true || (!!home && !!r.served_store_id && r.served_store_id === home.store_id);

const servingName = (row: ServingWarehouse): string =>
  [row.warehouse_name, row.warehouse_code ? `(${row.warehouse_code})` : ''].filter(Boolean).join(' ') || row.warehouse_id || 'Warehouse';

/** Why the section cannot list anything here, or null when it can. */
function blockedReason(current: OrgStore | null, canRead: boolean): string | null {
  if (!current || current.form !== 'operating') {
    return 'Serving warehouses are kept by the home store. Open them from the home store\'s admin.';
  }
  if (!canRead) return 'Reading serving warehouses needs the warehouse.read or inventory.read permission in this store.';
  return null;
}

/* ── the organisation dashboard's table (the overview's fallback) ─────────── */

/**
 * Every country store and its serving warehouse, from this home store's own route (`/wms/serving-warehouses`): the
 * organisation dashboard's Warehouses section shows it when the organisation overview does not answer.
 */
export const ServingTable: React.FC<{ stores: readonly OrgStore[]; current: OrgStore | null }> = ({ stores, current }) => {
  const { canRead, canManage } = useWarehousePerms();
  const blocked = blockedReason(current, canRead);
  const serving = useLoad(orgApi.servingWarehouses, [], !blocked);
  const countryStores = useMemo(() => stores.filter((s) => s.form === 'shopfront'), [stores]);
  const byStore = useMemo(
    () => new Map((serving.data?.items ?? []).filter((r) => r.served_store_id && !isDefaultRow(r, current)).map((r) => [r.served_store_id as string, r])),
    [serving.data, current],
  );
  const forAll = (serving.data?.items ?? []).find((r) => isDefaultRow(r, current)) ?? null;

  if (blocked) return <Notice tone="info" className="m-4">{blocked}</Notice>;
  if (serving.loading) return <Loading label="Reading the serving warehouses" className="px-5" />;
  if (serving.error) return <ReadFailure error={serving.error} what="Serving warehouses" onRetry={() => void serving.reload()} className="m-4" />;
  if (serving.data && !serving.data.ready) {
    return <Notice tone="warn" className="m-4">The serving warehouse table is not ready in this store yet (its database update has not run). Every country store is unpicked until it is.</Notice>;
  }
  return (
    <>
    <ServingForAll current={current} onChanged={() => void serving.reload()} />
    <TableShell className="rounded-none border-0 shadow-none">
      <table className="w-full text-sm">
        <THead>
          <Th>Country store</Th>
          <Th>Country</Th>
          <Th>Serving warehouse</Th>
          <Th>Reason</Th>
          <Th>Set</Th>
          <Th><span className="sr-only">Open</span></Th>
        </THead>
        <TBody>
          {countryStores.length === 0 && <EmptyRow colSpan={6}>No country stores in this organisation yet.</EmptyRow>}
          {countryStores.map((s) => {
            const row = byStore.get(s.store_id);
            return (
              <Tr key={s.store_id}>
                <Td><Link to={orgStorePath(s.store_id)} className="font-medium text-gray-900 hover:underline">{s.name}</Link></Td>
                <Td muted>{countryName(s.country)}</Td>
                <Td>
                  {row ? <>{servingName(row)}{forAll && <div className="text-xs text-gray-500">Its own</div>}</>
                    : forAll ? <>{servingName(forAll)}<div className="text-xs text-gray-500">The one for all stores</div></>
                    : <Chip tone="amber">{NOT_SET}</Chip>}
                </Td>
                <Td muted className="max-w-xs truncate" title={(row ?? forAll)?.reason ?? undefined}>{(row ?? forAll)?.reason ?? ''}</Td>
                <Td muted className="whitespace-nowrap">{wallTimeText((row ?? forAll)?.set_at)}</Td>
                <Td className="text-right"><SetLink storeId={s.store_id} set={!!row} canManage={canManage} /></Td>
              </Tr>
            );
          })}
        </TBody>
      </table>
    </TableShell>
    </>
  );
};

/**
 * The warehouse for all country stores (INTL-SELL-2): the row the server marks `is_default`. It serves every country store
 * that has none of its own. Read and set here, on the organisation page as it normally reads and in its fallback table alike;
 * it reads only for a home store and a person who may read, and sets only for one who may manage. An older server sends no
 * mark and no such row, and this then reads "None set yet".
 */
export const ServingForAll: React.FC<{ current: OrgStore | null; onChanged?: () => void }> = ({ current, onChanged }) => {
  const { canRead, canManage } = useWarehousePerms();
  const blocked = blockedReason(current, canRead);
  const serving = useLoad(orgApi.servingWarehouses, [], !blocked);
  const forAll = (serving.data?.items ?? []).find((r) => isDefaultRow(r, current)) ?? null;
  const facilities = useLoad(async () => readFacilities(await warehousesAPI.getAll()), [], !blocked && canManage);
  const [pick, setPick] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');
  const choices = (facilities.data ?? []).filter((f) => f.active);
  const chosen = choices.find((f) => f.id === pick) ?? null;
  // A server before INTL-SELL-2 marks no row `is_default`; with rows on the answer and none marked, the control waits for the update.
  const items = serving.data?.items ?? [];
  const olderServer = items.length > 0 && items.every((r) => r.is_default === undefined);

  const saveForAll = async (reason: string) => {
    if (!chosen) return;
    setBusy(true);
    setFailure(null);
    try {
      await orgApi.setServingWarehouse({ default: true, warehouse_id: chosen.id, reason });
      setAsking(false);
      setPick('');
      setDone(`${chosen.name} now serves every country store that has no warehouse of its own.`);
      await serving.reload();
      onChanged?.();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };


  if (blocked || serving.loading || serving.error || serving.data?.ready === false) return null;
  return (
    <>
    <div className="space-y-3 px-5 py-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium text-gray-900">Warehouse for all country stores</span>
        <span className="text-gray-700">{forAll ? servingName(forAll) : 'None set yet.'}</span>
        {forAll?.reason && <span className="text-xs text-gray-500">{forAll.reason}</span>}
      </div>
      {done && <Notice tone="good">{done}</Notice>}
      {canManage && olderServer && <p className="text-xs text-gray-600">Setting one warehouse for all country stores arrives with the next update of the server. Each store's own warehouse works as before.</p>}
      {canManage && !olderServer && (
        <div className="flex flex-wrap items-end gap-3">
          {facilities.error ? (
            <OrgFailure error={facilities.error} what="The warehouses" onRetry={() => void facilities.reload()} />
          ) : (
            <>
              <Field label={forAll ? 'Change to' : 'Warehouse for all stores'}>
                <SelectInput value={pick} onChange={(e) => { setPick(e.target.value); setDone(''); }} disabled={facilities.loading} className="min-w-[14rem]">
                  <option value="">{facilities.loading ? 'Reading warehouses' : 'Choose a warehouse'}</option>
                  {choices.map((f) => (
                    <option key={f.id} value={f.id} disabled={f.id === forAll?.warehouse_id}>{f.code ? `${f.name} (${f.code})` : f.name}</option>
                  ))}
                </SelectInput>
              </Field>
              <Btn onClick={() => { setFailure(null); setAsking(true); }} disabled={!chosen}>Set for all country stores</Btn>
            </>
          )}
        </div>
      )}
    </div>
    <ReasonDialog
      open={asking}
      title="Set the warehouse for all country stores"
      confirmLabel="Set warehouse"
      label="Why this warehouse serves the stores"
      min={SERVING_REASON.min}
      max={SERVING_REASON.max}
      busy={busy}
      onClose={() => { if (!busy) setAsking(false); }}
      onConfirm={(reason) => void saveForAll(reason)}
    >
      <p>{chosen ? `${chosen.name} will pick and ship the orders of every country store that has no warehouse of its own.` : ''}{forAll ? ` It replaces ${servingName(forAll)}; that row is kept with your reason.` : ''} A store's own warehouse always wins.</p>
      {failure ? <OrgFailure error={failure} /> : null}
    </ReasonDialog>
    </>
  );
};

/** The way to a country store's Set warehouse form (its store dashboard), worded for what this person may do. */
export const SetLink: React.FC<{ storeId: string; set: boolean; canManage: boolean }> = ({ storeId, set, canManage }) => (
  <Link to={orgStorePath(storeId)} className="text-xs font-medium text-brand-700 hover:underline">
    {canManage ? (set ? 'Change' : 'Set warehouse') : 'Open'}
  </Link>
);

/* ── a store dashboard's card ────────────────────────────────────────────── */

interface Facility { id: string; name: string; code: string; active: boolean }

/** The admin's warehouse list (`warehousesAPI.getAll`), whichever of its shapes the answer took. */
function readFacilities(v: unknown): Facility[] {
  const o = v as { data?: unknown; warehouses?: unknown } | null;
  const list: unknown = Array.isArray(v) ? v : Array.isArray(o?.data) ? o?.data : Array.isArray(o?.warehouses) ? o?.warehouses : [];
  return (list as unknown[]).flatMap((w) => {
    if (!w || typeof w !== 'object') return [];
    const r = w as Record<string, unknown>;
    const id = String(r.id ?? r._id ?? '');
    if (!id) return [];
    const active = r.is_active ?? r.isActive;
    return [{ id, name: String(r.name ?? id), code: String(r.code ?? ''), active: active !== false }];
  });
}

export const ServingWarehouseCard: React.FC<{ store: OrgStore; current: OrgStore | null }> = ({ store, current }) => {
  const { canRead, canManage } = useWarehousePerms();
  const isCountry = store.form === 'shopfront';
  const blocked = !isCountry ? 'A home store picks from its own warehouses; a serving warehouse is set only for a country store.' : blockedReason(current, canRead);
  const serving = useLoad(orgApi.servingWarehouses, [], !blocked);
  const facilities = useLoad(async () => readFacilities(await warehousesAPI.getAll()), [], !blocked && canManage);
  const [pick, setPick] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');

  const row = serving.data?.items.find((r) => r.served_store_id === store.store_id && !isDefaultRow(r, current)) ?? null;
  const forAll = serving.data?.items.find((r) => isDefaultRow(r, current)) ?? null;
  const choices = (facilities.data ?? []).filter((f) => f.active);
  const chosen = choices.find((f) => f.id === pick) ?? null;

  const save = async (reason: string) => {
    if (!chosen) return;
    setBusy(true);
    setFailure(null);
    try {
      await orgApi.setServingWarehouse({ store_id: store.store_id, warehouse_id: chosen.id, reason });
      setAsking(false);
      setPick('');
      setDone(`${chosen.name} now serves ${store.name}.`);
      await serving.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title={<span className="inline-flex items-center gap-1.5"><Warehouse className="h-4 w-4 text-gray-400" aria-hidden />Serving warehouse</span>}
      description="The home store's warehouse that picks and ships this store's orders."
      action={<OpenWms />}
    >
      {blocked ? (
        <Notice tone="info">{blocked}</Notice>
      ) : serving.loading ? (
        <Loading label="Reading the serving warehouse" />
      ) : serving.error ? (
        <ReadFailure error={serving.error} what="Serving warehouses" onRetry={() => void serving.reload()} />
      ) : (
        <div className="space-y-4">
          {serving.data && !serving.data.ready && (
            <Notice tone="warn">The serving warehouse table is not ready in this store yet (its database update has not run). This store is unpicked until it is.</Notice>
          )}
          {row ? (
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
              <dt className="text-gray-500">Warehouse</dt><dd className="font-medium text-gray-900">{servingName(row)}{forAll && <> <Chip tone="green">Its own</Chip></>}</dd>
              <dt className="text-gray-500">Reason</dt><dd className="text-gray-800">{row.reason ?? ''}</dd>
              <dt className="text-gray-500">Set</dt><dd className="text-gray-800">{wallTimeText(row.set_at)}</dd>
            </dl>
          ) : forAll ? (
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
              <dt className="text-gray-500">Warehouse</dt><dd className="font-medium text-gray-900">{servingName(forAll)} <Chip tone="blue">The one for all country stores</Chip></dd>
              <dt className="text-gray-500">Reason</dt><dd className="text-gray-800">{forAll.reason ?? ''}</dd>
              <dt className="text-gray-500">Set</dt><dd className="text-gray-800">{wallTimeText(forAll.set_at)}</dd>
            </dl>
          ) : (
            <Notice tone="warn">{NOT_SET}.</Notice>
          )}
          {done && <Notice tone="good">{done}</Notice>}
          {canManage && serving.data?.ready !== false && (
            <div className="flex flex-wrap items-end gap-3 border-t border-gray-100 pt-4">
              {facilities.error ? (
                <OrgFailure error={facilities.error} what="This store's warehouses" onRetry={() => void facilities.reload()} />
              ) : (
                <>
                  <Field label={row ? 'Change to' : 'Warehouse'}>
                    <SelectInput value={pick} onChange={(e) => { setPick(e.target.value); setDone(''); }} disabled={facilities.loading} className="min-w-[14rem]">
                      <option value="">{facilities.loading ? 'Reading warehouses' : 'Choose a warehouse'}</option>
                      {choices.map((f) => (
                        <option key={f.id} value={f.id} disabled={f.id === row?.warehouse_id}>
                          {f.code ? `${f.name} (${f.code})` : f.name}
                        </option>
                      ))}
                    </SelectInput>
                  </Field>
                  <Btn onClick={() => { setFailure(null); setAsking(true); }} disabled={!chosen}>Set warehouse</Btn>
                </>
              )}
            </div>
          )}
          {!canManage && (
            <p className="text-xs text-gray-500">Setting it needs the warehouse.manage or inventory.manage permission in this store.</p>
          )}
        </div>
      )}
      <ReasonDialog
        open={asking}
        title="Set the serving warehouse"
        confirmLabel="Set warehouse"
        label="Why this warehouse serves the store"
        min={SERVING_REASON.min}
        max={SERVING_REASON.max}
        busy={busy}
        onClose={() => { if (!busy) setAsking(false); }}
        onConfirm={(reason) => void save(reason)}
      >
        <p>{chosen ? `${chosen.name} will pick and ship every order of ${store.name}.` : ''}{row ? ` It replaces ${servingName(row)}; that row is kept with your reason.` : ''}</p>
        {failure ? <OrgFailure error={failure} /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};
