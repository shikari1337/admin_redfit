import React, { useEffect, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import {
  Undo2, Loader2, CheckCircle2, XCircle, Send, RotateCw, X, Plus, ShieldCheck, AlertTriangle,
  ShieldAlert, KeyRound, Link2, HandCoins,
} from 'lucide-react';
import { api } from '../../services/api';
import { payload } from '@/lib/unwrap';
import {
  Page, PageHeader, Btn, FilterBar, Field, TextInput, SelectInput, SearchInput,
  StatCard, StatGrid, TableShell, THead, Th, TBody, Tr, Td, EmptyRow, EmptyState, Chip,
  ExportMenu, TableSkeleton, Pagination, DrillLink, inrMinor, inr as inrRupees, type CsvColumn,
} from '../../components/erp';
import InfoTip from '../../components/common/InfoTip';
import RefundDossier from '../../components/refunds/RefundDossier';
import { exportsAPI } from '../../services/api';

/**
 * REFUND AUTOMATION (migration 081). The plain-language screen for "a prepaid
 * parcel came back — where is the customer's money?"
 *
 * Every refund walks ONE path and you can see exactly where it is:
 *   Waiting for approval → Ready to send → Sending → Sent back
 *                    ↘ Turned down             ↘ Didn't go through (retry)
 *
 * Deliberate UI choices:
 *  • "Send refund now" is the ONLY button that moves money, it is never the
 *    default-styled action, and it only appears on a refund that is approved (or
 *    one that failed and can be retried).
 *  • A failure shows the payment gateway's OWN words, not a generic "error" — the
 *    person fixing it needs to know whether the payment was never captured or the
 *    gateway wallet is empty.
 *  • The queue puts failures first: an unfinished refund is a customer waiting.
 */

/** Paise to money text: the kit's one formatter (refund amounts travel as paise on this screen). */
const inr = inrMinor;

/** Rows per page of the queue (the API answers at most 200). */
const PAGE_SIZE = 50;

/** The queue as a spreadsheet — the same columns, in the same order. */
const REFUND_CSV_COLUMNS: CsvColumn<any>[] = [
  { key: 'created_at', label: 'Opened', format: (r) => String(r.created_at ?? '').slice(0, 10) },
  { key: 'order_number', label: 'Order', format: (r) => r.order_number ?? '' },
  { key: 'customer_name', label: 'Customer', format: (r) => r.customer_name ?? '' },
  { key: 'amount_minor', label: 'Amount', money: true },
  { key: 'method', label: 'How' },
  { key: 'status', label: 'Where it is' },
  { key: 'source', label: 'Why' },
  { key: 'reason', label: 'Reason', format: (r) => r.reason ?? '' },
  { key: 'reference', label: 'Reference', format: (r) => r.reference ?? '' },
  { key: 'gateway_refund_id', label: 'Gateway refund id', format: (r) => r.gateway_refund_id ?? '' },
  { key: 'executed_at', label: 'Paid out', format: (r) => String(r.executed_at ?? '').slice(0, 10) },
  { key: 'gateway_error', label: 'Problem', format: (r) => r.gateway_error ?? r.rejected_reason ?? '' },
];

interface Refund {
  id: string;
  order_id: string | null;
  order_number?: string | null;
  customer_name?: string | null;
  source: string;
  source_ref_id: string | null;
  amount_minor: string;
  reason: string | null;
  method: string;
  status: string;
  gateway: string | null;
  gateway_payment_id: string | null;
  gateway_refund_id: string | null;
  gateway_error: string | null;
  attempt_count: number;
  reference: string | null;
  approval_request_id: string | null;
  rejected_reason: string | null;
  // Migration 210 — the break-glass register and the two links that were missing.
  self_approved_reason?: string | null;
  self_approved_at?: string | null;
  other_approvers_at_approval?: number | null;
  credit_note_id?: string | null;
  return_id?: string | null;
  executed_at: string | null;
  created_at: string;
}

interface Summary {
  awaitingApproval: { count: number; amountMinor: string };
  readyToSend: { count: number; amountMinor: string };
  executing: { count: number; amountMinor: string };
  failed: { count: number; amountMinor: string };
  completed: { count: number; amountMinor: string };
  completedThisMonth: { count: number; amountMinor: string };
  config: {
    autoApproveUnderMinor: number;
    defaultMethod: string;
    autoRequestOnRto: boolean;
    autoRequestOnCreditNote: boolean;
    autoRequestOnCancellation: boolean;
    requireSecondApprover?: boolean;
  };
}

/**
 * Who — other than the person who raised it — could sign this refund off.
 * `GET /refunds/:id/approvers`. The difference between "ask your manager" and
 * "nobody here can approve this" is the whole reason this screen asks: telling
 * an owner the first when they are in the second is how refunds sat in a queue
 * for weeks.
 */
interface Approvers {
  others: number;
  otherEmails: string[];
  deadlocked: boolean;
  requireSecondApprover: boolean;
  canSelfApprove: boolean;
}

/** One vocabulary for the pipeline, in shop English. */
const STATUS_LABEL: Record<string, string> = {
  requested: 'Waiting for approval',
  approved: 'Ready to send',
  executing: 'Sending…',
  completed: 'Sent back',
  failed: "Didn't go through",
  rejected: 'Turned down',
};
const STATUS_TONE: Record<string, any> = {
  requested: 'amber', approved: 'blue', executing: 'blue',
  completed: 'green', failed: 'red', rejected: 'default',
};
const SOURCE_LABEL: Record<string, string> = {
  rto: 'Parcel came back',
  cancellation: 'Order cancelled',
  credit_note: 'Credit note',
  return: 'Return settled',
  manual: 'Entered by hand',
};
const METHOD_LABEL: Record<string, string> = {
  gateway: 'Back to the card / UPI they paid with',
  bank_transfer: 'Bank transfer (you send it)',
  store_credit: 'Kept as store credit',
  adjustment: 'Adjusted against another order',
};
/** The queue's short "How" words (an `adjustment` once showed as store credit). */
const METHOD_SHORT: Record<string, string> = {
  gateway: 'Original payment',
  bank_transfer: 'Bank transfer',
  store_credit: 'Store credit',
  adjustment: 'Adjusted',
};

const STATUS_FILTERS = ['', 'requested', 'approved', 'executing', 'failed', 'completed', 'rejected'];

/** A day as the queue's `from` and `to` take it (YYYY-MM-DD, the day a refund was raised); anything else is no day. */
const isDay = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * The queue's filters an address carries (REFUNDS-LINK-1): `status` (a word of the queue), `from` and `to`, the
 * queue's own words (commerce api/refunds ListQuery). A figure that counts refunds (Payments' Refunded, the home
 * board) links here with exactly its filters, so the queue then holds exactly its refunds. A word missing is any.
 */
function addressFilters(params: URLSearchParams): { status: string; from: string; to: string } {
  const status = params.get('status') ?? '';
  const from = params.get('from');
  const to = params.get('to');
  return { status: /^[a-z_]+$/.test(status) ? status : '', from: isDay(from) ? from : '', to: isDay(to) ? to : '' };
}

/** One way the money can go back for an order, and why not (`RefundableView.rails`). */
interface Rail { method: string; available: boolean; reason?: string | null }

/** A paid order owing money back with no refund raised (`GET /refunds/owed`, rupees). */
interface OwedOrder {
  order_id: string | null;
  order_number: string | null;
  customer_name?: string | null;
  order_status?: string | null;
  payment_method?: string | null;
  paid: number;
  refunded: number;
  owed: number;
  default_rail?: string | null;
  turned_down_before?: boolean;
  updated_at?: string | null;
}
interface Owed { orders: OwedOrder[]; total_owed: number; more: boolean }

const Refunds: React.FC = () => {
  // Deep links: `?status=failed&from=YYYY-MM-DD&to=YYYY-MM-DD` opens the queue filtered (the home board's links, Payments' Refunded),
  // read on every arrival (REFUNDS-LINK-1); `?refund=<id>` opens one refund.
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const [linked] = useState(() => addressFilters(params));
  const linkedRefund = params.get('refund') ?? '';
  const [list, setList] = useState<Refund[] | null>(null);
  const [listTotal, setListTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [owed, setOwed] = useState<Owed | null>(null);
  const [owedErr, setOwedErr] = useState('');
  const [status, setStatus] = useState(linked.status);
  const [from, setFrom] = useState(linked.from);
  const [to, setTo] = useState(linked.to);
  const [find, setFind] = useState(params.get('order') ?? '');
  const [detail, setDetail] = useState<Refund | null>(null);
  const [msg, setMsg] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);

  // decide / execute inputs
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');

  // Who could sign THIS refund, and the break-glass reason if nobody can.
  const [approvers, setApprovers] = useState<Approvers | null>(null);
  const [glassReason, setGlassReason] = useState('');
  const [showDossier, setShowDossier] = useState(false);

  // "refund by hand" form
  const [creating, setCreating] = useState(false);
  const [orderNumber, setOrderNumber] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('gateway');
  const [newReason, setNewReason] = useState('');
  const [refundable, setRefundable] = useState<any>(null);

  // Refund policy editor. `PUT /refunds/config` has existed since 081 with no UI
  // at all, so the auto-approve limit — the ONE dial that decides whether a
  // refund goes out by itself or waits for a manager — could only be changed by
  // calling the API by hand. A store wanting cancellations to refund
  // automatically had no way to say so.
  const [editingPolicy, setEditingPolicy] = useState(false);
  const [policyLimit, setPolicyLimit] = useState('');
  const [policyOnCancel, setPolicyOnCancel] = useState(true);
  const [policyOnRto, setPolicyOnRto] = useState(true);
  const [policyOnCreditNote, setPolicyOnCreditNote] = useState(true);
  const [policySecondApprover, setPolicySecondApprover] = useState(true);

  const err = (e: any) => setMsg(e?.response?.data?.message ?? e?.message ?? 'Something went wrong.');

  const load = () => {
    setList(null);
    api.get('/refunds', {
      params: {
        ...(status ? { status } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}),
        limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE,
      },
    })
      .then((r) => {
        const rows = payload<Refund[]>(r) ?? [];
        setList(rows);
        // The v2 page keeps its `total` on the list; an older answer without one counts the rows.
        const t = Number((rows as unknown as { total?: number }).total);
        setListTotal(Number.isFinite(t) && t >= rows.length ? t : rows.length);
      })
      .catch((e) => { setList([]); setListTotal(0); err(e); });
    api.get('/refunds/summary').then((r) => setSummary(payload<Summary>(r))).catch(() => {});
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [status, from, to, page]);
  /**
   * Money owed with no refund raised: advice for the desk, never a blocker for the queue. Read on
   * arrival and after a refund is raised or decided (each order is priced on the server), not on
   * every filter or page change.
   */
  const loadOwed = () => {
    api.get('/refunds/owed')
      .then((r) => { setOwed(payload<Owed>(r) ?? null); setOwedErr(''); })
      .catch((e) => { setOwed(null); setOwedErr(e?.response?.data?.message ?? e?.message ?? 'Could not check for money owed.'); });
  };
  useEffect(() => { loadOwed(); }, []);
  /**
   * Every arrival at the queue (a figure's link, the menu, Back) gives it exactly the address's status, from and to,
   * the ones it does not name cleared (REFUNDS-LINK-1). The page's own writes below say what the queue already shows,
   * so for them this changes nothing.
   */
  useEffect(() => {
    const l = addressFilters(params);
    setStatus(l.status); setFrom(l.from); setTo(l.to); setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);
  /** The queue's filters stay in the address (replace), so Back and a reload give the same queue. */
  const keepInAddress = (w: { status?: string; from?: string; to?: string }) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(w)) {
      if (v === undefined) continue;
      if (v) next.set(k, v); else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  /** Change what the queue shows; a new filter starts from its first page (one render, one fetch). */
  const showStatus = (s: string) => { setStatus(s); setPage(1); keepInAddress({ status: s }); };
  const showFrom = (d: string) => { setFrom(d); setPage(1); keepInAddress({ from: d }); };
  const showTo = (d: string) => { setTo(d); setPage(1); keepInAddress({ to: d }); };
  // `?refund=<id>`: open that refund once.
  useEffect(() => { if (linkedRefund) openDetail(linkedRefund); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [linkedRefund]);

  /**
   * `/refunds` filters on status and date, not on text, so this narrows the
   * rows already fetched — and the label says so rather than implying a
   * whole-ledger search that is not happening.
   */
  const shown = React.useMemo(() => {
    const q = find.trim().toLowerCase();
    if (!q || !list) return list ?? [];
    return list.filter((r) => [r.order_number, r.customer_name, r.reason, r.reference, r.gateway_refund_id]
      .some((v) => String(v ?? '').toLowerCase().includes(q)));
  }, [list, find]);

  const shownTotal = React.useMemo(
    () => shown.reduce((s, r) => s + Number(r.amount_minor ?? 0), 0), [shown]);

  const openDetail = async (id: string) => {
    setMsg(''); setOk(''); setReason(''); setReference(''); setGlassReason('');
    setApprovers(null); setShowDossier(false);
    try {
      const r = payload<Refund>(await api.get(`/refunds/${id}`));
      setDetail(r); setCreating(false);
      // Only a refund still waiting needs to know who could sign it. Asking on
      // a completed one would put a dead-end warning on a finished refund.
      if (r?.status === 'requested') {
        api.get(`/refunds/${id}/approvers`)
          .then((a) => setApprovers(payload<Approvers>(a)))
          .catch(() => setApprovers(null));   // advice only — never blocks the screen
      }
    } catch (e) { err(e); }
  };

  const act = async (verb: 'approve' | 'reject' | 'execute', selfApprove = false) => {
    if (!detail) return;
    setBusy(true); setMsg(''); setOk('');
    try {
      const body = verb === 'execute'
        ? { reference: reference.trim() || null }
        // BREAK THE GLASS: the reason is the record of WHY the two-person rule
        // was stepped around, so it is sent as the decision's reason.
        : selfApprove
          ? { reason: glassReason.trim(), selfApprove: true }
          : { reason: reason.trim() || null };
      const res = await api.post(`/refunds/${detail.id}/${verb}`, body);
      const m = (res as any)?.message ?? (res as any)?.data?.message;
      // The execute route answers 200 even when the gateway refused — read `ok`.
      if (verb === 'execute' && (res as any)?.ok === false) setMsg(m || 'The refund did not go through.');
      else setOk(m || 'Done.');
      await openDetail(detail.id); load(); loadOwed();
    } catch (e) { err(e); }
    finally { setBusy(false); }
  };

  /** Save the refund rules (PUT /refunds/config — the route that had no UI). */
  const savePolicy = async () => {
    setBusy(true); setMsg(''); setOk('');
    try {
      const rupees = policyLimit.trim();
      await api.put('/refunds/config', {
        // Blank means "no refund goes out unapproved" — 0, not "leave unchanged".
        autoApproveUnderMinor: rupees === '' ? 0 : Math.max(0, Math.round(Number(rupees) * 100)),
        autoRequestOnCancellation: policyOnCancel,
        autoRequestOnRto: policyOnRto,
        autoRequestOnCreditNote: policyOnCreditNote,
        requireSecondApprover: policySecondApprover,
      });
      setEditingPolicy(false);
      setOk('Refund rules saved.');
      load();
    } catch (e) { err(e); } finally { setBusy(false); }
  };

  /**
   * What the order can still send back, and on which rails. `forOrder` (the owed list's Raise refund)
   * fills the form afresh; typing an order number keeps an amount already entered.
   */
  const checkRefundable = async (forOrder?: string) => {
    const number = (forOrder ?? orderNumber).trim();
    if (!number) return;
    setMsg(''); setRefundable(null);
    try {
      const snap = payload<any>(await api.get(`/refunds/refundable/${encodeURIComponent(number)}`));
      setRefundable(snap);
      // Fill in what is owed (REF-OWED-1), never the whole payment on an order whose goods were kept.
      const owedMinor = Number(snap?.owedMinor ?? snap?.refundableMinor ?? 0);
      if ((forOrder || !amount.trim()) && owedMinor > 0) setAmount((owedMinor / 100).toFixed(2));
      // Offer only a rail the order can use: a COD order has no card or UPI payment to reverse.
      const rails: Rail[] = Array.isArray(snap?.rails) ? snap.rails : [];
      const usable = (m: string) => rails.length === 0 || rails.some((r) => r.method === m && r.available);
      const preferred = snap?.defaultRail ?? snap?.default_rail;
      if (forOrder && preferred && usable(preferred)) setMethod(preferred);
      else if (!usable(method)) {
        const first = preferred && usable(preferred) ? preferred : rails.find((r) => r.available)?.method;
        if (first) setMethod(first);
      }
    }
    catch (e) { err(e); }
  };

  /** The owed list's Raise refund: the form, filled with this order and what it owes. */
  const raiseFor = (o: OwedOrder) => {
    const number = o.order_number ?? o.order_id ?? '';
    if (!number) return;
    setDetail(null); setOk(''); setCreating(true);
    setOrderNumber(number); setAmount(''); setNewReason('');
    checkRefundable(number);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  /** The order's rails as the form reads them (none known yet = every method offered). */
  const rails: Rail[] = Array.isArray(refundable?.rails) ? refundable.rails : [];
  const railOf = (m: string) => rails.find((r) => r.method === m);

  const create = async () => {
    // A blank amount once meant "everything the customer paid"; now it must be said.
    if (!amount.trim()) { setMsg('Enter how much to refund (press "Check what\'s refundable" to fill in what is owed).'); return; }
    setBusy(true); setMsg(''); setOk('');
    try {
      const res = await api.post('/refunds', {
        orderNumber: orderNumber.trim(),
        source: 'manual',
        amount: amount.trim(),     // rupees
        method,
        reason: newReason.trim() || null,
      });
      setOk((res as any)?.message ?? 'Refund requested.');
      setCreating(false); setOrderNumber(''); setAmount(''); setNewReason(''); setRefundable(null);
      load(); loadOwed();
      const created = payload<Refund>(res);
      if (created?.id) openDetail(created.id);
    } catch (e) { err(e); }
    finally { setBusy(false); }
  };

  const canApprove = detail?.status === 'requested';
  const canSend = detail?.status === 'approved' || detail?.status === 'failed';

  return (
    <Page>
      <PageHeader
        title="Refunds: money going back to customers"
        icon={Undo2}
        description="When a prepaid parcel comes back, an order is cancelled, or you issue a credit note settled in cash, the money owed shows up here. Every refund follows one path (asked for, approved, sent, confirmed), so nothing is ever forgotten or paid twice."
        actions={
          <Btn variant={creating ? 'outline' : 'primary'} onClick={() => { setCreating((v) => !v); setDetail(null); setMsg(''); setOk(''); }}>
            <Plus className="h-4 w-4" />{creating ? 'Cancel' : 'Refund by hand'}
          </Btn>
        }
      />

      {msg && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{msg}</div>}
      {ok && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{ok}</div>}

      {/* TILES: each one opens the queue at that step (press again to show everything). */}
      {summary && (
        <StatGrid cols={5}>
          {([
            { key: 'requested', node: <StatCard label="Waiting for approval" value={inr(summary.awaitingApproval.amountMinor)}
              sub={`${summary.awaitingApproval.count} refund(s)`} tone={summary.awaitingApproval.count ? 'warn' : 'default'} icon={ShieldCheck} /> },
            { key: 'approved', node: <StatCard label="Ready to send" value={inr(summary.readyToSend.amountMinor)}
              sub={`${summary.readyToSend.count} approved, not yet paid`} tone={summary.readyToSend.count ? 'info' : 'default'} icon={Send} /> },
            { key: 'executing', node: <StatCard label="Sending now" value={inr(summary.executing.amountMinor)}
              sub={`${summary.executing.count} at the gateway`} icon={Loader2} /> },
            { key: 'failed', node: <StatCard label="Didn't go through" value={inr(summary.failed.amountMinor)}
              sub={`${summary.failed.count} need a retry`} tone={summary.failed.count ? 'bad' : 'default'} icon={AlertTriangle} /> },
            { key: 'completed', node: <StatCard label="Sent back this month" value={inr(summary.completedThisMonth.amountMinor)}
              sub={`${summary.completedThisMonth.count} refund(s) completed`} tone="good" icon={CheckCircle2} /> },
          ]).map((t) => (
            <button key={t.key} type="button" aria-pressed={status === t.key}
              title={status === t.key ? 'Show every refund' : `Show only: ${STATUS_LABEL[t.key]}`}
              onClick={() => showStatus(status === t.key ? '' : t.key)}
              className={`rounded-xl text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300 ${status === t.key ? 'ring-2 ring-gray-400' : 'hover:opacity-90'}`}>
              {t.node}
            </button>
          ))}
        </StatGrid>
      )}

      {/* OWED, NO REFUND RAISED: money the store owes that nobody has put on the desk yet. */}
      {owedErr && <p className="text-xs text-gray-500">Could not check for money owed with no refund raised: {owedErr}</p>}
      {owed && owed.orders.length > 0 && (
        <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/50 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-amber-900">
                <HandCoins className="h-4 w-4" />Owed, no refund raised
              </h3>
              <p className="mt-0.5 text-xs text-amber-900">
                {owed.orders.length} paid order{owed.orders.length === 1 ? '' : 's'} cancelled, returned or charged less than was paid,
                with no refund on the desk: <strong>{inrRupees(owed.total_owed)}</strong> owed in all.
                {owed.more ? ' The most recent ones are shown; raise these and older ones appear.' : ''}
              </p>
            </div>
          </div>
          <TableShell>
            <table className="w-full text-sm">
              <THead><Th>Order / customer</Th><Th>Now</Th><Th num>Paid</Th><Th num>Owed</Th><Th></Th></THead>
              <TBody>
                {owed.orders.map((o) => (
                  <Tr key={o.order_id ?? o.order_number ?? ''}>
                    <Td>
                      {o.order_id
                        ? <DrillLink to={`/orders/${o.order_id}`}>{o.order_number || 'Order'}</DrillLink>
                        : (o.order_number || '-')}
                      <span className="block text-xs text-gray-400">{o.customer_name || ''}</span>
                    </Td>
                    <Td muted className="text-xs capitalize">
                      {String(o.order_status ?? '').replace(/_/g, ' ') || '-'}
                      {o.turned_down_before && <span className="ml-1 text-amber-700">(a refund was turned down before)</span>}
                    </Td>
                    <Td num>{inrRupees(o.paid)}</Td>
                    <Td num className="font-semibold">{inrRupees(o.owed)}</Td>
                    <Td><Btn variant="outline" size="sm" onClick={() => raiseFor(o)}>Raise refund</Btn></Td>
                  </Tr>
                ))}
              </TBody>
            </table>
          </TableShell>
        </div>
      )}

      {summary && !editingPolicy && (
        <p className="text-xs text-gray-500">
          Your rule right now:{' '}
          {summary.config.autoApproveUnderMinor > 0
            ? <>refunds under <strong>{inr(summary.config.autoApproveUnderMinor)}</strong> go out without a manager; anything bigger waits for approval.</>
            : <><strong>every</strong> refund waits for a manager's approval, including refunds opened by a cancellation, so none of them go back on their own.</>}
          {' '}Cancelled paid orders {summary.config.autoRequestOnCancellation ? 'open a refund automatically' : 'do NOT open a refund automatically'};
          {' '}returned parcels {summary.config.autoRequestOnRto ? 'do too' : 'do not'};
          {' '}cash/bank credit notes {summary.config.autoRequestOnCreditNote ? 'do too' : 'do not'}.
          {' '}{summary.config.requireSecondApprover !== false
            ? 'A refund must be approved by someone other than the person who raised it.'
            : 'Anyone who can approve refunds may approve their own.'}
          {' '}
          <button type="button" className="underline hover:text-gray-700"
            onClick={() => {
              setEditingPolicy(true); setMsg(''); setOk('');
              setPolicyLimit(summary.config.autoApproveUnderMinor > 0 ? String(summary.config.autoApproveUnderMinor / 100) : '');
              setPolicyOnCancel(summary.config.autoRequestOnCancellation !== false);
              setPolicyOnRto(summary.config.autoRequestOnRto !== false);
              setPolicyOnCreditNote(summary.config.autoRequestOnCreditNote !== false);
              setPolicySecondApprover(summary.config.requireSecondApprover !== false);
            }}>
            Change
          </button>
        </p>
      )}

      {/* POLICY EDITOR */}
      {summary && editingPolicy && (
        <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h3 className="text-sm font-semibold text-gray-800">Refund rules</h3>
          <p className="text-xs text-gray-500">
            The limit decides how much money may go back <strong>without a second person</strong>.
            A refund at or above it is held for a manager, and the person who raised it cannot be
            the one who approves it. Leave the limit empty to keep every refund under approval.
          </p>
          <FilterBar>
            <Field label="Refund without approval, up to (₹)">
              <TextInput type="number" min={0} step="1" value={policyLimit}
                onChange={(e) => setPolicyLimit(e.target.value)} placeholder="e.g. 5000, blank for never" />
            </Field>
          </FilterBar>
          <div className="space-y-2 text-sm text-gray-700">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={policyOnCancel} onChange={(e) => setPolicyOnCancel(e.target.checked)} />
              Cancelling a paid order opens a refund automatically
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={policyOnRto} onChange={(e) => setPolicyOnRto(e.target.checked)} />
              A returned (RTO) prepaid parcel opens a refund automatically
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={policyOnCreditNote} onChange={(e) => setPolicyOnCreditNote(e.target.checked)} />
              A cash/bank-settled credit note opens a refund automatically
            </label>
          </div>
          {/* The two-person rule. It is a real financial control, so it is
              presented as one — switching it off is a decision the owner makes
              deliberately, not a hidden default. A one-person store genuinely
              cannot satisfy it, which is exactly why the switch exists. */}
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <label className="flex items-start gap-2 text-sm text-gray-800">
              <input type="checkbox" className="mt-1" checked={policySecondApprover}
                onChange={(e) => setPolicySecondApprover(e.target.checked)} />
              <span>
                <strong>A refund must be approved by a second person</strong>
                <span className="mt-0.5 block text-xs text-gray-500">
                  On by default. Whoever raises a refund cannot be the one who approves it.
                  If you are the only person here who can approve refunds, nothing can ever be
                  approved while this is on. Switch it off, or approve each one yourself with a
                  reason (which is recorded as an exception).
                </span>
              </span>
            </label>
          </div>
          <div className="flex gap-2">
            <Btn onClick={savePolicy} disabled={busy}>{busy ? 'Saving…' : 'Save rules'}</Btn>
            <Btn variant="ghost" onClick={() => setEditingPolicy(false)} disabled={busy}>Cancel</Btn>
          </div>
        </div>
      )}

      {/* CREATE */}
      {creating && (
        <div className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h3 className="text-sm font-semibold text-gray-800">Send money back on an order</h3>
          <p className="text-xs text-gray-500">
            Type the order number and we fill in what the customer is owed. You can never refund more than the customer paid.
          </p>
          <FilterBar>
            <Field label="Order number">
              <TextInput value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} onBlur={() => checkRefundable()} placeholder="e.g. ORD-00003" />
            </Field>
            <Field label="Amount (₹), filled with what is owed">
              <TextInput type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
            </Field>
            <Field label="How should it go back?">
              <SelectInput value={method} onChange={(e) => setMethod(e.target.value)}>
                {Object.entries(METHOD_LABEL).map(([v, l]) => {
                  const rail = railOf(v);
                  const off = rails.length > 0 && !(rail?.available);
                  return <option key={v} value={v} disabled={off}>{off ? `${l} (not for this order)` : l}</option>;
                })}
              </SelectInput>
            </Field>
            <Field label="Why?">
              <TextInput value={newReason} onChange={(e) => setNewReason(e.target.value)} placeholder="e.g. customer cancelled after paying" />
            </Field>
          </FilterBar>
          {refundable && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
              They paid <strong>{inr(refundable.paidMinor)}</strong>
              {Number(refundable.refundedMinor) > 0 && <>, <strong>{inr(refundable.refundedMinor)}</strong> already back with them</>}
              {Number(refundable.inFlightMinor) > 0 && <>, <strong>{inr(refundable.inFlightMinor)}</strong> already on its way</>}.
              {refundable.owedMinor != null && (
                <> Owed now: <strong>{inr(refundable.owedMinor)}</strong>
                  {Number(refundable.owedMinor) > 0 ? ' (paid above what the order now charges, or everything on a cancelled or returned order).' : ' (they paid only for what they kept).'}
                </>
              )}
              {' '}Most allowed: <strong>{inr(refundable.refundableMinor)}</strong>.
              {rails.some((r) => !r.available && r.reason) && (
                <ul className="mt-1 list-disc pl-4">
                  {rails.filter((r) => !r.available && r.reason).map((r) => (
                    <li key={r.method}>{METHOD_SHORT[r.method] ?? r.method}: {r.reason}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Btn variant="outline" onClick={() => checkRefundable()}>Check what's refundable</Btn>
            <Btn variant="success" disabled={busy || !orderNumber.trim()} onClick={create}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}Request refund
            </Btn>
          </div>
        </div>
      )}

      {/* DETAIL */}
      {detail && (
        <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-gray-800">
                {inr(detail.amount_minor)} back to {detail.customer_name || 'the customer'}
                <Chip tone={STATUS_TONE[detail.status] ?? 'default'}>{STATUS_LABEL[detail.status] ?? detail.status}</Chip>
              </div>
              <div className="mt-0.5 text-xs text-gray-500">
                {detail.order_number && (
                  <>Order {detail.order_id
                    ? <DrillLink to={`/orders/${detail.order_id}`}>{detail.order_number}</DrillLink>
                    : detail.order_number}, </>
                )}
                {SOURCE_LABEL[detail.source] ?? detail.source}, {METHOD_LABEL[detail.method] ?? detail.method}
                {detail.attempt_count > 0 && `, ${detail.attempt_count} attempt(s)`}
              </div>
              {detail.reason && <div className="mt-1 text-xs text-gray-600">"{detail.reason}"</div>}
              {/* The refund's OWN id. A refund with no gateway reference (store
                  credit, an adjustment, one recorded by hand) previously had no
                  quotable identifier anywhere on this screen. */}
              <div className="mt-1 text-xs text-gray-400">
                Refund id <code className="rounded bg-gray-100 px-1 py-0.5 text-[11px] text-gray-600">{detail.id}</code>
              </div>
              {detail.self_approved_at && (
                <div className="mt-1 inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                  <ShieldAlert className="h-3 w-3" />Approved by the person who raised it
                </div>
              )}
            </div>
            <Btn variant="ghost" onClick={() => setDetail(null)}><X className="h-4 w-4" />Close</Btn>
          </div>

          {detail.status === 'failed' && detail.gateway_error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              <strong>The payment gateway refused this refund:</strong>
              <div className="mt-1 font-mono break-all">{detail.gateway_error}</div>
              <div className="mt-1">Fix the problem (a top-up, or the right payment) and press "Try again".</div>
            </div>
          )}
          {detail.status === 'completed' && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              Money sent{detail.executed_at ? ` on ${detail.executed_at.replace('T', ' ')}` : ''}.
              {detail.gateway_refund_id && <> Gateway reference <span className="font-mono">{detail.gateway_refund_id}</span>.</>}
              {detail.reference && <> Reference <span className="font-mono">{detail.reference}</span>.</>}
            </div>
          )}
          {detail.status === 'rejected' && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700">
              Turned down{detail.rejected_reason ? `: ${detail.rejected_reason}` : '.'} No money went out.
            </div>
          )}
          {/* WHO CAN SIGN THIS. The old strip said "a manager must approve
              this" to every store — including one that has no second approver
              at all, where that sentence sends the owner looking for a person
              who does not exist. It now says which situation this store is in. */}
          {detail.status === 'requested' && (
            approvers?.deadlocked ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <div className="flex items-center gap-1.5 font-semibold">
                  <ShieldAlert className="h-3.5 w-3.5" />Nobody else here can approve this refund
                </div>
                <p className="mt-1">
                  You raised it, and no one else on this store holds a role that can sign it off, so the
                  two-person rule cannot be satisfied as things stand. Nothing has been paid. You can:
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  <li>give someone else the manager role, and let them approve it; or</li>
                  <li>switch off <strong>"a refund must be approved by a second person"</strong> in the refund rules above; or</li>
                  <li>approve it yourself with a reason, recorded permanently as an exception.</li>
                </ul>
              </div>
            ) : (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Nothing has been paid yet.{' '}
                {approvers && approvers.others > 0
                  ? <>Someone other than you must approve it first: {approvers.otherEmails.slice(0, 3).join(', ')}
                      {approvers.others > 3 ? ` and ${approvers.others - 3} more` : ''} can.</>
                  : <>It must be approved before the money can leave.</>}
              </div>
            )
          )}

          {canApprove && (
            <div className="space-y-2">
              <Field label="Note / reason (kept on the record)">
                <TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why are you approving or turning this down?" />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Btn variant="success" disabled={busy} onClick={() => act('approve')}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}Approve
                </Btn>
                <Btn variant="danger" disabled={busy} onClick={() => act('reject')}>
                  <XCircle className="h-4 w-4" />Turn down
                </Btn>
              </div>

              {/* BREAK THE GLASS. Offered ONLY when the server says this store
                  has no other approver and you are the owner who raised it —
                  the one case the override exists for. The server re-checks all
                  of that inside the transaction, so this button can never be
                  the thing that authorises it. */}
              {approvers?.canSelfApprove && (
                <div className="mt-2 space-y-2 rounded-lg border border-amber-300 bg-amber-50/60 p-3">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-amber-900">
                    <KeyRound className="h-4 w-4" />Approve it yourself
                  </div>
                  <p className="text-xs text-amber-900">
                    This steps around the two-person rule, so it is written permanently onto the refund
                    with your name, the time, your reason, and the fact that no one else could sign it.
                    It approves the refund; it does <strong>not</strong> send any money.
                  </p>
                  <Field label="Why are you approving your own refund? (a sentence, not a word)">
                    <TextInput value={glassReason} onChange={(e) => setGlassReason(e.target.value)}
                      placeholder="e.g. sole owner of this store, customer has been waiting since 18 Sept" />
                  </Field>
                  <Btn variant="outline" disabled={busy || glassReason.trim().length < 10}
                    onClick={() => act('approve', true)}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                    Approve as an exception
                  </Btn>
                  {glassReason.trim().length > 0 && glassReason.trim().length < 10 && (
                    <p className="text-xs text-amber-700">A few more words: this is the record of why the rule was stepped around.</p>
                  )}
                </div>
              )}
            </div>
          )}

          {canSend && (
            <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/50 p-3">
              {detail.method !== 'gateway' && (
                <Field label={detail.method === 'bank_transfer' ? 'Bank reference / UTR (required)' : 'Reference (optional)'}>
                  <TextInput value={reference} onChange={(e) => setReference(e.target.value)} placeholder="so the payment can be traced later" />
                </Field>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Btn variant="primary" disabled={busy} onClick={() => act('execute')}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : detail.status === 'failed' ? <RotateCw className="h-4 w-4" /> : <Send className="h-4 w-4" />}
                  {detail.status === 'failed' ? 'Try again' : 'Send the money back now'}
                </Btn>
                <span className="text-xs text-gray-600">
                  {detail.method === 'gateway'
                    ? `This reverses the original online payment${detail.gateway_payment_id ? ` (${detail.gateway_payment_id})` : ''}.`
                    : detail.method === 'bank_transfer'
                      ? 'Marks it done once you have transferred the money yourself.'
                      : 'Records it as store credit. No cash leaves the business.'}
                </span>
              </div>
            </div>
          )}

          {/* EVERYTHING THIS REFUND IS CONNECTED TO — the order and its payment,
              the credit note, the return, and the stock that actually came back.
              Loaded on demand: it is several joins, and most visits to this
              screen are just approving or sending. */}
          <div className="border-t pt-3">
            <button type="button"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 underline hover:text-gray-900"
              onClick={() => setShowDossier((v) => !v)}>
              <Link2 className="h-3.5 w-3.5" />
              {showDossier ? 'Hide the full record' : 'Show the full record: order, credit note, return and stock'}
            </button>
            {showDossier && <div className="mt-3"><RefundDossier refundId={detail.id} /></div>}
          </div>
        </div>
      )}

      {/* QUEUE */}
      <FilterBar>
        <Field
          className="min-w-[16rem]"
          label={<span className="inline-flex items-center gap-1">Find <InfoTip text="Narrows the refunds already listed by order number, customer, reason or reference. Use Show and the dates to change what is fetched." /></span>}
        >
          <SearchInput placeholder="Order, customer, reason, reference…" value={find} onChange={(e) => setFind(e.target.value)} />
        </Field>
        <Field label="Show">
          <SelectInput value={status} onChange={(e) => showStatus(e.target.value)}>
            {/* A status a link opened that the list below does not name still shows, never a hidden filter. */}
            {(STATUS_FILTERS.includes(status) ? STATUS_FILTERS : [...STATUS_FILTERS, status]).map((s) => (
              <option key={s || 'all'} value={s}>{s ? (STATUS_LABEL[s] ?? s.replace(/_/g, ' ')) : 'Everything'}</option>
            ))}
          </SelectInput>
        </Field>
        <Field label={<span className="inline-flex items-center gap-1">Opened from <InfoTip text="When the refund was RAISED, not when the money went out. A request with no paid-out date is money you still owe." /></span>}>
          <TextInput type="date" value={from} onChange={(e) => showFrom(e.target.value)} />
        </Field>
        <Field label="to"><TextInput type="date" value={to} onChange={(e) => showTo(e.target.value)} /></Field>
        {(find || status || from || to) && (
          <Btn variant="ghost" onClick={() => {
            setFind(''); setStatus(''); setFrom(''); setTo(''); setPage(1); keepInAddress({ status: '', from: '', to: '' });
          }}>Clear</Btn>
        )}
        <div className="ml-auto flex items-end gap-2">
          <ExportMenu filename="refunds" columns={REFUND_CSV_COLUMNS} rows={shown} canExport={shown.length > 0} />
          <Btn
            variant="outline"
            title="Build the whole refund register as an Excel workbook. It appears in Downloads when it is ready."
            onClick={async () => {
              setMsg(''); setOk('');
              try {
                await exportsAPI.request('refunds', { status: status || undefined, from: from || undefined, to: to || undefined });
                setOk('Building your workbook. It will appear in Downloads when it is ready.');
              } catch (e: any) { err(e); }
            }}
          >
            Export all
          </Btn>
        </div>
      </FilterBar>

      <TableShell>
        <table className="w-full text-sm">
          <THead>
            <Th>Order / customer</Th><Th>Why</Th><Th num>Amount</Th><Th>How</Th><Th>Where it is</Th><Th>Opened</Th>
          </THead>
          {list == null && <TableSkeleton cols={6} rows={5} />}
          <TBody>
            {list != null && shown.length === 0 ? (
              <EmptyRow colSpan={6}>
                <EmptyState
                  title={find || status || from || to ? 'Nothing matches those filters' : 'No refunds to deal with'}
                  description={find || status || from || to
                    ? 'Clear the filters to see every refund.'
                    : 'When a prepaid parcel comes back or you issue a cash credit note, the refund shows up here automatically.'}
                />
              </EmptyRow>
            ) : shown.map((r) => (
              <Tr key={r.id} className="cursor-pointer" onClick={() => openDetail(r.id)}>
                <Td>
                  {r.order_number || '-'}
                  <span className="block text-xs text-gray-400">{r.customer_name || ''}</span>
                </Td>
                <Td muted>{SOURCE_LABEL[r.source] ?? r.source}</Td>
                <Td num>{inr(r.amount_minor)}</Td>
                <Td muted className="text-xs">{METHOD_SHORT[r.method] ?? r.method}</Td>
                <Td>
                  <Chip tone={STATUS_TONE[r.status] ?? 'default'}>{STATUS_LABEL[r.status] ?? r.status}</Chip>
                  {r.status === 'failed' && r.attempt_count > 1 && <span className="ml-1 text-xs text-red-600">{r.attempt_count} tries</span>}
                  {/* An exception to the two-person rule is visible from the
                      queue, not only once you open the refund. */}
                  {r.self_approved_at && (
                    <span className="ml-1 inline-flex items-center gap-0.5 text-xs text-amber-700" title="Approved by the person who raised it">
                      <ShieldAlert className="h-3 w-3" />exception
                    </span>
                  )}
                </Td>
                <Td muted className="text-xs">{(r.created_at || '').replace('T', ' ').slice(0, 16)}</Td>
              </Tr>
            ))}
          </TBody>
          {shown.length > 0 && (
            <tfoot className="border-t-2 border-gray-200 bg-gray-50 text-sm font-semibold text-gray-900">
              <tr>
                <td className="px-4 py-2.5" colSpan={2}>
                  {shown.length} refund{shown.length === 1 ? '' : 's'}{find && list ? ` of ${list.length}` : ''}
                  {listTotal > PAGE_SIZE ? ' on this page' : ''}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums">{inr(shownTotal)}</td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          )}
        </table>
      </TableShell>
      <Pagination page={page} pageSize={PAGE_SIZE} total={listTotal} onPage={setPage} />
    </Page>
  );
};

export default Refunds;
