/**
 * The organisation dashboard's ONE Warehouses section (INTL-ADMIN-1 second pass; owner 6 Dec 2026: "store level
 * dashbaord connected to wms (org level)"), from the organisation's warehouse overview (lane B, B3,
 * `GET /api/v2/wms/org/overview`):
 *
 *   per home store   its warehouses with code, name, active and stock in units, and where its floor works
 *   per store        its serving warehouse (a country store) and its orders on the floor now by stage, in the floor
 *                    board's own words (`stage_words`)
 *   unread           the home stores that could not be read, always shown
 *
 * When the overview does not answer (a server without lane B: the host's 404; a membership without a warehouse read;
 * a session that does not reach every store) the section shows the first pass's table instead, from this home store's
 * own serving-warehouse route, so nothing is shown twice. Setting a serving warehouse stays on each country store's
 * dashboard.
 */
import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Chip, SectionCard, TableShell, TBody, Td, Th, THead, Tr, EmptyRow } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, useLoad } from '@/pages/panels/erp/shared';
import { isNotServed } from '@/lib/v2/erp';
import { fmtNumber } from '@/lib/money';
import { orgApi, type OrgStore, type OverviewOperating, type OverviewStore, type WarehouseOverview } from '@/lib/v2/org';
import { useStoreNames } from '@/hooks/useOrganisation';
import { FormChip, NotSwitchedOn, OrgFailure, UnreadNotice } from './OrgParts';
import { wallTimeText } from './orgWords';
import { NOT_SET, OpenWms, ServingForAll, ServingTable, SetLink, useWarehousePerms } from './ServingWarehouses';
import { orgStorePath } from './ScopeSwitcher';

const nameCode = (w: { name?: string | null; code?: string | null; warehouse_id: string }): string =>
  [w.name, w.code ? `(${w.code})` : ''].filter(Boolean).join(' ') || w.warehouse_id;

const HomeStoreWarehouses: React.FC<{ op: OverviewOperating }> = ({ op }) => {
  const floor = op.warehouses.find((w) => w.warehouse_id === op.floor_warehouse_id);
  return (
    <div className="border-t border-gray-100">
      <div className="flex flex-wrap items-center gap-2 px-5 py-3 text-sm">
        <span className="font-semibold text-gray-900">{op.name}</span>
        <Chip tone={op.floor_on ? 'green' : 'neutral'}>{op.floor_on ? 'Floor by order line on' : 'Floor by order line off'}</Chip>
        {op.floor_on && <span className="text-gray-500">{floor ? `Floor works in ${nameCode(floor)}` : 'Floor warehouse not set'}</span>}
        {!op.serving_ready && <Chip tone="amber">Serving warehouse table not ready: country orders are not picked</Chip>}
      </div>
      <TableShell className="rounded-none border-0 shadow-none">
        <table className="w-full text-sm">
          <THead>
            <Th>Warehouse</Th><Th>Active</Th><Th num>SKUs</Th><Th num>On hand</Th><Th num>Reserved</Th>
            <Th num><span className="inline-flex items-center gap-1">Sellable<InfoTip text="On hand less reserved, quarantine, damaged and expired units." /></span></Th>
            <Th num>Quarantine</Th><Th num>Damaged</Th><Th num>Expired</Th>
          </THead>
          <TBody>
            {op.warehouses.length === 0 && <EmptyRow colSpan={9}>No warehouse in this store yet.</EmptyRow>}
            {op.warehouses.map((w) => (
              <Tr key={w.warehouse_id}>
                <Td className="font-medium">
                  <span className="inline-flex items-center gap-1">
                    {nameCode(w)}
                    {w.grain !== 'warehouse' && <InfoTip text="This store has one warehouse, so its stock not yet placed in one is counted here too." />}
                  </span>
                </Td>
                <Td><Chip tone={w.active ? 'green' : 'neutral'}>{w.active ? 'Active' : 'Inactive'}</Chip></Td>
                <Td num>{fmtNumber(w.sku_count)}</Td>
                <Td num>{fmtNumber(w.on_hand)}</Td>
                <Td num>{fmtNumber(w.reserved)}</Td>
                <Td num className="font-semibold">{fmtNumber(w.sellable)}</Td>
                <Td num>{fmtNumber(w.quarantine)}</Td>
                <Td num>{fmtNumber(w.damaged)}</Td>
                <Td num>{fmtNumber(w.expired)}</Td>
              </Tr>
            ))}
          </TBody>
        </table>
      </TableShell>
    </div>
  );
};

/** A store's serving warehouse as the overview reads it: set, not set, not applicable, or its home store unread. */
function servingCell(s: OverviewStore, readHomes: ReadonlySet<string>): React.ReactNode {
  if (s.form !== 'shopfront') return <span className="text-gray-500">Picks from its own warehouses</span>;
  if (!s.operating_store_id || !readHomes.has(s.operating_store_id)) return <span className="text-gray-400">Not read</span>;
  if (!s.serving_warehouse) return <Chip tone="amber">{NOT_SET}</Chip>;
  return <>{nameCode(s.serving_warehouse)}{s.serving_warehouse.is_default === true && <div className="text-xs text-gray-500">The one for all stores</div>}</>;
}

const StoresFloor: React.FC<{ data: WarehouseOverview; canManage: boolean }> = ({ data, canManage }) => {
  const readHomes = useMemo(() => new Set(data.operating.map((o) => o.store_id)), [data.operating]);
  const cols = 5 + data.stage_words.length;
  return (
    <TableShell className="rounded-none border-0 border-t border-gray-100 shadow-none">
      <table className="w-full text-sm">
        <THead>
          <Th>Store</Th><Th>Form</Th><Th>Serving warehouse</Th><Th>Since</Th>
          {data.stage_words.map((w) => <Th key={w.stage} num>{w.words}</Th>)}
          <Th><span className="sr-only">Open</span></Th>
        </THead>
        <TBody>
          {data.stores.length === 0 && <EmptyRow colSpan={cols}>No store in this organisation yet.</EmptyRow>}
          {data.stores.map((s) => (
            <Tr key={s.store_id}>
              <Td><Link to={orgStorePath(s.store_id)} className="font-medium text-gray-900 hover:underline">{s.name}</Link></Td>
              <Td><FormChip form={s.form} /></Td>
              <Td>{servingCell(s, readHomes)}</Td>
              <Td muted className="whitespace-nowrap">{wallTimeText(s.serving_warehouse?.since)}</Td>
              {data.stage_words.map((w) => (
                <Td key={w.stage} num>{s.stages ? fmtNumber(s.stages[w.stage] ?? 0) : ''}</Td>
              ))}
              <Td className="text-right">
                {s.form === 'shopfront' && <SetLink storeId={s.store_id} set={!!s.serving_warehouse} canManage={canManage} />}
              </Td>
            </Tr>
          ))}
        </TBody>
      </table>
    </TableShell>
  );
};

export const WarehousesSection: React.FC<{ stores: readonly OrgStore[]; current: OrgStore | null }> = ({ stores, current }) => {
  const overview = useLoad(orgApi.overview, []);
  const { canManage } = useWarehousePerms();
  const nameOf = useStoreNames(stores);
  const data = overview.data;

  return (
    <SectionCard
      title={<span className="inline-flex items-center gap-1.5">Warehouses<InfoTip text="Each home store's warehouses and stock, and each store's orders on the warehouse floor now. A country store's orders are picked only from its serving warehouse; with none set they are not picked." /></span>}
      description="Connected to WMS: stock by warehouse, and the floor by store."
      action={<OpenWms />}
      flush
    >
      {overview.loading ? (
        <Loading label="Reading the warehouses" className="px-5" />
      ) : data ? (
        <>
          {data.unread.length > 0 && <div className="p-4"><UnreadNotice unread={data.unread} nameOf={nameOf} /></div>}
          {data.operating.map((op) => <HomeStoreWarehouses key={op.store_id} op={op} />)}
          <div className="flex items-center gap-1 border-t border-gray-100 px-5 pt-3 text-sm font-semibold text-gray-900">
            Stores and the floor
            <InfoTip text="Orders on the warehouse floor now, by stage. Empty when the home store's floor by order line is off or it was not read. Orders not yet released to the floor are not counted here; Awaiting dispatch above counts orders by their status." />
          </div>
          <ServingForAll current={current} />
          <StoresFloor data={data} canManage={canManage} />
        </>
      ) : (
        <>
          {isNotServed(overview.error)
            ? <NotSwitchedOn what="Stock by warehouse and the floor by store" className="m-4" />
            : <OrgFailure error={overview.error} what="The warehouse overview" onRetry={() => void overview.reload()} className="m-4" />}
          <ServingTable stores={stores} current={current} />
        </>
      )}
    </SectionCard>
  );
};

export default WarehousesSection;
