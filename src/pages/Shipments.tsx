/**
 * Shipments Management Page
 * Manage shipments with pickup scheduling and AWB generation
 */

import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { AreaFigures, useAreaPanel, type AreaFigure, type DateRangeState } from '../components/panelAnalytics/AreaFigures';
import { useDateRange, type PanelRange } from '../components/panelAnalytics/DateRangeBar';
import InfoTip from '../components/common/InfoTip';
import { AREA_ORDERS_LIST, areaListAt } from '../components/panelAnalytics/areaPanel';
import { doneTask, startTask } from '@/lib/usage';
import { api, shipmentsAPI, warehousesAPI, shippingAPI, errorText } from '../services/api';
import { isOnFloor, ON_FLOOR_WORDS, remainingByLineKey } from '../lib/bulkShip';
import { FaSync, FaSpinner, FaLink, FaFileUpload } from 'react-icons/fa';
import { ShipmentTabs, ShipmentFilters, ShipmentTable, PendingOrdersTable, PickupModal, BulkActionsBar, PickupAllButton, ReconcileModal, ShipmentDetailDrawer, ActNow, NdrActionDialog } from '../components/shipments';
import type { TabType, StatusCounts, ReconcileResultData, NdrTarget } from '../components/shipments';
import { usePickupAllRunning, type PickupAllFilters } from '../components/shipments/PickupAllButton';
import { TAB_STATUS, TAB_TYPES } from '../components/shipments/ShipmentTabs';
import { STATUS_OPTIONS } from '../components/shipments/ShipmentFilters';
import ShipmentCreationModal, { type ShipProviderId } from '../components/order/ShipmentCreationModal';
import OrderBulkBar from '../components/order/OrderBulkBar';
import PrintLabelsDialog from '../components/shipments/PrintLabelsDialog';
import { getStatusLabel } from '../components/order/StatusBadge';
import { isTerminal, pickupCancelText, providerLabel, providerOf, shipmentAwb, shipmentCourier, shipmentMatches } from '../components/shipments/shipmentFacts';
import { cancelShipmentAsked } from '../components/shipments/cancelShipment';
import { fmtRupees } from '@/lib/money';
import { NOT_TAKEN_TEXT, notTakenBookings, notTakenMatcher, type GsConsignment } from '@/lib/v2/growship';
import { BulkStatus } from '../components/shipments/BulkStatus';
import { ShipmentMonth, rangeForMonth, wholeMonthOf } from '../components/shipments/ShipmentMonth';
import { SYNC_PAGE_SIZE } from '@/lib/deliverySupport';
import NdrQueue from '../components/shipments/NdrQueue';
import FakeAttemptList, { FailedDeliverySwitch, useComplaintCounts, type FailedDeliveryView } from '../components/shipments/FakeAttemptList';
import { PeriodSortBar, usePeriodFilter } from '../hooks/usePeriodFilter';
// The tabs whose parcels wait for someone to act (the Act now tiles' own list). On the Growcord Ship board a period
// never hides them (GS-DATES-1): the tiles count every date (statusCounts), and such a tab says how many more wait
// outside the period.
import { WAITING_TABS } from '../components/shipments/ActNow';

/** A day as the board's Booked from and to fields take it (YYYY-MM-DD, a store day); anything else is no day. */
const dayOf = (v: string | null): string => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');

/**
 * The board (every carrier) on one tab for the days of `range`: `from` and `to` are the days booked, the column and the
 * day bounds the shipping panel counts by (insights shipping_by_bucket and Ship board_page both read s.created_at, a
 * store day). No days for all time.
 */
function boardAt(tab: TabType, range: PanelRange): string {
  const qs = new URLSearchParams({ tab });
  if (range.from) qs.set('from', range.from);
  if (range.to) qs.set('to', range.to);
  return `/shipments?${qs.toString()}`;
}

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
/** "12.5% of booked": a share the screen works out from two of the server's counts. */
const shareOf = (part: unknown, whole: unknown, of: string): string | undefined => {
  const p = num(part);
  const w = num(whole);
  return p !== null && w !== null && w > 0 ? `${((p / w) * 100).toFixed(1)}% of ${of}` : undefined;
};

/**
 * The shipping area's figures (ADMIN-BUILD-1 L7, PLAN 3.1) on the board of every carrier: the insights shipping panel
 * (parcels booked in the days, by where they are now, their courier cost, and the delivered and RTO rates of the
 * orders whose outcome is decided, the Delivery and RTO page's own reading) and the fulfilment panel (days from order
 * to delivery), each against the period of the same length before it. Counts of parcels open the board's tab at the
 * same days. Money is the server's; the screen works out only the shares and the change.
 */
const ShipmentFigures: React.FC<{ dates: DateRangeState; readOrders: boolean }> = ({ dates, readOrders }) => {
  const ship = useAreaPanel<any>('shipping', dates.range);
  const speed = useAreaPanel<any>('fulfilment', dates.range);
  const r = dates.range;
  const s = ship.now;
  const b = ship.before;
  const sc = s?.status_counts;
  const bc = b?.status_counts;
  const inDays = r.from || r.to ? ' in these days' : '';
  const decided = num(s?.orders?.resolved);
  const rtoRate = num(s?.rto_rate);
  const backSoon = num(sc?.rto_in_transit);
  const unpriced = num(s?.unpriced_shipments);
  const rtoCost = num(s?.rto_cost);
  const d = speed.now?.order_to_delivery;
  const db = speed.before?.order_to_delivery;
  const deliveredOrders = num(d?.delivered_orders);

  const figures: AreaFigure[] = [
    {
      key: 'booked',
      label: <>Booked <InfoTip text={`Parcels booked${inDays} with any carrier, counted by where they are now: waiting for pickup, on the way, failed delivery, delivered or sent back. Cancelled parcels are left out here. Opens every parcel booked${inDays}, so the list also shows the ones left out here, such as cancelled ones.`} /></>,
      linkLabel: 'Booked: open the list',
      value: s?.total_shipments, previous: b?.total_shipments,
      to: boardAt('all_booked', r),
    },
    {
      key: 'delivered',
      label: 'Delivered',
      value: sc?.delivered, previous: bc?.delivered,
      to: boardAt('delivered', r),
      sub: shareOf(sc?.delivered, s?.total_shipments, 'booked'),
    },
    {
      key: 'failed',
      label: <>Failed delivery <InfoTip text={`Parcels booked${inDays} that wait after a failed delivery attempt right now. Opens the Failed Delivery tab: its table holds exactly these parcels, and the queue above the table covers every date.`} /></>,
      linkLabel: 'Failed delivery: open the list',
      value: sc?.ndr_failed_delivery, previous: bc?.ndr_failed_delivery, goodWhen: 'down',
      to: boardAt('ndr_failed_delivery', r),
      sub: num(s?.ndr_rate) !== null && num(s?.total_shipments) ? `${Number(s.ndr_rate).toFixed(1)}% of booked` : undefined,
    },
    {
      key: 'returned',
      label: <>Returned (RTO) <InfoTip text={`Parcels booked${inDays} that the courier brought back to you. Opens exactly these parcels.${backSoon ? ` ${plural(backSoon, 'more parcel is', 'more parcels are')} on the way back, on the Coming back tab.` : ''} The RTO rate is a share of orders, not parcels: of the orders placed${inDays} whose outcome is known (delivered, returned, sent back, lost or damaged), the share sent back. Orders still on their way and cancelled ones are not in it. It is the reading of Analytics, Delivery and RTO.`} /></>,
      linkLabel: 'Returned (RTO): open the list',
      value: sc?.rto_delivered, previous: bc?.rto_delivered, goodWhen: 'down',
      to: boardAt('rto_delivered', r),
      sub: decided && rtoRate !== null ? `RTO rate ${rtoRate.toFixed(1)}% of ${plural(decided, 'decided order', 'decided orders')}` : undefined,
    },
    {
      key: 'cost',
      label: <>Shipping cost <InfoTip text={`What the parcels booked${inDays} cost to send: the charge Growcord Ship billed, else the courier quote saved at booking, else the amount entered for a parcel sent by hand. Cancelled parcels, return pickups and return charges are left out.${rtoCost ? ` The parcels sent back cost ${fmtRupees(rtoCost)} more to return, charged or estimated.` : ''} Opens every parcel booked${inDays}; the charge line above that list counts return charges too, so it can read higher.`} /></>,
      linkLabel: 'Shipping cost: open the list',
      value: s?.forward_cost, previous: b?.forward_cost, kind: 'money', goodWhen: 'neutral',
      to: boardAt('all_booked', r),
      sub: unpriced ? `${plural(unpriced, 'parcel', 'parcels')} with no charge recorded` : undefined,
    },
    {
      key: 'days',
      label: <>Days to deliver <InfoTip text={`Half of the orders placed${inDays} and delivered reached the buyer within this many days, counted from the order to its delivery. Orders brought in from another system are left out.${readOrders ? ` Opens the delivered orders placed${inDays}; an order delivered and later returned counts here but is listed under its new status.` : ' Opening the orders behind it needs the orders.read permission.'}`} /></>,
      linkLabel: 'Days to deliver: open the orders',
      value: d?.median_days, previous: db?.median_days, goodWhen: 'down',
      format: (n) => `${n.toFixed(1)} days`,
      to: readOrders ? areaListAt(AREA_ORDERS_LIST, r, [{ name: 'status', value: 'delivered' }]) : undefined,
      sub: deliveredOrders !== null ? `over ${plural(deliveredOrders, 'delivered order', 'delivered orders')}` : undefined,
      unavailable: speed.error ? (speed.status === 403 ? 'Your role cannot see this' : 'Could not be read just now') : undefined,
    },
  ];
  return (
    <AreaFigures title="Shipping figures" dates={dates} figures={figures} loading={ship.loading || speed.loading}
      error={ship.error} status={ship.status} testId="shipments-figures" className="mb-4" />
  );
};

interface ShipmentsProps {
  /**
   * One carrier's board (the Growcord Ship menu, owner 26 Nov 2026): the list, the charge totals, the tab counts and
   * the tiles are that carrier's only (owner 27 Nov 2026: "show accurate number for growship only not the overall";
   * every board read, the counts read on Pending Orders included, sends the carrier), and the carrier filter is fixed
   * to it. Pending Orders (To book) counts orders with nothing booked, which have no carrier yet, and says so; its
   * orders can be ticked and booked together (components/order/OrderBulkBar, starting on this carrier). The page is
   * otherwise the same board.
   */
  fixedProvider?: 'growcord_ship';
  /** The page heading, when not "Shipments". */
  title?: string;
  /** One line under the heading. */
  intro?: React.ReactNode;
}

const Shipments: React.FC<ShipmentsProps> = ({ fixedProvider, title, intro }) => {
  const { hasPerm, canAccess, modulesLoaded } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // The figures read the insights shipping and fulfilment panels: shipments.read with the Analytics and Shipping
  // products (the panels' own gate). They count every carrier, so a carrier's own board (fixedProvider) shows none.
  const showFigures = !fixedProvider && hasPerm('shipments.read') && modulesLoaded && canAccess('analytics') && canAccess('shipping');
  // The strip's days live here, so they stay while the board shows its loading spinner in place of the page.
  const figureDates = useDateRange('30d');
  const [shipments, setShipments] = useState<any[]>([]);
  const [pendingOrders, setPendingOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  // `?tab=` opens a tab (the Growcord Ship menu links straight to Failed Delivery); the tab in use is kept there.
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  // A single tab source avoids requesting the old status first when navigation changes.
  const activeTab: TabType = tabParam && (TAB_TYPES as string[]).includes(tabParam) ? (tabParam as TabType) : 'pending_orders';
  // A Status picker value with no tab of its own (Returned, Cancelled, Picked Up and the rest) filters All booked by
  // exactly that status; the picker's own list decides, so no value it offers is dropped.
  const exact = searchParams.get('shipment_status') || '';
  const statusFilter = activeTab === 'all_booked' && STATUS_OPTIONS.some(o => o.value === exact)
    ? exact : TAB_STATUS[activeTab];
  const [courierText, setCourierText] = useState('');
  const [courierName, setCourierName] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [providerFilter, setProviderFilter] = useState<string>(fixedProvider ?? '');
  // GT-1086 (TICKET-DESK-24 A4): the Growcord Ship board's "Failed delivery, not followed up yet" filter, a filter like the
  // others (state only, page 1 on change, cleared by Reset); the tab numbers do not follow it (the server ignores it there).
  const [followUpDue, setFollowUpDue] = useState(false);
  // Each read is numbered; an answer to an older read is dropped, so a slow reply never replaces a newer list.
  const fetchSeq = useRef(0);
  // True once a board read has finished (the whole-page spinner is for the first read).
  const loadedOnce = useRef(false);
  // Growcord Ship's board: bookings no courier took (refunded at once) read as such, never as live parcels.
  const [notTaken, setNotTaken] = useState<GsConsignment[]>([]);
  const notTakenAt = useRef(0);
  // The Orders panel's board: its Booked from and Booked to fields, empty by default. They are kept in the address
  // (`from`, `to`), so a figure's link opens the board at its days and Back gives the same list (ADMIN-BUILD-1 L7).
  // A carrier's board keeps its period there instead (usePeriodFilter below), so it reads none of these.
  const [startDate, setStartDate] = useState(() => (fixedProvider ? '' : dayOf(searchParams.get('from'))));
  const [endDate, setEndDate] = useState(() => (fixedProvider ? '' : dayOf(searchParams.get('to'))));
  /**
   * Every address write of this board (the tab, the Booked days, Reset) is marked as its own, so the link intake below
   * leaves the filters alone for it. One write per turn.
   */
  const ownWrite = useRef(false);
  const writeAddress = (next: URLSearchParams) => {
    ownWrite.current = true;
    setSearchParams(next, { replace: true });
  };
  /** The Booked days, in state and in the address together (the board of every carrier only). */
  const setBookedDays = (from: string, to: string) => {
    setStartDate(from);
    setEndDate(to);
    const next = new URLSearchParams(searchParams);
    if (from) next.set('from', from); else next.delete('from');
    if (to) next.set('to', to); else next.delete('to');
    writeAddress(next);
  };
  // GS-DATES-1 (owner 6 Dec 2026): a carrier's board reads one period and a date sort instead, kept in the address; it
  // opens on This month, newest first. The list, its charge total and the tab counts follow the period; To book never.
  const period = usePeriodFilter();
  const boardStart = fixedProvider ? period.from : startDate;
  const boardEnd = fixedProvider ? period.to : endDate;
  const month = wholeMonthOf(boardStart, boardEnd);
  const boardSort = fixedProvider ? period.sort : 'newest';
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [selectedShipment, setSelectedShipment] = useState<any | null>(null);
  const [selectedShipments, setSelectedShipments] = useState<string[]>([]);
  const [showPickupModal, setShowPickupModal] = useState(false);
  const [showBulkPickupModal, setShowBulkPickupModal] = useState(false);
  const [pickupDate, setPickupDate] = useState('');
  const [pickupTimeSlot, setPickupTimeSlot] = useState('');
  const [pickupNotes, setPickupNotes] = useState('');
  const [schedulingPickup, setSchedulingPickup] = useState(false);
  // GS-FEAT-1 F2: the single pickup window moves the booked pickup instead of booking one.
  const [pickupMove, setPickupMove] = useState(false);
  const [schedulingBulkPickup, setSchedulingBulkPickup] = useState(false);
  const [fetchingStatus, setFetchingStatus] = useState(false);
  const [showReconcileModal, setShowReconcileModal] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileResult, setReconcileResult] = useState<ReconcileResultData | null>(null);
  const [detailShipmentId, setDetailShipmentId] = useState<string | null>(null);
  const [showCreateShipmentModal, setShowCreateShipmentModal] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [creatingShipment, setCreatingShipment] = useState(false);
  // ShipmentCreationModal state
  const [selectedShippingProvider, setSelectedShippingProvider] = useState<ShipProviderId>('manual');
  // The carriers this store can actually book through (GET /shipping/providers): Growcord Ship when it is on, and
  // any own account. The modal used to get a fixed Delhivery + Shiprocket list whatever the store had connected.
  const [providers, setProviders] = useState<Array<{ id: string; name: string }>>([]);
  const [providersKnown, setProvidersKnown] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('');
  const [manualTrackingId, setManualTrackingId] = useState('');
  const [manualCarrierName, setManualCarrierName] = useState('');
  const [courierRefusal, setCourierRefusal] = useState<{ code: string; words: string } | null>(null);
  const [manualTrackingUrl, setManualTrackingUrl] = useState('');
  const [statusCounts, setStatusCounts] = useState<StatusCounts>({
    pending_orders: 0,
    ready_to_pick: 0,
    pickup_scheduled: 0,
    in_transit: 0,
    ndr_failed_delivery: 0,
    delivered: 0,
    rto_in_transit: 0,
    rto_delivered: 0,
    rto_failed: 0,
  });
  // GS-DATES-1: on a carrier's board, the same counts over its period (the reply's periodCounts, absent with All
  // time). The tab badges show these; the Act now tiles keep statusCounts, every date, and a waiting tab's line is the
  // difference of the two. The board of every carrier does the same while its Booked days are set (ADMIN-BUILD-1 L7
  // review 1 S2: a figure for some days opens a tab whose number counts those days, as its rows do).
  const [periodCounts, setPeriodCounts] = useState<StatusCounts | null>(null);
  // PICKUP-ALL-1: true once a board read brought the server's counts, so every tab shows its number (a 0 too).
  const [countsLoaded, setCountsLoaded] = useState(false);
  // While Ask pickup for all is sending, tick and schedule is held back, so the same parcels are not asked twice.
  const pickupAllRunning = usePickupAllRunning();
  const [pagination, setPagination] = useState({ page: 1, limit: SYNC_PAGE_SIZE, total: 0, pages: 0 });
  // The shipping charges of every shipment the tab and filters match (the board's own sum, not this page's).
  const [chargeTotals, setChargeTotals] = useState<{ total: number | null; counted: number; unknown: number } | null>(null);
  const [openingOrder, setOpeningOrder] = useState<string | null>(null);
  // A failed delivery's answer picked on a row (the dialog asks what it needs and says whether the courier was told).
  const [ndrTarget, setNdrTarget] = useState<NdrTarget | null>(null);
  // NDR-ACT-1: how many failed deliveries wait for an answer (read by the queue on the Failed Delivery tab, said on
  // the Act now tile), and a number raised after an answer so the queue is read again.
  const [ndrWaiting, setNdrWaiting] = useState<number | null>(null);
  const [ndrReads, setNdrReads] = useState(0);
  // FAKE-ATTEMPT-1: the Failed Delivery tab shows the queue or the fake attempts reported, each with its count; the
  // open count is read only while that tab shows the queue (the list gives its own counts when open).
  const [ndrView, setNdrView] = useState<FailedDeliveryView>('queue');
  const [fakeCounts, setFakeCounts] = useComplaintCounts(activeTab === 'ndr_failed_delivery' && ndrView === 'queue', providerFilter || undefined, ndrReads);
  // The search box: what is typed, and what was applied after a short pause (sent to the board as `q`).
  const [searchText, setSearchText] = useState('');
  const [query, setQuery] = useState('');
  // True when the server refused `q` (a backend without board search): the loaded page is searched instead.
  const [searchLocal, setSearchLocal] = useState(false);
  // Pending Orders ticked to book together (owner 27 Nov 2026: "in pending order add bulk ship option"): on a
  // carrier's board, for staff who may book (shipments.manage, as Ship from a file); the plain board is unchanged.
  const canBulkShip = !!fixedProvider && hasPerm('shipments.manage');
  const [selectedOrders, setSelectedOrders] = useState<string[]>([]);
  // The tab and its status live in the address, so a menu link or Back can change them without setActiveTab. Any
  // change goes back to the first page with nothing ticked, before the board is read (set during render, so the
  // read never asks for the old page of the new tab).
  const tabKey = activeTab + '|' + statusFilter;
  const [pagedTab, setPagedTab] = useState(tabKey);
  if (pagedTab !== tabKey) {
    setPagedTab(tabKey);
    setSelectedShipments([]);
    setSelectedOrders([]);
    setPagination(p => (p.page === 1 ? p : { ...p, page: 1 }));
  }

  useEffect(() => {
    fetchWarehouses();
    fetchProviders();
  }, []);

  useEffect(() => {
    const next = searchText.trim();
    const courier = courierText.trim();
    if (next === query && courier === courierName) return;
    const t = setTimeout(() => {
      setQuery(next);
      setCourierName(courier);
      setSelectedShipments([]);
      setPagination((p) => ({ ...p, page: 1 }));
    }, 400);
    return () => clearTimeout(t);
  }, [searchText, query, courierName, courierText]);

  const fetchProviders = async () => {
    try {
      const res: any = await shippingAPI.getProviders();
      const rows: any[] = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : [];
      const list = rows
        .filter((p) => p && p.id && p.enabled !== false)
        .map((p) => ({ id: String(p.id), name: String(p.name || p.id) }));
      setProviders(list);
      setProvidersKnown(true);
      // Growcord Ship first (the one aggregator), else the first own account, else a manual entry.
      const first = list.find((p) => p.id === 'growcord_ship') ?? list.find((p) => p.id === 'shiprocket' || p.id === 'delhivery');
      setSelectedShippingProvider((first?.id as ShipProviderId) ?? 'manual');
    } catch {
      setProviders([]);
    }
  };
  const hasShiprocket = providers.some((p) => p.id === 'shiprocket');
  // Carrier names come from the store's own provider list; parcels entered by hand are "manual".
  const providerNames = useMemo(() => Object.fromEntries(providers.map((p) => [p.id, p.name])), [providers]);
  // A carrier's board names it where its To book number, which no carrier owns yet, is explained.
  const carrierName = fixedProvider ? providerLabel(fixedProvider, providerNames) : null;
  const filterProviders = useMemo(() => {
    const list = providers.map((p) => ({ id: p.id, name: p.name }));
    if (!list.some((p) => p.id === 'manual')) list.push({ id: 'manual', name: providerLabel('manual') });
    if (fixedProvider && !list.some((p) => p.id === fixedProvider)) list.unshift({ id: fixedProvider, name: providerLabel(fixedProvider) });
    return list;
  }, [providers, fixedProvider]);

  const setActiveTab = (tab: TabType, narrowed = '') => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    if (narrowed) next.set('shipment_status', narrowed);
    else next.delete('shipment_status');
    writeAddress(next);
    setSelectedShipments([]);
    setSelectedOrders([]);
    setPagination(prev => ({ ...prev, page: 1 }));
  };

  /**
   * Every arrival at the board of every carrier that is not its own address write (a figure on this page or another,
   * the menu, Back) gives the list exactly the address's words: the tab and status (read from the address directly)
   * and the Booked days; the search, courier, warehouse and carrier filters are cleared and the list starts at its
   * first page. A figure clicked again therefore resets the list to its rows (each navigation has its own location
   * key). The first arrival already read the days when the state began. A carrier's board keeps its period in the
   * address through usePeriodFilter, so this leaves it alone.
   */
  const intakeReady = useRef(false);
  useEffect(() => {
    if (!intakeReady.current) { intakeReady.current = true; return; }
    if (ownWrite.current) { ownWrite.current = false; return; }
    if (fixedProvider) return;
    setStartDate(dayOf(searchParams.get('from')));
    setEndDate(dayOf(searchParams.get('to')));
    setSearchText(''); setQuery(''); setCourierText(''); setCourierName('');
    setWarehouseFilter(''); setProviderFilter('');
    setSelectedShipments([]);
    setSelectedOrders([]);
    setPagination((p) => (p.page === 1 ? p : { ...p, page: 1 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);

  useEffect(() => {
    fetchShipments();
    return () => { fetchSeq.current++; };
  }, [activeTab, statusFilter, warehouseFilter, providerFilter, boardStart, boardEnd, boardSort, pagination.page, query, courierName, followUpDue]);

  /**
   * After a "Followed up" mark or a note was saved on a row (GT-1086): this parcel's orders are read again (the one
   * shipment read answers them as the board does) and only that row's orders change. A failed read leaves the row as it
   * was; the next board read brings it.
   */
  const refreshParcelOrders = useCallback(async (shipmentId: string) => {
    try {
      const fresh: any = await shipmentsAPI.getById(shipmentId);
      if (!Array.isArray(fresh?.orders)) return;
      setShipments((list) => list.map((s) => (String(s?._id ?? s?.id ?? '') === shipmentId ? { ...s, orders: fresh.orders } : s)));
    } catch { /* the mark or note is saved; the row shows it at the next read */ }
  }, []);

  const fetchWarehouses = async () => {
    try {
      const response = await warehousesAPI.getAll();
      let warehousesData: any[] = [];
      if (Array.isArray(response)) {
        warehousesData = response;
      } else if (Array.isArray(response?.data)) {
        warehousesData = response.data;
      } else if (Array.isArray(response?.data?.data)) {
        warehousesData = response.data.data;
      }
      setWarehouses(warehousesData);
    } catch (error) {
      console.error('Failed to fetch warehouses:', error);
      setWarehouses([]);
    }
  };

  /** The board's tab and filters as the list read sends them (no page); also what Ask pickup for all reads. */
  const boardFilters = (): PickupAllFilters => {
    const f: PickupAllFilters = {};
    if (activeTab === 'ready_to_pick') {
      f.tab = 'ready_to_pick';
    } else if (statusFilter) {
      f.status = statusFilter;
    }
    if (warehouseFilter) f.warehouseId = warehouseFilter;
    if (providerFilter) f.shippingProvider = providerFilter;
    if (boardStart) f.startDate = boardStart;
    if (boardEnd) f.endDate = boardEnd;
    if (query) f.q = query;
    if (courierName) f.courierName = courierName;
    if (fixedProvider && followUpDue) f.followUp = 'due';
    return f;
  };

  const fetchShipments = async () => {
    const seq = ++fetchSeq.current;
    const stale = () => seq !== fetchSeq.current;
    try {
      setLoading(true);
      setLoadError(null);

      if (activeTab === 'pending_orders') {
        const response = await shipmentsAPI.getPendingOrders({
          page: pagination.page,
          limit: pagination.limit,
        });
        if (stale()) return;
        let ordersData: any[] = [];
        if (Array.isArray(response)) {
          ordersData = response;
        } else if (Array.isArray(response?.orders)) {
          ordersData = response.orders;
        } else if (Array.isArray(response?.data?.orders)) {
          ordersData = response.data.orders;
        }
        setPendingOrders(Array.isArray(ordersData) ? ordersData : []);
        setChargeTotals(null);
        const pag = response?.pagination || response?.data?.pagination;
        if (pag) {
          setPagination(prev => ({ ...prev, ...pag }));
        }
        // Also fetch status counts from shipments endpoint (a carrier's board counts that carrier's parcels only; with
        // its period, the reply also counts the period, for the tab badges, as on every other tab).
        try {
          const countsResp = await shipmentsAPI.getAll(fixedProvider
            ? { page: 1, limit: 1, shippingProvider: fixedProvider, ...(courierName ? { courierName } : {}), ...(boardStart ? { startDate: boardStart } : {}), ...(boardEnd ? { endDate: boardEnd } : {}) }
            : { page: 1, limit: 1, ...(boardStart ? { startDate: boardStart } : {}), ...(boardEnd ? { endDate: boardEnd } : {}) });
          const counts = countsResp?.statusCounts || countsResp?.data?.statusCounts;
          if (counts && !stale()) {
            setStatusCounts(prev => ({ ...prev, ...counts }));
            // The reply counts the days apart only when a day was asked (null otherwise), on either board.
            setPeriodCounts(countsResp?.periodCounts || countsResp?.data?.periodCounts || null);
            setCountsLoaded(true);
          }
        } catch {}
      } else {
        const params: any = {
          page: pagination.page,
          limit: pagination.limit,
          ...boardFilters(),
          // Oldest first only when asked (GS-DATES-1); the board reads newest first without it.
          ...(boardSort === 'oldest' ? { sort: 'oldest' } : {}),
        };

        // The board searches when the server takes `q`; a server without board search refuses the unknown field
        // (400), so the board is read again without it and the page it returns is searched here instead.
        let local = false;
        let response: any;
        try {
          response = await shipmentsAPI.getAll(params);
        } catch (error: any) {
          if (!params.q || params.courierName || error?.response?.status !== 400) throw error;
          delete params.q;
          response = await shipmentsAPI.getAll(params);
          local = true;
        }
        if (stale()) return;
        setSearchLocal(local);
        let shipmentsData: any[] = [];
        if (Array.isArray(response)) {
          shipmentsData = response;
        } else if (Array.isArray(response?.shipments)) {
          shipmentsData = response.shipments;
        } else if (Array.isArray(response?.data)) {
          shipmentsData = response.data;
        } else if (Array.isArray(response?.data?.shipments)) {
          shipmentsData = response.data.shipments;
        }

        const rows = Array.isArray(shipmentsData) ? shipmentsData : [];
        setShipments(local ? rows.filter((s) => shipmentMatches(s, query)) : rows);
        const pag = response?.pagination || response?.data?.pagination;
        if (pag) {
          setPagination(prev => ({ ...prev, ...pag }));
        }
        const counts = response?.statusCounts || response?.data?.statusCounts;
        if (counts) {
          setStatusCounts(prev => ({ ...prev, ...counts }));
          setPeriodCounts(response?.periodCounts || response?.data?.periodCounts || null);
          setCountsLoaded(true);
        }
        const ct = response?.chargeTotals;
        setChargeTotals(ct && typeof ct === 'object'
          ? { total: ct.total === null || ct.total === undefined ? null : Number(ct.total), counted: Number(ct.counted) || 0, unknown: Number(ct.unknown) || 0 }
          : null);
      }
    } catch (error) {
      if (stale()) return;
      setShipments([]); setPendingOrders([]); setSelectedShipments([]); setChargeTotals(null);
      setLoadError(errorText(error, 'The shipments could not be loaded.'));
    } finally {
      if (!stale()) { loadedOnce.current = true; setLoading(false); }
    }
  };

  /**
   * Pulls the carrier's own order list and links back any shipment booked
   * straight in its dashboard instead of through this app — the actual fix
   * for "orders are being shipped from the Shiprocket panel" going invisible
   * to the board.
   */
  const handleReconcile = async (provider: 'shiprocket' | 'delhivery' = 'shiprocket') => {
    setShowReconcileModal(true);
    setReconciling(true);
    setReconcileResult(null);
    try {
      const response = await shipmentsAPI.reconcile(provider, 14);
      const data = response?.scanned !== undefined ? response : response?.data;
      setReconcileResult(data || { scanned: 0, linked: 0, alreadyLinked: 0, unmatched: [] });
      fetchShipments();
    } catch (error: any) {
      console.error('Failed to reconcile shipments:', error);
      alert(error.response?.data?.message || 'Failed to reconcile shipments');
      setShowReconcileModal(false);
    } finally {
      setReconciling(false);
    }
  };

  const handleAttachAwb = async (orderId: string, awb: string, provider: 'shiprocket' | 'delhivery' = 'shiprocket') => {
    try {
      await shipmentsAPI.attachAwb(orderId, awb, provider);
      fetchShipments();
    } catch (error: any) {
      console.error('Failed to attach AWB:', error);
      alert(error.response?.data?.message || `Failed to attach AWB ${awb} to order ${orderId}`);
      throw error;
    }
  };

  const handleSchedulePickup = async (shipment: any) => {
    startTask('ship.pickup_book');
    setSelectedShipment(shipment);
    setPickupMove(false);
    setShowPickupModal(true);
  };

  /** Move the booked pickup (the pickup window, in move mode) or cancel it with a reason (GS-FEAT-1 F2). */
  const handleChangePickup = async (shipment: any, how: 'move' | 'cancel') => {
    if (how === 'move') {
      setSelectedShipment(shipment);
      setPickupMove(true);
      setShowPickupModal(true);
      return;
    }
    const reason = prompt(`Cancel the pickup of ${shipment.shipmentNumber ?? 'this shipment'}. Why? (kept in its history)`);
    if (reason === null) return;
    if (reason.trim().length < 3) { alert('Say why the pickup is cancelled, in a few words.'); return; }
    try {
      const res: any = await shipmentsAPI.cancelPickup(shipment._id, reason.trim());
      alert(pickupCancelText(res));
      fetchShipments();
    } catch (error: any) {
      alert(`Not cancelled: ${errorText(error, 'the pickup could not be cancelled.')}`);
    }
  };

  const handleSubmitPickup = async () => {
    if (!selectedShipment || !pickupDate) {
      alert('Please select a pickup date');
      return;
    }

    setSchedulingPickup(true);
    try {
      const asked = { scheduledDate: pickupDate, pickupTimeSlot: pickupTimeSlot || undefined, notes: pickupNotes || undefined };
      const res: any = pickupMove
        ? await shipmentsAPI.movePickup(selectedShipment._id, asked)
        : await shipmentsAPI.schedulePickup(selectedShipment._id, asked);
      // The api client unwraps {success,data} → data; `message`/`meta` may be
      // siblings (dropped) or present — read the shipment's own pickup record.
      const pk = res?.pickup ?? res?.data?.pickup ?? {};
      const when = pk.scheduledFor || pk.scheduledDate || pickupDate;
      const tokenBits = [pk.pickupId, pk.pickupToken].filter(Boolean).join(', ');
      // The store's move answers the courier's word on the old visit at its top (courierTold, courierMessage), so a
      // courier that takes no cancellation says to call it.
      const before = pickupMove ? `${pickupCancelText(res)}\n` : '';
      alert(before + (pk.source === 'carrier' || res?.meta?.alreadyScheduled
        ? `A pickup was already booked with the courier for ${when}${tokenBits ? ` (${tokenBits})` : ''}. Recorded on the shipment.`
        : `Pickup ${pickupMove ? 'moved to' : 'scheduled for'} ${when}${tokenBits ? ` (${tokenBits})` : ''}.`));
      if (!pickupMove) doneTask('ship.pickup_book');
      setShowPickupModal(false);
      setPickupMove(false);
      setPickupDate('');
      setPickupTimeSlot('');
      setPickupNotes('');
      setSelectedShipment(null);
      setSelectedShipments([]);
      fetchShipments();
    } catch (error: any) {
      console.error('Failed to schedule pickup:', error);
      // The courier's own words when it refuses (the server answers them as the error; errorText reads either shape).
      alert(errorText(error, 'The pickup could not be scheduled.'));
    } finally {
      setSchedulingPickup(false);
    }
  };

  const handleBulkSubmitPickup = async () => {
    if (checked.length === 0 || !pickupDate) {
      alert('Please select at least one shipment and a pickup date');
      return;
    }

    // ONE request for the whole selection. The backend groups by provider +
    // warehouse and books ONE carrier pickup per group — that is what a bulk
    // pickup is at the carrier (Shiprocket: an array of shipment ids → one
    // pickup token). The old code fired N separate single-shipment calls and
    // refused any mixed provider/warehouse selection up front; the grouping
    // now happens server-side, so a mixed selection just becomes several
    // pickups.
    setSchedulingBulkPickup(true);
    try {
      const res = await shipmentsAPI.schedulePickupBulk(checked, {
        scheduledDate: pickupDate,
        pickupTimeSlot: pickupTimeSlot || undefined,
        notes: pickupNotes || undefined,
      });
      // The api client unwraps {success,data} → fields may be top-level.
      const data = res?.scheduled !== undefined ? res : (res?.data ?? {});
      const scheduled: any[] = Array.isArray(data?.scheduled) ? data.scheduled : [];
      const failed: any[] = Array.isArray(data?.failed) ? data.failed : [];

      const tokens = [...new Set(scheduled.map((s: any) => s.pickupId).filter(Boolean))];
      const already = scheduled.filter((s: any) => s.alreadyScheduled).length;
      const lines: string[] = [];
      if (scheduled.length) {
        lines.push(`Pickup confirmed for ${scheduled.length} shipment(s) on ${scheduled[0]?.scheduledFor || data?.scheduledDate || pickupDate}${already ? ` (${already} already booked with the courier, recorded)` : ''}${tokens.length ? `\nPickup id${tokens.length > 1 ? 's' : ''}: ${tokens.join(', ')}` : ''}`);
      }
      if (data?.hint) lines.push(String(data.hint));
      if (failed.length) {
        lines.push(`${failed.length} not scheduled:\n` + failed
          .map((f: any) => `${f.shipmentNumber || f.shipmentId}: ${f.message}`)
          .join('\n'));
      }
      alert(lines.join('\n\n') || 'No shipments were scheduled.');
      if (scheduled.length) doneTask('ship.pickup_book');

      setShowBulkPickupModal(false);
      setPickupDate('');
      setPickupTimeSlot('');
      setPickupNotes('');
      setSelectedShipments([]);
      fetchShipments();
    } catch (error: any) {
      console.error('Failed to schedule bulk pickup:', error);
      alert(errorText(error, 'The pickups could not be scheduled.'));
    } finally {
      setSchedulingBulkPickup(false);
    }
  };

  // ONE file per natural group (all Shiprocket labels in one PDF; one manifest
  // per courier), not one download per shipment — the carrier renders them
  // that way and a manifest is a handover sheet for a courier's whole pickup.
  const handleBulkDocuments = useCallback(async (kind: 'labels' | 'manifests') => {
    if (selectedShipments.length === 0) return;
    try {
      const r = await shipmentsAPI.downloadDocumentsBulk(kind, selectedShipments);
      const lines: string[] = [];
      if (r.documents.length) {
        lines.push(`${r.documents.length} ${kind === 'labels' ? 'label' : 'manifest'} file(s) for ${selectedShipments.length - r.failed.length} shipment(s):\n` +
          r.documents.map((d) => `${d.filename}${d.courier ? `, ${d.courier}` : ''} (${d.shipmentNumbers.length})`).join('\n'));
      }
      if (r.failed.length) {
        lines.push(`${r.failed.length} not included:\n` + r.failed.map((f) => `${f.shipmentNumber || f.shipmentId}: ${f.message}`).join('\n'));
      }
      alert(lines.join('\n\n') || 'No documents were produced.');
    } catch (error: any) {
      alert(error.response?.data?.message || `Failed to download ${kind}`);
    }
  }, [selectedShipments]);
  // Labels open the Print labels window: Growcord's own label in any size, or the courier's PDF as before
  // (handleBulkDocuments('labels') is that window's courier path, shipmentsAPI.downloadDocumentsBulk).
  const [labelIds, setLabelIds] = useState<string[] | null>(null);
  const handleBulkDownloadLabel = useCallback(() => {
    startTask('ship.label_print');
    setLabelIds([...selectedShipments]);
  }, [selectedShipments]);
  const shipmentNames = useMemo(
    () => Object.fromEntries(shipments.map((s) => [s._id, String(s.shipmentNumber ?? s._id)])),
    [shipments],
  );
  const handleBulkDownloadManifest = useCallback(() => handleBulkDocuments('manifests'), [handleBulkDocuments]);

  const handleUpdateStatus = async (shipmentId: string, status: string) => {
    // A cancel goes to the courier first (Growcord Ship always; every carrier with lane GS-FIX-5): the one cancel
    // flow every screen shares (components/shipments/cancelShipment.ts).
    if (status === 'cancelled') {
      const shipment = shipments.find((s) => s._id === shipmentId) ?? { _id: shipmentId };
      if (await cancelShipmentAsked(shipment)) fetchShipments();
      return;
    }
    const label = getStatusLabel('shipment', status);
    const notes = prompt(`Move this shipment to "${label}". A note for its history (optional):`);
    if (notes === null) return; // User cancelled

    try {
      await shipmentsAPI.updateStatus(shipmentId, status, notes || undefined);
      alert(`Shipment moved to "${label}". Its order is updated to match.`);
      fetchShipments();
    } catch (error: any) {
      console.error('Failed to update status:', error);
      alert(errorText(error, 'Failed to update status'));
    }
  };

  const handleCreateShipment = async (modalData?: any) => {
    if (!selectedOrder || !selectedWarehouseId) {
      alert('Please select a warehouse');
      return;
    }

    setCreatingShipment(true);
    try {
      // The warehouse's own id, as the order page sends it (the server resolves an id or a code, never a name).
      const shipmentData: any = {
        orderIds: [selectedOrder.orderId || selectedOrder._id],
        warehouseId: selectedWarehouseId,
        shippingProvider: selectedShippingProvider,
      };

      // Add provider-specific data
      if (selectedShippingProvider === 'manual') {
        shipmentData.manualTrackingId = manualTrackingId;
        shipmentData.manualCarrierName = manualCarrierName;
        shipmentData.manualTrackingUrl = manualTrackingUrl || undefined;
        // What was paid to the carrier: the modal refuses to submit a manual parcel without it (0 typed as 0).
        shipmentData.manualShippingCharge = modalData?.manualShippingCharge;
        if (modalData?.manualCarrierCode) shipmentData.manualCarrierCode = modalData.manualCarrierCode;
      }
      if ((selectedShippingProvider === 'shiprocket' || (selectedShippingProvider as string) === 'growcord_ship') && modalData?.selectedCourierId) {
        shipmentData.courierCompanyId = modalData.selectedCourierId;
      }
      // "Already have a waybill": taken over instead of a new Growcord Ship booking, as the order page sends it.
      if ((selectedShippingProvider as string) === 'growcord_ship' && modalData?.existingAwb) {
        shipmentData.existingAwb = modalData.existingAwb;
      }
      // GS-FEAT-1 F3: the e-way bill number typed for this parcel (none = the order's own).
      if (modalData?.ewaybillNumber) shipmentData.ewaybillNumber = modalData.ewaybillNumber;
      // GS-FEAT-1 F1, GS-BOXES-1: two or more boxes travel as one parcel on a provider whose API books them (the window
      // sends them only then; the server refuses any other in words). The single weight and sides are then not used.
      if ((modalData?.boxes?.length ?? 0) > 1) shipmentData.boxes = modalData!.boxes;
      if (selectedShippingProvider === 'delhivery' && modalData?.selectedDelhiveryType) {
        shipmentData.delhiveryServiceType = modalData.selectedDelhiveryType;
      }

      // Add dimensions
      shipmentData.weight = modalData?.weight || 0.5;
      shipmentData.length = modalData?.length || 20;
      shipmentData.breadth = modalData?.breadth || 15;
      shipmentData.height = modalData?.height || 10;
      // The box picked, kept on the shipment (the booking's `package_box_id`).
      if (modalData?.packageBoxId) shipmentData.packageBoxId = modalData.packageBoxId;

      // Map item indices to SKUs
      if (modalData?.selectedItemIndices && modalData.selectedItemIndices.length > 0 && selectedOrder.items) {
        const skus = modalData.selectedItemIndices
          .map((idx: number) => selectedOrder.items[idx]?.sku)
          .filter(Boolean);
        // `item_skus` is the booking's field (the old `orderItemIndices` name was dropped by the v2 body shaper).
        if (skus.length > 0) shipmentData.itemSkus = skus;
      }
      // PART-QUANTITY selections win over the plain SKU list when present.
      if (modalData?.itemSelections?.length) shipmentData.itemSelections = modalData.itemSelections;

      console.log('[Shipments] Creating shipment with data:', shipmentData);
      setCourierRefusal(null);
      const response = await shipmentsAPI.create(shipmentData);
      console.log('[Shipments] Create shipment response:', response);

      // The booking answers {created[0]: {awb, courier, provider}} (lib/v2/areas/shipping.ts bookingReply);
      // a manual parcel's AWB is the tracking id typed for it.
      const shipmentObj = response?.data || response;
      const awb = shipmentObj?.awbCode
        || shipmentObj?.waybill
        || (selectedShippingProvider === 'manual' ? manualTrackingId : '')
        || '';
      const provider = providerOf(shipmentObj) || selectedShippingProvider;
      const courier = shipmentObj?.courierName || (selectedShippingProvider === 'manual' ? manualCarrierName : '');

      alert(['Shipment created.', awb ? `AWB: ${awb}` : '', `Carrier: ${providerLabel(provider, providerNames)}${courier ? `, ${courier}` : ''}`]
        .filter(Boolean).join('\n'));
      setShowCreateShipmentModal(false);
      setSelectedOrder(null);
      setManualTrackingId('');
      setManualCarrierName('');
      setManualTrackingUrl('');

      // Open the tab the new parcel is in: a booked parcel waits for its pickup, a manual one is already on its way.
      const next = selectedShippingProvider === 'manual' ? 'in_transit' : 'ready_to_pick';
      setActiveTab(next);
      if (next === activeTab && pagination.page === 1) fetchShipments();
    } catch (error: any) {
      const refused = error.response?.data;
      if (refused?.code === 'ship.courier_not_tracked' && modalData?.manualCarrierCode) {
        setCourierRefusal({ code: modalData.manualCarrierCode, words: refused.message });
      }
      console.error('Failed to create shipment:', error);
      alert(`Error: ${errorText(error, 'Failed to create shipment')}`);
    } finally {
      setCreatingShipment(false);
    }
  };

  /**
   * The pending list carries an order's line COUNT, not its lines, so the create dialog (which picks the
   * lines to ship) opened from here had nothing to pick and refused every booking. The order is read whole
   * first, with what is still unshipped per line, exactly as the order page hands it over.
   */
  const openCreateFor = async (orderId: string) => {
    const row = pendingOrders.find(o => o._id === orderId);
    if (!row) return;
    // Already on the warehouse floor (B2B-SHIP-1, owner D-D): its packing bench books the waybill, so ask first.
    if (isOnFloor(row) && !window.confirm(`${row.orderId ?? 'This order'} is on the warehouse floor. ${ON_FLOOR_WORDS} Book it here anyway?`)) return;
    setOpeningOrder(orderId);
    try {
      const res: any = await api.get(`/orders/${orderId}`);
      const full = res?.data?.data ?? res?.data ?? null;
      setSelectedOrder(full && Array.isArray(full.items) ? { ...row, ...full } : row);
      setShowCreateShipmentModal(true);
    } catch (error) {
      alert(errorText(error, 'The order could not be opened for booking.'));
    } finally {
      setOpeningOrder(null);
    }
  };

  const remainingByKey = useMemo(() => remainingByLineKey(selectedOrder), [selectedOrder]);

  // Bulk labels and manifests: every booked parcel (not manual) that is not finished, on the Ready to Pick,
  // Pickup Scheduled and In Transit tabs, as before 23 Nov 2026 (a parcel the courier has already picked up
  // still needs its manifest). Bulk pickup stays on Ready to Pick only.
  // One read of Growcord Ship's bookings no courier took, when the board shows a parcel of it with no AWB (at most
  // once a minute).
  useEffect(() => {
    if (fixedProvider !== 'growcord_ship') return;
    if (!shipments.some((s) => providerOf(s) === 'growcord_ship' && !shipmentAwb(s)) || Date.now() - notTakenAt.current < 60_000) return;
    notTakenAt.current = Date.now();
    notTakenBookings(100).then(setNotTaken).catch(() => setNotTaken([]));
  }, [fixedProvider, shipments]);
  const notBooked = useMemo(() => {
    if (!notTaken.length) return undefined;
    const match = notTakenMatcher(notTaken);
    const out: Record<string, string> = {};
    for (const s of shipments) if (match(s)) out[s._id] = NOT_TAKEN_TEXT;
    return Object.keys(out).length ? out : undefined;
  }, [notTaken, shipments]);

  const documentTab = ['ready_to_pick', 'pickup_scheduled', 'in_transit'].includes(activeTab);
  const visible = shipments.filter(s => s._id && providerOf(s) !== 'manual' && !isTerminal(s.status) && !notBooked?.[s._id]);
  const tracked = visible.filter(s => !!shipmentAwb(s)).map(s => ({ id: String(s._id), label: String(s.shipmentNumber || shipmentAwb(s)) }));
  const canRefresh = hasPerm('shipments.manage') && activeTab !== 'pending_orders';
  const filtersSettled = !loading && !loadError && courierText.trim() === courierName && searchText.trim() === query;
  const selectableIds: string[] = filtersSettled ? documentTab ? visible.map(s => s._id) : canRefresh ? tracked.map(s => s.id) : [] : [];
  const checked = selectedShipments.filter(id => selectableIds.includes(id));
  const couriers = Array.from(new Set(shipments.map(s => shipmentCourier(s)?.trim() || '').filter(Boolean))).sort();
  useEffect(() => {
    setSelectedShipments(prev => prev.filter(id => shipments.some(s => s._id === id && !isTerminal(s.status) && providerOf(s) !== 'manual' && !notBooked?.[id])));
  }, [shipments, notBooked]);
  useEffect(() => { setSelectedShipments([]); }, [pagination.page, warehouseFilter, providerFilter, boardStart, boardEnd, boardSort, activeTab, statusFilter]);

  // The pending list's route takes only a page, so the search box looks through the orders on this page.
  const visiblePendingOrders = useMemo(() => {
    const needle = query.toLowerCase();
    if (!needle) return pendingOrders;
    const digits = needle.replace(/\D/g, '');
    return pendingOrders.filter((o) => {
      const a = o?.shippingAddress ?? {};
      return [o?.orderId, o?.customerName ?? o?.customer_name, a.fullName, a.mobileNumber, a.pincode]
        .map((v) => (v === null || v === undefined ? '' : String(v)))
        .some((h) => h.toLowerCase().includes(needle) || (digits.length >= 4 && h.replace(/\D/g, '').includes(digits)));
    });
  }, [pendingOrders, query]);
  // Only orders on screen stay ticked: a new page, a search, or a booked order leaving the list drops its tick.
  useEffect(() => {
    setSelectedOrders((prev) => {
      const keep = prev.filter((id) => visiblePendingOrders.some((o) => o._id === id));
      return keep.length === prev.length ? prev : keep;
    });
  }, [visiblePendingOrders]);

  // GS-DATES-1: work that waits is never hidden by the period. On a waiting tab (WAITING_TABS) of a carrier's board,
  // the parcels of that tab outside the period are its every-date count less its period count, from the same read
  // (no extra read); the line shows when that is above 0. Like the tab counts, it follows the carrier only. The board of
  // every carrier shows it too while its Booked days are set (review 1 S2), as its tabs then count those days.
  const waitingOutside = periodCounts && (WAITING_TABS as readonly TabType[]).includes(activeTab)
    ? (Number(statusCounts[activeTab]) || 0) - (Number(periodCounts[activeTab]) || 0)
    : 0;
  /** A period or sort change goes back to the first page with nothing ticked (the list is then read once). */
  const periodChanging = () => {
    setSelectedShipments([]);
    setPagination((p) => (p.page === 1 ? p : { ...p, page: 1 }));
  };

  // The whole-page spinner. Where orders can be booked together it shows on the first read only: a read after a run
  // that empties the list must not take the run's results (in the bulk bar) off the screen.
  if (loading && shipments.length === 0 && pendingOrders.length === 0 && (!canBulkShip || !loadedOnce.current)) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-red-500"></div>
      </div>
    );
  }

  return (
    <div>
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-4">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">{title || 'Shipments'}</h1>
          {intro && <p className="mt-1 text-sm text-gray-500">{intro}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {/* AUTOSHIP-FILE-1: processed orders from a CSV, cheapest allowed courier. */}
          {hasPerm('shipments.manage') && (
            <Link to="/shipments/from-file" className="flex items-center gap-2 rounded-md border border-line bg-surface px-4 py-2 text-sm font-medium text-ink hover:border-brand-200 hover:bg-brand-50">
              <FaFileUpload size={14} /> Ship from a file
            </Link>
          )}
          {/* GS-FEAT-1 F6: parcels sent with the store's own carrier, brought up to date in bulk (not on a carrier's board). */}
          {!fixedProvider && (
            <Link to="/shipments/entered-by-hand" className="flex items-center gap-2 rounded-md border border-line bg-surface px-4 py-2 text-sm font-medium text-ink hover:border-brand-200 hover:bg-brand-50">
              Parcels entered by hand
            </Link>
          )}
          {fixedProvider && hasPerm('billing.read') && (
            <Link to={month ? '/growship/billing?billing_month=' + month + '&period=custom&from=' + boardStart + '&to=' + boardEnd : '/growship/billing'}
              className="inline-flex items-center gap-2 rounded-md border bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50">
              Shipping bills
            </Link>
          )}
          {/* The store wide status sync, on both boards as live (the courier status card below checks one page only). */}
          {hasPerm('shipments.manage') && <button
            onClick={async () => {
              setFetchingStatus(true);
              try {
                const response = await shipmentsAPI.fetchStatusUpdates();
                // The api client unwraps {success,data} → stats may be top-level.
                const stats = (response?.updated !== undefined ? response : response?.data) || {};
                alert(`Status updates fetched!\nUpdated: ${stats.updated || 0}\nUnchanged: ${stats.skipped || 0}\nFailed: ${stats.failed || 0}`);
                fetchShipments();
              } catch (error: any) {
                console.error('Failed to fetch status updates:', error);
                alert(error.response?.data?.message || 'Failed to fetch status updates');
              } finally {
                setFetchingStatus(false);
              }
            }}
            disabled={fetchingStatus}
            className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 disabled:opacity-50"
            title="Fetch latest status from shipping providers"
          >
            {fetchingStatus ? <FaSpinner className="animate-spin" size={14} /> : <FaSync size={14} />}
            {fetchingStatus ? 'Fetching...' : 'Sync Status'}
          </button>}
          {hasShiprocket && (!fixedProvider || (fixedProvider as string) === 'shiprocket') && (
          <button
            onClick={() => handleReconcile('shiprocket')}
            disabled={reconciling}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50"
            title="Pull in shipments booked straight in the Shiprocket dashboard"
          >
            {reconciling ? <FaSpinner className="animate-spin" size={14} /> : <FaLink size={14} />}
            {reconciling ? 'Reconciling...' : 'Reconcile with Shiprocket'}
          </button>
          )}
        </div>
      </div>

      {loadError && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
          <span>{loadError}</span>
          <button onClick={() => fetchShipments()} className="rounded-md border border-red-300 bg-white px-3 py-1 text-xs font-medium hover:bg-red-100">
            Try again
          </button>
        </div>
      )}

      {showFigures && <ShipmentFigures dates={figureDates} readOrders={hasPerm('orders.read')} />}

      <ActNow
        counts={statusCounts}
        onOpen={setActiveTab}
        hasCarrier={!providersKnown || providers.length > 0}
        toBookHint={carrierName ? 'Every order with nothing booked yet, for any carrier' : undefined}
        ndrWaiting={ndrWaiting}
      />

      {/* Filters - ABOVE the tabs */}
      <ShipmentFilters
        statusFilter={statusFilter}
        onStatusChange={status => {
          const tab = TAB_TYPES.find(t => t !== 'pending_orders' && TAB_STATUS[t] === status);
          setActiveTab(tab ?? 'all_booked', tab ? '' : status);
        }}
        courier={courierText}
        couriers={couriers}
        onCourierChange={setCourierText}
        onReset={() => {
          setQuery(''); setSearchText(''); setCourierText(''); setCourierName('');
          setWarehouseFilter(''); setProviderFilter(fixedProvider ?? ''); setStartDate(''); setEndDate('');
          setFollowUpDue(false);
          periodChanging();
          const next = new URLSearchParams(searchParams);
          for (const key of ['shipment_status', 'period', 'sort', 'from', 'to']) next.delete(key);
          // The tab stays (Ready to Pick stays Ready to Pick); only the filters are cleared.
          writeAddress(next);
        }}
        warehouseFilter={warehouseFilter}
        providerFilter={providerFilter}
        startDate={startDate}
        endDate={endDate}
        warehouses={warehouses}
        providers={filterProviders}
        onWarehouseChange={(warehouseId) => {
          setWarehouseFilter(warehouseId);
          setPagination(prev => ({ ...prev, page: 1 }));
        }}
        onProviderChange={(provider) => {
          if (fixedProvider) return;
          setProviderFilter(provider);
          setPagination(prev => ({ ...prev, page: 1 }));
        }}
        providerLocked={!!fixedProvider}
        followUpDue={followUpDue}
        onFollowUpDueChange={fixedProvider ? (on) => {
          setFollowUpDue(on);
          setSelectedShipments([]);
          setPagination(prev => ({ ...prev, page: 1 }));
        } : undefined}
        onStartDateChange={(date) => {
          setBookedDays(date, endDate);
          setPagination(prev => ({ ...prev, page: 1 }));
        }}
        onEndDateChange={(date) => {
          setBookedDays(startDate, date);
          setPagination(prev => ({ ...prev, page: 1 }));
        }}
        search={searchText}
        onSearchChange={setSearchText}
        searchNote={activeTab !== 'pending_orders' && query && searchLocal
          ? 'The server does not search the whole board yet, so only the parcels on this page are searched.'
          : null}
        notApplied={activeTab === 'pending_orders'}
        // GS-DATES-1: a carrier's board picks a period and a date sort here instead of the two date fields.
        dateControl={fixedProvider ? (
          <div className="col-span-2 flex min-w-0 flex-wrap items-end gap-3 xl:col-span-4">
          <ShipmentMonth month={month} label="Booking month" onChange={value => {
            periodChanging();
            if (value) period.setPeriod('custom', rangeForMonth(value));
            else period.setPeriod('all');
          }} />
          <PeriodSortBar
            className={activeTab === 'pending_orders' ? 'opacity-60' : undefined}
            filter={period}
            label="Booked"
            onChange={periodChanging}
            disabled={activeTab === 'pending_orders'}
            tip={activeTab === 'pending_orders'
              ? 'To book lists every order still to book, whatever its date, so the period and the sort do not change it. They set the other tabs: their lists, their numbers and the shipping charges shown.'
              : 'The parcels booked in this period, newest or oldest first, and the tab numbers. The Act now tiles above count every parcel still waiting, whatever its date, and a tab whose parcels wait says how many more wait outside the period.'}
          />
          </div>
        ) : undefined}
      />

      {/* Review 1 S2: with Booked days set, the board of every carrier numbers its tabs over those days; it says so. */}
      {!fixedProvider && periodCounts && (
        <p className="mb-1 flex items-center gap-1 text-xs text-gray-600" data-testid="tab-numbers-dated">
          Tab numbers count the parcels booked in these dates
          <InfoTip text="Booked from and Booked to set the list below and the numbers on the tabs. Pending Orders still counts every order to book. The Act now tiles above count every parcel still waiting, whatever its date, and a waiting tab says how many more wait outside these dates." />
        </p>
      )}

      {/* Delivery Status Tabs - BELOW the filters */}
      <ShipmentTabs
        activeTab={activeTab}
        onTabChange={setActiveTab}
        // GS-DATES-1: a carrier's board numbers its tabs over the period; the board of every carrier over its Booked
        // days when set (review 1 S2); with All time, or no days, every date.
        statusCounts={periodCounts ?? statusCounts}
        countsLoaded={countsLoaded}
        hints={carrierName ? {
          pending_orders: `Orders with nothing booked yet. An order has no carrier until it is booked, so this number counts every order waiting, not only ${carrierName} ones. ${canBulkShip ? 'Tick several to book them together, or create a shipment for each.' : 'Create a shipment for each.'}`,
        } : undefined}
      />

      {/* PICKUP-ALL-1: one pickup ask for every parcel the tab and filters match, on every page, not only the ticked.
          Mounted on every tab (review 1 F1): away from Ready to Pick it shows only a run still sending, and when a run
          ends the board on screen and its counts are read again. */}
      {hasPerm('shipments.manage') && (
        <PickupAllButton
          active={activeTab === 'ready_to_pick' && filtersSettled}
          total={activeTab === 'ready_to_pick' ? Number(pagination.total) || 0 : 0}
          filters={(() => { const f = boardFilters(); if (searchLocal) delete f.q; return f; })()}
          localQuery={searchLocal && query ? query : undefined}
          providerNames={providerNames}
          onDone={() => { setSelectedShipments([]); fetchShipments(); }}
        />
      )}

      {/* Tab Content */}
      {activeTab === 'pending_orders' ? (
        <>
          {openingOrder && <p className="mb-2 text-sm text-muted-foreground">Opening the order for booking...</p>}
          {/* Book the ticked orders together: the Orders list's own Create shipments (one copy), starting on this
              board's carrier; the list and the counts are read again after the run. */}
          {canBulkShip && (
            <div className="mb-3 empty:hidden">
              <OrderBulkBar
                rows={visiblePendingOrders}
                selectedIds={selectedOrders}
                onClear={() => setSelectedOrders([])}
                onDone={() => fetchShipments()}
                canManageOrders={false}
                canManageShipments
                startProvider={fixedProvider}
                // The board's warehouse filter, when set, is where Create shipments starts.
                startWarehouseId={warehouseFilter || undefined}
                // Cheapest or fastest per order: Growcord Ship's Bulk shipment prices each one, with these preselected.
                onComparePrices={(ids) => navigate(`/growship/bulk?orders=${ids.map(encodeURIComponent).join(',')}`)}
              />
            </div>
          )}
          <PendingOrdersTable
            orders={visiblePendingOrders}
            onCreateShipment={(orderId) => { if (!openingOrder) openCreateFor(orderId); }}
            selectedIds={canBulkShip ? selectedOrders : undefined}
            onSelect={canBulkShip ? (id, checked) => setSelectedOrders((prev) => (
              checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)
            )) : undefined}
            onSelectAll={canBulkShip ? (checked) => setSelectedOrders(checked ? visiblePendingOrders.map((o) => o._id) : []) : undefined}
          />
        </>
      ) : (
        <>
          {/* GS-DATES-1: this tab's parcels still waiting outside the period, never hidden by it. */}
          {waitingOutside > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900" role="status">
              <span>{`${waitingOutside.toLocaleString('en-IN')} more waiting outside this range`}</span>
              <button
                type="button"
                onClick={() => { periodChanging(); if (fixedProvider) period.setPeriod('all'); else setBookedDays('', ''); }}
                className="rounded-md border border-amber-300 bg-white px-3 py-1 text-xs font-medium hover:bg-amber-100"
              >
                Show all time
              </button>
            </div>
          )}
          {activeTab === 'ndr_failed_delivery' && (
            <p className="mb-2 text-xs text-slate-600">The support queue covers all dates for this provider. Booking filters apply to the shipment table below.</p>
          )}
          {/* FAKE-ATTEMPT-1: the queue (as before, first) or the fake attempts reported, with their counts. */}
          {activeTab === 'ndr_failed_delivery' && (
            <FailedDeliverySwitch view={ndrView} onView={setNdrView} waiting={ndrWaiting} counts={fakeCounts} />
          )}
          {/* NDR-ACT-1: the failed deliveries waiting for an answer, newest try first, above the table (kept). */}
          {activeTab === 'ndr_failed_delivery' && ndrView === 'queue' && (
            <NdrQueue
              rows={shipments}
              canManage={hasPerm('shipments.manage')}
              onAnswer={(shipment, action) => setNdrTarget({ shipment, action })}
              onOpen={setDetailShipmentId}
              refreshKey={ndrReads}
              onWaiting={setNdrWaiting}
              provider={providerFilter || undefined}
              onComplaint={() => { fetchShipments(); setNdrReads((n) => n + 1); }}
              onFollowUpChanged={fixedProvider ? refreshParcelOrders : undefined}
            />
          )}
          {activeTab === 'ndr_failed_delivery' && ndrView === 'fake' && (
            <FakeAttemptList
              canManage={hasPerm('shipments.manage')}
              onOpen={setDetailShipmentId}
              provider={providerFilter || undefined}
              providerNames={providerNames}
              refreshKey={ndrReads}
              onCounts={setFakeCounts}
              onChanged={() => setNdrReads((n) => n + 1)}
            />
          )}

          {/* What the parcels in this view cost to ship: the board's sum over every shipment the tab and filters match. */}
          {chargeTotals && chargeTotals.counted > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border bg-white px-4 py-2.5 text-sm">
              <span>
                Shipping charges for the {chargeTotals.counted.toLocaleString('en-IN')} shipment{chargeTotals.counted === 1 ? '' : 's'} in this view:{' '}
                <strong className="tabular-nums">{chargeTotals.total === null ? 'none recorded' : fmtRupees(chargeTotals.total)}</strong>
              </span>
              {chargeTotals.unknown > 0 && (
                <span className="text-amber-700">
                  {chargeTotals.unknown.toLocaleString('en-IN')} with no charge recorded (manual parcels entered before the charge was asked, or booked outside this admin). Open one to enter it.
                </span>
              )}
              <Link to="/panel/orders/cod-recon" className="ml-auto text-blue-700 hover:underline">COD payouts</Link>
            </div>
          )}

          {canRefresh && (
            <BulkStatus rows={tracked} selected={checked} disabled={!filtersSettled || fetchingStatus}
              onDone={() => { setSelectedShipments([]); setNdrReads(n => n + 1); void fetchShipments(); }} />
          )}

          {/* Bulk actions: booked parcels waiting for their pickup (pickup itself only while none is booked). */}
          <BulkActionsBar
            selectedCount={documentTab ? checked.length : 0}
            onBulkPickup={activeTab === 'ready_to_pick' && !pickupAllRunning
              ? () => { startTask('ship.pickup_book'); setShowBulkPickupModal(true); }
              : undefined}
            onBulkDownloadLabel={handleBulkDownloadLabel}
            onBulkDownloadManifest={handleBulkDownloadManifest}
          />

          <ShipmentTable
            shipments={shipments}
            selectableIds={selectableIds}
            providerNames={providerNames}
            selectedShipments={checked}
            onSelectShipment={(id, checked) => {
              if (checked) {
                setSelectedShipments((prev) => (prev.includes(id) ? prev : [...prev, id]));
              } else {
                setSelectedShipments((prev) => prev.filter(sId => sId !== id));
              }
            }}
            onSelectAll={(checked) => setSelectedShipments(checked ? selectableIds : [])}
            onSchedulePickup={handleSchedulePickup}
            onUpdateStatus={handleUpdateStatus}
            canManage={hasPerm('shipments.manage')}
            onFollowUpChanged={fixedProvider ? refreshParcelOrders : undefined}
            onPrintLabels={(shipmentId) => { startTask('ship.label_print'); setLabelIds([shipmentId]); }}
            onDownloadLabel={async (shipmentId, size) => {
              startTask('ship.label_print');
              try {
                await shipmentsAPI.downloadLabel(shipmentId, size || '4R');
                doneTask('ship.label_print');
              } catch (error: any) {
                console.error('Failed to download label:', error);
                alert(error.response?.data?.message || 'Failed to download label');
              }
            }}
            onDownloadManifest={async (shipmentId) => {
              try {
                await shipmentsAPI.downloadManifest(shipmentId);
              } catch (error: any) {
                console.error('Failed to download manifest:', error);
                alert(error.response?.data?.message || 'Failed to download manifest');
              }
            }}
            onDownloadPickupReceipt={async (shipmentId) => {
              try {
                await shipmentsAPI.downloadPickupReceipt(shipmentId);
              } catch (error: any) {
                console.error('Failed to download pickup receipt:', error);
                alert(error.response?.data?.message || 'Failed to download pickup receipt');
              }
            }}
            onNdrAction={(shipment, action) => setNdrTarget({ shipment, action })}
            onChangePickup={handleChangePickup}
            onViewDetails={setDetailShipmentId}
            notBooked={notBooked}
          />
        </>
      )}

      {/* Pagination */}
      {pagination.pages > 1 && (
        <div className="bg-white rounded-lg shadow mt-6">
          <div className="bg-gray-50 px-4 py-3 flex items-center justify-between border-t border-gray-200">
            <div className="text-sm text-gray-700">
              Showing {((pagination.page - 1) * pagination.limit) + 1} to {Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total} results
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setPagination(prev => ({ ...prev, page: prev.page - 1 }))}
                disabled={pagination.page === 1}
                className="px-3 py-1 border border-gray-300 rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Previous
              </button>
              <button
                onClick={() => setPagination(prev => ({ ...prev, page: prev.page + 1 }))}
                disabled={pagination.page >= pagination.pages}
                className="px-3 py-1 border border-gray-300 rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Pickup Modal */}
      <PickupModal
        isOpen={showBulkPickupModal}
        isBulk={true}
        shipmentCount={checked.length}
        onClose={() => {
          setShowBulkPickupModal(false);
          setPickupDate('');
          setPickupTimeSlot('');
          setPickupNotes('');
        }}
        onSubmit={handleBulkSubmitPickup}
        pickupDate={pickupDate}
        pickupTimeSlot={pickupTimeSlot}
        pickupNotes={pickupNotes}
        onDateChange={setPickupDate}
        onTimeSlotChange={setPickupTimeSlot}
        onNotesChange={setPickupNotes}
        isSubmitting={schedulingBulkPickup}
      />

      {/* Create Shipment Modal (full-featured from OrderDetail) */}
      <ShipmentCreationModal
        isOpen={showCreateShipmentModal}
        onClose={() => {
          setShowCreateShipmentModal(false);
          setSelectedOrder(null);
          setManualTrackingId('');
          setManualCarrierName('');
          setManualTrackingUrl('');
          setCourierRefusal(null);
        }}
        onSubmit={handleCreateShipment}
        loading={creatingShipment}
        selectedShippingProvider={selectedShippingProvider}
        onShippingProviderChange={setSelectedShippingProvider}
        selectedWarehouseId={selectedWarehouseId}
        onWarehouseChange={setSelectedWarehouseId}
        warehouses={warehouses}
        shippingProviders={providers}
        manualTrackingId={manualTrackingId}
        manualCarrierName={manualCarrierName}
        courierRefusal={courierRefusal}
        manualTrackingUrl={manualTrackingUrl}
        onManualTrackingIdChange={setManualTrackingId}
        onManualCarrierNameChange={setManualCarrierName}
        onManualTrackingUrlChange={setManualTrackingUrl}
        orderId={selectedOrder?._id || ''}
        orderItems={selectedOrder?.items || []}
        remainingByKey={remainingByKey}
      />

      {/* Single Pickup Modal */}
      <PickupModal
        isOpen={showPickupModal}
        isBulk={false}
        onClose={() => {
          setShowPickupModal(false);
          setPickupDate('');
          setPickupTimeSlot('');
          setPickupNotes('');
          setSelectedShipment(null);
          setPickupMove(false);
        }}
        isMove={pickupMove}
        onSubmit={handleSubmitPickup}
        pickupDate={pickupDate}
        pickupTimeSlot={pickupTimeSlot}
        pickupNotes={pickupNotes}
        onDateChange={setPickupDate}
        onTimeSlotChange={setPickupTimeSlot}
        onNotesChange={setPickupNotes}
        isSubmitting={schedulingPickup}
      />

      <ReconcileModal
        isOpen={showReconcileModal}
        onClose={() => setShowReconcileModal(false)}
        loading={reconciling}
        result={reconcileResult}
        provider="shiprocket"
        onAttach={(orderId, awb) => handleAttachAwb(orderId, awb, 'shiprocket')}
      />

      <PrintLabelsDialog
        open={!!labelIds}
        shipmentIds={labelIds ?? []}
        names={shipmentNames}
        growcordShipCount={(labelIds ?? []).filter((id) => providerOf(shipments.find((s) => s._id === id)) === 'growcord_ship').length}
        onClose={() => setLabelIds(null)}
        onPrinted={() => doneTask('ship.label_print')}
      />

      <ShipmentDetailDrawer
        shipmentId={detailShipmentId}
        onClose={() => setDetailShipmentId(null)}
        onChanged={() => { fetchShipments(); setNdrReads((n) => n + 1); }}
        providerNames={providerNames}
      />

      <NdrActionDialog
        target={ndrTarget}
        onClose={() => setNdrTarget(null)}
        onDone={() => { fetchShipments(); setNdrReads((n) => n + 1); }}
      />
    </div>
  );
};

export default Shipments;
