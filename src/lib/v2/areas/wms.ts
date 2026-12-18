/**
 * Warehouse floor (wms ROUTE_MAP; paths under /api/v2/wms): facilities layout, locations and bins, bin stock, putaway, pick lists and waves, pack and dispatch, cycle counts, labels and barcodes, scans, transfers and outlets, the floor automation.
 *
 * Rows follow the ROUTE_MAP to the RUNNING binary (`gc-api routes --json`): `qs` = the handler's declared query
 * fields, `bs` = its typed body, `rs` = the reply's milli-percent / minor-integer leaves (lib/v2/shape.ts applies
 * all three). `reply: wrapData` puts the answer back in the `{data, total}` wrapper the caller reads (the old route
 * answered without `success`); a `gap` row is a NAMED refusal (docs/PORT_NOTES/ADMIN-V2-2.md, "gaps").
 */
import type { V2Ctx, V2Route } from '../routes';
import { pageAs, shapeBody, shapeQuery } from '../shape';
import { mapList } from '../http';
import { majorToMinor } from '../money';

/**
 * The screens still send the old request names: the facility as `warehouseId` (`fromWarehouseId` /
 * `toWarehouseId` on a transfer) and a label's `type`. The v2 inputs say `facility_id` (wms api/locations.rs:282
 * ListQuery, :740 MetaQuery, :296 CreateIn, :610 GenerateIn, :968 RackIn, :1088 SuggestIn; api/picking.rs:495), `from_/to_facility_id`
 * (api/transfers.rs:305) and `kind` (api/labels.rs:165). The shaper left an unmatched name out, so a list lost
 * its facility filter and a write lacking the required field was refused. Re-spelt here, then the row's own
 * `qs` / `bs` shaping runs unchanged.
 */
const respell = (src: unknown, names: Record<string, string>): any => {
  if (!src || typeof src !== 'object' || Array.isArray(src) || (typeof FormData !== 'undefined' && src instanceof FormData)) return src;
  const out: Record<string, unknown> = { ...(src as Record<string, unknown>) };
  for (const [from, to] of Object.entries(names)) {
    if (out[from] === undefined) continue;
    if (out[to] === undefined) out[to] = out[from];
    delete out[from];
  }
  return out;
};
const legacyNames = (names: Record<string, string>, r: V2Route): V2Route => ({
  ...r,
  ...(r.qs ? { query: (c: V2Ctx) => shapeQuery(r.qs as readonly string[])({ ...c, query: respell(c.query, names) }) } : {}),
  ...(r.m !== 'GET' && r.bs !== undefined ? { body: (c: V2Ctx) => shapeBody(r.bs ?? null)({ ...c, body: respell(c.body, names) }) } : {}),
});
const FACILITY = { warehouseId: 'facility_id', warehouse_id: 'facility_id' };

const paise = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? majorToMinor(v) ?? undefined : undefined);
const plain = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * A transfer's value is Money `total_value` (its lines `unit_cost`, its e-way link `total_value`; wms
 * views/transfers.rs:10,34,49), rupees after the normaliser; StockTransfers reads paise `total_value_minor` /
 * `unit_cost_minor` and divides by 100 itself (the value column was blank). The paise twin is added beside.
 */
function transferRow(t: any): any {
  if (!plain(t)) return t;
  const out: any = { ...t, total_value_minor: t.total_value_minor ?? paise(t.total_value) };
  if (Array.isArray(t.items)) out.items = t.items.map((i: any) => (plain(i) ? { ...i, unit_cost_minor: i.unit_cost_minor ?? paise(i.unit_cost) } : i));
  if (plain(t.ewb)) out.ewb = { ...t.ewb, total_value_minor: t.ewb.total_value_minor ?? paise(t.ewb.total_value) };
  return out;
}
const transferReply = (d: any) => (Array.isArray(d) ? mapList(d, transferRow) : transferRow(d));

/**
 * ScanView (wms views/stock.rs:35) names the hit's kind `scan_kind` (read from the row's `type`), a serial
 * `serial_no`, a SKU's stock `catalogue_stock`, and every lot of a shared batch number `lots`; the scan screens
 * switch on the old `type` (LabelsBarcodes, ScanLookup/Move/Putaway, POS: every scan read as "not found") and
 * read `legacy_stock`, `serial_number` and `siblings` (the lots other than the one shown).
 */
function scanReply(d: any): any {
  if (!plain(d)) return d;
  return {
    ...d,
    type: d.type ?? d.scan_kind,
    legacy_stock: d.legacy_stock ?? d.catalogue_stock,
    serial_number: d.serial_number ?? d.serial_no,
    siblings: d.siblings ?? (Array.isArray(d.lots) ? d.lots.filter((l: any) => l?.batch_id !== d.batch_id) : undefined),
  };
}

export const WMS_ROUTES: V2Route[] = [
  { m: 'GET', from: '/transfers', row: 'wms The table', to: '/api/v2/wms/transfers', qs: ['limit','offset','status'], reply: transferReply }, // total_value Money → + total_value_minor (views/transfers.rs:49)
  legacyNames({ fromWarehouseId: 'from_facility_id', toWarehouseId: 'to_facility_id' }, { m: 'POST', from: '/transfers', row: 'wms The table', to: '/api/v2/wms/transfers', bs: {'from_facility_id':'s','lines':[{'batch_id':'s','qty':'i','variation_id':'s'}],'note':'s','to_facility_id':'s'} }), // StockTransfers sends fromWarehouseId/toWarehouseId (api/transfers.rs:305)
  { m: 'GET', from: '/transfers/:id', row: 'wms The table', to: '/api/v2/wms/transfers/{id}', reply: transferReply }, // + total_value_minor, items[].unit_cost_minor (views/transfers.rs:10,49)
  { m: 'POST', from: '/transfers/:id/approve', row: 'wms The table', to: '/api/v2/wms/transfers/{id}/approve', bs: 'j' },
  { m: 'POST', from: '/transfers/:id/cancel', row: 'wms The table', to: '/api/v2/wms/transfers/{id}/cancel', bs: {'reason':'s'} },
  { m: 'POST', from: '/transfers/:id/dispatch', row: 'wms The table', to: '/api/v2/wms/transfers/{id}/dispatch', bs: 'j' },
  { m: 'POST', from: '/transfers/:id/eway', row: 'wms The table', to: '/api/v2/wms/transfers/{id}/eway', bs: {'distance_km':'i','transporter_id':'s','vehicle_no':'s'} },
  { m: 'GET', from: '/transfers/:id/pdf', row: 'wms The table', to: '/api/v2/wms/transfers/{id}/pdf' }, // download
  { m: 'POST', from: '/transfers/:id/receive', row: 'wms The table', to: '/api/v2/wms/transfers/{id}/receive', bs: {'lines':[{'item_id':'s','note':'s','qty_received':'i'}]} },
  { m: 'GET', from: '/transfers/locations', row: 'wms The table', to: '/api/v2/wms/transfers/endpoints' },
  { m: 'GET', from: '/wms/automation', row: 'wms The table', to: '/api/v2/wms/automation', qs: ['job_key','limit'] },
  { m: 'POST', from: '/wms/automation/run', row: 'wms The table', to: '/api/v2/wms/automation/runs', bs: {'dry_run':'b','facility_id':'s','job':'s','wave_mode':'s'} },
  { m: 'GET', from: '/wms/barcodes', row: 'wms The table', to: '/api/v2/wms/barcodes', qs: ['variation_id'], reply: pageAs('rows') },
  { m: 'POST', from: '/wms/barcodes', row: 'wms The table', to: '/api/v2/wms/barcodes', bs: {'barcode':'s','pack_qty':'i','source':'s','variation_id':'s'} },
  { m: 'DELETE', from: '/wms/barcodes/:id', row: 'wms The table', to: '/api/v2/wms/barcodes/{id}' },
  { m: 'POST', from: '/wms/barcodes/allocate-internal', row: 'wms The table', to: '/api/v2/wms/barcodes/internal', bs: {'prefix':'s','variation_id':'s'} },
  { m: 'GET', from: '/wms/condition/events', row: 'wms The table', to: '/api/v2/wms/condition/events', qs: ['from','from_state','limit','offset','reason_code','ref_doc_id','ref_doc_type','to','to_state','variation_id'] },
  { m: 'POST', from: '/wms/condition/hold', row: 'wms The table', to: '/api/v2/wms/condition/holds', bs: {'batch_id':'s','facility_id':'s','from':'s','note':'s','photo_url':'s','product_id':'s','qty':'i','reason_code':'s','ref_doc_id':'s','ref_doc_type':'s','to':'s','variation_id':'s'} },
  { m: 'GET', from: '/wms/condition/loss-report', row: 'wms The table', to: '/api/v2/wms/condition/loss-report', qs: ['from','to'] },
  { m: 'POST', from: '/wms/condition/prepare-vendor-return', row: 'wms The table', to: '/api/v2/wms/condition/vendor-returns', bs: {'batch_id':'s','facility_id':'s','from':'s','note':'s','product_id':'s','qty':'i','variation_id':'s'} },
  { m: 'GET', from: '/wms/condition/reasons', row: 'wms The table', to: '/api/v2/wms/condition/reasons' },
  { m: 'POST', from: '/wms/condition/release', row: 'wms The table', to: '/api/v2/wms/condition/releases', bs: {'batch_id':'s','facility_id':'s','from':'s','note':'s','photo_url':'s','product_id':'s','qty':'i','reason_code':'s','ref_doc_id':'s','ref_doc_type':'s','to':'s','variation_id':'s'} },
  { m: 'GET', from: '/wms/condition/summary', row: 'wms The table', to: '/api/v2/wms/condition/summary', qs: ['limit','state'] },
  { m: 'POST', from: '/wms/condition/write-off', row: 'wms The table', to: '/api/v2/wms/condition/write-offs', bs: {'batch_id':'s','facility_id':'s','from':'s','note':'s','photo_url':'s','product_id':'s','qty':'i','reason_code':'s','ref_doc_id':'s','ref_doc_type':'s','to':'s','variation_id':'s'} },
  { m: 'GET', from: '/wms/counts', row: 'wms The table', to: '/api/v2/wms/counts', qs: ['limit','status'], reply: pageAs('rows') },
  { m: 'POST', from: '/wms/counts', row: 'wms The table', to: '/api/v2/wms/counts', bs: {'bin_ids':['s'],'blind':'b','facility_id':'s','reference':'s'} },
  { m: 'GET', from: '/wms/counts/:id', row: 'wms The table', to: '/api/v2/wms/counts/{id}' },
  { m: 'POST', from: '/wms/counts/:id/cancel', row: 'wms The table', to: '/api/v2/wms/counts/{id}/cancel', bs: 'j' },
  { m: 'POST', from: '/wms/counts/:id/post', row: 'wms The table', to: '/api/v2/wms/counts/{id}/post', bs: 'j' },
  { m: 'POST', from: '/wms/counts/:id/review', row: 'wms The table', to: '/api/v2/wms/counts/{id}/review', bs: 'j' },
  { m: 'POST', from: '/wms/counts/items/:itemId', row: 'wms The table', to: '/api/v2/wms/count-items/{itemId}/entries', bs: {'counted_qty':'i','note':'s','reason_code':'s'} },
  { m: 'GET', from: '/wms/counts/schedule', row: 'wms The table', to: '/api/v2/wms/counts/schedule', qs: ['facility_id'] },
  { m: 'POST', from: '/wms/counts/schedule', row: 'wms The table', to: '/api/v2/wms/counts/schedule', bs: {'a_days':'i','b_days':'i','bins_per_count':'i','c_days':'i','dry_run':'b','facility_id':'s'} },
  { m: 'GET', from: '/wms/dispatch/handovers', row: 'wms The table', to: '/api/v2/wms/handovers', qs: ['from','limit','offset','status','to'] },
  { m: 'POST', from: '/wms/dispatch/handovers', row: 'wms The table', to: '/api/v2/wms/handovers', bs: {'carrier':'s','courier_name':'s','driver_name':'s','driver_phone':'s','facility_id':'s','notes':'s','parcel_ids':['s'],'received_by':'s','vehicle_number':'s'} },
  { m: 'GET', from: '/wms/dispatch/handovers/:id', row: 'wms The table', to: '/api/v2/wms/handovers/{id}' },
  { m: 'POST', from: '/wms/dispatch/handovers/:id/close', row: 'wms The table', to: '/api/v2/wms/handovers/{id}/close', bs: 'j' },
  { m: 'POST', from: '/wms/dispatch/parcels/:parcelId/attach-shipment', row: 'wms The table', to: '/api/v2/wms/parcels/{parcelId}/shipment/attach', bs: {'shipment_id':'s'} },
  { m: 'POST', from: '/wms/dispatch/parcels/:parcelId/book-shipment', row: 'wms The table', to: '/api/v2/wms/parcels/{parcelId}/shipment/book', bs: {'courier_company_id':'s','delhivery_service_type':'s','facility_id':'s','shipping_provider':'s'} },
  { m: 'GET', from: '/wms/dispatch/parcels/:parcelId/shipment-request', row: 'wms The table', to: '/api/v2/wms/parcels/{parcelId}/shipment-request' },
  { m: 'GET', from: '/wms/dispatch/queue', row: 'wms The table', to: '/api/v2/wms/dispatch-queue', qs: ['facility_id','limit','with_shipment_only'] },
  { m: 'POST', from: '/wms/expiry/hold', row: 'wms The table', to: '/api/v2/wms/expiry/holds', bs: {'dry_run':'b','near_expiry_days':'i'} },
  { m: 'POST', from: '/wms/expiry/release/:batchId', row: 'wms The table', to: '/api/v2/wms/expiry/releases/{batchId}', bs: {'note':'s','reason_code':'s'} },
  { m: 'GET', from: '/wms/goods-in/:variationId', row: 'wms The table', to: '/api/v2/wms/goods-in/{variationId}' },
  { m: 'GET', from: '/wms/inspections', row: 'wms The table', to: '/api/v2/wms/inspections', qs: ['grn_id','limit','offset','status'] },
  { m: 'POST', from: '/wms/inspections', row: 'wms The table', to: '/api/v2/wms/inspections', bs: {'grn_id':'s','hold_on_arrival':'b','lines':[{'batch_id':'s','note':'s','qty_expected':'i','variation_id':'s'}],'note':'s','reference':'s','source':'s'} },
  { m: 'GET', from: '/wms/inspections/:id', row: 'wms The table', to: '/api/v2/wms/inspections/{id}' },
  { m: 'POST', from: '/wms/inspections/:id/cancel', row: 'wms The table', to: '/api/v2/wms/inspections/{id}/cancel', bs: 'j' },
  { m: 'POST', from: '/wms/inspections/:id/complete', row: 'wms The table', to: '/api/v2/wms/inspections/{id}/complete', bs: {'facility_id':'s','putaway':'b','resolve_shortfall':'s'} },
  { m: 'PATCH', from: '/wms/inspections/items/:itemId', row: 'wms The table', to: '/api/v2/wms/inspection-items/{itemId}', bs: {'bin_id':'s','hold_reason':'s','measured':'j','mfg_month':'s','mrp':'m','note':'s','pack_note':'s','photo_url':'s','photos':['s'],'qty_accepted':'i','qty_held':'i','qty_received':'i','qty_rejected':'i','quality_grade':'s','reject_disposition':'s','reject_reason':'s','serials':['s']} },
  legacyNames({ type: 'kind' }, { m: 'POST', from: '/wms/labels', row: 'wms The table', to: '/api/v2/wms/labels', bs: {'format':'s','ids':['s'],'kind':'s','size':'s'} }), // download; LabelsBarcodes/WarehouseLayout/Purchasing send `type`, LabelsIn takes `kind` (api/labels.rs:165)
  { m: 'POST', from: '/wms/labels/lot', row: 'wms The table', to: '/api/v2/wms/labels/lots', bs: {'batch_number':'s','ensure_barcode':'b','expiry_date':'s','mfg_date':'s','mode':'s','mrp':'m','qty':'i','selling_price':'m','supplier_batch_ref':'s','unit_cost':'m','variation_id':'s'} },
  { m: 'GET', from: '/wms/labels/sheet.pdf', row: 'wms The table', to: '/api/v2/wms/labels/sheet', qs: ['format','ids','kind','size'] }, // download
  { m: 'GET', from: '/wms/labels/sheet.zpl', row: 'wms The table', to: '/api/v2/wms/labels/sheet', qs: ['format','ids','kind','size'] }, // download
  { m: 'POST', from: '/wms/labels/stickers', row: 'wms The table', to: '/api/v2/wms/labels/stickers', bs: {'format':'s','items':[{'batch_id':'s','batch_number':'s','code_source':'s','copies':'i','expiry_date':'s','extra_lines':['s'],'mfg_date':'s','mrp':'m','pack_of':'i','variation_id':'s'}],'size':'s'} }, // download
  legacyNames(FACILITY, { m: 'GET', from: '/wms/layout/meta', row: 'wms The table', to: '/api/v2/wms/layout/meta', qs: ['facility_id'] }), // ?warehouseId= → facility_id (api/locations.rs:740)
  { m: 'POST', from: '/wms/layout/templates', row: 'wms The table', to: '/api/v2/wms/layout/templates', bs: {'code':'s','description':'s','levels':[{'label':'s','level_code':'s','role':'s'}],'name':'s'} },
  { m: 'PUT', from: '/wms/layout/warehouses/:id/template', row: 'wms The table', to: '/api/v2/wms/facilities/{id}/level-template', bs: {'template_id':'s'} },
  legacyNames(FACILITY, { m: 'POST', from: '/wms/locations', row: 'wms The table', to: '/api/v2/wms/locations', bs: {'allowed_category_ids':['s'],'code':'s','depth_mm':'i','facility_id':'s','flags':'j','grid_col':'i','grid_row':'i','height_mm':'i','kind':'s','level_code':'s','max_pallets':'i','max_units':'i','max_volume_ml':'i','max_weight_g':'i','min_units':'i','name':'s','node_role':'s','parent_id':'s','pick_sequence':'i','pickable':'b','reach_height_mm':'i','rotation_deg':'i','storage_type':'s','usable_pct':'i','width_mm':'i','x_mm':'i','y_mm':'i','z_mm':'i'} }), // LayoutDialogs sends warehouseId (api/locations.rs:296)
  legacyNames(FACILITY, { m: 'GET', from: '/wms/locations', row: 'wms The table', to: '/api/v2/wms/locations', qs: ['facility_id'], reply: pageAs('rows') }), // ?warehouseId= → facility_id (api/locations.rs:282)
  { m: 'PATCH', from: '/wms/locations/:id', row: 'wms The table', to: '/api/v2/wms/locations/{id}', bs: {'allowed_category_ids':['s'],'code':'s','depth_mm':'i','flags':'j','grid_col':'i','grid_row':'i','height_mm':'i','level_code':'s','max_pallets':'i','max_units':'i','max_volume_ml':'i','max_weight_g':'i','min_units':'i','name':'s','node_role':'s','pick_sequence':'i','pickable':'b','reach_height_mm':'i','rotation_deg':'i','status':'s','storage_type':'s','usable_pct':'i','width_mm':'i','x_mm':'i','y_mm':'i','z_mm':'i'} },
  { m: 'DELETE', from: '/wms/locations/:id', row: 'wms The table', to: '/api/v2/wms/locations/{id}' },
  { m: 'GET', from: '/wms/locations/:id/capacity', row: 'wms The table', to: '/api/v2/wms/locations/{id}/capacity', qs: ['variation_id'] },
  { m: 'POST', from: '/wms/locations/bootstrap', row: 'wms The table', to: '/api/v2/wms/locations/bootstrap', bs: {'facility_id':'s'} },
  legacyNames(FACILITY, { m: 'POST', from: '/wms/locations/build-rack', row: 'wms The table', to: '/api/v2/wms/locations/build-rack', bs: {'code_pattern':'s','col_pad':'i','cols':'i','facility_id':'s','parent_id':'s','pick_sequence_from':'i','rack':{'depth_mm':'i','height_mm':'i','rotation_deg':'i','storage_type':'s','width_mm':'i','x_mm':'i','y_mm':'i'},'rack_code':'s','rack_level':'s','rack_name':'s','row_level':'s','rows':'i','slot':{'depth_mm':'i','height_mm':'i','max_pallets':'i','max_units':'i','max_volume_ml':'i','max_weight_g':'i','pickable':'b','storage_type':'s','usable_pct':'i','width_mm':'i'}} }), // warehouseId → facility_id (api/locations.rs:968)
  legacyNames(FACILITY, { m: 'POST', from: '/wms/locations/generate', row: 'wms The table', to: '/api/v2/wms/locations/generate', bs: {'count':'i','depth_mm':'i','facility_id':'s','flags':'j','grid_col':'i','grid_row':'i','height_mm':'i','kind':'s','level_code':'s','max_pallets':'i','max_units':'i','max_volume_ml':'i','max_weight_g':'i','min_units':'i','name':'s','node_role':'s','pad':'i','parent_id':'s','pick_sequence_from':'i','prefix':'s','reach_height_mm':'i','rotation_deg':'i','start_at':'i','storage_type':'s','usable_pct':'i','width_mm':'i','x_mm':'i','y_mm':'i','z_mm':'i'} }), // warehouseId → facility_id (api/locations.rs:610)
  { m: 'POST', from: '/wms/move', row: 'wms The table', to: '/api/v2/wms/bin-moves', bs: {'batch_id':'s','from_bin_id':'s','qty':'i','reason':'s','to_bin_id':'s','variation_id':'s'} },
  { m: 'GET', from: '/wms/my-area', row: 'wms The table', to: '/api/v2/wms/my-area' },
  { m: 'GET', from: '/wms/pack-checks', row: 'wms The table', to: '/api/v2/wms/pack-checks', qs: ['exceptions_only','limit','variation_id'], reply: (d) => (plain(d) && Array.isArray(d.checks) && d.rows === undefined ? { ...d, rows: d.checks } : d) }, // PackChecksView {available, checks} (views/labels.rs:85); GoodsInLabels reads .rows
  { m: 'POST', from: '/wms/pack-checks', row: 'wms The table', to: '/api/v2/wms/pack-checks', bs: {'batch_id':'s','counts':['i'],'notes':'s','packs_received':'i','ref_doc_id':'s','ref_doc_type':'s','uom_id':'s','variation_id':'s'} },
  { m: 'GET', from: '/wms/pack/boxes', row: 'wms The table', to: '/api/v2/wms/boxes', qs: ['include_inactive'] },
  { m: 'POST', from: '/wms/pack/boxes', row: 'wms The table', to: '/api/v2/wms/boxes', bs: {'breadth_cm':'i','code':'s','cost':'m','height_cm':'i','inner_breadth_mm':'i','inner_height_mm':'i','inner_length_mm':'i','is_active':'b','length_cm':'i','max_weight_g':'i','name':'s','tare_g':'i'} },
  { m: 'DELETE', from: '/wms/pack/boxes/:id', row: 'wms The table', to: '/api/v2/wms/boxes/{id}' },
  { m: 'PUT', from: '/wms/pack/boxes/:id', row: 'wms The table', method: 'PATCH', to: '/api/v2/wms/boxes/{id}', bs: {'breadth_cm':'i','code':'s','cost':'m','height_cm':'i','inner_breadth_mm':'i','inner_height_mm':'i','inner_length_mm':'i','is_active':'b','length_cm':'i','max_weight_g':'i','name':'s','tare_g':'i'} },
  { m: 'GET', from: '/wms/pack/candidates', row: 'wms The table', to: '/api/v2/wms/pack/candidates', qs: ['facility_id','include_unpicked','limit'] },
  { m: 'GET', from: '/wms/pack/entry-methods', row: 'wms The table', to: '/api/v2/wms/pack/entry-methods', qs: ['from','to'] },
  { m: 'GET', from: '/wms/pack/exceptions', row: 'wms The table', to: '/api/v2/wms/pack/exceptions', qs: ['limit'] },
  { m: 'POST', from: '/wms/pack/exceptions/:id/resolve', row: 'wms The table', to: '/api/v2/wms/pack/exceptions/{id}/resolve', bs: {'note':'s','resolution':'s'} },
  { m: 'POST', from: '/wms/pack/parcels/:parcelId/cancel', row: 'wms The table', to: '/api/v2/wms/parcels/{parcelId}/cancel', bs: {'reason':'s'} },
  { m: 'POST', from: '/wms/pack/parcels/:parcelId/items', row: 'wms The table', to: '/api/v2/wms/parcels/{parcelId}/items', bs: {'batch_id':'s','entry_method':'s','order_item_id':'s','qty':'i','sku':'s','variation_id':'s'} },
  { m: 'DELETE', from: '/wms/pack/parcels/:parcelId/items/:itemId', row: 'wms The table', to: '/api/v2/wms/parcels/{parcelId}/items/{itemId}' },
  { m: 'GET', from: '/wms/pack/parcels/:parcelId/label', row: 'wms The table', to: '/api/v2/wms/parcels/{parcelId}/label' },
  { m: 'GET', from: '/wms/pack/parcels/:parcelId/label.pdf', row: 'wms The table', to: '/api/v2/wms/parcels/{parcelId}/label.pdf', qs: ['record'] }, // download
  { m: 'POST', from: '/wms/pack/parcels/:parcelId/seal', row: 'wms The table', to: '/api/v2/wms/parcels/{parcelId}/seal', bs: {'box_code':'s','box_id':'s','box_name':'s','breadth_cm':'i','height_cm':'i','length_cm':'i','photo_url':'s','tare_g':'i','weight_g':'i'} },
  { m: 'GET', from: '/wms/pack/parcels/:parcelId/weight-hint', row: 'wms The table', to: '/api/v2/wms/parcels/{parcelId}/weight-hint' },
  { m: 'GET', from: '/wms/pack/reasons', row: 'wms The table', to: '/api/v2/wms/pack/reasons' },
  { m: 'GET', from: '/wms/pack/sessions', row: 'wms The table', to: '/api/v2/wms/pack/sessions', qs: ['assigned_to','limit','mine','offset','status'] },
  { m: 'POST', from: '/wms/pack/sessions', row: 'wms The table', to: '/api/v2/wms/pack/sessions', bs: {'assigned_to':'s','facility_id':'s','notes':'s','order_ids':['s'],'pick_list_id':'s','reference':'s'} },
  { m: 'GET', from: '/wms/pack/sessions/:id', row: 'wms The table', to: '/api/v2/wms/pack/sessions/{id}' },
  { m: 'POST', from: '/wms/pack/sessions/:id/cancel', row: 'wms The table', to: '/api/v2/wms/pack/sessions/{id}/cancel', bs: {'reason':'s'} },
  { m: 'POST', from: '/wms/pack/sessions/:id/complete', row: 'wms The table', to: '/api/v2/wms/pack/sessions/{id}/complete', bs: 'j' },
  { m: 'POST', from: '/wms/pack/sessions/:id/exceptions', row: 'wms The table', to: '/api/v2/wms/pack/sessions/{id}/exceptions', bs: {'note':'s','order_id':'s','order_item_id':'s','parcel_id':'s','photo_url':'s','qty_short':'i','reason_code':'s','sku':'s','variation_id':'s'} },
  { m: 'POST', from: '/wms/pack/sessions/:id/parcels', row: 'wms The table', to: '/api/v2/wms/pack/sessions/{id}/parcels', bs: {'box_code':'s','box_name':'s','breadth_cm':'i','height_cm':'i','length_cm':'i','notes':'s','order_id':'s'} },
  { m: 'GET', from: '/wms/pick-lists', row: 'wms The table', to: '/api/v2/wms/pick-lists', qs: ['assigned_to','limit','mine','offset','status'], reply: pageAs('rows') },
  { m: 'POST', from: '/wms/pick-lists', row: 'wms The table', to: '/api/v2/wms/pick-lists', bs: {'facility_id':'s','lines':[{'qty':'i','variation_id':'s'}],'order_id':'s','reference':'s'} },
  { m: 'GET', from: '/wms/pick-lists/:id', row: 'wms The table', to: '/api/v2/wms/pick-lists/{id}' },
  { m: 'POST', from: '/wms/pick-lists/:id/cancel', row: 'wms The table', to: '/api/v2/wms/pick-lists/{id}/cancel', bs: 'j' },
  { m: 'POST', from: '/wms/pick-lists/:id/complete', row: 'wms The table', to: '/api/v2/wms/pick-lists/{id}/complete', bs: 'j' },
  { m: 'POST', from: '/wms/pick-lists/auto', row: 'wms The table', to: '/api/v2/wms/pick-lists/auto', bs: {'dry_run':'b','facility_id':'s','max_lines':'i','max_orders':'i','mode':'s','order_ids':['s']} },
  { m: 'POST', from: '/wms/pick-lists/items/:itemId/pick', row: 'wms The table', to: '/api/v2/wms/pick-items/{itemId}/pick', bs: {'qty':'i','scanned_bin':'s','scanned_item':'s'} },
  { m: 'POST', from: '/wms/pick-lists/items/:itemId/short', row: 'wms The table', to: '/api/v2/wms/pick-items/{itemId}/short', bs: {'note':'s','qty':'i','raise_count':'b','reason':'s'} },
  { m: 'POST', from: '/wms/pick-lists/items/:itemId/start', row: 'wms The table', to: '/api/v2/wms/pick-items/{itemId}/start', bs: 'j' },
  { m: 'GET', from: '/wms/pick-lists/ready', row: 'wms The table', to: '/api/v2/wms/pick-lists/ready', qs: ['facility_id','limit'] },
  { m: 'GET', from: '/wms/pick-lists/short', row: 'wms The table', to: '/api/v2/wms/pick-lists/short', qs: ['from','limit','to'] },
  { m: 'POST', from: '/wms/putaway/confirm', row: 'wms The table', to: '/api/v2/wms/putaway', bs: {'batch_id':'s','bin_id':'s','qty':'i','ref_doc_id':'s','variation_id':'s'} },
  legacyNames(FACILITY, { m: 'POST', from: '/wms/putaway/suggest', row: 'wms The table', to: '/api/v2/wms/putaway/suggestions', bs: {'batch_id':'s','category_id':'s','facility_id':'s','is_hazmat':'b','owner_party_id':'s','qty':'i','requires_cold_chain':'b','requires_storage_type':'s','target_state':'s','temperature_requirement':'s','top_n':'i','variation_id':'s','velocity_class':'s'} }), // WarehouseLayout/ScanPutaway send warehouseId (api/locations.rs:1088)
  legacyNames(FACILITY, { m: 'GET', from: '/wms/replenishment', row: 'wms The table', to: '/api/v2/wms/replenishment', qs: ['facility_id'], reply: pageAs('rows') }), // a bare Vec<ReplenishmentView> (views/picking.rs:176); WarehouseLayout reads r.data.rows
  legacyNames(FACILITY, { m: 'GET', from: '/wms/reslotting', row: 'wms The table', to: '/api/v2/wms/reslotting', qs: ['facility_id'], reply: pageAs('rows') }), // a bare Vec<ReslotView> (views/picking.rs:194); WarehouseLayout reads r.data.rows
  { m: 'GET', from: '/wms/returns/incoming', row: 'wms The table', to: '/api/v2/wms/returns/incoming', qs: ['limit','unopened_only'] },
  { m: 'POST', from: '/wms/returns/incoming/:shipmentId/rto', row: 'wms The table', to: '/api/v2/wms/returns/incoming/{shipmentId}/rto', bs: {'initiated_by':'s','ndr_reason':'s','reason':'s'} },
  { m: 'GET', from: '/wms/returns/rto/:id/restock', row: 'wms The table', to: '/api/v2/wms/returns/rto/{id}/restock' },
  { m: 'GET', from: '/wms/returns/customer/:id/restock', row: 'wms The table', to: '/api/v2/wms/returns/customer/{id}/restock' },
  { m: 'POST', from: '/wms/returns/rto/:id/notify', row: 'wms The table', to: '/api/v2/wms/returns/rto/{id}/notify', bs: {'channel':'s'} },
  { m: 'GET', from: '/wms/scan/:code', row: 'wms The table', to: '/api/v2/wms/scan/{code}', reply: scanReply }, // scan_kind → type, serial_no, lots (views/stock.rs:35)
  { m: 'GET', from: '/wms/stock', row: 'wms The table', to: '/api/v2/wms/bin-stock', qs: ['batch_id','bin_id','limit','q','variation_id'], reply: pageAs('rows') },
  { m: 'GET', from: '/wms/team/areas', row: 'wms The table', to: '/api/v2/wms/team/areas', reply: (d) => (plain(d) && Array.isArray(d.nodes) ? { ...d, nodes: d.nodes.map((n: any) => (plain(n) && n.warehouse_id === undefined ? { ...n, warehouse_id: n.facility_id } : n)) } : d) }, // AreaNodeView facility_id (views/team.rs:167); WarehouseAreaPicker filters nodes by n.warehouse_id
  { m: 'GET', from: '/wms/team/pick-throughput', row: 'wms The table', to: '/api/v2/wms/team/pick-throughput', qs: ['from','limit','to','user_id'] },
  { m: 'GET', from: '/wms/team/throughput', row: 'wms The table', to: '/api/v2/wms/team/throughput', qs: ['from','limit','to','user_id'] },
  { m: 'GET', from: '/wms/team/workers', row: 'wms The table', to: '/api/v2/wms/team/workers' },
  { m: 'GET', from: '/wms/team/workload', row: 'wms The table', to: '/api/v2/wms/team/workload' },
  { m: 'GET', from: '/wms/warehouses/:id/layout', row: 'wms The table', to: '/api/v2/wms/facilities/{id}/layout', qs: ['limit','max_depth','offset','root_id'] },
  { m: 'POST', from: '/wms/work/assign', row: 'wms The table', to: '/api/v2/wms/work/assignments', bs: {'assigned_to':'s','id':'s','kind':'s'} },
  { m: 'GET', from: '/wms/work/mine', row: 'wms The table', to: '/api/v2/wms/work/mine', qs: ['include_unassigned','limit'] },
  // MENU-1 stock-network: a facility's stock in numbers and one page of its SKUs (wms api/facilities.rs:36,45), read
  // by the Warehouses screen; an outlet's latest stock moves (wms api/outlets.rs, new), read by Outlets & Transfers.
  { m: 'GET', from: '/warehouses/:id/stock-summary', row: 'wms warehouses.ts:101', to: '/api/v2/wms/facilities/{id}/stock-summary' },
  { m: 'GET', from: '/warehouses/:id/stock', row: 'wms warehouses.ts:92', to: '/api/v2/wms/facilities/{id}/stock', qs: ['limit','offset'] },
  { m: 'GET', from: '/outlets/:id/movements', row: 'wms outlets (new, MENU-1)', to: '/api/v2/wms/outlets/{id}/movements', qs: ['limit','offset'] },
  // FU-ADMIN-5DEC (PICKUP-ALL-1 FU2): the store's next pickup day and slot by its own cut-off, pickup days and holidays
  // (wms api/order_floor/dispatch.rs next, NextPickupView {date, slot, slot_label, cutoff, after_cutoff, slots});
  // shipments.read. The pickup window (components/shipments/PickupModal.tsx) starts on it.
  { m: 'GET', from: '/wms/floor/pickups/next', row: 'wms GET /api/v2/wms/floor/pickups/next', to: '/api/v2/wms/floor/pickups/next', qs: ['courier','date'] },
];
