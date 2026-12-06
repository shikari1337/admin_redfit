/**
 * Warehouses for country stores, the organisation's link to WMS (INTL-ADMIN-1; INTL-WMS-1 section 2). The home
 * store keeps, per country store, the one warehouse that picks and ships its orders; a country store with none set
 * is not picked at all (the server fails closed). Read with warehouse.read or inventory.read, set with
 * warehouse.manage or inventory.manage, by a person, with a reason of 10 to 300 characters. A change clears the row
 * in force with the new reason; nothing is deleted.
 *
 *   WarehousesSection     the organisation dashboard: every country store and its serving warehouse, and WMS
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
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { productUrl } from '@/lib/menu';
import { warehousesAPI } from '@/services/api';
import { formatDateTime } from '@/utils/date';
import { orgApi, SERVING_REASON, type OrgStore, type ServingWarehouse } from '@/lib/v2/org';
import { OrgFailure, ReadFailure } from './OrgParts';
import { countryName } from './orgWords';
import { orgStorePath } from './ScopeSwitcher';

const NOT_SET = 'No warehouse set: orders of this store are not picked';

function useWarehousePerms(): { canRead: boolean; canManage: boolean } {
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

const OpenWms: React.FC = () => {
  const href = wmsLink();
  if (!href) return null;
  return (
    <Btn asChild variant="outline" size="sm">
      <a href={href}><ExternalLink aria-hidden />Open WMS</a>
    </Btn>
  );
};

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

/* ── the organisation dashboard's section ────────────────────────────────── */

export const WarehousesSection: React.FC<{ stores: readonly OrgStore[]; current: OrgStore | null }> = ({ stores, current }) => {
  const { canRead, canManage } = useWarehousePerms();
  const blocked = blockedReason(current, canRead);
  const serving = useLoad(orgApi.servingWarehouses, [], !blocked);
  const countryStores = useMemo(() => stores.filter((s) => s.form === 'shopfront'), [stores]);
  const byStore = useMemo(
    () => new Map((serving.data?.items ?? []).filter((r) => r.served_store_id).map((r) => [r.served_store_id as string, r])),
    [serving.data],
  );

  return (
    <SectionCard
      title={<span className="inline-flex items-center gap-1.5">Warehouses for country stores<InfoTip text="The one warehouse of the home store that picks and ships each country store's orders. A country store with none set is not picked." /></span>}
      description="Connected to WMS: each country store's orders are picked only from its serving warehouse."
      action={<OpenWms />}
      flush
    >
      {blocked ? (
        <Notice tone="info" className="m-4">{blocked}</Notice>
      ) : serving.loading ? (
        <Loading label="Reading the serving warehouses" className="px-5" />
      ) : serving.error ? (
        <ReadFailure error={serving.error} what="Serving warehouses" onRetry={() => void serving.reload()} className="m-4" />
      ) : serving.data && !serving.data.ready ? (
        <Notice tone="warn" className="m-4">The serving warehouse table is not ready in this store yet (its database update has not run). Every country store is unpicked until it is.</Notice>
      ) : (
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
                    <Td>{row ? servingName(row) : <Chip tone="amber">{NOT_SET}</Chip>}</Td>
                    <Td muted className="max-w-xs truncate" title={row?.reason ?? undefined}>{row?.reason ?? ''}</Td>
                    <Td muted className="whitespace-nowrap">{row?.set_at ? formatDateTime(row.set_at) : ''}</Td>
                    <Td className="text-right">
                      <Link to={orgStorePath(s.store_id)} className="text-xs font-medium text-brand-700 hover:underline">
                        {canManage ? (row ? 'Change' : 'Set warehouse') : 'Open'}
                      </Link>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </table>
        </TableShell>
      )}
    </SectionCard>
  );
};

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

  const row = serving.data?.items.find((r) => r.served_store_id === store.store_id) ?? null;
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
              <dt className="text-gray-500">Warehouse</dt><dd className="font-medium text-gray-900">{servingName(row)}</dd>
              <dt className="text-gray-500">Reason</dt><dd className="text-gray-800">{row.reason ?? ''}</dd>
              <dt className="text-gray-500">Set</dt><dd className="text-gray-800">{row.set_at ? formatDateTime(row.set_at) : ''}</dd>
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
