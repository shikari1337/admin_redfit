/**
 * Parcels entered by hand (provider `manual`; GS-FEAT-1 F6, owner 28 Nov 2026): a store sending parcels with its own
 * carrier had no way to bring them up to date in bulk, and they sat on the board with no update (164 in Homeomed for
 * 48 hours, 13 with no tracking number).
 *
 * Two jobs, each through the shipment routes that already exist, one parcel at a time:
 *   1. The parcels still on their way: tick them and mark them delivered, or back with you (RTO delivered), with the
 *      day it happened (POST /ship/shipments/{id}/status, the board's own move: the order follows and the customer is
 *      told, as for one parcel). The status route records the move now; the day typed is kept in its history note.
 *   2. A tracking file (order or shipment number, carrier, tracking number, tracking link): checked first (writes
 *      nothing), then each parcel's tracking number, carrier and link saved (PATCH /ship/shipments/{id}). A parcel that
 *      already holds another tracking number is changed only when the page is told to replace it.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Download, FileUp, Loader2, PackageCheck, RefreshCw, Save, Undo2 } from 'lucide-react';
import { shipmentsAPI, errorText } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { columnsOf, downloadCsv, parseCsv, parseCsvRecords, plainKey } from '@/lib/csv';
import { pooled } from '@/lib/bulkShip';
import { formatDate, todayIso } from '../../utils/date';
import { TAB_STATUS } from '../../components/shipments/ShipmentTabs';
import { isTerminal, shipmentAwb, shipmentCourier } from '../../components/shipments/shipmentFacts';
import { getStatusLabel } from '../../components/order/StatusBadge';
import {
  Page, PageHeader, SectionCard, TableShell, THead, Th, TBody, Tr, Td, EmptyRow, Btn, Field, TextInput, SelectInput, Chip,
} from '../../components/erp';

const MANUAL = 'manual';
/** The board statuses a parcel is still on its way in: every tab's statuses that are not final (ShipmentTabs). */
const OPEN_STATUSES = [...new Set(Object.values(TAB_STATUS).flatMap((s) => s.split(',')).map((s) => s.trim()).filter((s) => s && !isTerminal(s)))];
/** The board's largest page, and how many open parcels this page reads at most. */
const PAGE = 100;
const READ_CAP = 1000;
/** A parcel with no word for this long is "no update". */
const STALE_HOURS = 48;

type MarkTo = 'delivered' | 'rto_delivered';
const MARKS: Array<{ to: MarkTo; label: string }> = [
  { to: 'delivered', label: 'Delivered to the customer' },
  { to: 'rto_delivered', label: 'Came back to you' },
];

/** The tracking file's columns: each one and the usual names a sheet heads it with, in order of preference. */
const HEADERS = {
  ref: ['Order or Shipment Number', 'Order Number', 'Shipment Number', 'Order ID', 'Order No', 'Order', 'Shipment'],
  carrier: ['Carrier', 'Courier', 'Carrier Name', 'Courier Name'],
  tracking: ['Tracking Number', 'AWB', 'AWB Number', 'Tracking ID', 'Tracking No', 'Waybill'],
  link: ['Tracking Link', 'Tracking URL', 'Link', 'URL'],
} as const;
type Col = keyof typeof HEADERS;
const TEMPLATE = ['Order or Shipment Number', 'Carrier', 'Tracking Number', 'Tracking Link'] as const;

interface FileRow { line: number; ref: string; carrier: string; tracking: string; link: string; problem?: string }
interface RowPlan {
  checking?: boolean;
  sending?: boolean;
  /** The parcel this row names. */
  shipment?: any;
  /** Why the row is not saved (found by the check). */
  stop?: string;
  /** The tracking number the parcel holds now, when it is another one. */
  replaces?: string;
  result?: { ok: boolean; text: string };
}

const lastWordOf = (s: any): string | null => s?.lastTrackingUpdate ?? s?.last_tracking_update ?? s?.updatedAt ?? s?.updated_at ?? s?.createdAt ?? s?.created_at ?? null;
const hoursSince = (iso: string | null): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? (Date.now() - t) / 3_600_000 : null;
};
const ordersOf = (s: any): any[] => (Array.isArray(s?.orders) ? s.orders : []);
const orderNumbersOf = (s: any): string[] => ordersOf(s).map((o) => String(o?.orderId ?? o?.order_id ?? '')).filter(Boolean);
const numberOf = (s: any): string => String(s?.shipmentNumber ?? s?.shipment_number ?? '');
const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : Array.isArray(r?.data) ? r.data : []);

function readFile(text: string): { headers: string[]; missing: string[]; rows: FileRow[] } {
  const headers = (parseCsv(text)[0] ?? []).map((h) => h.trim()).filter(Boolean);
  const cols = columnsOf(headers, HEADERS);
  const missing: string[] = [];
  if (!cols.ref) missing.push(`the order or shipment number (named ${HEADERS.ref.join(', ')})`);
  if (!cols.tracking) missing.push(`the tracking number (named ${HEADERS.tracking.join(', ')})`);
  if (missing.length) return { headers, missing, rows: [] };
  const cell = (rec: Record<string, string>, col: Col) => { const h = cols[col]; return h ? (rec[h] ?? '').trim() : ''; };
  const rows = parseCsvRecords(text).map((rec, i) => {
    const row: FileRow = { line: i + 2, ref: cell(rec, 'ref').replace(/^#/, ''), carrier: cell(rec, 'carrier'), tracking: cell(rec, 'tracking'), link: cell(rec, 'link') };
    const problems: string[] = [];
    if (!row.ref) problems.push('no order or shipment number');
    if (!row.tracking) problems.push('no tracking number');
    if (row.link && !/^https?:\/\/\S+$/i.test(row.link)) problems.push('the tracking link must start with http:// or https://');
    if (problems.length) row.problem = problems.join('; ');
    return row;
  });
  return { headers, missing, rows };
}

const ManualParcels: React.FC = () => {
  const { hasPerm } = useAuth();
  const canManage = hasPerm('shipments.manage');

  /* ── 1. the parcels still on their way ── */
  const [open, setOpen] = useState<any[] | null>(null);
  const [openCapped, setOpenCapped] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const [staleOnly, setStaleOnly] = useState(true);
  const [picked, setPicked] = useState<string[]>([]);
  const [markTo, setMarkTo] = useState<MarkTo>('delivered');
  const [markDate, setMarkDate] = useState(todayIso());
  const [markNote, setMarkNote] = useState('');
  const [marking, setMarking] = useState(false);
  const [marks, setMarks] = useState<Record<string, { ok: boolean; text: string }>>({});

  const loadOpen = async () => {
    setOpen(null); setOpenError(null); setOpenCapped(false);
    try {
      const out: any[] = [];
      for (let page = 1; ; page += 1) {
        const r: any = await shipmentsAPI.getAll({ shippingProvider: MANUAL, status: OPEN_STATUSES.join(','), page, limit: PAGE });
        const rows = rowsOf(r);
        out.push(...rows);
        const total = Number(r?.pagination?.total);
        if (rows.length < PAGE || (Number.isFinite(total) && out.length >= total)) break;
        if (out.length >= READ_CAP) { setOpenCapped(true); break; }
      }
      setOpen(out);
    } catch (e) {
      setOpen([]);
      setOpenError(errorText(e, 'The parcels could not be read.'));
    }
  };
  useEffect(() => { void loadOpen(); }, []);

  const shown = useMemo(() => {
    const list = open ?? [];
    const rows = staleOnly ? list.filter((s) => (hoursSince(lastWordOf(s)) ?? Infinity) >= STALE_HOURS) : list;
    // The longest silence first.
    return [...rows].sort((a, b) => (Date.parse(lastWordOf(a) ?? '') || 0) - (Date.parse(lastWordOf(b) ?? '') || 0));
  }, [open, staleOnly]);
  const noAwb = (open ?? []).filter((s) => !shipmentAwb(s)).length;
  const stale = (open ?? []).filter((s) => (hoursSince(lastWordOf(s)) ?? Infinity) >= STALE_HOURS).length;
  useEffect(() => { setPicked((p) => p.filter((id) => shown.some((s) => s._id === id))); }, [shown]);
  const allPicked = shown.length > 0 && shown.every((s) => picked.includes(s._id));

  const mark = async () => {
    if (!canManage || !picked.length || !markDate) return;
    const label = getStatusLabel('shipment', markTo);
    const day = formatDate(markDate, 'dd MMM yyyy', markDate);
    const note = `${MARKS.find((m) => m.to === markTo)?.label ?? label} on ${day}, entered by hand${markNote.trim() ? `: ${markNote.trim()}` : ''}`;
    setMarking(true);
    const ids = [...picked];
    await pooled(ids, 3, async (id) => {
      try {
        await shipmentsAPI.updateStatus(id, markTo, note);
        setMarks((m) => ({ ...m, [id]: { ok: true, text: `Moved to ${label}` } }));
      } catch (e) {
        setMarks((m) => ({ ...m, [id]: { ok: false, text: errorText(e, 'Not moved') } }));
      }
    });
    setMarking(false);
    setPicked([]);
    void loadOpen();
  };
  const markResults = Object.entries(marks);
  const marksFailed = markResults.filter(([, r]) => !r.ok);

  /* ── 2. a tracking file ── */
  const [filename, setFilename] = useState<string | null>(null);
  const [rows, setRows] = useState<FileRow[]>([]);
  const [headerIssue, setHeaderIssue] = useState<{ headers: string[]; missing: string[] } | null>(null);
  const [plans, setPlans] = useState<Record<number, RowPlan>>({});
  const [replace, setReplace] = useState(false);
  const [running, setRunning] = useState<'check' | 'save' | null>(null);
  const setPlan = (line: number, patch: Partial<RowPlan>) => setPlans((p) => ({ ...p, [line]: { ...p[line], ...patch } }));

  const onFile = async (file: File | null) => {
    setPlans({}); setHeaderIssue(null);
    if (!file) { setRows([]); setFilename(null); return; }
    setFilename(file.name);
    const read = readFile(await file.text());
    setRows(read.rows);
    if (read.missing.length) setHeaderIssue({ headers: read.headers, missing: read.missing });
  };

  /**
   * The parcel entered by hand a row names: by its shipment number, else by its order's number (the board's own search,
   * `q`, then matched here exactly, forgiving case, spaces, "#" and hyphens). An order with several such parcels takes
   * the one still on its way with no tracking number when there is exactly one; otherwise the row asks for the
   * shipment number.
   */
  const findParcel = async (ref: string): Promise<{ shipment: any } | { stop: string }> => {
    const want = plainKey(ref);
    const r: any = await shipmentsAPI.getAll({ q: ref, shippingProvider: MANUAL, page: 1, limit: 20 });
    const list = rowsOf(r);
    const byNumber = list.filter((s) => plainKey(numberOf(s)) === want);
    if (byNumber.length === 1) return { shipment: byNumber[0] };
    const byOrder = list.filter((s) => orderNumbersOf(s).some((n) => plainKey(n) === want));
    if (byOrder.length === 1) return { shipment: byOrder[0] };
    if (byOrder.length > 1) {
      const waiting = byOrder.filter((s) => !isTerminal(s.status) && !shipmentAwb(s));
      if (waiting.length === 1) return { shipment: waiting[0] };
      return { stop: `This order has ${byOrder.length} parcels entered by hand (${byOrder.map(numberOf).join(', ')}): write the shipment number.` };
    }
    return { stop: 'No parcel entered by hand has this number. A parcel booked with a courier is tracked by itself; an order with no parcel yet is shipped from the order page.' };
  };

  /**
   * Check every usable row: its parcel, and what it holds now. Writes nothing. Rows that name the same parcel are all
   * stopped, each saying which lines clash (the file decides, never the order rows happen to be saved in).
   */
  const check = async () => {
    setRunning('check');
    const found: Record<number, RowPlan> = {};
    await pooled(rows.filter((r) => !r.problem), 3, async (row) => {
      setPlan(row.line, { checking: true, stop: undefined, result: undefined, replaces: undefined, shipment: undefined });
      let plan: RowPlan;
      try {
        const hit = await findParcel(row.ref);
        if ('stop' in hit) plan = { checking: false, stop: hit.stop };
        else {
          const now = shipmentAwb(hit.shipment);
          plan = now && now.trim().toLowerCase() === row.tracking.trim().toLowerCase()
            ? { checking: false, shipment: hit.shipment, stop: 'It already has this tracking number.' }
            : { checking: false, shipment: hit.shipment, replaces: now ?? undefined };
        }
      } catch (e) {
        plan = { checking: false, stop: `Could not be checked: ${errorText(e, 'no answer')}` };
      }
      found[row.line] = plan;
      setPlan(row.line, plan);
    });
    const linesOf = new Map<string, number[]>();
    for (const [line, p] of Object.entries(found)) {
      const id = p.shipment?._id ? String(p.shipment._id) : '';
      if (id) linesOf.set(id, [...(linesOf.get(id) ?? []), Number(line)]);
    }
    for (const lines of linesOf.values()) {
      if (lines.length < 2) continue;
      const sorted = [...lines].sort((a, b) => a - b);
      for (const line of sorted) {
        setPlan(line, { stop: `Lines ${sorted.join(', ')} name the same parcel: keep one of them in the file and check again.` });
      }
    }
    setRunning(null);
  };

  /** Why a checked row is not saved now; null when it is ready. */
  const blockOf = (p?: RowPlan): string | null => {
    if (!p?.shipment || p.stop || p.result?.ok) return p?.stop ?? null;
    if (p.replaces && !replace) return `It holds tracking number ${p.replaces}. Tick "Replace a tracking number already entered" to change it.`;
    return null;
  };
  const ready = rows.filter((r) => !r.problem && plans[r.line]?.shipment && !blockOf(plans[r.line]) && !plans[r.line]?.result?.ok);

  /** Save each ready row once: the tracking number, the carrier and the link on its parcel. */
  const save = async () => {
    if (!canManage) return;
    setRunning('save');
    await pooled([...ready], 3, async (row) => {
      const s = plans[row.line].shipment;
      setPlan(row.line, { sending: true });
      try {
        // Read again just before writing: a tracking number entered since the check is never overwritten without Replace.
        const fresh: any = await shipmentsAPI.getById(s._id);
        const now = shipmentAwb(fresh?.data ?? fresh);
        if (now && now.trim().toLowerCase() === row.tracking.trim().toLowerCase()) {
          setPlan(row.line, { sending: false, result: { ok: true, text: `${numberOf(s)} already has this tracking number` } });
          return;
        }
        if (now && now !== plans[row.line].replaces && !replace) {
          setPlan(row.line, { sending: false, result: { ok: false, text: `Not saved: ${numberOf(s)} got tracking number ${now} since the check. Tick Replace and check again to change it.` } });
          return;
        }
        await shipmentsAPI.update(s._id, {
          awb: row.tracking,
          ...(row.carrier ? { courierName: row.carrier } : {}),
          ...(row.link ? { trackingUrl: row.link } : {}),
        });
        setPlan(row.line, { sending: false, result: { ok: true, text: `Saved on ${numberOf(s)}` } });
      } catch (e) {
        setPlan(row.line, { sending: false, result: { ok: false, text: errorText(e, 'Not saved') } });
      }
    });
    setRunning(null);
    void loadOpen();
  };

  const template = () => downloadCsv<Record<string, string>>('tracking-for-parcels-entered-by-hand', TEMPLATE.map((c) => ({ key: c, label: c })), [
    { 'Order or Shipment Number': 'HM10234', Carrier: 'DTDC', 'Tracking Number': 'D1234567890', 'Tracking Link': 'https://www.dtdc.in/tracking' },
  ]);
  const report = () => downloadCsv(`tracking-upload-${todayIso()}`, [
    { key: 'line', label: 'Line', format: (r: FileRow) => r.line },
    { key: 'ref', label: 'Order or Shipment Number', format: (r: FileRow) => r.ref },
    { key: 'shipment', label: 'Shipment', format: (r: FileRow) => (plans[r.line]?.shipment ? numberOf(plans[r.line].shipment) : '') },
    { key: 'tracking', label: 'Tracking Number', format: (r: FileRow) => r.tracking },
    { key: 'result', label: 'Result', format: (r: FileRow) => r.problem ?? plans[r.line]?.result?.text ?? blockOf(plans[r.line]) ?? (plans[r.line]?.shipment ? 'ready, not saved' : 'not checked') },
  ], rows);
  const checkedAny = Object.keys(plans).length > 0;
  const saved = Object.values(plans).filter((p) => p.result?.ok).length;

  return (
    <Page>
      <PageHeader
        icon={PackageCheck}
        title="Parcels entered by hand"
        description="Parcels you send with your own carrier: bring them up to date in bulk. Mark them delivered or back with you, and upload their tracking numbers from a file."
        actions={<Link to="/shipments" className="text-sm text-blue-700 hover:underline">All shipments</Link>}
      />

      <SectionCard
        title="1. Still on their way"
        description={open
          ? `${open.length} parcel${open.length === 1 ? '' : 's'} entered by hand not delivered or back yet; ${stale} with no update for ${STALE_HOURS} hours; ${noAwb} with no tracking number.${openCapped ? ` Only the first ${READ_CAP} are read.` : ''}`
          : 'Reading the parcels...'}
        action={<Btn variant="outline" onClick={() => void loadOpen()} disabled={open === null}><RefreshCw /> Read again</Btn>}
        flush
      >
        <div className="flex flex-wrap items-end gap-3 border-b border-line px-4 py-3 text-sm">
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={staleOnly} onChange={(e) => setStaleOnly(e.target.checked)} />
            Only those with no update for {STALE_HOURS} hours
          </label>
          {canManage && (
            <>
              <Field label="Mark the ticked ones">
                <SelectInput value={markTo} onChange={(e) => setMarkTo(e.target.value as MarkTo)} aria-label="Mark as">
                  {MARKS.map((m) => <option key={m.to} value={m.to}>{m.label}</option>)}
                </SelectInput>
              </Field>
              <Field label="On">
                <TextInput type="date" value={markDate} max={todayIso()} onChange={(e) => setMarkDate(e.target.value)} aria-label="The day it happened" />
              </Field>
              <Field label="Note (optional)">
                <TextInput value={markNote} onChange={(e) => setMarkNote(e.target.value)} placeholder="e.g. carrier confirmed by phone" aria-label="Note" />
              </Field>
              <Btn disabled={!picked.length || !markDate || marking} onClick={mark}>
                {marking ? <Loader2 className="animate-spin" /> : markTo === 'delivered' ? <Check /> : <Undo2 />} Mark {picked.length || ''} {picked.length === 1 ? 'parcel' : 'parcels'}
              </Btn>
            </>
          )}
        </div>
        {canManage && (
          <p className="border-b border-line px-4 py-2 text-xs text-ink-mute">
            Each parcel moves as it does on the board: its order follows and the customer is told. The move is recorded now;
            the day you pick is kept in the parcel's history note.
          </p>
        )}
        {openError && <p className="px-4 py-3 text-sm text-red-600">{openError}</p>}
        {markResults.length > 0 && (
          <p className={`px-4 py-2 text-sm ${marksFailed.length ? 'text-red-700' : 'text-emerald-700'}`}>
            {markResults.length - marksFailed.length} moved{marksFailed.length ? `; ${marksFailed.length} not moved: ${marksFailed.map(([, r]) => r.text).slice(0, 3).join('; ')}` : ''}.
          </p>
        )}
        <TableShell>
          <table className="w-full min-w-[52rem] text-sm">
            <THead>
              <Th className="w-8">
                {canManage && (
                  <input type="checkbox" aria-label="Tick every parcel shown" checked={allPicked}
                    onChange={(e) => setPicked(e.target.checked ? shown.map((s) => s._id) : [])} />
                )}
              </Th>
              <Th>Shipment</Th>
              <Th>Order</Th>
              <Th>Carrier</Th>
              <Th>Tracking number</Th>
              <Th>Status</Th>
              <Th>Last update</Th>
            </THead>
            <TBody>
              {open !== null && shown.length === 0 && (
                <EmptyRow colSpan={7}>{staleOnly ? `No parcel entered by hand has gone ${STALE_HOURS} hours without an update.` : 'No parcel entered by hand is on its way.'}</EmptyRow>
              )}
              {shown.map((s) => {
                const awb = shipmentAwb(s);
                const h = hoursSince(lastWordOf(s));
                const r = marks[s._id];
                return (
                  <Tr key={s._id}>
                    <Td>
                      {canManage && (
                        <input type="checkbox" aria-label={`Tick ${numberOf(s)}`} checked={picked.includes(s._id)}
                          onChange={(e) => setPicked((p) => (e.target.checked ? [...p, s._id] : p.filter((x) => x !== s._id)))} />
                      )}
                    </Td>
                    <Td className="font-medium">{numberOf(s)}{r && !r.ok && <span className="block text-xs font-normal text-red-600">{r.text}</span>}</Td>
                    <Td>
                      {ordersOf(s).map((o) => (
                        <Link key={String(o._id ?? o.id)} to={`/orders/${o._id ?? o.id}`} className="block text-blue-700 hover:underline">{o.orderId ?? o.order_id}</Link>
                      ))}
                    </Td>
                    <Td>{shipmentCourier(s) || <span className="text-ink-mute">Not named</span>}</Td>
                    <Td>{awb ? <span className="font-mono">{awb}</span> : <Chip tone="amber">No tracking number</Chip>}</Td>
                    <Td>{getStatusLabel('shipment', s.status)}</Td>
                    <Td muted>{lastWordOf(s) ? formatDate(lastWordOf(s), 'dd MMM yyyy, HH:mm', '') : ''}{h !== null && h >= STALE_HOURS ? ` (${Math.floor(h / 24)} days)` : ''}</Td>
                  </Tr>
                );
              })}
            </TBody>
          </table>
        </TableShell>
      </SectionCard>

      <SectionCard
        title="2. Tracking numbers from a file"
        description="A CSV with the order or shipment number, the carrier, the tracking number and the tracking link. Check first: nothing is saved until you press Save. The customer is not told the new tracking number: send it to them yourself if they need it."
        action={<Btn variant="outline" onClick={template}><Download /> Template</Btn>}
      >
        <Field label="CSV file">
          <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0] ?? null)}
            className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-surface-2 file:px-3 file:py-1.5 file:text-sm file:font-medium" />
        </Field>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={replace} disabled={running !== null} onChange={(e) => setReplace(e.target.checked)} />
          <span>
            <span className="font-medium">Replace a tracking number already entered</span>
            <span className="block text-xs text-ink-mute">Off: a parcel that already holds another tracking number is left as it is and the row says which.</span>
          </span>
        </label>
        {headerIssue && (
          <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
            <p className="font-medium">This file's columns could not be read, so no row was checked.</p>
            <p className="mt-1">Columns found: {headerIssue.headers.length ? headerIssue.headers.join(', ') : 'none'}.</p>
            <p className="mt-1">Missing: {headerIssue.missing.join('; and ')}.</p>
          </div>
        )}
        {filename && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <Chip tone="blue">{filename}</Chip>
            <Chip>{rows.length} rows</Chip>
            {rows.some((r) => r.problem) && <Chip tone="red">{rows.filter((r) => r.problem).length} rows to fix in the file</Chip>}
            {saved > 0 && <Chip tone="green">{saved} saved</Chip>}
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Btn variant="outline" disabled={!rows.length || running !== null} onClick={check}>
            {running === 'check' ? <Loader2 className="animate-spin" /> : <FileUp />} Check
          </Btn>
          <Btn disabled={!canManage || !ready.length || running !== null} onClick={save}>
            {running === 'save' ? <Loader2 className="animate-spin" /> : <Save />} Save {ready.length || ''} {ready.length === 1 ? 'row' : 'rows'}
          </Btn>
          {checkedAny && <Btn variant="ghost" onClick={report}><Download /> Results</Btn>}
        </div>
        {rows.length > 0 && (
          <div className="mt-3">
            <TableShell>
              <table className="w-full min-w-[48rem] text-sm">
                <THead>
                  <Th>Line</Th>
                  <Th>Number in the file</Th>
                  <Th>Parcel</Th>
                  <Th>Carrier</Th>
                  <Th>Tracking number</Th>
                  <Th>What happens</Th>
                </THead>
                <TBody>
                  {rows.map((r) => {
                    const p = plans[r.line];
                    const why = r.problem ?? blockOf(p);
                    return (
                      <Tr key={r.line}>
                        <Td muted>{r.line}</Td>
                        <Td>{r.ref}</Td>
                        <Td>{p?.shipment ? numberOf(p.shipment) : ''}</Td>
                        <Td>{r.carrier}</Td>
                        <Td className="font-mono">{r.tracking}</Td>
                        <Td>
                          {p?.checking || p?.sending ? <Loader2 className="h-4 w-4 animate-spin" />
                            : p?.result ? <span className={p.result.ok ? 'text-emerald-700' : 'text-red-600'}>{p.result.text}</span>
                              : why ? <span className={r.problem ? 'text-red-600' : 'text-amber-700'}>{why}</span>
                                : p?.shipment ? <span>{p.replaces ? `Replaces ${p.replaces}` : 'Ready'}</span>
                                  : <span className="text-ink-mute">Not checked</span>}
                        </Td>
                      </Tr>
                    );
                  })}
                </TBody>
              </table>
            </TableShell>
          </div>
        )}
      </SectionCard>
    </Page>
  );
};

export default ManualParcels;
