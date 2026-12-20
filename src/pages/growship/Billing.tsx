import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Receipt, Loader2, FileDown, RefreshCw } from 'lucide-react';
import { errorText, billingAPI, blobErrorMessage } from '../../services/api';
import { saveBlob } from '@/lib/saveBlob';
import InfoTip from '@/components/common/InfoTip';
import { getStatusLabel } from '../../components/order/StatusBadge';
import { useAuth } from '../../contexts/AuthContext';
import {
  isShipRefund, linkMoves, walletForParcels, walletGap, type ParcelWallet, type WalletMove,
} from '@/lib/growshipWallet';
import { readMovesSince } from '@/lib/growshipWalletRead';
import { fmtRupees } from '@/lib/money';
import { downloadCsv, type CsvColumn } from '@/lib/csv';
import { formatDate, todayIso } from '../../utils/date';
import { addDays, monthName } from '../../components/dashboard/periods';
import { ShipmentMonth, rangeForMonth, wholeMonthOf, validMonth } from '../../components/shipments/ShipmentMonth';
import { useUrlFilters } from '../payments/common';
import {
  Page, PageHeader, SectionCard, StatCard, StatGrid, TableShell, THead, Th, TBody, Tr, Td, EmptyRow, Btn, FilterBar, Chip,
} from '../../components/erp';
import { PeriodSortBar, usePeriodFilter } from '../../hooks/usePeriodFilter';
import {
  chargeSplit, finalAmount, finalGst, growshipAPI, gsStatusText, gramsText, isCancelled, neverCharged, readConsignments, readWalletLegs,
  type GsChargeSplit, type GsConsignment, type GsWalletLeg,
} from '@/lib/v2/growship';

const PAGE_SIZE = 25;
/** Parcels are read 200 at a time (the door's most) up to this many for the totals and the file. */
const READ_CAP = 2000;
/** "CSV with charge lines" reads the lines of at most this many parcels (the newest of the period). */
const LINES_CAP = 200;
/** The wallet is read from this many days before the period, only to link a refund to a charge across its start. */
const PAIR_DAYS = 7;
/** The wallet check reads at most this many movements (every category, newest first). */
const MOVES_CAP = 5000;

/** One Growcord Ship tax invoice as the store sees it (the summary of a billing invoice of kind ship). */
interface ShipInvoiceRow {
  id: string; invoice_number: string; total: number; gst: number;
  period: { label: string; from?: string }; status: string;
  tax_invoice: { available: boolean; date?: string } | null;
}

/**
 * SHIP-INV-1: the store's monthly Growcord Ship GST tax invoices, with the parcel list behind each. Read when the
 * screen opens, only with billing.read; without it the card says so in words. Never a Pay button: a Ship invoice is
 * raised already paid from the wallet.
 */
const ShipTaxInvoices: React.FC<{ canBilling: boolean; revision: number; onMonth: (month: string) => void }> = ({ canBilling, revision, onMonth }) => {
  const [values, apply] = useUrlFilters(['billing_month'] as const);
  const month = validMonth(values.billing_month) ? values.billing_month : '';
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<ShipInvoiceRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setErr(null); setRows(null);
    if (!canBilling) return;
    let live = true;
    billingAPI.getInvoices({ kind: 'ship', ...(month ? { billing_month: month } : {}) })
      .then((r: any) => {
        if (!live) return;
        const list: any[] = Array.isArray(r) ? r : r?.invoices;
        if (!Array.isArray(list)) throw new Error('Invoice data is unavailable.');
        setRows(list.map(i => i.summary).filter(x => x?.kind === 'ship' && (!month || x.period?.from?.slice(0, 7) === month)));
      })
      .catch((e: any) => { if (live) { setRows([]); setErr(errorText(e)); } });
    return () => { live = false; };
  }, [canBilling, month, revision]);

  const filtered = rows?.filter(r => String(r.invoice_number).toLowerCase().includes(search.trim().toLowerCase()));

  const get = async (kind: 'tax' | 'parcels', r: ShipInvoiceRow) => {
    setBusy(`${kind}:${r.id}`); setErr(null);
    try {
      const blob = kind === 'tax' ? await billingAPI.downloadTaxInvoice(r.id) : await billingAPI.downloadParcelList(r.id);
      saveBlob(blob, kind === 'tax' ? `growcord-ship-tax-invoice-${r.invoice_number}.pdf` : `growcord-ship-parcels-${r.invoice_number}.pdf`);
    } catch (e) {
      setErr(await blobErrorMessage(e, kind === 'tax' ? 'The tax invoice could not be downloaded.' : 'The parcel list could not be downloaded.'));
    } finally { setBusy(null); }
  };

  return (
    <SectionCard
      title={<span>Shipping bills <InfoTip text="These are the store's monthly GrowShip courier charges. Download the parcel list to see which charges were included in a bill." /></span>}
      description="An invoice can include earlier shipments completed or billed later. Use its parcel list to reconcile the wallet."
    >
      {!canBilling ? (
        <p className="text-sm text-gray-700">Your login cannot see tax invoices. Ask the store owner to give you the billing view permission.</p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <ShipmentMonth label="Invoice month" month={month}
              onChange={m => { apply({ billing_month: m }); setSearch(''); }} />
            <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-700">
              Invoice number
              <input value={search} onChange={e => setSearch(e.target.value)} type="search" placeholder="Find a bill"
                className="h-9 rounded-md border bg-white px-3 text-sm font-normal" />
            </label>
            {month && <Btn variant="outline" onClick={() => { apply({ billing_month: '' }); setSearch(''); }}>Recent invoices</Btn>}
            {month && <Btn variant="outline" onClick={() => onMonth(month)}>Match booking month</Btn>}
          </div>
          {!month && <p className="mb-3 text-xs text-slate-600">Showing up to 60 recent bills. Choose an invoice month to see older bills.</p>}
          {err && <p className="mb-2 text-sm text-red-700" role="alert">{err}</p>}
          {rows === null && <p className="py-3 text-sm text-slate-600" role="status">Loading invoices...</p>}
          {!err && rows?.length === 0 && <p className="py-3 text-sm text-slate-600" role="status">
            {month ? 'No shipping invoice found for ' + monthName(month, true) + '.' : 'No GrowShip bill has been issued yet.'} Completed deliveries and returns can appear in a later billing period.
          </p>}
          {!!rows?.length && !filtered?.length && <p className="py-3 text-sm text-slate-600" role="status">No invoice matches that number.</p>}
          {!!filtered?.length && (
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead><Th>Month</Th><Th>Invoice</Th><Th>Status</Th><Th>GST</Th><Th>Total</Th><Th>Files</Th></THead>
              <TBody>
                {filtered?.map((r) => (
                  <Tr key={r.id}>
                    <Td>{r.period.label}</Td>
                    <Td>
                      <div className="font-medium">{r.invoice_number}</div>
                      {r.tax_invoice?.date && <div className="text-xs text-slate-500">Issued {formatDate(r.tax_invoice.date, 'dd MMM yyyy', '')}</div>}
                    </Td>
                    <Td><Chip tone={r.status === 'paid' ? 'green' : 'neutral'}>{r.status ? getStatusLabel('billing', r.status) : 'Not known'}</Chip></Td>
                    <Td>{fmtRupees(r.gst)}</Td>
                    <Td>{fmtRupees(r.total)}</Td>
                    <Td>
                      <div className="flex flex-wrap gap-2">
                        <Btn variant="outline" disabled={!r.tax_invoice?.available || !!busy} title={r.tax_invoice?.available ? 'Download tax invoice' : 'Tax invoice is not yet available'} onClick={() => get('tax', r)}>
                          {busy === `tax:${r.id}` ? <Loader2 className="animate-spin" /> : <FileDown />} Download GST invoice
                        </Btn>
                        <Btn variant="outline" disabled={!!busy} onClick={() => get('parcels', r)}>
                          {busy === `parcels:${r.id}` ? <Loader2 className="animate-spin" /> : <FileDown />} Parcel list (PDF)
                        </Btn>
                      </div>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </table>
          </TableShell>
          )}
        </>
      )}
    </SectionCard>
  );
};

const money = (n: number | null | undefined) => (n == null ? '' : fmtRupees(n));
const sum = (rows: GsConsignment[], f: (c: GsConsignment) => number | null | undefined) =>
  Math.round(rows.reduce((s, c) => s + (Number(f(c)) || 0), 0) * 100) / 100;


/**
 * What Growcord Ship charged, parcel by parcel, for a period (owner 26 Nov 2026: "billing details charges and
 * other details"): freight, the COD fee, return charges and other lines from each parcel's own charge lines,
 * GST, the amount at booking and the final amount, with totals and a CSV. Read from Growcord Ship's own parcel
 * list (`GET /api/v2/ship/consignments`); the charge lines of the parcels on screen are read as they show.
 * Each parcel is checked against the wallet (owner 27 Nov 2026: "data in wallet and billing isn't matching"): what
 * the wallet took and gave back for its order number (lib/growshipWallet.ts walletForParcels) against its Final; a
 * parcel that differs says so in its row and the page says how many. Amounts are shown as recorded, never changed.
 */
const GrowshipBilling: React.FC = () => {
  const { hasPerm } = useAuth();
  // The parcels are Growcord Ship's own record (shipments.read); the refunds are the wallet's (billing.read, the page gate).
  const canShip = hasPerm('shipments.read');
  const canBilling = hasPerm('billing.read');
  const [revision, setRevision] = useState(0);
  // Freight, COD fee, Return and Other show by default, as live; the box only hides them.
  const [showSplit, setShowSplit] = useState(true);
  // GS-DATES-1 (owner 6 Dec 2026): the period and the order of the parcels, kept in the address; This month, newest
  // first. All time has no first day (the parcels are read to the cap, the wallet back to its own) and ends today.
  const period = usePeriodFilter();
  const today = todayIso();
  const range = useMemo(() => ({ from: period.from, to: period.to || today }), [period.from, period.to, today]);
  /** A week before the period, to link a refund to a charge across its start; '' when the period has no start. */
  const pairFrom = range.from ? addDays(range.from, -PAIR_DAYS) : '';
  /** Parcel id to what the wallet got back for it, in rupees (a refunded booking is not paid). */
  const [refundOf, setRefundOf] = useState<Map<string, number>>(new Map());
  const [rows, setRows] = useState<GsConsignment[] | null>(null);
  /** The wallet's movements from a week before the period to today, and Ship's own record of them; null when not read. */
  const [wallet, setWallet] = useState<{ moves: WalletMove[]; legs: GsWalletLeg[]; capped: boolean } | null>(null);
  const [walletError, setWalletError] = useState(false);
  const [capped, setCapped] = useState(false);
  /** Not every one of Growcord Ship's own wallet records for these days was read (readWalletLegs). */
  const [legsCapped, setLegsCapped] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [details, setDetails] = useState<Record<string, GsConsignment>>({});
  const [fileBusy, setFileBusy] = useState<string | null>(null);
  const [fileNote, setFileNote] = useState<string | null>(null);
  const asked = useRef(new Map<string, Promise<void>>());
  const generation = useRef(0);
  const [lineError, setLineError] = useState(false);
  /** Every parcel read whole so far (the state above draws the table; this is what a file is built from). */
  const known = useRef<Record<string, GsConsignment>>({});

  useEffect(() => {
    let live = true;
    const token = ++generation.current;
    known.current = {}; asked.current.clear(); setDetails({}); setLineError(false); setFileNote(null); setFileBusy(null);
    setRows(null); setError(null); setPage(1); setCapped(false); setLegsCapped(false); setWallet(null); setWalletError(false);
    if (!canShip) { setRows([]); setError('You need shipment access to view parcel charges.'); return () => { live = false; }; }
    (async () => {
      const { items: out, capped: cut } = await readConsignments({ from: range.from, to: range.to }, READ_CAP);
      if (!live || token !== generation.current) return;
      if (cut) setCapped(true);
      if (!out.length) { setRows([]); setRefundOf(new Map()); return; }
      // The wallet, every category (a correction is an adjustment or a manual credit), from a week before the period
      // (to link a refund to a charge across its start) to today (a refund or a correction can come later). Ship's own
      // record of the movements is read for the period with the same week each side (a refund pairs with its charge
      // within it), at the wallet's own cap, not only its newest 200 (GS-AUDIT-P).
      const [shipLegs, back] = await Promise.all([
        canBilling ? readWalletLegs({ from: pairFrom, to: addDays(range.to, PAIR_DAYS) }, MOVES_CAP)
          .catch(() => ({ legs: [] as GsWalletLeg[], capped: true }))
          : Promise.resolve({ legs: [] as GsWalletLeg[], capped: false }),
        canBilling
          ? readMovesSince('', pairFrom, { cap: MOVES_CAP }).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!live || token !== generation.current) return;
      const legs = shipLegs.legs;
      // What came back to the wallet for each parcel itself (its Final is the booking less it): Ship's own refund
      // records by parcel, else the wallet's Growcord Ship refunds by the parcel's number (a cancel names it).
      const refunds = new Map<string, number>();
      for (const l of legs) {
        if (l.leg === 'refund' && l.consignment_id && Number(l.amount) > 0) {
          refunds.set(String(l.consignment_id), (refunds.get(String(l.consignment_id)) ?? 0) + Number(l.amount));
        }
      }
      const hasRefund = new Set(refunds.keys());
      const byNumber = new Map(out.map((c) => [String(c.consignment_number ?? ''), c.id]));
      for (const r of back?.rows ?? []) {
        const id = r.reference ? byNumber.get(String(r.reference)) : undefined;
        if (id && isShipRefund(r) && !hasRefund.has(id)) {
          refunds.set(id, (refunds.get(id) ?? 0) + Number(r.amount));
        }
      }
      if (live) {
        setRefundOf(refunds);
        // A partial record would warn wrongly: the wallet check waits, and the page says why.
        setWallet(back ? { moves: back.rows, legs, capped: back.capped || shipLegs.capped } : null);
        setLegsCapped(shipLegs.capped);
        setWalletError(canBilling && !back);
        setRows(out);
      }
    })().catch((e) => { if (live) { setRows([]); setError(errorText(e, 'Growcord Ship could not be read.')); } });
    return () => { live = false; generation.current++; };
  }, [range.from, range.to, canShip, canBilling, revision]);

  const refunded = (c: GsConsignment) => Math.round((refundOf.get(c.id) ?? 0) * 100) / 100;
  /** A parcel that was not paid for in the end: cancelled (its fee only), no courier took it, or refunded. */
  const notCharged = (c: GsConsignment) => isCancelled(c) || neverCharged(c) || refunded(c) > 0;
  /** Why a parcel's booking amount is not what it cost, in words (also the CSV's note). */
  const noteOf = (c: GsConsignment): string => (neverCharged(c)
    ? 'No courier took it: nothing was charged, the money went back to the wallet.'
    : isCancelled(c) ? 'Cancelled: the freight went back to the wallet less the cancellation fee.'
      : refunded(c) > 0 ? `Refunded ${fmtRupees(refunded(c))} to the wallet.` : '');

  const all = rows ?? [];
  // GS-DATES-1: the table and the file list the parcels by the day they were booked, in the order picked; `all` stays
  // newest first, as read (the totals and the wallet check do not depend on the order).
  const sorted = useMemo(() => {
    const at = (c: GsConsignment) => Date.parse(String(c.created_at ?? '')) || 0;
    return [...(rows ?? [])].sort(period.sort === 'oldest' ? (a, b) => at(a) - at(b) : (a, b) => at(b) - at(a));
  }, [rows, period.sort]);
  const shown = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));

  // Share in-flight reads across the visible page and a simultaneous CSV export.
  // Discard obsolete work on any period change. One state update per batch avoids
  // running the wallet reconciliation for each completed detail request.
  const readDetails = async (ids: string[]) => {
    const token = generation.current;
    const todo = ids.filter(id => !known.current[id]);
    if (!todo.length) return;
    const pool = asked.current;
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(3, todo.length) }, async () => {
      while (token === generation.current && next < todo.length) {
        const id = todo[next++];
        if (known.current[id]) continue;
        const read = pool.get(id) ?? growshipAPI.consignment(id).then(d => {
          if (token === generation.current) known.current[id] = d;
        }).catch(() => {
          if (token === generation.current) setLineError(true);
        }).finally(() => { if (token === generation.current) pool.delete(id); });
        pool.set(id, read);
        await read;
      }
    }));
    if (token === generation.current) setDetails({ ...known.current });
  };
  // Most list rows already contain the final amount and GST. Full breakdowns
  // are optional. Cancellation fees and missing totals still need a detail read.
  useEffect(() => {
    if (!rows) return;
    const needed = shown.filter(c => !neverCharged(c) && (showSplit || finalAmount(c) == null || (!isCancelled(c) && finalGst(c) == null)));
    void readDetails(needed.map(c => c.id));
  }, [rows, page, period.sort, showSplit]); // eslint-disable-line react-hooks/exhaustive-deps

  const splitIn = (m: Record<string, GsConsignment>, c: GsConsignment): GsChargeSplit | null => (m[c.id] ? chargeSplit(m[c.id].charges) : null);
  /**
   * What the parcel finally cost (lib/v2/growship.ts finalAmount): a cancelled parcel only its cancellation fee
   * (null until its lines are read), one no courier took nothing, otherwise the final or the booking plus changes.
   */
  const finalIn = (m: Record<string, GsConsignment>, c: GsConsignment): number | null => {
    const back = refunded(c);
    const own = finalAmount(c, m[c.id]);
    if (back > 0 && !neverCharged(c) && (own == null || !isCancelled(c)) && c.sell_with_gst != null) {
      return Math.max(0, Math.round((c.sell_with_gst - back) * 100) / 100);
    }
    return own;
  };

  /**
   * The final's part before GST: the backend's charged figure less the GST inside it. Null when either is not
   * known, or when the final is not the charged figure (a refund kept part, a cancellation fee). Never prorated.
   */
  const beforeGstOf = (m: Record<string, GsConsignment>, c: GsConsignment, f: number): number | null => {
    if (isCancelled(c)) return null;
    const total = finalAmount(c, m[c.id]);
    const g = finalGst(c, m[c.id]);
    if (total == null || g == null || Math.abs(total - f) >= 0.005) return null;
    return Math.round((total - g) * 100) / 100;
  };

  /**
   * Each parcel against the wallet, with the Finals known in `m`: what the wallet took and gave back for its order
   * (parcels of one order together), the warning when that differs from the Final, and the totals of the check. Null
   * when the wallet was not read, or had more movements than were read (a partial wallet would warn wrongly). A
   * parcel paid at the counter does not go through the wallet and is not checked.
   */
  const walletCheckIn = (m: Record<string, GsConsignment>) => {
    if (!wallet || wallet.capped || !rows) return null;
    const links = linkMoves(wallet.moves, wallet.legs, rows.map((c) => String(c.shipper_reference ?? '').trim()).filter(Boolean));
    const of = walletForParcels(rows, wallet.moves, wallet.legs, links, range);
    const byId = new Map(rows.map((c) => [c.id, c]));
    const gaps = new Map<string, ReturnType<typeof walletGap>>();
    const seen = new Set<ParcelWallet>();
    let differ = 0; let unknown = 0; let backC = 0; let netC = 0; let finalC = 0;
    for (const w of of.values()) {
      if (seen.has(w)) continue;
      seen.add(w);
      backC += Math.round(w.back * 100);
      const parcels = w.parcels.map((id) => byId.get(id)).filter(Boolean) as GsConsignment[];
      if (parcels.some((c) => c.payment_mode === 'counter_paid')) continue;
      const gap = walletGap(w, parcels.map((c) => finalIn(m, c)));
      for (const id of w.parcels) gaps.set(id, gap);
      if (gap.final == null) { unknown += parcels.length; continue; }
      if (gap.differs) differ += parcels.length;
      netC += Math.round(w.net * 100);
      finalC += Math.round(gap.final * 100);
    }
    return { of, gaps, differ, unknown, back: backC / 100, net: netC / 100, finals: finalC / 100 };
  };
  const check = useMemo(() => walletCheckIn(details), [wallet, rows, details, refundOf, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * The totals agree with the Final column: what was paid is each parcel's final (a kept cancellation fee counts, a
   * refunded booking counts only what was kept, a booking no courier took counts nothing), split into before GST and
   * GST in that parcel's own share. A final not known yet (a cancel whose fee is not read) is counted apart.
   */
  const totals = useMemo(() => {
    let paid = 0; let before = 0; let unknown = 0; let noSplit = 0; let split = 0;
    const counted = all.filter((c) => !neverCharged(c));
    for (const c of counted) {
      const f = finalIn(details, c);
      if (f == null) { unknown += 1; continue; }
      paid += f;
      const b = beforeGstOf(details, c, f);
      if (b == null) { noSplit += 1; } else { before += b; split += f; }
    }
    const kept = counted.filter((c) => !notCharged(c));
    return {
      parcels: all.length,
      cancelled: all.filter(isCancelled).length,
      uncharged: all.filter(neverCharged).length,
      refundedOnly: all.filter((c) => !isCancelled(c) && !neverCharged(c) && refunded(c) > 0).length,
      booked: sum(counted, (c) => c.sell_with_gst),
      paid: Math.round(paid * 100) / 100,
      before: Math.round(before * 100) / 100,
      gst: Math.round((split - before) * 100) / 100,
      noSplit,
      unknown,
      cod: sum(kept.filter((c) => c.payment_mode === 'cod'), (c) => c.cod_amount),
    };
  }, [all, refundOf, details]); // eslint-disable-line react-hooks/exhaustive-deps

  const columnsFor = (m: Record<string, GsConsignment>, w: ReturnType<typeof walletCheckIn>): CsvColumn<GsConsignment>[] => [
    { key: 'created_at', label: 'Booked', format: (c) => formatDate(c.created_at, 'yyyy-MM-dd HH:mm', '') },
    { key: 'consignment_number', label: 'Growcord Ship number', format: (c) => c.consignment_number ?? '' },
    { key: 'awb', label: 'AWB', format: (c) => c.awb ?? '' },
    { key: 'shipper_reference', label: 'Order or reference', format: (c) => c.shipper_reference ?? '' },
    { key: 'destination_pincode', label: 'To pincode', format: (c) => c.destination_pincode ?? '' },
    { key: 'zone_code', label: 'Zone', format: (c) => c.zone_code ?? '' },
    { key: 'chargeable_weight_g', label: 'Charged weight (g)', format: (c) => c.chargeable_weight_g ?? '' },
    { key: 'payment_mode', label: 'Payment', format: (c) => (c.payment_mode === 'cod' ? 'COD' : 'Prepaid') },
    { key: 'cod_amount', label: 'COD to collect', format: (c) => (c.payment_mode === 'cod' && c.cod_amount != null ? c.cod_amount.toFixed(2) : '') },
    { key: 'status', label: 'Status', format: (c) => gsStatusText(c.board_status || c.status) },
    { key: 'freight', label: 'Freight', format: (c) => (notCharged(c) ? '' : splitIn(m, c)?.freight?.toFixed(2) ?? '') },
    { key: 'cod_fee', label: 'COD fee', format: (c) => (notCharged(c) ? '' : splitIn(m, c)?.cod?.toFixed(2) ?? '') },
    { key: 'rto', label: 'Return (RTO)', format: (c) => (notCharged(c) ? '' : splitIn(m, c)?.rto?.toFixed(2) ?? '') },
    { key: 'other', label: 'Other', format: (c) => (notCharged(c) ? '' : splitIn(m, c)?.other?.toFixed(2) ?? '') },
    { key: 'sell_price', label: 'Before GST', format: (c) => c.sell_price?.toFixed(2) ?? '' },
    { key: 'gst', label: 'GST', format: (c) => c.gst?.toFixed(2) ?? '' },
    { key: 'sell_with_gst', label: 'At booking with GST', format: (c) => c.sell_with_gst?.toFixed(2) ?? '' },
    { key: 'final', label: 'Final with GST (what it cost)', format: (c) => { const f = finalIn(m, c); return f == null ? (isCancelled(c) ? 'fee not read' : '') : f.toFixed(2); } },
    { key: 'final_before_gst', label: 'Final before GST', format: (c) => { const f = finalIn(m, c); if (f == null) return ''; const b = beforeGstOf(m, c, f); return b == null ? '' : b.toFixed(2); } },
    { key: 'note', label: 'Note', format: noteOf },
    { key: 'wallet_net', label: 'Wallet net for the order', format: (c) => (w?.of.get(c.id) ? w.of.get(c.id)!.net.toFixed(2) : '') },
    {
      key: 'wallet_check', label: 'Wallet check', format: (c) => {
        const g = w?.gaps.get(c.id);
        if (!w) return '';
        if (!g) return c.payment_mode === 'counter_paid' ? 'Paid at the counter' : '';
        return g.final == null ? 'Final not known yet' : g.differs ? g.text : 'Matches';
      },
    },
  ];

  /** The period as a file; with the charge lines, the newest LINES_CAP parcels are read whole first. */
  const download = async (withLines: boolean) => {
    if (!all.length) return;
    const token = generation.current;
    setFileNote(null);
    if (withLines) {
      setFileBusy('lines');
      const requested = all.slice(0, LINES_CAP).filter(c => !neverCharged(c)).map(c => c.id);
      try { await readDetails(requested); } finally { if (token === generation.current) setFileBusy(null); }
      if (token !== generation.current) return;
      if (requested.some(id => !known.current[id])) {
        setFileNote('Some charge lines could not be read. Please retry the export.');
        return;
      }
      if (all.length > LINES_CAP) {
        setFileNote(`Charge lines are in the file for the newest ${LINES_CAP} parcels only; the other ${all.length - LINES_CAP} have their booking figures without the split. Choose fewer days for the rest.`);
      }
    }
    downloadCsv(`growcord-ship-charges-${range.from || 'start'}-to-${range.to}`, columnsFor(known.current, walletCheckIn(known.current)), sorted);
  };

  return (
    <Page>
      <PageHeader
        icon={Receipt}
        title="Billing and charges"
        description="What Growcord Ship charged for each parcel: freight, COD fee, return charges, GST and the final amount."
      />

      <ShipTaxInvoices canBilling={canBilling} revision={revision}
        onMonth={m => { setPage(1); period.setPeriod('custom', rangeForMonth(m)); }} />

      {/* overflow-visible: the period menu opens below the card, not clipped by it (as panelAnalytics/Kit.tsx). */}
      <SectionCard title="Parcel charges" description="These totals use the booking date. Invoice month is filtered separately." className="overflow-visible">
        <FilterBar>
          <ShipmentMonth label="Booking month" month={wholeMonthOf(period.from, period.to)}
            onChange={m => { setPage(1); if (m) period.setPeriod('custom', rangeForMonth(m)); else period.setPeriod('all'); }} />
          <PeriodSortBar
            filter={period}
            label="Booked"
            onChange={() => setPage(1)}
            tip="The parcels booked in this period, newest or oldest first; the CSV files follow the same order. CSV with charge lines reads the lines of the newest parcels whatever the order."
          />
          <div className="flex flex-wrap items-end gap-2">
            <Btn variant="outline" disabled={!rows || !!fileBusy} onClick={() => setRevision(n => n + 1)}><RefreshCw /> Refresh bills</Btn>
            <Btn variant="outline" disabled={!all.length || !!fileBusy} onClick={() => download(false)}><FileDown /> CSV</Btn>
            <Btn variant="outline" disabled={!all.length || !!fileBusy} onClick={() => download(true)} title={`Reads the charge lines of the newest ${LINES_CAP} parcels first, so it takes longer`}>
              {fileBusy === 'lines' ? <Loader2 className="animate-spin" /> : <FileDown />} CSV with charge lines
            </Btn>
          </div>
        </FilterBar>
        {!canBilling && <p className="mt-2 text-sm text-slate-600">Billing access is required to check wallet charges and refunds.</p>}
        {capped && <p className="mt-2 text-sm text-amber-800">Only the newest {READ_CAP} parcels of this period are counted. Choose fewer days for the rest.</p>}
        {legsCapped && <p className="mt-2 text-sm text-amber-800">Wallet history is incomplete for this period. Some refunds may be missing. Retry or choose fewer days.</p>}
        {fileNote && <p className="mt-2 text-sm text-amber-800">{fileNote}</p>}
      </SectionCard>

      {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <>

      <StatGrid cols={4}>
        <StatCard
          label="Parcels"
          value={rows ? totals.parcels.toLocaleString('en-IN') : '...'}
          sub={rows && (totals.cancelled || totals.uncharged || totals.refundedOnly)
            ? [
              totals.cancelled ? `${totals.cancelled} cancelled (only the cancellation fee is kept)` : '',
              totals.refundedOnly ? `${totals.refundedOnly} refunded` : '',
              totals.uncharged ? `${totals.uncharged} not booked by the courier, refunded` : '',
            ].filter(Boolean).join('; ') + '.'
            : undefined}
        />
        <StatCard
          label="Taken at booking"
          value={rows ? fmtRupees(totals.booked) : '...'}
          sub={rows ? (!canBilling ? 'Refunds are not checked: they need the billing.read permission.'
            : check ? `${fmtRupees(check.back)} went back to the wallet for these parcels, cancelled ones included.`
              : walletError ? 'The wallet could not be read, so what went back is not shown.'
                : wallet?.capped ? 'The wallet has more movements than are read for these dates. Choose fewer days.' : '...') : undefined}
        />
        <StatCard
          label="Paid, final, with GST"
          value={rows ? fmtRupees(totals.paid) : '...'}
          sub={rows ? `The Final column added up; kept cancellation fees count.${totals.unknown ? ` ${totals.unknown} cancel${totals.unknown === 1 ? '' : 's'} whose fee is not known yet left out.` : ''} COD to collect: ${fmtRupees(totals.cod)}.` : undefined}
        />
        <StatCard
          label="Of which GST"
          value={rows ? fmtRupees(totals.gst) : '...'}
          sub={rows ? `Before GST ${fmtRupees(totals.before)}, from the GST Growcord Ship charged on each parcel.${totals.noSplit ? ` ${totals.noSplit} parcel${totals.noSplit === 1 ? '' : 's'} (a cancellation fee, a refund or not read yet) left out of this split.` : ''}` : undefined}
        />
      </StatGrid>

      {check && check.differ > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Wallet charges differ from the final shipping charges for {check.differ} parcel{check.differ === 1 ? '' : 's'}.
          {' '}Across all checked parcels, the wallet deduction after refunds was {fmtRupees(check.net)} and final charges totalled {fmtRupees(check.finals)}.
          {' '}See the flagged rows for details.{check.unknown ? ` Waiting for cancellation fees on ${check.unknown} more parcel${check.unknown === 1 ? '' : 's'}.` : ''}
        </div>
      )}

      <SectionCard flush title="Parcels" description="Freight, COD fee, return and other charges of the parcels on this page. Untick Show charge breakdown to hide them.">
        <div className="flex flex-wrap items-center gap-3 px-5 py-3">
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={showSplit} onChange={e => setShowSplit(e.target.checked)} />
            Show charge breakdown
          </label>
          {lineError && <p className="text-sm text-amber-800" role="alert">Some charge details are unavailable. Refresh bills to try again.</p>}
        </div>
        <TableShell className="rounded-none border-0 shadow-none">
          <table className="w-full text-sm">
            <THead>
              <Th>Booked</Th><Th>Parcel</Th><Th>Order</Th><Th>To</Th><Th>Status</Th>
              {showSplit && <><Th num>Freight</Th><Th num>COD fee</Th><Th num>Return</Th><Th num>Other</Th></>}<Th num>GST</Th><Th num>At booking, with GST</Th><Th num>Final, with GST</Th>
            </THead>
            <TBody>
              {rows === null && <EmptyRow colSpan={showSplit ? 12 : 8}>Reading...</EmptyRow>}
              {rows && rows.length === 0 && <EmptyRow colSpan={showSplit ? 12 : 8}>No Growcord Ship parcel was booked in these dates.</EmptyRow>}
              {shown.map((c) => {
                const s = splitIn(details, c);
                const fin = finalIn(details, c);
                const cancelled = isCancelled(c);
                const off = notCharged(c);
                const changed = !off && fin != null && c.sell_with_gst != null && Math.abs(fin - c.sell_with_gst) >= 0.01;
                const gap = check?.gaps.get(c.id);
                return (
                  <React.Fragment key={c.id}>
                  <Tr className={[cancelled ? 'opacity-70' : '', gap?.differs ? 'bg-amber-50' : ''].filter(Boolean).join(' ') || undefined}>
                    <Td muted className="whitespace-nowrap">{formatDate(c.created_at, 'dd MMM yyyy', '')}</Td>
                    <Td>
                      <div className="font-mono text-xs">{c.consignment_number || ''}</div>
                      <div className="font-mono text-xs text-gray-500">{c.awb || 'No AWB yet'}</div>
                    </Td>
                    <Td>{c.shipper_reference || ''}</Td>
                    <Td className="text-xs">
                      {[c.destination_pincode, c.zone_code ? `zone ${c.zone_code}` : null].filter(Boolean).join(', ')}
                      <div className="text-gray-500">{gramsText(c.chargeable_weight_g)}{c.payment_mode === 'cod' ? `, COD ${money(c.cod_amount)}` : ''}</div>
                    </Td>
                    <Td>
                      {cancelled ? <Chip tone="red">Cancelled</Chip>
                        : neverCharged(c) ? <Chip tone="neutral">Not booked by the courier, refunded</Chip>
                          : refunded(c) > 0 ? <Chip tone="green">Refunded</Chip>
                            : <span className="text-xs">{gsStatusText(c.board_status || c.status)}</span>}
                    </Td>
                    {showSplit && <>
                    <Td num>{off ? '' : s ? money(s.freight) : '...'}</Td>
                    <Td num>{off ? '' : s ? money(s.cod) : '...'}</Td>
                    <Td num>{off ? '' : s ? money(s.rto) : '...'}</Td>
                    <Td num>{off ? '' : s ? money(s.other) : '...'}</Td>
                    </>}
                    <Td num className={off ? 'text-gray-400' : undefined}>{money(c.gst)}</Td>
                    <Td num className={off ? 'text-gray-400 line-through' : undefined} title={off ? noteOf(c) : undefined}>{money(c.sell_with_gst)}</Td>
                    <Td num className={changed ? 'font-semibold text-amber-800' : 'font-semibold'}>
                      {fin == null ? (cancelled ? '...' : '') : money(fin)}
                      {cancelled && <div className="text-[11px] font-normal text-gray-500">cancellation fee</div>}
                      {neverCharged(c) && <div className="text-[11px] font-normal text-gray-500">not charged</div>}
                      {!cancelled && !neverCharged(c) && refunded(c) > 0 && <div className="text-[11px] font-normal text-gray-500">after the refund</div>}
                    </Td>
                  </Tr>
                  {gap?.differs && (
                    <tr className="bg-amber-50">
                      <td colSpan={showSplit ? 12 : 8} className="px-4 pb-2 pt-0 text-xs text-amber-900">{gap.text}</td>
                    </tr>
                  )}
                  </React.Fragment>
                );
              })}
            </TBody>
          </table>
        </TableShell>
        {all.length > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t border-gray-100 px-5 py-3 text-sm">
            <span className="text-gray-500">Page {page} of {pages}, {all.length} parcels</span>
            <div className="flex gap-2">
              <Btn variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Btn>
              <Btn variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Next</Btn>
            </div>
          </div>
        )}
      </SectionCard>
      </>}
    </Page>
  );
};

export default GrowshipBilling;
