import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Truck, Upload, Calculator, Receipt, AlertTriangle, XCircle, Banknote } from 'lucide-react';
import { api, shipmentsAPI, errorText } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { payload } from '@/lib/unwrap';
import { fmtMinor, fmtRupees } from '@/lib/money';
import { formatDate } from '../../utils/date';
import {
  Page, PageHeader, SectionCard, StatCard, StatGrid, TableShell, THead, Th, TBody, Tr, Td, EmptyRow, btn, Chip,
} from '../../components/erp';
import StatusBadge from '../../components/order/StatusBadge';
import { WalletCard, useStoreWallet } from '../../components/growship/WalletCard';
import type { TabType } from '../../components/shipments';
import { canCancelShipment, isRto, returnFactsOf, returnLine, shipmentAwb, shipmentCharge, shipmentCod, shipmentCourier, shipmentValue } from '../../components/shipments/shipmentFacts';
import { cancelShipmentAsked } from '../../components/shipments/cancelShipment';
import {
  ELSEWHERE_CHECKING_TEXT, ELSEWHERE_UNKNOWN_HINT, ELSEWHERE_UNKNOWN_TEXT, NOT_TAKEN_TEXT, bookedElsewhereText,
  elsewhereStates, growshipAPI, isNotEnabled, notTakenBookings, notTakenMatcher, orderNumberOf, type Elsewhere,
  type GsAccount, type GsConsignment,
} from '@/lib/v2/growship';
import { codPayoutsAPI, type CodPayer } from '../payments/data';
import { GROWSHIP_COD_REMITTANCE } from '../../lib/menu';
import { moduleOn, permitted } from '../../components/menu/menuAccess';
import { AreaFigures, type AreaFigure, type DateRangeState } from '../../components/panelAnalytics/AreaFigures';
import { previousRange, useDateRange, type PanelRange } from '../../components/panelAnalytics/DateRangeBar';
import InfoTip from '../../components/common/InfoTip';

const GS = 'growcord_ship' as const;
/** Bookings no courier took shown on the card (each one's order is looked up on the board). */
const NOT_TAKEN_SHOWN = 5;

/** Growcord Ship parcels booked at a courier and not delivered yet (the board read's `onTheWay`, GS-COD-OTW-1), rupees. */
interface NotDelivered {
  parcels: number; value: number; valueUnknown: number; notPickedUp: number;
  cod: number; codParcels: number; codEstimated: number;
}
const notDeliveredOf = (o: any): NotDelivered | null =>
  o && typeof o === 'object'
    ? {
        parcels: Number(o.parcels) || 0, value: Number(o.value_total) || 0, valueUnknown: Number(o.value_unknown) || 0,
        notPickedUp: Number(o.not_picked_up) || 0, cod: Number(o.cod_total) || 0, codParcels: Number(o.cod_parcels) || 0,
        codEstimated: Number(o.cod_estimated) || 0,
      }
    : null;
const parcelsText = (n: number) => `${n.toLocaleString('en-IN')} parcel${n === 1 ? '' : 's'}`;

/**
 * The Growcord Ship board on one tab for the days of `range`: its period is a custom range of those days, or All time
 * (the board opens on This month without one, so a link with no period would show other rows). None for a range the
 * board cannot hold (one end only, or the days the wrong way round).
 */
function gsBoardAt(tab: TabType, range: PanelRange): string | undefined {
  if (!range.from && !range.to) return `/growship/shipments?tab=${tab}&period=all`;
  if (!range.from || !range.to || range.from > range.to) return undefined;
  return `/growship/shipments?${new URLSearchParams({ tab, period: 'custom', from: range.from, to: range.to }).toString()}`;
}

/** The tabs a booked parcel can be in (cancelled parcels have none): their sum is the parcels booked in the days. */
const BOOKED_TABS: TabType[] = [
  'ready_to_pick', 'pickup_scheduled', 'in_transit', 'ndr_failed_delivery', 'delivered', 'rto_in_transit', 'rto_delivered', 'rto_failed',
];

/** One Growcord Ship board read over some days (one row asked): the count of each tab over those days, and their charges. */
interface GsDays {
  counts: Partial<Record<TabType, number>> | null;
  charges: { total: number | null; counted: number; unknown: number } | null;
}
function readGsDays(range: PanelRange): Promise<GsDays> {
  const dated = !!(range.from || range.to);
  return shipmentsAPI.getAll({
    shippingProvider: GS, page: 1, limit: 1,
    ...(range.from ? { startDate: range.from } : {}), ...(range.to ? { endDate: range.to } : {}),
  }).then((r: any): GsDays => {
    // With days the board counts them apart (periodCounts); a reply without that count gives no figure, never the
    // counts of every date shown as the period's.
    const c = dated ? r?.periodCounts : r?.statusCounts;
    const ct = r?.chargeTotals;
    return {
      counts: c && typeof c === 'object' ? c : null,
      charges: ct && typeof ct === 'object'
        ? { total: ct.total == null ? null : Number(ct.total), counted: Number(ct.counted) || 0, unknown: Number(ct.unknown) || 0 }
        : null,
    };
  });
}

/**
 * Two board reads for the strip: the days, and the period of the same length before them (none for all time). A
 * failed read of the days shows no figure; a failed read of the period before only drops the change lines.
 */
function useGsDays(range: PanelRange, enabled: boolean) {
  const prev = useMemo(
    () => (range.from && range.to && range.from > range.to ? null : previousRange(range)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [range.from, range.to],
  );
  const [state, setState] = useState<{ now: GsDays | null; before: GsDays | null; loading: boolean; error: string | null; status: number | null }>(
    { now: null, before: null, loading: enabled, error: null, status: null },
  );
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setState((st) => ({ ...st, loading: true }));
    Promise.all([readGsDays(range), prev ? readGsDays(prev).catch((): GsDays | null => null) : Promise.resolve(null)])
      .then(([now, before]) => { if (live) setState({ now, before, loading: false, error: null, status: null }); })
      .catch((e) => {
        if (live) setState({ now: null, before: null, loading: false, error: errorText(e, 'The parcels could not be read.'), status: Number(e?.response?.status) || null });
      });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to, enabled]);
  return state;
}

const countOf = (c: Partial<Record<TabType, number>> | null | undefined, tab: TabType): number | null =>
  c ? Number(c[tab]) || 0 : null;
const bookedOf = (c: Partial<Record<TabType, number>> | null | undefined): number | null =>
  c ? BOOKED_TABS.reduce((n, t) => n + (Number(c[t]) || 0), 0) : null;

/**
 * Growcord Ship's own figures (ADMIN-BUILD-1 L7, PLAN 3.1): its parcels booked in the days, by where they are now, and
 * their charges, from the Growcord Ship board's own reads, each against the period of the same length before. Each
 * opens the Growcord Ship board on its tab at the same days, where the tab count and the charge line are the same read.
 * The insights panels count every carrier, so they are not used here.
 */
const GsFigures: React.FC<{ dates: DateRangeState }> = ({ dates }) => {
  const r = dates.range;
  const read = useGsDays(r, true);
  const c = read.now?.counts;
  const bc = read.before?.counts;
  const booked = bookedOf(c);
  const inDays = r.from || r.to ? ' in these days' : '';
  const backSoon = countOf(c, 'rto_in_transit');
  const share = (n: number | null) => (n !== null && booked ? `${((n / booked) * 100).toFixed(1)}% of booked` : undefined);
  const ch = read.now?.charges;
  // The board sends no total when no parcel of the days has a charge; with no parcel counted at all that is Rs 0.
  const chargesOf = (x: GsDays['charges'] | undefined): number | null | undefined =>
    x ? (x.total ?? (x.counted === 0 && x.unknown === 0 ? 0 : null)) : undefined;
  const figures: AreaFigure[] = [
    {
      key: 'gs-booked',
      label: <>Booked <InfoTip text={`Growcord Ship parcels booked${inDays}, counted by where they are now. Cancelled parcels are left out here. Opens every Growcord Ship parcel booked${inDays}, so the list also shows cancelled ones.`} /></>,
      linkLabel: 'Booked: open the list',
      value: booked, previous: bookedOf(bc),
      to: gsBoardAt('all_booked', r),
    },
    {
      key: 'gs-delivered',
      label: 'Delivered',
      value: countOf(c, 'delivered'), previous: countOf(bc, 'delivered'),
      to: gsBoardAt('delivered', r),
      sub: share(countOf(c, 'delivered')),
    },
    {
      key: 'gs-failed',
      label: <>Failed delivery <InfoTip text={`Growcord Ship parcels booked${inDays} that wait after a failed delivery attempt right now. Opens the Failed Delivery tab: its table holds exactly these parcels, and the queue above the table covers every date.`} /></>,
      linkLabel: 'Failed delivery: open the list',
      value: countOf(c, 'ndr_failed_delivery'), previous: countOf(bc, 'ndr_failed_delivery'), goodWhen: 'down',
      to: gsBoardAt('ndr_failed_delivery', r),
      sub: share(countOf(c, 'ndr_failed_delivery')),
    },
    {
      key: 'gs-returned',
      label: 'Returned (RTO)',
      value: countOf(c, 'rto_delivered'), previous: countOf(bc, 'rto_delivered'), goodWhen: 'down',
      to: gsBoardAt('rto_delivered', r),
      sub: backSoon ? `${backSoon.toLocaleString('en-IN')} more on the way back` : share(countOf(c, 'rto_delivered')),
    },
    {
      key: 'gs-charges',
      label: <>Shipping charges <InfoTip text={`What Growcord Ship charged for its parcels booked${inDays}, return charges included and cancelled parcels left out. Opens every Growcord Ship parcel booked${inDays}; the charge line above that list is this same figure.`} /></>,
      linkLabel: 'Shipping charges: open the list',
      value: chargesOf(ch), previous: chargesOf(read.before?.charges) ?? null, kind: 'money', goodWhen: 'neutral',
      to: gsBoardAt('all_booked', r),
      sub: ch?.unknown ? `${parcelsText(ch.unknown)} with no charge recorded` : undefined,
    },
  ];
  return (
    <AreaFigures title="Growcord Ship figures" dates={dates} figures={figures} loading={read.loading} error={read.error}
      status={read.status} testId="growship-figures" />
  );
};

/** The board's tabs, in the order a parcel moves, each with its count from the same board read (PICKUP-ALL-1). */
const TABS: Array<{ tab: TabType; label: string }> = [
  { tab: 'pending_orders', label: 'Orders to book' },
  { tab: 'ready_to_pick', label: 'Waiting for pickup' },
  { tab: 'pickup_scheduled', label: 'Pickup booked' },
  { tab: 'in_transit', label: 'On the way' },
  { tab: 'ndr_failed_delivery', label: 'Failed delivery' },
  { tab: 'delivered', label: 'Delivered' },
  { tab: 'rto_in_transit', label: 'Coming back (RTO)' },
  { tab: 'rto_delivered', label: 'Returned (RTO)' },
];

/**
 * Growcord Ship at a glance (owner 26 Nov 2026: a Growcord Ship menu with the complete panel): the wallet its
 * freight comes off with Add money, the account, the latest parcels with the charges so far, cash on delivery still
 * with Growcord Ship, the COD and parcel value not delivered yet (the board read's own totals), open weight disputes,
 * and bookings no courier took (refunded, listed apart, never shown as live parcels). Six reads, once, when the page
 * opens; the counts by status come with the board read (owner, 4 Dec 2026: "in all status tabs show count"). The COD
 * remittance link shows on its own gate, with no read (COD-RTO-1 review 1 N14: the page has the cycle before any
 * statement, so the old one-statement read is gone).
 * SHIP-FALLBACK-1: then one board read per order of the bookings no courier took shown (at most five), so a row the
 * bench already booked on the store's own Shiprocket says so.
 */
const GrowshipOverview: React.FC = () => {
  const { hasPerm, canAccess } = useAuth();
  const canBilling = hasPerm('billing.read');
  // The header links the COD remittance tab on its own gate (COD-RTO-1 review 1 N14: no statement read for it).
  const canCodRemittance = permitted(GROWSHIP_COD_REMITTANCE, { hasPerm, canAccess }) && moduleOn(GROWSHIP_COD_REMITTANCE, { hasPerm, canAccess });
  const { wallet, error: walletError, reload: reloadWallet } = useStoreWallet(canBilling);
  // The strip reads the Growcord Ship board, as the rest of this page does (shipments.read).
  const showFigures = hasPerm('shipments.read');
  const figureDates = useDateRange('30d');

  const [account, setAccount] = useState<GsAccount | null | undefined>(undefined);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [notOn, setNotOn] = useState(false);
  const [recent, setRecent] = useState<any[] | null>(null);
  const [recentTotal, setRecentTotal] = useState<number | null>(null);
  const [charges, setCharges] = useState<{ total: number | null; counted: number; unknown: number } | null>(null);
  const [notDelivered, setNotDelivered] = useState<NotDelivered | null>(null);
  // The board's count of each tab, Growcord Ship's parcels only (the read names the carrier).
  const [tabCounts, setTabCounts] = useState<Partial<Record<TabType, number>> | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [codPayers, setCodPayers] = useState<CodPayer[] | null>(null);
  const [notTaken, setNotTaken] = useState<GsConsignment[]>([]);
  // SHIP-FALLBACK-1: what each shown row's order has now on another account (the bench books the store's own
  // Shiprocket by itself when Growcord Ship cannot), by consignment id; absent while its look-up runs (review 1 N8).
  const [elsewhere, setElsewhere] = useState<Record<string, Elsewhere>>({});
  const [codError, setCodError] = useState<string | null>(null);
  const [disputes, setDisputes] = useState<any | null>(null);
  // Cancel is offered to whoever may change a parcel (POST /shipments/:id/status takes shipments.manage).
  const canManage = hasPerm('shipments.manage');

  // One board read: the latest parcels, how many there are, and the board's own sum of their charges.
  const loadRecent = () =>
    shipmentsAPI.getAll({ shippingProvider: GS, page: 1, limit: 8 })
      .then((r: any) => {
        setListError(null);
        setRecent(Array.isArray(r) ? r : Array.isArray(r?.data) ? r.data : []);
        const t = Number(r?.pagination?.total);
        setRecentTotal(Number.isFinite(t) ? t : null);
        const ct = r?.chargeTotals;
        if (ct && typeof ct === 'object') {
          setCharges({ total: ct.total == null ? null : Number(ct.total), counted: Number(ct.counted) || 0, unknown: Number(ct.unknown) || 0 });
        }
        setNotDelivered(notDeliveredOf(r?.onTheWay));
        const sc = r?.statusCounts;
        if (sc && typeof sc === 'object') setTabCounts(sc);
      })
      // A failed read again keeps the parcels already shown (a first read that fails shows none) and says why.
      .catch((e) => { setRecent((prev) => prev ?? []); setListError(errorText(e, 'The parcels could not be read.')); });

  /** Cancel one parcel (the courier is asked first), then read the parcels and the wallet again (the refund). */
  const cancelOne = async (s: any) => {
    if (await cancelShipmentAsked(s)) {
      loadRecent();
      reloadWallet();
    }
  };

  useEffect(() => {
    // Bookings no courier took: refunded at once, so they are listed apart and never read as live parcels. Each shown
    // row's order is looked up on the board once (at most five reads), so a row the bench already booked on the store's
    // own Shiprocket says so and is never booked again by hand (SHIP-FALLBACK-1).
    if (hasPerm('shipments.read')) {
      notTakenBookings(20)
        .then((list) => {
          setNotTaken(list);
          const shown = list.slice(0, NOT_TAKEN_SHOWN);
          const orders = Array.from(new Set(shown.map(orderNumberOf).filter(Boolean)));
          return Promise.all(
            orders.map((q) =>
              shipmentsAPI.getAll({ q, page: 1, limit: 10 })
                .then((r: any): any[] => (Array.isArray(r) ? r : Array.isArray(r?.data) ? r.data : []))
                // Review 1 N8: a failed look-up reads "Could not check", never "book again".
                .catch((): any[] | null => null),
            ),
          ).then((found) => {
            const byOrder = new Map(orders.map((q, i): [string, any[] | null] => [q, found[i]]));
            setElsewhere(elsewhereStates(shown, byOrder));
          });
        })
        .catch(() => setNotTaken([]));
    }

    growshipAPI.account()
      .then((a) => setAccount(a))
      .catch((e) => { setAccount(null); setNotOn(isNotEnabled(e)); setAccountError(errorText(e, 'The Growcord Ship account could not be read.')); });

    loadRecent();

    if (hasPerm('orders.read')) {
      codPayoutsAPI.awaiting()
        .then((a) => setCodPayers(a.couriers.filter((c) => c.provider === GS)))
        .catch((e) => { setCodPayers([]); setCodError(errorText(e, 'Cash on delivery could not be read.')); });
    }

    api.get('/weight-disputes/summary')
      .then((r) => setDisputes(payload<any>(r)?.totals ?? null))
      .catch(() => setDisputes(null));
    // Read once when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const notTakenOf = notTakenMatcher(notTaken);
  const gsOwed = (codPayers ?? []).reduce((s, p) => s + (Number(p.cod_minor) || 0), 0);
  const gsOwedParcels = (codPayers ?? []).reduce((s, p) => s + (Number(p.parcels) || 0), 0);
  const shipper = account?.shipper ?? null;
  const bookingOff = account?.access?.provider_enabled === false;

  return (
    <Page>
      <PageHeader
        icon={Truck}
        title="Growcord Ship"
        description="One account for every courier: book, track, pay for freight from your wallet and follow cash on delivery."
        actions={
          <>
            <Link to="/growship/bulk" className={btn({ variant: 'primary' })}><Upload /> Bulk shipment</Link>
            <Link to="/growship/rates" className={btn({ variant: 'outline' })}><Calculator /> Rate calculator</Link>
            <Link to="/growship/billing" className={btn({ variant: 'outline' })}><Receipt /> Billing</Link>
            {canCodRemittance && (
              <Link to={GROWSHIP_COD_REMITTANCE.to} title={GROWSHIP_COD_REMITTANCE.tip} className={btn({ variant: 'outline' })}>
                <Banknote /> {GROWSHIP_COD_REMITTANCE.label}
              </Link>
            )}
          </>
        }
      />

      {notOn && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">Growcord Ship is not switched on for this store yet. Switching it on opens the account and its wallet in one step.</span>
          {hasPerm('settings.manage') && <Link to="/settings/shipping" className="font-medium underline">Shipping settings</Link>}
        </div>
      )}
      {bookingOff && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Growcord Ship is switched off for new bookings. Parcels already booked keep moving and tracking. Switch it on in Shipping settings.
        </div>
      )}
      {!notOn && accountError && account === null && (
        <p className="text-sm text-red-600">{accountError}</p>
      )}

      {showFigures && <GsFigures dates={figureDates} />}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <WalletCard wallet={wallet} error={walletError} onChanged={reloadWallet} />
        </div>
        <SectionCard title="Account">
          {account === undefined && <p className="text-sm text-gray-500">Reading the account...</p>}
          {account === null && <p className="text-sm text-gray-500">{notOn ? 'Not switched on.' : 'Not available.'}</p>}
          {account && (
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-gray-500">Name</dt><dd className="font-medium">{shipper?.name || 'Not given'}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-gray-500">Status</dt><dd className="font-medium capitalize">{String(shipper?.status ?? 'Not given').replace(/_/g, ' ')}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-gray-500">Plan</dt><dd className="font-medium">{account.plan?.code || shipper?.plan_code || 'Not given'}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-gray-500">Paid from</dt><dd className="font-medium">{(account.plan?.billing_mode || shipper?.billing_mode) === 'prepaid_wallet' ? 'Wallet, at booking' : String(account.plan?.billing_mode || shipper?.billing_mode || 'Not given').replace(/_/g, ' ')}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-gray-500">Pickup addresses</dt><dd className="font-medium">{Array.isArray(account.locations) ? account.locations.length : 0}</dd></div>
            </dl>
          )}
        </SectionCard>
      </div>

      <section className="space-y-2">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-sm font-semibold text-gray-900">Growcord Ship parcels by status</h2>
          <Link to="/growship/shipments?tab=all_booked&period=all" className="text-sm text-blue-700 hover:underline">
            All parcels{recentTotal != null ? ` (${recentTotal.toLocaleString('en-IN')})` : ''}
          </Link>
        </div>
        {listError && <p className="text-sm text-red-600">{listError}</p>}
        <div className="flex flex-wrap gap-2">
          {TABS.map((t) => (
            <Link key={t.tab} to={t.tab === 'pending_orders' ? `/growship/shipments?tab=${t.tab}` : `/growship/shipments?tab=${t.tab}&period=all`} className={btn({ variant: 'outline', size: 'sm' })}>
              {t.label}{tabCounts ? ` (${(Number(tabCounts[t.tab]) || 0).toLocaleString('en-IN')})` : ''}
            </Link>
          ))}
        </div>
        <p className="text-xs text-gray-500">
          {tabCounts
            ? 'Growcord Ship parcels in each. Orders to book counts every order with nothing booked yet, for any carrier.'
            : 'How many are in each is on the Shipments page.'}
        </p>
      </section>

      {/* One column on a phone and three on a wide screen (two rows), so no amount is cut off or pushes the page sideways. */}
      <StatGrid cols={3} className="grid-cols-1">
        <StatCard
          label="Shipping charges so far"
          value={charges ? (charges.total == null ? 'None yet' : fmtRupees(charges.total)) : '...'}
          sub={charges ? `${charges.counted.toLocaleString('en-IN')} Growcord Ship parcel${charges.counted === 1 ? '' : 's'}${charges.unknown ? `, ${charges.unknown} with no charge recorded` : ''}. By period: Billing and charges.` : undefined}
        />
        {hasPerm('orders.read') && (
          <Link to="/growship/cod-payouts" className="block">
            <StatCard
              label="COD still with Growcord Ship"
              value={codPayers ? fmtMinor(gsOwed) : '...'}
              tone={gsOwed > 0 ? 'warn' : 'default'}
              sub={codError ?? `${gsOwedParcels.toLocaleString('en-IN')} delivered COD parcel${gsOwedParcels === 1 ? '' : 's'} not paid out yet.`}
              className="transition-shadow hover:shadow-md"
            />
          </Link>
        )}
        {/* Owner 2 Dec 2026: the COD still to be collected and the value of the parcels not delivered yet. Booked at a
            courier (a waybill) and not delivered: waiting for pickup, on the way, out for delivery or a failed attempt. */}
        <StatCard
          label="COD not delivered yet"
          value={notDelivered ? fmtRupees(notDelivered.cod) : '...'}
          sub={notDelivered
            ? `${parcelsText(notDelivered.codParcels)} with cash on delivery, booked and not delivered yet.${notDelivered.codEstimated ? ` ${notDelivered.codEstimated} estimated from the saved COD amount.` : ''}`
            : undefined}
        />
        <StatCard
          label="Parcels not delivered yet"
          value={notDelivered ? fmtRupees(notDelivered.value) : '...'}
          sub={notDelivered
            ? `Parcel value of ${parcelsText(notDelivered.parcels)}, COD and prepaid.${notDelivered.notPickedUp ? ` ${notDelivered.notPickedUp.toLocaleString('en-IN')} not picked up yet.` : ''}${notDelivered.valueUnknown ? ` ${notDelivered.valueUnknown.toLocaleString('en-IN')} with no value recorded.` : ''}`
            : undefined}
        />
        <Link to="/panel/orders/weight-disputes" className="block">
          <StatCard
            label="Weight disputes open"
            value={disputes ? (Number(disputes.open ?? 0) + Number(disputes.disputing ?? 0)).toLocaleString('en-IN') : '...'}
            tone={disputes && Number(disputes.closingSoon ?? disputes.closing_soon ?? 0) > 0 ? 'bad' : 'default'}
            sub={disputes
              ? `${fmtMinor(disputes.atStakeMinor ?? disputes.at_stake_minor ?? 0)} at stake, every courier.${Number(disputes.closingSoon ?? disputes.closing_soon ?? 0) > 0 ? ` ${disputes.closingSoon ?? disputes.closing_soon} closing soon.` : ''}`
              : undefined}
            className="transition-shadow hover:shadow-md"
          />
        </Link>
      </StatGrid>

      <SectionCard
        title="Latest Growcord Ship parcels"
        flush
        action={<Link to="/growship/shipments?tab=all_booked&period=all" className="text-sm text-blue-700 hover:underline">Open the board</Link>}
      >
        <TableShell className="rounded-none border-0 shadow-none">
          <table className="w-full text-sm">
            <THead>
              <Th>Booked</Th><Th>Order</Th><Th>AWB</Th><Th>Courier</Th><Th>Status</Th>
              <Th num>Order value</Th><Th num>COD</Th><Th num>Charge</Th>
              {canManage && <Th />}
            </THead>
            <TBody>
              {recent === null && <EmptyRow colSpan={canManage ? 9 : 8}>Reading...</EmptyRow>}
              {recent && recent.length === 0 && <EmptyRow colSpan={canManage ? 9 : 8}>No parcel has been booked with Growcord Ship yet.</EmptyRow>}
              {(recent ?? []).map((s) => {
                const order = Array.isArray(s.orders) ? s.orders[0] : null;
                const charge = shipmentCharge(s);
                const refused = notTakenOf(s);
                const value = shipmentValue(s);
                const cod = shipmentCod(s);
                // RTO-REASON-1: why a parcel came back, from Ship's reading of it.
                const returned = isRto(s.status) ? returnFactsOf(s) : null;
                return (
                  <Tr key={s._id || s.id}>
                    <Td muted>{formatDate(s.createdAt ?? s.created_at, 'dd MMM, HH:mm', '')}</Td>
                    <Td>{order ? <Link to={`/orders/${order._id || order.id}`} className="text-blue-700 hover:underline">{order.orderId || order.order_id}</Link> : (s.shipmentNumber || '')}</Td>
                    <Td className="font-mono text-xs">{shipmentAwb(s) || <span className="text-gray-400">None yet</span>}</Td>
                    <Td>{shipmentCourier(s) || ''}</Td>
                    <Td>
                      {refused ? <Chip tone="neutral">{NOT_TAKEN_TEXT}</Chip> : s.status ? <StatusBadge status={s.status} type="shipment" className="text-xs" /> : null}
                      {!refused && returned && (
                        <div className="text-xs text-red-800 mt-1 max-w-[220px]" title={returned.reason ? `Courier's words: ${returned.reason}` : undefined}>
                          {returnLine(returned, s.status)}
                        </div>
                      )}
                    </Td>
                    <Td num>
                      {value.order !== null ? fmtRupees(value.order) : value.parcel !== null ? fmtRupees(value.parcel) : ''}
                      {value.partial && value.parcel !== null && (
                        <div className="text-[11px] text-gray-500">this parcel {fmtRupees(value.parcel)}</div>
                      )}
                    </Td>
                    <Td num>{cod !== null ? fmtRupees(cod) : <span className="text-xs text-gray-500">Prepaid</span>}</Td>
                    <Td num>{refused ? <span className="text-xs text-gray-500">Refunded</span> : charge ? fmtRupees(charge.total) : ''}</Td>
                    {canManage && (
                      <Td className="text-right">
                        {!refused && canCancelShipment(s) && (
                          <button
                            type="button"
                            onClick={() => cancelOne(s)}
                            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 hover:text-red-700"
                            title="Cancel this shipment: the courier is asked to cancel it first, and Growcord Ship gives the charge back to your wallet"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Cancel
                          </button>
                        )}
                      </Td>
                    )}
                  </Tr>
                );
              })}
            </TBody>
          </table>
        </TableShell>
      </SectionCard>

      {notTaken.length > 0 && (
        <SectionCard
          title="Bookings no courier took"
          description="Growcord Ship gave the money back at once. These are not Growcord Ship parcels. A row the warehouse already booked on another courier says so; book any other order again when ready."
          flush
        >
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead><Th>Tried</Th><Th>Order</Th><Th>To</Th><Th>State</Th><Th num>Amount</Th></THead>
              <TBody>
                {notTaken.slice(0, NOT_TAKEN_SHOWN).map((c) => {
                  // Absent while the look-up runs (review 1 N8).
                  const state: Elsewhere | undefined = elsewhere[c.id];
                  return (
                    <Tr key={c.id}>
                      <Td muted>{formatDate(c.created_at, 'dd MMM, HH:mm', '')}</Td>
                      <Td>{c.shipper_reference || c.consignment_number || ''}</Td>
                      <Td className="text-xs">{c.destination_pincode || ''}</Td>
                      <Td>
                        {state === undefined ? (
                          <Chip tone="neutral">{ELSEWHERE_CHECKING_TEXT}</Chip>
                        ) : state === 'unknown' ? (
                          <>
                            <Chip tone="amber">{ELSEWHERE_UNKNOWN_TEXT}</Chip>
                            <div className="text-xs text-gray-500 mt-1">{ELSEWHERE_UNKNOWN_HINT}</div>
                          </>
                        ) : state === 'none' ? (
                          <Chip tone="neutral">{NOT_TAKEN_TEXT}</Chip>
                        ) : (
                          <>
                            <Chip tone="green">{bookedElsewhereText(state)}</Chip>
                            <div className="text-xs text-gray-500 mt-1">
                              {[state.courier, `AWB ${state.awb}`].filter(Boolean).join(', ')}
                            </div>
                          </>
                        )}
                      </Td>
                      <Td num className="text-gray-500">{c.sell_with_gst != null ? `${fmtRupees(c.sell_with_gst)} back` : ''}</Td>
                    </Tr>
                  );
                })}
              </TBody>
            </table>
          </TableShell>
        </SectionCard>
      )}
    </Page>
  );
};

export default GrowshipOverview;
