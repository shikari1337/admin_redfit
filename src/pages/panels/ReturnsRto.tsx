import '@/components/returns/returns-desk.css';
import { Restock, useRestock } from '@/components/returns/Restock';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import StockDetailDrawer from '../../components/inventory/StockDetailDrawer';
import { nextStep, posted } from '../../components/returns/rtoReceipt';
import React, { useEffect, useRef, useState } from 'react';
import { PackageX, Plus, Loader2, PackageCheck, X, AlertTriangle, IndianRupee } from 'lucide-react';
import { api } from '../../services/api';
import { payload } from '@/lib/unwrap';
import {
  Page, PageHeader, Btn, FilterBar, Field, TextInput,
  TableShell, THead, Th, TBody, Tr, Td, EmptyRow, EmptyState, Chip,
} from '../../components/erp';

/**
 * RTO → inventory (migration 064). Plain-language screen:
 * "A parcel came back undelivered — put the good stock back on the shelf."
 * Enter the order it was for → count what actually arrived (good vs damaged) →
 * the good units go back on sale, damaged units are set aside, and if the
 * customer had already paid you'll see a reminder that you owe them a refund.
 */

const inr = (minor: any) => { const n = Number(minor); return Number.isFinite(n) ? `₹${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}` : '—'; };
const num = (n: any) => (n == null ? '—' : Number(n).toLocaleString('en-IN'));

interface Item { id: string; variation_id: string; name?: string; sku?: string; qty_expected: number; qty_received: number; qty_good: number; qty_damaged: number }
interface Rto {
  mismatch_count?: number | null;
  id: string; order_id: string | null; order_number?: string | null; payment_method?: string | null;
  awb: string | null; courier: string | null; reason: string | null; status: string;
  is_prepaid: boolean; refund_due: boolean; refund_amount_minor: string;
  total_good: number; total_damaged: number; created_at: string; item_count?: number; items?: Item[];
}

const STATUS_TONE: Record<string, any> = { pending: 'amber', received: 'green', reconciled: 'blue', cancelled: 'red' };
const STATUS_LABEL: Record<string, string> = { pending: 'Awaiting parcel', received: 'Received', reconciled: 'Reconciled', cancelled: 'Cancelled' };

const ReturnsRto: React.FC = () => {
  const { hasPerm, canAccess } = useAuth();
  const [params, setParams] = useSearchParams();
  const linked = params.get('receipt');
  const [sku, setSku] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState('');
  const [query, setQuery] = useState('');
  const [list, setList] = useState<Rto[] | null>(null);
  const [detail, setDetail] = useState<Rto | null>(null);
  const homes = useRestock('rto', detail?.id);

  const [msg, setMsg] = useState(''); const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);

  // create form
  const [creating, setCreating] = useState(false);
  const [orderNumber, setOrderNumber] = useState(''); const [reason, setReason] = useState(''); const [awb, setAwb] = useState('');

  // receive form
  const [receiveMode, setReceiveMode] = useState(false);
  const [good, setGood] = useState<Record<string, string>>({});
  const [dmg, setDmg] = useState<Record<string, string>>({});

  const read = useRef(0);
  const [revision, setRevision] = useState(0);
  const loadList = () => setRevision(v => v + 1);
  useEffect(() => {
    let active = true;
    setList(null);
    api.get('/logistics/rto', { params: { limit: 50, offset, ...(status ? { status } : {}) } })
      .then(r => { if (active) setList(payload<Rto[]>(r) ?? []); })
      .catch(e => { if (active) { setList([]); setMsg(e?.response?.data?.message ?? e.message); } });
    return () => { active = false; };
  }, [status, offset, revision]);

  const openDetail = async (id: string) => {
    const version = ++read.current;
    setMsg(''); setDetail(null); setReceiveMode(false); setGood({}); setDmg({}); setSku(null);
    try {
      const row = payload<Rto>(await api.get('/logistics/rto/' + encodeURIComponent(id)));
      if (version === read.current && row?.id === id) { setDetail(row); setCreating(false); }
    } catch (e: any) { if (version === read.current) setMsg(e?.response?.data?.message ?? e.message); }
  };
  useEffect(() => {
    if (linked) void openDetail(linked);
    else setDetail(null);
    return () => { read.current++; };
  }, [linked]);

  const receiptPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (detail?.id) receiptPanel.current?.focus();
  }, [detail?.id]);

  const shown = (list ?? []).filter(r => [r.order_number, r.awb].some(v =>
    (v || '').toLowerCase().includes(query.trim().toLowerCase())));

  const create = async () => {
    if (!orderNumber.trim()) { setMsg('Enter the order number the parcel was for.'); return; }
    setBusy(true); setMsg(''); setOk('');
    try {
      const r = payload<Rto>(await api.post('/logistics/rto', { orderNumber: orderNumber.trim(), reason: reason.trim() || null, awb: awb.trim() || null }));
      setOk('RTO opened. When the parcel arrives, receive it and count good vs damaged.');
      setCreating(false); setOrderNumber(''); setReason(''); setAwb('');
      loadList(); if (r?.id) setParams({ receipt: r.id });
    } catch (e: any) { setMsg(e?.response?.data?.message ?? e.message); }
    finally { setBusy(false); }
  };

  const confirmReceive = async () => {
    if (!detail) return;
    const lines = (detail.items ?? []).map((it) => ({
      itemId: it.id,
      qtyGood: Number(good[it.id] ?? 0),
      qtyDamaged: Number(dmg[it.id] ?? 0),
    }));
    if (!lines.some(l => l.qtyGood || l.qtyDamaged) ||
        lines.some(l => [l.qtyGood, l.qtyDamaged].some(q => !Number.isSafeInteger(q) || q < 0))) {
      setMsg('Enter whole counts for at least one returned unit.'); return;
    }
    setBusy(true); setMsg(''); setOk('');
    try {
      await api.post(`/logistics/rto/${detail.id}/receive`, { lines });
      setReceiveMode(false);
      setDetail(null);
      await openDetail(detail.id);
      setOk('Receipt posted. Check the recorded counts below before any further action.');
      loadList();
    } catch (e: any) { setMsg(e?.response?.data?.message ?? e.message); }
    finally { setBusy(false); }
  };

  const cancel = async () => {
    if (!detail) return;
    setBusy(true); setMsg(''); setOk('');
    try { await api.post(`/logistics/rto/${detail.id}/cancel`); setOk('RTO cancelled.'); await openDetail(detail.id); loadList(); }
    catch (e: any) { setMsg(e?.response?.data?.message ?? e.message); }
    finally { setBusy(false); }
  };

  return (
    <Page>
      <div className="returns-desk space-y-4">
      <PageHeader
        title="Returns (RTO) to stock"
        icon={PackageX}
        description="A parcel came back undelivered? Check the stock received, quantities held and any refund follow-up."
        actions={hasPerm('returns.manage') && <Btn variant={creating ? 'outline' : 'primary'} onClick={() => { setParams({}); setCreating((v) => !v); setDetail(null); setMsg(''); setOk(''); }}><Plus className="h-4 w-4" />{creating ? 'Cancel' : 'New RTO'}</Btn>}
      />

      {msg && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{msg}</div>}
      {ok && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{ok}</div>}

      {/* CREATE */}
      {creating && (
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm space-y-3">
          <h3 className="text-sm font-semibold text-gray-800">Open a return-to-origin</h3>
          <p className="text-xs text-gray-500">Enter the order number and we'll load its items as the expected list, and remember if it was prepaid.</p>
          <FilterBar>
            <Field label="Order number"><TextInput value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} placeholder="e.g. ORD-00003" /></Field>
            <Field label="Tracking / AWB (optional)"><TextInput value={awb} onChange={(e) => setAwb(e.target.value)} placeholder="courier AWB" /></Field>
            <Field label="Reason (optional)"><TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. customer refused delivery" /></Field>
          </FilterBar>
          <Btn variant="success" disabled={busy} onClick={create}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Open RTO</Btn>
        </div>
      )}

      {/* DETAIL */}
      {detail && (
        <div ref={receiptPanel} tabIndex={-1} aria-label="Receipt details" className="scroll-mt-24 rounded-xl border border-gray-200 bg-white p-4 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-gray-800">
                RTO for {detail.order_number || '(no order)'}
                <Chip tone={STATUS_TONE[detail.status] ?? 'default'}>{STATUS_LABEL[detail.status] ?? detail.status}</Chip>
                {detail.is_prepaid && <Chip tone="blue">Prepaid</Chip>}
              </div>
              <div className="mt-0.5 text-xs text-gray-500">
                {detail.courier ? `${detail.courier}, ` : ''}{detail.awb ? `AWB ${detail.awb}, ` : ''}
                {detail.item_count ?? detail.items?.length ?? 0} line(s){detail.reason ? `, ${detail.reason}` : ''}
              </div>
            </div>
            <Btn variant="ghost" onClick={() => { setDetail(null); setParams({}); }}><X className="h-4 w-4" />Close</Btn>
          </div>

          <div className="flex flex-wrap gap-3 rounded-lg bg-slate-50 p-3 text-sm">
            <strong>{nextStep(detail)}</strong>
            {detail.order_id && hasPerm('orders.read') && <Link className="return-link" to={'/orders/' + detail.order_id}>Open order</Link>}
            {posted(detail) && detail.refund_due && hasPerm('orders.manage') &&
              <Link className="return-link" to={'/panel/orders/refunds?order=' + encodeURIComponent(detail.order_number || '')}>Review refunds</Link>}
            {posted(detail) && <span>Receipt posted. Check the SKU balances below before making adjustments.</span>}
          </div>
          {/* Refund-due reminder (prepaid, after receipt) */}
          {detail.refund_due && posted(detail) && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <IndianRupee className="mt-0.5 h-4 w-4 shrink-0" />
              <span>This was a prepaid order: the customer already paid <strong>{inr(detail.refund_amount_minor)}</strong>. Check for an existing refund request or payment before taking action.</span>
            </div>
          )}

          {/* Actions */}
          {detail.status === 'pending' && hasPerm('returns.manage') && (
            <div className="flex flex-wrap gap-2">
              {!receiveMode && <Btn variant="success" disabled={busy} onClick={() => setReceiveMode(true)}><PackageCheck className="h-4 w-4" />Receive parcel</Btn>}
              <Btn variant="danger" disabled={busy} onClick={cancel}><X className="h-4 w-4" />Cancel RTO</Btn>
            </div>
          )}

          {/* Items / receive */}
          <TableShell>
            <table className="w-full text-sm">
              <THead>
                <Th>Product</Th><Th>SKU</Th><Th num>Expected</Th>
                {receiveMode ? <><Th num>Good</Th><Th num>Damaged</Th></> : <><Th num>Good</Th><Th num>Damaged</Th></>}
              </THead>
              <TBody>
                {(detail.items ?? []).length === 0 ? (
                  <EmptyRow colSpan={5}>No lines.</EmptyRow>
                ) : (detail.items ?? []).map((it) => (
                  <Tr key={it.id}>
                    <Td>{it.name}
                      {(detail.status === 'pending' || (posted(detail) && it.qty_good > 0)) &&
                        <Restock home={homes.find(h => h.id === it.id)} />}
                    </Td>
                    <Td muted className="font-mono text-xs"><span>{it.sku}</span>
                      {it.variation_id && canAccess('inventory') && hasPerm('inventory.read') &&
                        <button type="button" className="return-link ml-2" onClick={() => setSku(it.variation_id)}>View stock</button>}
                      {posted(detail) && it.qty_received !== it.qty_expected && <div className="text-amber-700">Received {it.qty_received} of {it.qty_expected}</div>}
                    </Td>
                    <Td num>{num(it.qty_expected)}</Td>
                    {receiveMode ? (
                      <>
                        <Td num><TextInput type="number" min={0} className="w-20 text-right" value={good[it.id] ?? ''} placeholder="0" onChange={(e) => setGood({ ...good, [it.id]: e.target.value })} /></Td>
                        <Td num><TextInput type="number" min={0} className="w-20 text-right" value={dmg[it.id] ?? ''} placeholder="0" onChange={(e) => setDmg({ ...dmg, [it.id]: e.target.value })} /></Td>
                      </>
                    ) : (
                      <>
                        <Td num className="text-emerald-700">{posted(detail) ? num(it.qty_good) : '—'}</Td>
                        <Td num className={it.qty_damaged > 0 ? 'text-red-600 font-semibold' : ''}>{posted(detail) ? num(it.qty_damaged) : '—'}</Td>
                      </>
                    )}
                  </Tr>
                ))}
              </TBody>
            </table>
          </TableShell>
          {receiveMode && (
            <div className="flex flex-wrap items-center gap-2">
              <Btn variant="success" disabled={busy} onClick={confirmReceive}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageCheck className="h-4 w-4" />}Confirm receipt</Btn>
              <Btn variant="ghost" onClick={() => setReceiveMode(false)}>Cancel</Btn>
              <span className="flex items-center gap-1 text-xs text-gray-500"><AlertTriangle className="h-3.5 w-3.5" />Damaged units stay off sale. Export returns follow quarantine rules.</span>
            </div>
          )}
        </div>
      )}

      <StockDetailDrawer variationId={sku} onClose={() => setSku(null)} />
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Receipt status" className="flex flex-wrap gap-2">
          {Object.entries({ '': 'All receipts', ...STATUS_LABEL }).map(([value, label]) =>
            <button type="button" className="return-link" key={value} aria-pressed={status === value}
              onClick={() => { setStatus(value); setOffset(0); }}>{label}</button>)}
        </div>
        <TextInput placeholder="Find order or AWB on this page" value={query} onChange={e => setQuery(e.target.value)} />
        <Btn variant="outline" disabled={!offset || busy} onClick={() => setOffset(offset - 50)}>Previous</Btn>
        Page {offset / 50 + 1}
        <Btn variant="outline" disabled={list?.length !== 50 || busy} onClick={() => setOffset(offset + 50)}>Next</Btn>
      </div>
      {/* LIST */}
      <TableShell>
        <table className="w-full text-sm">
          <THead>
            <Th>Order</Th><Th>Courier / AWB</Th><Th num>Lines</Th><Th num>Good</Th><Th num>Damaged</Th><Th>Status</Th><Th>Follow-up</Th>
          </THead>
          <TBody>
            {list == null ? (
              <EmptyRow colSpan={7}>Loading returns…</EmptyRow>
            ) : shown.length === 0 ? (
              <EmptyRow colSpan={7}><EmptyState title="No matching returns on this page" description="Check the status, search and page before opening a new return." /></EmptyRow>
            ) : shown.map((r) => (
              <Tr key={r.id} className={detail?.id === r.id ? 'cursor-pointer bg-blue-50' : 'cursor-pointer'} onClick={() => { if (!busy) { setOk(''); setParams({ receipt: r.id }); } }}>
                <Td className="font-mono text-xs">{r.order_number || '—'}</Td>
                <Td muted className="text-xs">{[r.courier, r.awb].filter(Boolean).join(', ') || '—'}</Td>
                <Td num>{num(r.item_count)}</Td>
                <Td num className="text-emerald-700">{posted(r) ? num(r.total_good) : '—'}</Td>
                <Td num className={r.total_damaged > 0 ? 'text-red-600' : ''}>{posted(r) ? num(r.total_damaged) : '—'}</Td>
                <Td><Chip tone={STATUS_TONE[r.status] ?? 'default'}>{STATUS_LABEL[r.status] ?? r.status}</Chip></Td>
                <Td className="text-xs"><div>{nextStep(r)}</div>
                  <button type="button" className="return-link mt-1" disabled={busy}
                    aria-current={detail?.id === r.id ? 'true' : undefined}
                    onClick={e => { e.stopPropagation(); if (detail?.id === r.id) receiptPanel.current?.focus(); else { setOk(''); setParams({ receipt: r.id }); } }}>
                    {detail?.id === r.id ? 'Open above' : r.status === 'pending' ? 'Review parcel' : 'View receipt'}
                  </button>
                </Td>
              </Tr>
            ))}
          </TBody>
        </table>
      </TableShell>
      </div>
    </Page>
  );
};

export default ReturnsRto;
