import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, exportsAPI, ordersAPI } from '../../services/api';
import { payload } from '../../lib/unwrap';
import {
  Page, PageHeader, SectionCard, Btn, StatusChip,
  TableShell, THead, Th, TBody, Tr, Td, EmptyRow,
  FilterBar, Field, TextInput, SelectInput, SearchInput, inr,
  ExportMenu, Pagination, StatCard, StatGrid, TableSkeleton, type CsvColumn,
} from '../../components/erp';
import InfoTip from '../../components/common/InfoTip';
import type { Tone } from '../../components/erp';
import { todayIso, isoDaysFromToday } from '../../utils/date';
import { FileText, Plus, Download, Trash2, ShoppingCart, Send, Clock, CheckCircle2, PenLine, Upload, Copy } from 'lucide-react';
import CustomerPicker, { type PickedCustomer, type AccountChoice } from '../../components/sales/CustomerPicker';

/**
 * Quotations / Estimates (Part I §8). A B2B sales-clerk flow, in plain language:
 * build a price quote for a customer with THEIR real pricing (server-side B2B
 * waterfall), send a clean PDF, and one-click convert an accepted quote into an
 * order. Uses the shared ERP primitive kit + the POS-style live product search.
 */

type View = 'list' | 'create' | 'detail';
interface Line {
  productId: string;
  variationId: string | null;
  sku: string;
  name: string;
  qty: number;
  /** What the form shows as the sale rate. Sent only when the sheet stated one. */
  price: number | null;
  /** Printed MRP. Sent only when the sheet stated one; a searched line keeps the catalogue MRP on save. */
  mrp: number | null;
  discountPercent: number | null;
  freeQty: number | null;
  batch: string;
  expiry: string;
  sendRate: boolean;
  sendMrp: boolean;
  sendDisc: boolean;
}

/** A rupee number, a decimal string, or a Money object `{minor, currency}`. */
function rupee(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'object' && v !== null && 'minor' in v) {
    const n = Number((v as { minor: unknown }).minor);
    return Number.isFinite(n) ? n / 100 : null;
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function blankLine(over: Partial<Line> & Pick<Line, 'productId' | 'variationId' | 'sku' | 'name'>): Line {
  return {
    qty: 1, price: null, mrp: null, discountPercent: null, freeQty: null,
    batch: '', expiry: '',
    sendRate: false, sendMrp: false, sendDisc: false, ...over,
  };
}

const STATUS_TONE: Record<string, Tone> = {
  draft: 'amber', sent: 'blue', accepted: 'green', converted: 'green', expired: 'red', cancelled: 'red',
};

/** The list as a spreadsheet — the same columns, in the same order. */
const QUOTE_CSV_COLUMNS: CsvColumn<any>[] = [
  { key: 'quote_number', label: 'Quotation #' },
  { key: 'customer_name', label: 'Customer', format: (r) => r.customer_name ?? '' },
  { key: 'status', label: 'Status' },
  { key: 'valid_until', label: 'Valid until', format: (r) => r.valid_until ?? '' },
  { key: 'total', label: 'Total', format: (r) => Number(r.total ?? 0).toFixed(2) },
];
const StatusPill: React.FC<{ status: string }> = ({ status }) =>
  <StatusChip status={status} tone={STATUS_TONE[status] ?? 'neutral'} />;

/** Rows per page of the register (books answers 50 by default, at most 200). */
const PAGE_SIZE = 50;
/** How many accepted / sent quotes the board reads to find what to act on (books' most per page). */
const BOARD_READ = 200;
/** A sent quote is "expiring soon" when its validity ends within this many days. */
const SOON_DAYS = 7;
/** The board: accepted and sent quotes (a page each, with their totals) and the drafts' count. */
interface Board {
  accepted: { list: any[]; total: number };
  sent: { list: any[]; total: number };
  drafts: number;
}
const sumTotal = (list: any[]) => list.reduce((s: number, r: any) => s + Number(r.total ?? 0), 0);

const Quotations: React.FC = () => {
  const [view, setView] = useState<View>('list');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // ── List ──
  const [rows, setRows] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  /** `/quotations` filters on status only, so this narrows the rows on screen. */
  const [find, setFind] = useState('');
  const [loading, setLoading] = useState(false);
  // One page at a time (books answers 50 by default): a quote older than the first page was
  // once out of reach.
  const [page, setPage] = useState(1);
  const [listTotal, setListTotal] = useState(0);
  // What to act on first, read apart from the page: accepted quotes to convert, sent quotes
  // waiting for an answer (and those of them about to lapse), drafts never sent.
  const [board, setBoard] = useState<Board | null>(null);
  /** The board's "expiring soon" tile is open: the table lists those quotes. */
  const [soon, setSoon] = useState(false);

  const loadList = async () => {
    setLoading(true);
    try {
      const res = await api.get('/quotations', {
        params: { ...(statusFilter ? { status: statusFilter } : {}), limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE },
      });
      const data = payload<any>(res);
      const list: any[] = Array.isArray(data) ? data : (data?.rows ?? []);
      setRows(list);
      const t = Number((data as any)?.total);
      setListTotal(Number.isFinite(t) && t >= list.length ? t : list.length);
    } catch (e: any) { setErr(e?.response?.data?.message ?? e.message); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (view === 'list') loadList(); /* eslint-disable-next-line */ }, [view, statusFilter, page]);

  const loadBoard = async () => {
    const read = async (status: string, limit: number) => {
      const data = payload<any>(await api.get('/quotations', { params: { status, limit } }));
      const list: any[] = Array.isArray(data) ? data : (data?.rows ?? []);
      const t = Number((data as any)?.total);
      return { list, total: Number.isFinite(t) && t >= list.length ? t : list.length };
    };
    try {
      const [accepted, sent, drafts] = await Promise.all([read('accepted', BOARD_READ), read('sent', BOARD_READ), read('draft', 1)]);
      setBoard({ accepted, sent, drafts: drafts.total });
    } catch { setBoard(null); /* advice only: the register below says what failed */ }
  };
  useEffect(() => { if (view === 'list') loadBoard(); /* eslint-disable-next-line */ }, [view]);

  /** Show one status (or every quote); a new filter starts on its first page. */
  const showStatus = (s: string) => { setSoon(false); setStatusFilter(s); setPage(1); };

  // Sent quotes whose validity ends within SOON_DAYS (the store's today, as books reckons expiry).
  const today = todayIso();
  const soonLast = isoDaysFromToday(SOON_DAYS);
  const expiringSoon: any[] = React.useMemo(
    () => (board?.sent.list ?? []).filter((r: any) => typeof r.valid_until === 'string' && r.valid_until >= today && r.valid_until <= soonLast),
    [board, today, soonLast],
  );
  const convertible = (board?.accepted.list ?? []).filter((r: any) => !r.is_expired);

  const shownQuotes: any[] = React.useMemo(() => {
    const base = soon ? expiringSoon : rows;
    const q = find.trim().toLowerCase();
    if (!q) return base;
    return base.filter((r: any) => [r.quote_number, r.customer_name, r.customer_phone]
      .some((v: any) => String(v ?? '').toLowerCase().includes(q)));
  }, [rows, find, soon, expiringSoon]);

  // ── Detail ──
  const [detail, setDetail] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  // The order a convert just made, with its review and pay link (B2B-SHIP-1, owner D-C, 4 Dec 2026: a converted
  // quotation is prepaid and unpaid, so the buyer pays through this link; the warehouse takes the order once paid).
  const [madeOrder, setMadeOrder] = useState<{ id: string; number: string; payLink: string | null } | null>(null);
  const openDetail = async (id: string) => {
    setErr(''); setMsg(''); setMadeOrder(null);
    try { setDetail(payload<any>(await api.get(`/quotations/${id}`))); setView('detail'); }
    catch (e: any) { setErr(e?.response?.data?.message ?? e.message); }
  };
  const refreshDetail = async () => {
    if (!detail) return;
    setDetail(payload<any>(await api.get(`/quotations/${detail.id}`)));
  };
  const act = async (path: string, okMsg: string) => {
    if (!detail) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      const res = await api.post(`/quotations/${detail.id}/${path}`, {});
      const data = payload<any>(res);
      // convert returns { order, quotation }
      setDetail(data?.quotation ?? data);
      setMsg(okMsg + (data?.order ? ` (${data.order.order_id ?? data.order.order_number})` : ''));
      if (path === 'convert' && data?.order) {
        const id = String(data.order.id ?? data.order._id ?? '');
        const number = String(data.order.order_id ?? data.order.order_number ?? '');
        setMadeOrder({ id, number, payLink: null });
        // The link is the order's own (GET /orders/{id}/pay-link); a failed read leaves the order page to give it.
        ordersAPI.getPayLink(number || id)
          .then((r: any) => setMadeOrder({ id, number, payLink: r?.url ?? r?.data?.url ?? null }))
          .catch(() => undefined);
      }
    } catch (e: any) { setErr(e?.response?.data?.message ?? e.message); }
    finally { setBusy(false); await refreshDetail(); }
  };
  const downloadPdf = async (q: any) => {
    try {
      const res = await api.get(`/quotations/${q.id}/pdf`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data as Blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e: any) { setErr(e?.response?.data?.message ?? e.message); }
  };

  // ── Create form ──
  const [cust, setCust] = useState({ name: '', phone: '', email: '', gstin: '', state: '' });
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [picked, setPicked] = useState<PickedCustomer | null>(null);
  const [accountChoice, setAccountChoice] = useState<AccountChoice>('guest');
  const [validUntil, setValidUntil] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [uploading, setUploading] = useState(false);
  const sheetRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  /** The draft being edited (owner 21 Nov 2026); null = a new quotation. */
  const [editingId, setEditingId] = useState<string | null>(null);

  const resetForm = () => {
    setCust({ name: '', phone: '', email: '', gstin: '', state: '' });
    setCustomerId(null); setPicked(null); setAccountChoice('guest');
    setValidUntil(''); setNotes(''); setLines([]);
    setResults([]); setSearchQ('');
    setEditingId(null);
  };

  /** Opens a draft in the same form, its lines at the rates it quoted (a changed quantity keeps the rate). */
  const startEdit = (q: any) => {
    resetForm();
    setEditingId(q.id);
    setCustomerId(q.customer_id ?? null);
    setCust({
      name: q.customer_name ?? '',
      phone: q.customer_phone ?? '',
      email: q.customer_email ?? '',
      gstin: q.customer_gstin ?? '',
      state: q.shipping_address?.state ?? q.billing_address?.state ?? q.place_of_supply ?? '',
    });
    setValidUntil(q.valid_until ? String(q.valid_until).slice(0, 10) : '');
    setNotes(q.notes ?? '');
    setLines((q.items ?? []).map((it: any) => {
      const a = it.attributes ?? {};
      const rate = rupee(it.unit_price);
      const mrp = rupee(it.mrp) ?? rupee(a.mrp);
      return blankLine({
        productId: it.product_id,
        variationId: it.variation_id ?? null,
        sku: it.sku ?? '',
        name: it.product_name ?? 'Item',
        qty: Number(it.quantity) || 1,
        price: rate,
        mrp,
        discountPercent: rupee(it.discount_percent),
        freeQty: rupee(a.free_qty),
        batch: String(a.batch ?? a.batch_number ?? ''),
        expiry: String(a.expiry ?? a.expiry_date ?? ''),
        sendRate: rate != null,
        sendMrp: mrp != null,
      });
    }));
    setErr(''); setMsg('');
    setView('create');
  };

  /** A directory hit fills name, phone, email, GSTIN and the state on their address. */
  const applyCustomer = (c: PickedCustomer) => {
    setPicked(c);
    setCustomerId(c.id);
    const book = c.addresses.find((a: any) => a.is_default ?? a.isDefault) ?? c.addresses[0] ?? c.lastOrderAddress ?? null;
    setCust({
      name: book?.full_name ?? book?.fullName ?? c.name ?? '',
      phone: book?.mobile ?? book?.mobile_number ?? book?.mobileNumber ?? c.phone ?? '',
      email: c.email ?? book?.email ?? '',
      gstin: c.gstin ? String(c.gstin) : '',
      state: book?.state ?? '',
    });
  };
  const useSavedAddress = (a: any) => setCust((c) => ({
    ...c,
    name: a.full_name ?? a.fullName ?? c.name,
    phone: a.mobile ?? a.mobile_number ?? a.mobileNumber ?? c.phone,
    state: a.state ?? c.state,
  }));

  // POS-style live product search: /products?search&expand=variations → per-variation cards with the canonical price.
  const [searchQ, setSearchQ] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const searchSeq = useRef(0);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveSearch = (q: string) => {
    setSearchQ(q);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    const term = q.trim();
    if (term.length < 2) { setResults([]); return; }
    searchTimer.current = setTimeout(async () => {
      const seq = ++searchSeq.current;
      try {
        const res = await api.get('/products', { params: { search: term, expand: 'variations', limit: 8 } });
        const list = Array.isArray(res.data) ? res.data : (res.data?.products ?? payload<any>(res) ?? []);
        if (seq === searchSeq.current) setResults(Array.isArray(list) ? list : []);
      } catch { /* keep last results */ }
    }, 300);
  };

  const addLine = (r: any) => {
    const vid = r.variation_id ?? r.id;
    const pid = r.product_id ?? r.id;
    const price = r.final_price ?? r.sale_price ?? r.selling_price ?? r.price ?? null;
    setLines((ls) => {
      const found = ls.find((l) => l.variationId === vid);
      if (found) return ls.map((l) => (l.variationId === vid ? { ...l, qty: l.qty + 1 } : l));
      return [...ls, blankLine({
        productId: pid, variationId: vid, sku: r.sku ?? '', name: r.name ?? r.product_name ?? 'Item',
        price: price != null ? Number(price) : null, mrp: rupee(r.mrp),
      })];
    });
    setResults([]); setSearchQ('');
  };
  const setQty = (vid: string | null, qty: number) => {
    if (qty <= 0) setLines((ls) => ls.filter((l) => l.variationId !== vid));
    else setLines((ls) => ls.map((l) => (l.variationId === vid ? { ...l, qty } : l)));
  };
  const estSubtotal = lines.reduce((s, l) => s + (l.price ?? 0) * l.qty, 0);

  const saveQuote = async () => {
    if (!lines.length) { setErr('Add at least one product to the quote.'); return; }
    setSaving(true); setErr(''); setMsg('');
    try {
      const send = editingId
        ? (body: Record<string, unknown>) => api.patch(`/quotations/${editingId}`, body)
        : (body: Record<string, unknown>) => api.post('/quotations', body);
      const res = await send({
        customerId: customerId || undefined,
        customerName: cust.name || undefined,
        customerPhone: cust.phone || undefined,
        customerEmail: cust.email || undefined,
        gstin: cust.gstin || undefined,
        placeOfSupply: cust.state || undefined,
        shippingAddress: cust.state ? { fullName: cust.name, phone: cust.phone, state: cust.state } : undefined,
        validUntil: validUntil || undefined,
        notes: notes || undefined,
        items: lines.map((l) => ({
          productId: l.productId,
          variationId: l.variationId || undefined,
          sku: l.sku || undefined,
          quantity: l.qty,
          ...(l.sendMrp && l.mrp != null ? { mrp: l.mrp } : {}),
          ...(l.sendRate && l.price != null ? { sale_rate: l.price } : {}),
          ...(l.sendDisc && l.discountPercent != null ? { discount_percent: l.discountPercent } : {}),
          ...(l.freeQty != null && l.freeQty > 0 ? { free_qty: l.freeQty } : {}),
          ...(l.batch ? { batch_number: l.batch } : {}),
          ...(l.expiry ? { expiry_date: l.expiry } : {}),
        })),
      });
      const q = payload<any>(res);
      const edited = !!editingId;
      resetForm();
      setDetail(q); setView('detail');
      setMsg(`Quotation ${q.quote_number} ${edited ? 'saved' : 'created'}.`);
    } catch (e: any) { setErr(e?.response?.data?.message ?? e.message); }
    finally { setSaving(false); }
  };

  const uploadSheet = async (file: File) => {
    setUploading(true); setErr(''); setMsg('');
    try {
      const body = new FormData();
      body.append('file', file);
      const data = payload<any>(await api.post('/quotations/sheet', body));
      const rows: any[] = Array.isArray(data?.rows) ? data.rows : [];
      const problems: string[] = [];
      const added: Line[] = [];
      for (const row of rows) {
        if (row.status !== 'ok' || !row.item) {
          problems.push(`Row ${row.line ?? '?'}: ${row.reason || row.status || 'could not be read'}`);
          continue;
        }
        const item = row.item;
        const sheetRate = rupee(row.rate);
        const sheetMrp = rupee(row.mrp);
        const sheetDisc = rupee(row.discount_percent);
        const free = rupee(row.free_qty);
        added.push(blankLine({
          productId: item.product_id,
          variationId: item.variation_id ?? null,
          sku: item.sku ?? row.sku ?? '',
          name: item.name ?? row.sku ?? 'Item',
          qty: Number(row.qty) || 1,
          price: sheetRate ?? rupee(item.selling_price),
          mrp: sheetMrp ?? rupee(item.mrp),
          discountPercent: sheetDisc,
          freeQty: free,
          batch: row.batch_number ? String(row.batch_number) : '',
          expiry: row.expiry_date ? String(row.expiry_date) : '',
          sendRate: sheetRate != null,
          sendMrp: sheetMrp != null,
          sendDisc: sheetDisc != null,
        }));
      }
      setLines((prev) => {
        const next = [...prev];
        for (const l of added) {
          const i = next.findIndex((x) => x.variationId && x.variationId === l.variationId);
          if (i >= 0) next[i] = { ...next[i], ...l, qty: next[i].qty + l.qty };
          else next.push(l);
        }
        return next;
      });
      if (problems.length) setErr(problems.slice(0, 6).join('; '));
      else if (added.length) setMsg(`Added ${added.length} line${added.length === 1 ? '' : 's'} from the sheet.`);
      else setErr('That sheet has no lines.');
    } catch (e: any) { setErr(e?.response?.data?.message ?? e.message); }
    finally {
      setUploading(false);
      if (sheetRef.current) sheetRef.current.value = '';
    }
  };

  // ─────────────────────────────────────────────────────────────────────────
  if (view === 'create') {
    return (
      <Page>
        <PageHeader icon={FileText} title={editingId ? 'Edit quotation' : 'New quotation'}
          description="Build a price quote with the customer's real pricing. Prices are calculated on the server (B2B pricing applies when you attach a known customer)."
          actions={<Btn variant="ghost" onClick={() => { const back = editingId ? 'detail' : 'list'; resetForm(); setView(back); }}>Back</Btn>} />
        {err && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{err}</div>}

        <SectionCard title="Customer" description="Search for an existing customer first. A match fills their name, phone, email, GSTIN and state. If nobody matches, fill the details in and save the quotation anyway.">
          <CustomerPicker
            mode="quote"
            customer={picked}
            onPick={applyCustomer}
            onClear={() => { setPicked(null); setCustomerId(null); }}
            accountChoice={accountChoice}
            onAccountChoice={setAccountChoice}
            newPhone={cust.phone.trim() || undefined}
            onUseAddress={useSavedAddress}
          />
          <FilterBar>
            <Field label="Name"><TextInput className="w-56" value={cust.name} onChange={(e) => setCust({ ...cust, name: e.target.value })} /></Field>
            <Field label="Phone"><TextInput className="w-40" value={cust.phone} onChange={(e) => setCust({ ...cust, phone: e.target.value })} /></Field>
            <Field label="Email"><TextInput className="w-56" value={cust.email} onChange={(e) => setCust({ ...cust, email: e.target.value })} /></Field>
            <Field label="GSTIN"><TextInput className="w-44" value={cust.gstin} onChange={(e) => setCust({ ...cust, gstin: e.target.value })} /></Field>
            <Field label="State (for GST)"><TextInput className="w-44" placeholder="e.g. Karnataka" value={cust.state} onChange={(e) => setCust({ ...cust, state: e.target.value })} /></Field>
          </FilterBar>
          {customerId && <div className="mt-2 text-xs text-emerald-700">Known customer attached. Their B2B pricing will be applied automatically.</div>}
        </SectionCard>

        <SectionCard title="Products" description="Search by name, brand or SKU, or upload a sheet with SKU and quantity. MRP and the sale rate are kept apart. A blank sale rate is priced for this customer when you save; a rate, MRP or discount % filled in the sheet is the rate you offered.">
          <div className="flex flex-wrap items-end gap-3">
          <div className="max-w-xl flex-1">
            <SearchInput placeholder="Search products to add…" value={searchQ} onChange={(e) => liveSearch(e.target.value)} />
            {results.length > 0 && (
              <div className="mt-1 max-h-72 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-sm">
                {results.map((r: any) => {
                  const vid = r.variation_id ?? r.id;
                  const price = r.final_price ?? r.sale_price ?? r.selling_price ?? r.price;
                  const mrp = rupee(r.mrp);
                  const sale = price != null ? Number(price) : null;
                  const oos = r.in_stock === false || Number(r.stock ?? 1) <= 0;
                  return (
                    <button key={vid} onClick={() => addLine(r)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-gray-50">
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-gray-900">{r.name ?? r.product_name}</span>
                        <span className="block truncate font-mono text-xs text-gray-400">{[r.sku, r.brand_name].filter(Boolean).join(', ')}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        {mrp != null && <span className="block text-xs text-gray-500">MRP {inr(mrp)}</span>}
                        {sale != null && <span className="block font-semibold">Sale {inr(sale)}</span>}
                        <span className={`text-[11px] ${oos ? 'text-red-600' : 'text-gray-400'}`}>{oos ? 'out of stock' : `stock ${r.stock ?? '—'}`}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div>
            <input ref={sheetRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadSheet(f); }} />
            <Btn variant="outline" onClick={() => sheetRef.current?.click()} disabled={uploading}>
              <Upload className="h-4 w-4" /> {uploading ? 'Reading…' : 'Upload Excel'}
            </Btn>
            <div className="mt-1 max-w-xs text-[11px] text-gray-500">SKU and QTY are required. MRP, Discount % and Sale rate are used when those columns are filled.</div>
          </div>
          </div>

          <div className="mt-4">
            <TableShell>
              <table className="w-full text-sm">
                <THead>
                  <Th>Product</Th><Th>SKU</Th><Th num>Qty</Th><Th num>MRP</Th><Th num>Discount %</Th><Th num>Sale rate</Th><Th num>Line total</Th><Th></Th>
                </THead>
                <TBody>
                  {lines.length === 0 && <EmptyRow colSpan={8}>No products yet. Search above, or upload a sheet.</EmptyRow>}
                  {lines.map((l) => {
                    const off = l.mrp != null && l.price != null && l.mrp > l.price
                      ? Math.round((1 - l.price / l.mrp) * 1000) / 10 : null;
                    const pct = l.discountPercent ?? off;
                    return (
                    <Tr key={l.variationId ?? l.productId}>
                      <Td>{l.name}</Td>
                      <Td className="font-mono text-xs text-gray-500">{l.sku}</Td>
                      <Td num>
                        <span className="inline-flex items-center gap-1">
                          <button className="h-7 w-7 rounded border text-base font-bold" onClick={() => setQty(l.variationId, l.qty - 1)}>−</button>
                          <span className="w-7 text-center">{l.qty}</span>
                          <button className="h-7 w-7 rounded border text-base font-bold" onClick={() => setQty(l.variationId, l.qty + 1)}>+</button>
                        </span>
                      </Td>
                      <Td num>{l.mrp != null ? inr(l.mrp) : '—'}</Td>
                      <Td num>{pct != null && pct > 0 ? `${pct}%` : '—'}</Td>
                      <Td num>{l.price != null ? inr(l.price) : '—'}</Td>
                      <Td num>{l.price != null ? inr(l.price * l.qty) : '—'}</Td>
                      <Td><Btn variant="ghost" size="sm" onClick={() => setQty(l.variationId, 0)}><Trash2 className="h-4 w-4" /></Btn></Td>
                    </Tr>
                    );
                  })}
                </TBody>
              </table>
            </TableShell>
            {lines.length > 0 && (
              <div className="mt-2 text-right text-sm text-gray-600">Estimated subtotal (before GST): <span className="font-semibold text-gray-900">{inr(estSubtotal)}</span></div>
            )}
          </div>
        </SectionCard>

        <SectionCard title="Quote details">
          <FilterBar>
            <Field label="Valid until"><TextInput type="date" className="w-44" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></Field>
            <Field label="Notes" className="flex-1 min-w-[16rem]"><TextInput value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything the customer should see on the quote" /></Field>
          </FilterBar>
          <div className="mt-4 flex justify-end gap-2">
            <Btn variant="outline" onClick={() => { const back = editingId ? 'detail' : 'list'; resetForm(); setView(back); }}>Cancel</Btn>
            <Btn variant="success" onClick={saveQuote} disabled={saving || !lines.length}>{saving ? 'Saving…' : editingId ? 'Save changes' : 'Save quotation'}</Btn>
          </div>
        </SectionCard>
      </Page>
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  if (view === 'detail' && detail) {
    const q = detail;
    const canSend = ['draft', 'sent'].includes(q.status);
    const canAccept = ['draft', 'sent'].includes(q.status) && !q.is_expired;
    const canCancel = !['converted', 'cancelled'].includes(q.status);
    const canConvert = q.status === 'accepted' && !q.is_expired;
    return (
      <Page>
        <PageHeader icon={FileText} title={q.quote_number || 'Quotation'}
          description={q.customer_name ? `For ${q.customer_name}` : 'Walk-in quotation'}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Btn variant="ghost" onClick={() => setView('list')}>All quotations</Btn>
              <Btn variant="outline" onClick={() => downloadPdf(q)}><Download className="h-4 w-4" /> Download PDF</Btn>
            </div>
          } />
        {err && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{err}</div>}
        {msg && <div className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{msg}</div>}

        <SectionCard
          title={<span className="flex items-center gap-2">Status <StatusPill status={q.status} /></span>}
          action={
            <div className="flex flex-wrap items-center gap-2">
              {q.status === 'draft' && <Btn variant="outline" onClick={() => startEdit(q)} disabled={busy}>Edit</Btn>}
              {canSend && <Btn variant="outline" onClick={() => act('send', 'Marked as sent.')} disabled={busy}>Mark sent</Btn>}
              {canAccept && <Btn variant="outline" onClick={() => act('accept', 'Marked as accepted.')} disabled={busy}>Mark accepted</Btn>}
              {canCancel && <Btn variant="dangerOutline" onClick={() => act('cancel', 'Quotation cancelled.')} disabled={busy}>Cancel</Btn>}
            </div>
          }>
          {q.is_expired && q.status !== 'converted' && (
            <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              This quotation expired on {q.valid_until}. Issue a fresh quote before accepting or converting.
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 text-sm">
            <div><div className="text-xs text-gray-500">Customer</div><div className="font-medium">{q.customer_name || '—'}</div></div>
            <div><div className="text-xs text-gray-500">Phone</div><div className="font-medium">{q.customer_phone || '—'}</div></div>
            <div><div className="text-xs text-gray-500">GSTIN</div><div className="font-mono text-xs">{q.customer_gstin || '—'}</div></div>
            <div><div className="text-xs text-gray-500">Valid until</div><div className="font-medium">{q.valid_until || 'No expiry'}</div></div>
          </div>
          {q.converted_order_id && (
            <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              Converted to an order. {q.b2b_tier ? `B2B (${q.b2b_tier}).` : ''}{' '}
              <Link to={`/orders/${q.converted_order_id}`} className="font-medium underline underline-offset-2">Open the order</Link>
            </div>
          )}
          {madeOrder?.payLink && madeOrder.id === String(q.converted_order_id ?? '') && (
            <div className="mt-3 rounded-lg border border-line bg-surface-2 px-3 py-2">
              <p className="mb-1 text-sm font-semibold text-ink">Review and pay link for {madeOrder.number || 'the order'}</p>
              <p className="mb-1 text-xs text-ink-soft">The order is prepaid and unpaid: send the buyer this link. The warehouse takes the order once it is paid.</p>
              <p className="break-all font-mono text-xs text-ink-soft">{madeOrder.payLink}</p>
              <Btn variant="outline" className="mt-2" onClick={() => { void navigator.clipboard.writeText(madeOrder.payLink ?? ''); setMsg('Pay link copied.'); }}>
                <Copy className="h-4 w-4" /> Copy link
              </Btn>
            </div>
          )}
        </SectionCard>

        {canConvert && (
          <SectionCard title="Ready to order?" description="The customer accepted this quote. Turn it into a real order with the quoted prices, in one click. The order is prepaid: the buyer pays through its pay link, and the warehouse takes it once paid.">
            <Btn variant="success" size="lg" onClick={() => act('convert', 'Order created from quotation')} disabled={busy}>
              <ShoppingCart className="h-5 w-5" /> {busy ? 'Converting…' : 'Convert to order'}
            </Btn>
          </SectionCard>
        )}

        <SectionCard title="Items">
          <TableShell>
            <table className="w-full text-sm whitespace-nowrap">
              <THead>
                <Th>SL No</Th><Th>SKU</Th><Th>Mfac Name</Th><Th>Item Description</Th><Th>Potency</Th><Th>Pack/Size</Th>
                <Th>Batch</Th><Th>Exp Date</Th>
                <Th>HSN</Th><Th num>QTY</Th><Th num>MRP</Th><Th num>Discount %</Th><Th num>Free/Scheme Disc</Th>
                <Th num>Sale rate</Th><Th num>GST</Th><Th num>Total value</Th>
              </THead>
              <TBody>
                {(q.items ?? []).length === 0 && <EmptyRow colSpan={16}>No items.</EmptyRow>}
                {(q.items ?? []).map((it: any, idx: number) => {
                  const a = it.attributes ?? {};
                  const sale = rupee(it.unit_price);
                  const mrp = rupee(it.mrp) ?? rupee(a.mrp);
                  const qty = Number(it.quantity) || 0;
                  const disc = rupee(it.discount_amount) ?? (mrp != null && sale != null && mrp > sale ? (mrp - sale) * qty : 0);
                  const pct = rupee(it.discount_percent) ?? (mrp != null && sale != null && mrp > sale && mrp > 0 ? ((mrp - sale) / mrp) * 100 : 0);
                  const gst = rupee(a.gst_rate);
                  const free = rupee(a.free_qty);
                  const cell = (v: unknown) => (v == null || v === '' ? '—' : String(v));
                  const scheme = disc > 0 && free != null && free > 0
                    ? `${inr(disc)} + ${free} free`
                    : disc > 0 ? inr(disc) : free != null && free > 0 ? `${free} free` : '—';
                  return (
                  <Tr key={it.id ?? idx}>
                    <Td>{idx + 1}</Td>
                    <Td className="font-mono text-xs text-gray-500">{it.sku || '—'}</Td>
                    <Td>{cell(a.manufacturer)}</Td>
                    <Td className="whitespace-normal">{it.product_name}</Td>
                    <Td>{cell(a.potency)}</Td>
                    <Td>{cell(a.pack)}</Td>
                    <Td>{cell(a.batch ?? a.batch_number)}</Td>
                    <Td>{cell(a.expiry ?? a.expiry_date)}</Td>
                    <Td>{cell(a.hsn_code ?? a.hsn)}</Td>
                    <Td num>{it.quantity}</Td>
                    <Td num>{mrp != null ? inr(mrp) : '—'}</Td>
                    <Td num>{pct > 0 ? `${Math.round(pct * 10) / 10}%` : '—'}</Td>
                    <Td num>{scheme}</Td>
                    <Td num>{sale != null ? inr(sale) : '—'}</Td>
                    <Td num>{gst != null && gst > 0 ? `${gst}%` : '—'}</Td>
                    <Td num className="font-semibold">{inr(it.line_total)}</Td>
                  </Tr>
                  );
                })}
              </TBody>
            </table>
          </TableShell>
          <div className="mt-3 flex justify-end">
            <div className="w-64 space-y-1 text-sm">
              <div className="flex justify-between"><span className="text-gray-500">Subtotal</span><span className="tabular-nums">{inr(q.subtotal)}</span></div>
              <div className="flex justify-between"><span className="text-gray-500">GST</span><span className="tabular-nums">{inr(q.tax)}</span></div>
              <div className="flex justify-between border-t pt-1 text-base font-semibold"><span>Total</span><span className="tabular-nums">{inr(q.total)}</span></div>
            </div>
          </div>
          {q.notes && <div className="mt-3 text-sm text-gray-600"><span className="font-medium">Notes: </span>{q.notes}</div>}
        </SectionCard>
      </Page>
    );
  }

  // ── List view (default) ──
  return (
    <Page>
      <PageHeader icon={FileText} title="Quotations"
        description="Price quotes for customers. Build one, send the PDF, and turn an accepted quote into an order in one click."
        actions={<Btn variant="primary" onClick={() => { resetForm(); setErr(''); setMsg(''); setView('create'); }}><Plus className="h-4 w-4" /> New quotation</Btn>} />
      {err && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{err}</div>}
      {msg && <div className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{msg}</div>}

      {/* WHAT TO ACT ON: each tile opens the register at those quotes (press again for every quote). */}
      {board && (
        <StatGrid cols={4}>
          {([
            {
              key: 'accepted', on: !soon && statusFilter === 'accepted', press: () => showStatus(statusFilter === 'accepted' && !soon ? '' : 'accepted'),
              node: <StatCard label="Accepted: convert" value={convertible.length + (board.accepted.total > board.accepted.list.length ? '+' : '')}
                sub={convertible.length ? `${inr(sumTotal(convertible))} ready to become orders` : 'Nothing waiting to convert'}
                tone={convertible.length ? 'good' : 'default'} icon={CheckCircle2} />,
            },
            {
              key: 'sent', on: !soon && statusFilter === 'sent', press: () => showStatus(statusFilter === 'sent' && !soon ? '' : 'sent'),
              node: <StatCard label="Sent: no answer" value={board.sent.total}
                sub={board.sent.total ? `${inr(sumTotal(board.sent.list))} quoted` : 'No quote waiting on a buyer'}
                tone={board.sent.total ? 'info' : 'default'} icon={Send} />,
            },
            {
              key: 'soon', on: soon, press: () => { setStatusFilter(''); setPage(1); setSoon((v) => !v); },
              node: <StatCard label={`Expiring in ${SOON_DAYS} days`} value={expiringSoon.length}
                sub={expiringSoon.length ? 'Follow up before they lapse' : 'None about to lapse'}
                tone={expiringSoon.length ? 'warn' : 'default'} icon={Clock} />,
            },
            {
              key: 'draft', on: !soon && statusFilter === 'draft', press: () => showStatus(statusFilter === 'draft' && !soon ? '' : 'draft'),
              node: <StatCard label="Drafts not sent" value={board.drafts}
                sub={board.drafts ? 'Send or cancel them' : 'No drafts'} icon={PenLine} />,
            },
          ]).map((t) => (
            <button key={t.key} type="button" aria-pressed={t.on} onClick={t.press}
              className={`rounded-xl text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-300 ${t.on ? 'ring-2 ring-gray-400' : 'hover:opacity-90'}`}>
              {t.node}
            </button>
          ))}
        </StatGrid>
      )}

      <SectionCard title={soon ? `Sent quotes expiring in ${SOON_DAYS} days` : 'All quotations'} flush>
        <div className="border-b border-gray-100 px-5 py-3">
          <FilterBar>
            <Field
              className="min-w-[16rem] flex-1"
              label={<span className="inline-flex items-center gap-1">Find <InfoTip text="Narrows the quotations listed by number or customer." /></span>}
            >
              <SearchInput placeholder="Quotation number or customer…" value={find} onChange={(e) => setFind(e.target.value)} />
            </Field>
            <Field label="Status">
              <SelectInput value={statusFilter} onChange={(e) => showStatus(e.target.value)}>
                <option value="">All</option>
                {['draft', 'sent', 'accepted', 'converted', 'expired', 'cancelled'].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
              </SelectInput>
            </Field>
            {(find || statusFilter || soon) && <Btn variant="ghost" onClick={() => { setFind(''); showStatus(''); }}>Clear</Btn>}
            <div className="ml-auto flex items-end gap-2">
              <ExportMenu filename="quotations" columns={QUOTE_CSV_COLUMNS} rows={shownQuotes} canExport={shownQuotes.length > 0} />
              <Btn
                variant="outline"
                title="Build the whole quotation register as an Excel workbook. It appears in Downloads when it is ready."
                onClick={async () => {
                  setErr(''); setMsg('');
                  try {
                    await exportsAPI.request('quotations', { status: statusFilter || undefined });
                    setMsg('Building your workbook. It will appear in Downloads when it is ready.');
                  } catch (e: any) { setErr(e?.response?.data?.message ?? e.message); }
                }}
              >
                <Download className="h-4 w-4" /> Export all
              </Btn>
            </div>
          </FilterBar>
        </div>
        <TableShell className="rounded-none border-0 shadow-none">
          <table className="w-full text-sm">
            <THead>
              <Th>Quotation #</Th><Th>Customer</Th><Th>Status</Th><Th>Valid until</Th><Th num>Total</Th><Th></Th>
            </THead>
            {loading && !soon && <TableSkeleton cols={6} rows={5} />}
            <TBody>
              {(!loading || soon) && shownQuotes.length === 0 && (
                <EmptyRow colSpan={6}>
                  {soon ? `No sent quote lapses in the next ${SOON_DAYS} days.`
                    : find || statusFilter
                      ? 'Nothing matches those filters.'
                      : 'No quotations yet. Use "New quotation" to build one.'}
                </EmptyRow>
              )}
              {(!loading || soon) && shownQuotes.map((r: any) => (
                <Tr key={r.id} className="cursor-pointer" onClick={() => openDetail(r.id)}>
                  <Td className="font-mono text-xs">{r.quote_number}</Td>
                  <Td>{r.customer_name || <span className="text-gray-400">Walk-in</span>}</Td>
                  <Td><StatusPill status={r.is_expired && r.status !== 'converted' && r.status !== 'cancelled' ? 'expired' : r.status} /></Td>
                  <Td>
                    {r.valid_until || '-'}
                    {r.valid_until && !r.is_expired && ['draft', 'sent'].includes(r.status) && r.valid_until <= soonLast && (
                      <span className="block text-xs text-amber-700">{r.valid_until === today ? 'Last day today' : 'Lapses soon'}</span>
                    )}
                  </Td>
                  <Td num>{inr(r.total)}</Td>
                  <Td><Btn variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); openDetail(r.id); }}>View</Btn></Td>
                </Tr>
              ))}
            </TBody>
            {(!loading || soon) && shownQuotes.length > 0 && (
              <tfoot className="border-t-2 border-gray-200 bg-gray-50 text-sm font-semibold text-gray-900">
                <tr>
                  <td className="px-4 py-2.5" colSpan={4}>
                    {shownQuotes.length} quotation{shownQuotes.length === 1 ? '' : 's'}
                    {!soon && listTotal > PAGE_SIZE ? ` on this page of ${listTotal}` : ''}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{inr(sumTotal(shownQuotes))}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </TableShell>
        {!soon && <div className="px-5 pb-3"><Pagination page={page} pageSize={PAGE_SIZE} total={listTotal} onPage={setPage} /></div>}
      </SectionCard>
    </Page>
  );
};

export default Quotations;
