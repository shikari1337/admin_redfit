/**
 * CHANNELS ▸ DAILY FILE — the one screen a staff member opens every morning.
 *
 * Tata 1mg and Healthmug have no API, so the working day starts and ends with
 * two files: upload the orders that came in, download the stock that goes out.
 * Everything else about a marketplace lives on other pages; this one does those
 * two things and shows what happened.
 *
 * Desktop-first (it is a desk job, not a floor job), light, plain words. The
 * upload is a three-step walk — choose the file, check what will happen, create
 * the orders — and the middle step is the one that matters: it names every
 * order that will be created, every order already in the system, and every SKU
 * the file mentions that the catalogue does not have. Nothing is written until
 * the person has seen that.
 */
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { blobErrorMessage, channelsAPI, exportsAPI } from '../services/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { Page, PageHeader } from '@/components/erp';
import { useAuth } from '../contexts/AuthContext';
import { Link, useLocation } from 'react-router-dom';
import { useChannelAccount } from '../hooks/useChannelAccount';
import { channelKind, channelLink } from '../lib/channelDesk';
import { ChannelHistory, RecentUploads } from './ChannelImport';
import SheetChanges from '../components/channels/SheetChanges';
import FileSettings from '../components/channels/FileSettings';
import { margLayout } from '../lib/tataFiles';
import { billDay, isMarg, margMapping, margSummary } from '../lib/tataMarg';
import { parseCsv } from '../lib/csv';
import { TATA, orderMappingProblem, stockFileCounts } from '../lib/tata1mg';
import {
  HEALTHMUG, anyMismatch, channelWords, heldCount, heldOrders, heldSentence, historyCounts, marketReturns, orderTerms, processCounts, changeCounts, changeTotal, otherChanges, sheetChanges,
  sheetLine, sheetMoney, stockGate, stockListSummary,
} from '../lib/marketFiles';
import { fmtMinor, fmtRupees, fmtRupeesOrDash } from '../lib/money';
import { saveBlob } from '../lib/saveBlob';
import { localeDateTime, todayIso } from '../utils/date';
import { channelFileRefusal } from '../lib/v2/areas/channels';
import {
  UploadCloud, Download, FileSpreadsheet, CheckCircle2, AlertTriangle, Loader2,
  RotateCcw, Info, PackageSearch, ClipboardList, Copy, CalendarDays, Undo2,
} from 'lucide-react';

interface FieldHelp {
  key: string; label: string; group: string; hint: string; required: boolean;
  does: string; format: string; example: string | number; default_header: string | null;
}

interface FileConfig {
  file_based: boolean;
  commission_tier: 'retail' | 'b2b' | 'manual' | 'none';
  maps: Record<string, Record<string, string>>;
  export: { format: 'xlsx' | 'csv'; sheet_name: string; file_name: string; include_zero: boolean; only_mapped: boolean; column_order: string[] };
  orders: {
    create_orders: boolean; payment_method: string; payment_status: string; order_status: string; deduct_stock: boolean; link_customer: boolean;
    // MKT-FILES-22DEC CONTRACT 1 (read through lib/marketFiles orderTerms; absent on an older server).
    price_source?: string; billed_outside?: boolean; process_from?: string | null; pack_pattern?: string | null;
  };
  placeholder: boolean;
  notes: string;
}

interface ChannelInfo {
  channel: { id: string; platform_code: string; display_name: string; is_active: boolean; inventory_buffer_pct: number };
  platform: { code: string; name: string; platform_type: string } | null;
  fileConfig: FileConfig;
  exportColumns: Array<{ key: string; header: string }>;
  savedMappings: Record<string, Record<string, string> | null>;
  fields: Record<string, FieldHelp[]>;
  registerAvailable: boolean;
  commissionTierColumn: boolean;
  queueAvailable: boolean;
  withheld: string[];
  /** MKT-RULES-30DEC C2, read through lib/marketFiles stockGate; absent on an older server. */
  stock_file?: unknown;
}

interface RowProblem { row: number; message: string; field?: string }

interface PlanOrder {
  order_ref: string; order_date: string | null; lines: number; units: number;
  buyer: string; phone: string | null; city: string; state: string;
  payment_method: string;
  money: { subtotal: number; discount: number; tax: number; shipping: number; total: number; stated_total: number | null; difference: number | null; tax_included: boolean };
  notes: string[];
  items: Array<{
    sku: string; name: string; quantity: number; unit_price: number; line_total: number;
    // MKT-FILES-22DEC CONTRACT 2 (a channel billed outside): the sheet's figures; null when the server did not send them.
    row?: number | null; mrp?: number | null; units?: number | null; pack_size?: number | null;
    discount?: number | null; tax_rate?: number | null; batch?: string | null;
  }>;
  channel_order_no?: string | null; bill_no?: string | null; bill_date?: string | null;
  mrp_total?: number | null; discount?: number | null; tax?: number | null; total?: number | null;
  file_total?: number | null; matches?: boolean | null;
}

/** Totals of a plan or a result; the sheet's figures of CONTRACT 2 only on a channel billed outside. */
interface PlanTotals {
  rows: number; orders: number; lines: number; units: number; value: number;
  mrp_total?: number | null; discount?: number | null; tax?: number | null; total?: number | null;
  file_total?: number | null; matches?: boolean | null;
  /** Orders held for the store to fix and their sheet lines (a channel billed outside). */
  held?: { orders: number; lines: number } | null;
}

interface Plan {
  registerAvailable: boolean;
  totals: PlanTotals;
  problems: RowProblem[]; problemCount: number;
  unmatchedSkus: string[]; unmatchedSkuCount: number;
  duplicates: Array<{ order_ref: string; order_number: string | null; lines: number; total: number }>;
  orders: PlanOrder[];
  /** CONTRACT 2 and 3, read through lib/marketFiles. */
  history?: unknown;
  changes?: unknown;
  returns?: unknown;
  /** Orders held for the store to fix (a line problem): never created, not in `problems`. */
  held?: unknown;
}

interface PreviewResponse {
  channel: { id: string; display_name?: string; platform_code: string };
  headers: string[];
  rowCount: number;
  mapping: Record<string, string>;
  mappingSource: string;
  missing: Array<{ key: string; label: string }>;
  fields: FieldHelp[];
  createOrders: boolean;
  fileConfig: FileConfig;
  plan: Plan | null;
}

interface CreateResult {
  created: Array<{ order_ref: string; order_id: string; order_number: string; total: number; lines: number; units: number; commission_tier: string | null; stock_deducted: boolean }>;
  duplicates: Array<{ order_ref: string; order_number: string | null }>;
  problems: RowProblem[];
  rejected: boolean; partial: boolean;
  totals: PlanTotals;
  commissionTierStamped: boolean;
  history?: unknown;
  returns?: unknown;
  held?: unknown;
  changes?: unknown;
}

const TataInventory = lazy(() => import('./TataInventory'));
const NONE = '__none__';
const TIER_WORDS: Record<string, string> = {
  retail: 'Retail rate', b2b: 'Wholesale rate', manual: 'Manual / Books rate', none: 'No commission',
};
/** A produced file's one line: the job's file name or its error (v2 `detail` is JSON, never printed raw). */
const jobNote = (j: any): string => {
  if (typeof j?.error === 'string' && j.error) return j.error;
  if (typeof j?.detail === 'string' && j.detail) return j.detail;
  return typeof j?.file_name === 'string' ? j.file_name : '';
};

export default function ChannelDaily() {
  return <DailyFiles key={useLocation().search} />;
}

function DailyFiles() {
  const { toast } = useToast();
  const { hasPerm } = useAuth();
  const canWrite = hasPerm('channels.manage');
  const readOrders = hasPerm('orders.read');
  const fileInput = useRef<HTMLInputElement>(null);

  const { channelId, setChannelId, connections, selected, pending, issue, retry } = useChannelAccount();
  const [info, setInfo] = useState<ChannelInfo | null>(null);
  const [loading, setLoading] = useState(true);

  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<'' | 'preview' | 'create' | 'export'>('');
  const [marg, setMarg] = useState<ReturnType<typeof margSummary> | null>(null);
  const [checked, setChecked] = useState(false);
  const [saved, setSaved] = useState(false);
  /** File settings changed with a sheet on screen: its plan was dropped and it must be checked again. */
  const [recheck, setRecheck] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [showMatch, setShowMatch] = useState(false);
  /** A person changed the column match by hand. Until then a channel billed outside sends no match, and the server
   *  reads its sheet in the channel's declared layout (review 1 B1: a sent match is used exactly as sent). */
  const [matchEdited, setMatchEdited] = useState(false);
  const [result, setResult] = useState<CreateResult | null>(null);
  const [resultMessage, setResultMessage] = useState('');
  /** MKT-FILES-22DEC CONTRACT 1: the first bill date to process, as typed (saved to the connection). */
  const [startDay, setStartDay] = useState('');
  const [savingDay, setSavingDay] = useState(false);

  const [historyVersion, refreshHistory] = useState(0);
  const [stockVersion, refreshStock] = useState(0);
  const storeSource = selected && channelKind(selected.platform_code, selected.config) === 'Store';

  const loadChannel = useCallback(async (id: string) => {
    if (!id) { setInfo(null); setLoading(false); return; }
    setLoading(true);
    try {
      const cfg: ChannelInfo = await channelsAPI.fileConfig(id);
      if (cfg?.channel?.id !== id) throw new Error('Could not verify the selected account.');
      setInfo(cfg);
    } catch (e: any) {
      toast({ title: 'Could not open that channel', description: e?.message ?? 'Please try again.', variant: 'destructive' });
      setInfo(null);
    } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { resetUpload(); loadChannel(channelId); }, [channelId, loadChannel]);

  /** Read the stock file's lock again, leaving the rest of the screen as it is. A failed read keeps what is shown. */
  const refreshGate = useCallback(async (id: string) => {
    try {
      const cfg: ChannelInfo = await channelsAPI.fileConfig(id);
      if (cfg?.channel?.id !== id) return;
      setInfo((prev) => (prev && prev.channel.id === id ? { ...prev, stock_file: cfg.stock_file } : prev));
    } catch { /* the server still refuses a locked file */ }
  }, []);
  const gate = stockGate(info?.stock_file);
  // Orders confirmed in another browser tab can open the lock: read it again when this one is shown again.
  useEffect(() => {
    if (!channelId) return;
    const onShow = () => { if (document.visibilityState === 'visible') refreshGate(channelId); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [channelId, refreshGate]);

  function resetUpload() {
    setMarg(null); setChecked(false); setSaved(false); setRecheck(false);
    setFile(null); setPreview(null); setMapping({}); setResult(null);
    setResultMessage(''); setShowMatch(false); setMatchEdited(false);
    if (fileInput.current) fileInput.current.value = '';
  }

  const tata = info?.channel.platform_code === TATA;
  const healthmug = info?.channel.platform_code === HEALTHMUG;
  const fileChannel = !storeSource && info?.channel.id === channelId &&
    info.channel.platform_code === selected?.platform_code && info.fileConfig?.file_based;
  const activeFile = fileChannel && selected?.is_active && info?.channel.is_active;
  // MKT-FILES-22DEC: the sheet of a channel that bills the buyer itself (1mg and HealthMug) goes through the order
  // plan at the channel's own figures, line for line, with its bill and returns; processing waits for the first bill
  // date to process.
  const terms = orderTerms(info?.fileConfig?.orders);
  const outside = !!fileChannel && terms.billedOutside;
  const words = channelWords(info?.channel.platform_code, info?.channel.display_name);
  const market = words.name;
  const needsStart = outside && !terms.processFrom;
  /** 1mg's own orders sheet (Marg layout): the server matches its columns, so nothing is matched here. */
  const margSheet = outside && tata && !!preview && isMarg(preview.headers ?? []);
  const createAllowed = outside ? !!info?.fileConfig?.orders.create_orders : !!preview?.createOrders;
  const orderProblem = tata && preview && !margSheet ? orderMappingProblem(mapping, preview.headers) : '';
  const orderFields = useMemo(() => preview?.fields ?? info?.fields?.orders ?? [], [preview, info]);
  /** The match the plan and Process send: none for a channel billed outside until a person changed it. */
  const sentMatch = outside && !matchEdited ? {} : mapping;

  // On the file configuration, not all of `info`: a lock read (refreshGate) keeps it, so a typed date stays.
  // A typed date not yet saved stays when the same channel's card is read again.
  const savedDay = useRef({ channel: '', day: '' });
  useEffect(() => {
    const was = savedDay.current;
    const now = { channel: info?.channel.id ?? '', day: orderTerms(info?.fileConfig?.orders).processFrom ?? '' };
    savedDay.current = now;
    setStartDay((typed) => (was.channel === now.channel && typed !== was.day ? typed : now.day));
  }, [info?.fileConfig]);

  /** CONTRACT 1: save the first bill date to process on the connection (the existing settings write). */
  async function saveStartDay() {
    if (!canWrite || !outside || savingDay || busy || !info || info.channel.id !== channelId) return;
    const day = startDay.trim();
    if (day && billDay(day) !== day) {
      toast({ title: 'Choose a real day', description: 'Pick the first bill date from the calendar.', variant: 'destructive' });
      return;
    }
    setSavingDay(true);
    try {
      await channelsAPI.updateConnection(channelId, { config: { process_from: day || null } });
      resetUpload();
      await loadChannel(channelId);
      toast({
        title: day ? 'Start date saved' : 'Start date cleared',
        description: day ? `Bills of ${market} dated ${day} or later are processed.` : 'Processing waits until a start date is set.',
      });
    } catch (e: any) {
      toast({ title: 'Could not save the start date', description: e?.response?.data?.message ?? e?.message ?? 'Please try again.', variant: 'destructive' });
    } finally { setSavingDay(false); }
  }

  /**
   * CONTRACT 2: the plan of a channel's sheet (1mg's Marg sheet and HealthMug's alike). The preview names the
   * columns in the channel's declared layout; the dry run, sent with no match, reads the sheet in that same layout.
   * The old Marg match (bill register) is never sent here.
   */
  async function planSheet(chosen: File) {
    setBusy('preview'); setResult(null); setResultMessage('');
    try {
      const p: PreviewResponse = await channelsAPI.importPreview(channelId, chosen, 'orders');
      if (p.channel.id !== channelId) throw new Error('The preview belongs to another channel.');
      // Shown in the match panel; the legacy answer adds camelCase twins, so only the declared field keys.
      const keys = new Set((p.fields ?? info?.fields.orders ?? []).map(f => f.key));
      setPreview({ ...p, plan: null });
      setMapping(Object.fromEntries(Object.entries(p.mapping ?? {}).filter(([k]) => keys.has(k))));
      setMatchEdited(false);
      if (p.missing?.length) {
        setShowMatch(true);
        toast({ title: 'A few columns still need matching', description: p.missing.map((m) => m.label).join(', ') });
        return;
      }
      setShowMatch(false);
      const res = await channelsAPI.importOrders(channelId, chosen, { mapping: {}, dryRun: true });
      if (!res?.totals || !Array.isArray(res.orders)) throw new Error('This channel needs the order import register.');
      setPreview((prev) => (prev ? { ...prev, plan: res as unknown as Plan } : prev));
    } catch (e: any) {
      toast({ title: 'We could not read that file', description: e?.response?.data?.message ?? e?.message ?? 'Please check it and try again.', variant: 'destructive' });
    } finally { setBusy(''); }
  }

  async function runPreview(chosen: File) {
    if (!activeFile || !canWrite || busy) return;
    if (outside) {
      if (!needsStart) await planSheet(chosen);
      return;
    }
    setBusy('preview'); setResult(null); setResultMessage('');
    try {
      const rows = tata && chosen.name.toLowerCase().endsWith('.csv')
        ? parseCsv(await chosen.text(), { strict: true }) : [];
      const summary = isMarg(rows[0] ?? []) ? margSummary(rows) : null;
      const p: PreviewResponse = await channelsAPI.importPreview(channelId, chosen, 'orders');
      if (p.channel.id !== channelId) throw new Error('The preview belongs to another channel.');
      if (tata && (summary || isMarg(p.headers))) {
        if (!summary || p.mappingSource !== 'tata_marg' || p.createOrders || p.rowCount !== summary.lines)
          throw new Error('Use the original Marg CSV and check that the server supports billed 1mg sales.');
        setMarg(summary);
        return;
      }
      setPreview(tata ? { ...p, plan: null } : p);
      // The legacy response adds camelCase twins. Send only the server's declared field keys.
      const keys = new Set((p.fields ?? info?.fields.orders ?? []).map(f => f.key));
      setMapping(Object.fromEntries(Object.entries(p.mapping ?? {}).filter(([k]) => keys.has(k))));
      setShowMatch(tata || (p.missing?.length ?? 0) > 0);
      if (p.missing?.length) {
        toast({
          title: 'A few columns still need matching',
          description: p.missing.map((m) => m.label).join(', '),
        });
      }
    } catch (e: any) {
      toast({ title: 'We could not read that file', description: e?.message ?? 'Please check it and try again.', variant: 'destructive' });
    } finally { setBusy(''); }
  }

  async function registerMarg() {
    if (!activeFile || !marg || !file || busy || saved || !canWrite || !tata || info?.channel.id !== channelId) return;
    setBusy(checked ? 'create' : 'preview');
    try {
      const res = await channelsAPI.importApply(channelId, file, {
        purpose: 'orders', mode: 'set', mapping: margMapping, dryRun: !checked, writeMode: 'atomic',
      });
      if (res?.purpose !== 'orders' || (res.dry_run ?? res.dryRun) !== !checked ||
        res.total !== marg.lines || res.applied !== marg.lines || res.skipped !== 0 ||
        res.problems?.length !== 0 || res.rolled_back || res.rolledBack ||
        (res.write_mode ?? res.writeMode) !== 'atomic' || (checked && !(res.import_id ?? res.importId)))
        throw new Error(res?.problems?.[0]?.message ?? 'Could not verify every bill line. Review the file and register.');
      if (checked) {
        setSaved(true);
      } else setChecked(true);
    } catch (e: any) {
      setChecked(false);
      toast({ title: 'Check the Marg register', description: e?.message ?? 'Review the import history.', variant: 'destructive' });
    } finally { setBusy(''); if (checked) { refreshHistory(n => n + 1); refreshGate(channelId); } }
  }

  async function reRunPlan() {
    if (!activeFile || !file || orderProblem || !canWrite || !preview || !createAllowed || needsStart) return;
    setBusy('preview'); setResult(null); setResultMessage('');
    try {
      const res = await channelsAPI.importOrders(channelId, file, { mapping: sentMatch, dryRun: true });
      if (!res?.totals || !Array.isArray(res.orders)) throw new Error('This channel needs the order import register.');
      setPreview((p) => (p ? { ...p, plan: res as unknown as Plan } : p));
      setShowMatch(false);
    } catch (e: any) {
      toast({ title: 'Could not check the file', description: e?.message ?? '', variant: 'destructive' });
    } finally { setBusy(''); }
  }

  async function createOrders() {
    if (!activeFile || !file || !preview?.plan || !canWrite || orderProblem || busy || preview.channel.id !== channelId || needsStart) return;
    setBusy('create');
    try {
      const res: CreateResult = await channelsAPI.importOrders(channelId, file, { mapping: sentMatch, dryRun: false });
      if (!Array.isArray(res?.created) || !Array.isArray(res.duplicates) || !Array.isArray(res.problems) ||
          res.created.some(order => !order?.order_id || !order.order_ref)) {
        throw new Error('Could not confirm the order result. Check order history before submitting again.');
      }
      setResult(res);
      // CONTRACT 3: on a real run each matched return line is a return on the desk.
      const raised = outside ? marketReturns(res.returns)?.linked.returns ?? 0 : 0;
      // What the sheet changed on orders already held; its returns include the sheet's own return lines.
      const changes = changeCounts(res.changes);
      const returns = changes?.returned || raised;
      const done = [
        res.created.length ? `${res.created.length} order${res.created.length === 1 ? '' : 's'} created` : '',
        changes?.cancelled ? `${changes.cancelled} order${plural(changes.cancelled)} cancelled` : '',
        returns ? `${returns} return${plural(returns)} raised on the returns desk` : '',
        changes?.delivered ? `${changes.delivered} order${plural(changes.delivered)} marked delivered` : '',
        changes?.problems ? `${changes.problems} line${plural(changes.problems)} in the list below need your attention` : '',
      ].filter(Boolean).join(', ');
      // BO 22 Dec: an order with a line problem is held, never created; the rest of the sheet is.
      const held = outside ? heldCount(res).orders : 0;
      setResultMessage([done ? `${done}.` : 'Nothing new to create.', heldSentence(held)].filter(Boolean).join(' '));
      toast({
        title: 'Done',
        description: `${res.created.length} order(s) created, ${res.duplicates.length} already here${returns ? `, ${returns} return(s) raised` : ''}${changes?.cancelled ? `, ${changes.cancelled} cancelled` : ''}${changes?.delivered ? `, ${changes.delivered} marked delivered` : ''}${held ? `, ${held} held for you to fix` : ''}.`,
      });
    } catch (e: any) {
      // A refusal is a real answer, not a crash: the server sends back the rows
      // to fix along with a 422 (v2: in `details.result`), and this screen must show them.
      const payload = e?.response?.data;
      const refused = channelFileRefusal(payload) as CreateResult | null;
      if (refused && Array.isArray(refused.created)) {
        setResult({ ...refused, problems: refused.problems ?? [], duplicates: refused.duplicates ?? [] });
        setResultMessage(payload?.message ?? '');
      }
      toast({
        title: refused?.rejected ? 'Nothing was created' : 'Import stopped',
        description: payload?.message ?? e?.message ?? 'Please try again.',
        variant: 'destructive',
      });
    } finally { setBusy(''); refreshHistory(n => n + 1); refreshGate(channelId); }
  }

  async function downloadStockFile() {
    setBusy('export');
    try {
      const out: any = await channelsAPI.requestInventoryFile(channelId, {});
      if (out.queued) {
        toast({ title: 'Building your file', description: 'It will appear in the list below in a moment.' });
        setTimeout(() => refreshStock(n => n + 1), 2500);
      } else {
        saveBlob(out.blob, out.fileName);
        toast({ title: 'Downloaded', description: out.fileName });
      }
    } catch (e: any) {
      toast({ title: 'Could not produce the stock file', description: e?.message ?? '', variant: 'destructive' });
      refreshGate(channelId);
    } finally { setBusy(''); }
  }

  async function downloadGaps() {
    try {
      const { blob, fileName } = await channelsAPI.stockFileGaps(channelId);
      saveBlob(blob, fileName);
    } catch (e: any) {
      toast({ title: 'Could not download the list', description: await blobErrorMessage(e, 'Please try again.'), variant: 'destructive' });
    }
  }

  /** After a settings save: read the channel's card again without blanking the page or the upload in hand. */
  const refreshInfo = useCallback(async (id: string) => {
    try {
      const cfg: ChannelInfo = await channelsAPI.fileConfig(id);
      if (cfg?.channel?.id === id) setInfo((prev) => (prev && prev.channel.id === id ? cfg : prev));
    } catch { /* the next visit reads it */ }
  }, []);

  /** Check the sheet on screen again, keeping a column match a person made. */
  function checkAgain() {
    if (!file || !preview) return;
    if (matchEdited) void reRunPlan();
    else void runPreview(file);
  }

  /** The server reads a sheet with the settings of the moment: nothing may be applied from a plan made before them. */
  function settingsSaved() {
    void refreshInfo(channelId);
    if (marg) { if (!saved) setChecked(false); return; }
    // A sheet refused at its first check has a file and no preview: check it again with the new settings.
    if (!preview) { if (file) void runPreview(file); return; }
    setPreview((p) => (p ? { ...p, plan: null } : p));
    setResult(null); setResultMessage(''); setRecheck(true);
    checkAgain();
  }

  async function downloadSample() {
    setBusy('export');
    try {
      const { blob, fileName } = await channelsAPI.inventoryTemplate(channelId);
      saveBlob(blob, fileName);
    } catch (e: any) {
      toast({ title: 'Could not make the sample file', description: e?.message ?? '', variant: 'destructive' });
    } finally { setBusy(''); }
  }

  async function downloadJob(id: string, jobFile?: string) {
    try {
      const { blob, fileName } = await exportsAPI.download(id, jobFile || undefined);
      saveBlob(blob, fileName);
    } catch (e: any) {
      toast({ title: 'That file is not ready', description: e?.message ?? '', variant: 'destructive' });
    }
  }

  const plan = preview?.plan ?? null;
  const cfg = info?.fileConfig;
  const blockingProblems = useMemo(() => {
    if (!plan) return [];
    const dupRefs = new Set(plan.duplicates.map((d) => d.order_ref));
    return plan.problems.filter((p) => !/already in your system/.test(p.message) || !dupRefs.size);
  }, [plan]);

  return (
    <Page>
      <PageHeader
        title="Daily files"
        description="Review incoming orders and prepare inventory files for your marketplace."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {fileChannel && <FileSettings key={channelId} channelId={channelId} canWrite={canWrite} working={busy !== ''} onSaved={settingsSaved} />}
            {canWrite && channelId && !storeSource && <Button variant="outline" asChild><Link to={channelLink('/channels/mapping',channelId)}>Map SKUs</Link></Button>}
            <Button variant="outline" asChild><Link to="/channels">All channels</Link></Button>
          </div>
        }
      />

      {issue && <p role="alert" className="mb-3 text-sm text-destructive">{issue} <Button size="sm" variant="outline" onClick={retry}>Retry</Button></p>}
      {!canWrite && <p className="mb-3 text-sm text-muted-foreground">You can view history and prepare stock files. Importing orders requires channel management access.</p>}
      {/* ── Which channel ─────────────────────────────────────────────── */}
      <Card className="mb-4">
        <CardContent className="p-4 flex flex-wrap items-end gap-4">
          <div className="w-full sm:w-auto sm:min-w-[280px]">
            <Label className="text-xs text-gray-500">Channel</Label>
            <Select disabled={!!busy || loading || pending} value={channelId} onValueChange={setChannelId}>
              <SelectTrigger><SelectValue placeholder="Choose a channel" /></SelectTrigger>
              <SelectContent>
                {connections.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.display_name || c.platform_code}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {info && fileChannel && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2 py-1 rounded bg-gray-100 text-gray-700">
                Commission: {TIER_WORDS[cfg?.commission_tier ?? 'retail']}
              </span>
              <span className="px-2 py-1 rounded bg-gray-100 text-gray-700">
                Stock file: {tata ? 'Made by us in 1mg\'s layout' : cfg?.export.format.toUpperCase()}
              </span>
              <span className="px-2 py-1 rounded bg-gray-100 text-gray-700">
                Safety buffer: {info.channel.inventory_buffer_pct}%
              </span>
              {cfg?.placeholder && (
                <span className="px-2 py-1 rounded bg-amber-100 text-amber-800">
                  {tata ? 'Check the order columns before the first file.' : 'Check the suggested columns against your first file.'}
                </span>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {(pending || loading && !!channelId) && <Card><CardContent className="p-8 text-center text-gray-500"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></CardContent></Card>}

      {!loading && !pending && !issue && !connections.length && (
        <Card><CardContent className="p-8 text-center">
          <PackageSearch className="h-8 w-8 mx-auto text-gray-400 mb-2" />
          <p className="text-sm text-gray-600">No channels are connected yet.</p>
          <Button className="mt-3" asChild><Link to="/channels">Connect a channel</Link></Button>
        </CardContent></Card>
      )}

      {!pending && !issue && connections.length > 0 && !channelId && <p className="text-sm text-muted-foreground">Choose an account to see its orders, inventory and import history.</p>}
      {!loading && channelId && !info && <Button variant="outline" onClick={() => loadChannel(channelId)}>Retry loading account</Button>}
      {!loading && info && !fileChannel && (
        <Card className="mb-4 border-amber-200 bg-amber-50">
          <CardContent className="p-4 text-sm text-amber-900 flex gap-2">
            <Info className="h-4 w-4 mt-0.5 shrink-0" />
            <div>
              <strong>{info.channel.display_name}</strong> uses a different order workflow. Check its settings in <Link className="underline" to="/channels">Sales channels</Link>.
            </div>
          </CardContent>
        </Card>
      )}

      {!loading && info?.withheld?.length ? (
        <Card className="mb-4 border-amber-200 bg-amber-50">
          <CardContent className="p-4 text-sm text-amber-900">
            <div className="flex gap-2 font-medium"><AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /> Not available on this store yet</div>
            <ul className="mt-2 ml-6 list-disc space-y-1">
              {info.withheld.map((w) => <li key={w}>{w}</li>)}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {!loading && info && fileChannel && !activeFile && <p>Activate this connection before importing orders or downloading stock.</p>}
      {!loading && info && activeFile && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          {/* ── Orders in ───────────────────────────────────────────────── */}
          <div className="min-w-0 xl:col-span-2 space-y-4">
            <Card>
              <CardContent className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                  <div className="min-w-[180px] flex-1">
                    <h2 className="text-base font-semibold flex items-center gap-2">
                      <UploadCloud className="h-4 w-4 text-gray-500" /> Today's orders
                    </h2>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {outside
                        ? `Upload ${market}'s orders sheet${tata ? ' (All Orders, Export Sales, Marg)' : ''} exactly as you got it. Each order is made line for line as the sheet, at ${market}'s MRP, price and discount, with its order number and bill on it. The sheet's returns are matched to your orders. Check the plan, then process.`
                        : tata ? 'For billed sales and returns, choose All Orders, then Export Sales, then Marg in 1mg. Use a separate unbilled order file to create new Growcord Books orders.'
                        : 'Upload the marketplace order file and check the preview before creating orders.'}
                    </p>
                  </div>
                  {tata && !file && <Button size="sm" variant="outline" onClick={() => saveBlob(margLayout(), '1mg-Marg-layout.csv')}>
                    Download Marg headings
                  </Button>}
                  {(file || preview) && (
                    <Button variant="ghost" size="sm" disabled={!!busy} onClick={resetUpload}>
                      <RotateCcw className="h-3.5 w-3.5 mr-1" /> Start again
                    </Button>
                  )}
                </div>

                {outside && (
                  <div className="mb-3 rounded-lg border p-3 text-xs">
                    <div className="flex flex-wrap items-end gap-2">
                      <label className="min-w-[200px] flex-1">
                        <span className="flex items-center gap-1.5 text-sm font-medium text-gray-800">
                          <CalendarDays className="h-4 w-4 text-gray-500" /> First bill date to process
                        </span>
                        <Input type="date" className="mt-1 h-9" value={startDay} aria-label="First bill date to process"
                          disabled={!canWrite || savingDay || busy !== ''} onChange={(e) => setStartDay(e.target.value)} />
                      </label>
                      {canWrite && (
                        <Button size="sm" variant="outline" onClick={saveStartDay}
                          disabled={savingDay || busy !== '' || startDay === (terms.processFrom ?? '')}>
                          {savingDay ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : null} Save
                        </Button>
                      )}
                    </div>
                    <p className="mt-1.5 text-gray-500">
                      Bills dated before this day are counted, never made into orders. Set it to the day your team stops
                      entering {market} bills in the ERP by hand.
                    </p>
                    {needsStart && (
                      <p role="alert" className="mt-1.5 text-amber-800">
                        Set the first bill date to process before uploading the orders sheet.
                      </p>
                    )}
                  </div>
                )}
                {marg && <div className="space-y-3 text-sm">
                  <strong className="break-all">Marg sales register · {file?.name}</strong>
                  <p>Already billed by 1mg. Saving records the bill references only. It creates no orders, invoices, stock movements or ledger entries.</p>
                  <div className="overflow-x-auto"><table className="w-full min-w-[330px] text-right">
                    <thead><tr><th className="text-left">Voucher</th><th>Orders</th><th>Lines</th><th>Units</th><th>Amount</th></tr></thead>
                    <tbody>{([['Sales', marg.sales], ['Returns', marg.returns]] as const).map(([label, t]) =>
                      <tr key={label}><th className="text-left">{label}</th><td>{t.orders}</td><td>{t.lines}</td>
                        <td>{t.units}</td><td>{fmtMinor(t.minor)}</td></tr>)}</tbody>
                  </table></div>
                  <p className="text-right font-semibold">Net sales {fmtMinor(marg.net)}</p>
                  {saved ? <p role="status">Bill references saved to this channel.</p> :
                    <Button disabled={!canWrite || !!busy} onClick={registerMarg}>
                      {busy ? 'Working…' : checked ? 'Save to channel register' : 'Check item codes and bills'}
                    </Button>}
                </div>}
                {!preview && !marg && (
                  <label className="block border-2 border-dashed rounded-lg p-8 text-center cursor-pointer hover:bg-gray-50">
                    <input
                      ref={fileInput} type="file" className="hidden"
                      accept={tata ? ".xlsx,.csv" : ".xlsx,.xls,.csv"}
                      disabled={!canWrite || busy !== '' || needsStart}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) { setFile(f); runPreview(f); }
                      }}
                    />
                    <FileSpreadsheet className="h-8 w-8 mx-auto text-gray-400 mb-2" />
                    <div className="text-sm font-medium">{outside ? `Choose ${market}'s orders sheet` : 'Choose the order file'}</div>
                    <div className="text-xs text-gray-500 mt-1">
                      {needsStart ? 'Set the first bill date to process first.' : '.xlsx or .csv, exactly as the marketplace gave it to you'}
                    </div>
                    {busy === 'preview' && <Loader2 className="h-4 w-4 animate-spin mx-auto mt-3" />}
                  </label>
                )}

                {preview && (
                  <>
                    {margSheet ? (
                      <div className="text-xs text-gray-600 mb-3 tabular-nums">
                        <strong>{file?.name}</strong>, {preview.rowCount.toLocaleString('en-IN')} rows, read in 1mg's own columns.
                      </div>
                    ) : (
                    <div className="text-xs text-gray-600 mb-3 tabular-nums">
                      <strong>{file?.name}</strong>, {preview.rowCount.toLocaleString('en-IN')} rows,
                      columns matched from {preview.mappingSource === 'saved' ? 'your saved match'
                        : preview.mappingSource === 'channel' ? "the channel's layout"
                        : preview.mappingSource === 'mixed' ? 'your saved match and the column names'
                        : 'the column names'}
                      {', '}
                      <button disabled={!!busy} className="underline" onClick={() => setShowMatch((v) => !v)}>
                        {showMatch ? 'hide' : 'change'} the column match
                      </button>
                    </div>
                    )}

                    {!createAllowed && <p role="alert">Order creation is disabled on this connection.</p>}
                    {orderProblem && <p className="text-amber-800 text-sm mb-2">{orderProblem}</p>}
                    {showMatch && (
                      <div className="border rounded-lg divide-y mb-4 max-h-[420px] overflow-y-auto">
                        {orderFields.map((f) => (
                          <div key={f.key} className="p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2 items-center">
                            <div>
                              <div className="text-sm font-medium">
                                {f.label}{f.required && <span className="text-red-600"> *</span>}
                              </div>
                              <div className="text-[11px] text-gray-500">{f.does}</div>
                            </div>
                            <Select
                              disabled={!!busy}
                              value={mapping[f.key] ?? NONE}
                              onValueChange={(v) => {
                                setPreview(p => p && ({ ...p, plan: null }));
                                setMatchEdited(true);
                                setMapping((m) => {
                                const next = { ...m };
                                if (v === NONE) delete next[f.key]; else next[f.key] = v;
                                return next;
                                });
                              }}
                            >
                              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Not in this file" /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value={NONE}>Not in this file</SelectItem>
                                {preview.headers.map((h) => <SelectItem key={h} value={h}>{h}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          </div>
                        ))}
                        <div className="p-3 bg-gray-50 flex justify-end">
                          <Button size="sm" onClick={reRunPlan} disabled={!!busy || !!orderProblem || !canWrite || !createAllowed || needsStart}>
                            {busy === 'preview' ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : null}
                            Check the file again
                          </Button>
                        </div>
                      </div>
                    )}

                    {recheck && !plan && !showMatch && (
                      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                        <p role="status">File settings changed. The sheet must be checked again.</p>
                        <Button size="sm" variant="outline" onClick={checkAgain} disabled={!!busy || !canWrite}>
                          {busy === 'preview' ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : null}
                          Check the file again
                        </Button>
                      </div>
                    )}

                    {plan && (
                      <>
                        {outside ? (
                          <SheetTotals totals={plan.totals} duplicates={plan.duplicates.length} held={heldCount(plan).orders} />
                        ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
                          <Stat label="Orders to create" value={String(plan.totals.orders)} tone="good" />
                          <Stat label="Already here" value={String(plan.duplicates.length)} />
                          <Stat label="Units" value={String(plan.totals.units)} />
                          <Stat label="Value" value={fmtRupees(plan.totals.value)} />
                        </div>
                        )}

                        {plan.unmatchedSkuCount > 0 && (
                          <Notice tone="bad" icon={<AlertTriangle className="h-4 w-4" />}
                            title={`${plan.unmatchedSkuCount} product code${plan.unmatchedSkuCount === 1 ? '' : 's'} in this file are not in your catalogue`}>
                            <div className="font-mono text-[11px] break-all">{plan.unmatchedSkus.join(', ')}</div>
                            <p className="mt-1">
                              {outside
                                ? 'Orders with these codes are held; the rest are created. Add the codes to your catalogue or SKU mapping, then upload the sheet again.'
                                : 'Add them, or correct the codes in the file. Nothing is created until every line matches.'}
                            </p>
                          </Notice>
                        )}

                        {blockingProblems.length > 0 && (
                          <Notice tone="bad" icon={<AlertTriangle className="h-4 w-4" />}
                            title={`${plan.problemCount} row${plan.problemCount === 1 ? '' : 's'} need attention`}>
                            <ul className="space-y-0.5 max-h-40 overflow-y-auto">
                              {plan.problems.slice(0, 25).map((p, i) => <li key={i}>{p.message}</li>)}
                            </ul>
                          </Notice>
                        )}

                        {plan.duplicates.length > 0 && (
                          <Notice tone="info" icon={<Copy className="h-4 w-4" />}
                            title={`${plan.duplicates.length} order${plan.duplicates.length === 1 ? '' : 's'} in this file are already in your system`}>
                            <div className="text-[11px]">
                              {plan.duplicates.slice(0, 20).map((d) => `${d.order_ref}${d.order_number ? ` (order ${d.order_number})` : ''}`).join(', ')}
                            </div>
                            <p className="mt-1">
                              {sheetChanges(plan.changes)?.items.length ? 'They are not created again; what changes on them is listed below.' : 'They will be left exactly as they are.'}
                              {' '}Re-uploading yesterday's file is safe.
                            </p>
                          </Notice>
                        )}

                        {outside && <SheetOrders orders={plan.orders} total={plan.totals.orders} words={words} />}
                        {outside && <HeldOrdersView value={plan.held} total={heldCount(plan).orders} words={words} />}
                        {outside && <HistoryNote value={plan.history} />}
                        {outside && <MarketReturnsView value={plan.returns} words={words} />}

                        {!outside && plan.orders.length > 0 && (
                          <div className="border rounded-lg overflow-x-auto mb-3">
                            <table className="w-full text-xs">
                              <thead className="bg-gray-50 text-gray-600">
                                <tr>
                                  <th className="text-left p-2">Marketplace order</th>
                                  <th className="text-left p-2">Date</th>
                                  <th className="text-left p-2">Buyer</th>
                                  <th className="text-right p-2">Lines</th>
                                  <th className="text-right p-2">Units</th>
                                  <th className="text-right p-2">Total</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y">
                                {plan.orders.slice(0, 50).map((o) => (
                                  <tr key={o.order_ref}>
                                    <td className="p-2 font-mono">{o.order_ref}</td>
                                    <td className="p-2">{o.order_date ?? '—'}</td>
                                    <td className="p-2">{o.buyer}{o.city ? `, ${o.city}` : ''}</td>
                                    <td className="p-2 text-right">{o.lines}</td>
                                    <td className="p-2 text-right">{o.units}</td>
                                    <td className="p-2 text-right tabular-nums">{fmtRupees(o.money.total)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            {plan.orders.length > 50 && (
                              <div className="p-2 text-[11px] text-gray-500 bg-gray-50">
                                Showing the first 50 of {plan.totals.orders}.
                              </div>
                            )}
                          </div>
                        )}

                        {!outside && plan.orders.some((o) => o.money.difference) && (
                          <Notice tone="warn" icon={<Info className="h-4 w-4" />} title="Some orders do not add up to their own total">
                            <ul className="space-y-0.5">
                              {plan.orders.filter((o) => o.money.difference).slice(0, 10).map((o) => (
                                <li key={o.order_ref}>{o.order_ref}: {o.notes.join(' ')}</li>
                              ))}
                            </ul>
                            <p className="mt-1">{tata ? 'Check the totals and column matches before importing.' : 'We record the amount the buyer paid on the marketplace.'}</p>
                          </Notice>
                        )}

                        {!result?.changes && <SheetChanges value={plan.changes} orderNo={words.orderNo} />}

                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {outside ? (() => {
                            // A sheet of returns only is still processed (matched ones go to the returns desk). An order
                            // that does not add up to the file is never processed (CONTRACT 2: the server refuses it too).
                            const todo = processCounts(plan);
                            const mismatch = anyMismatch(plan);
                            const changed = otherChanges(plan.changes, todo.returns);
                            return <>
                              {mismatch && <span className="text-xs text-red-700">Fix the orders that do not match the file first.</span>}
                              <Button
                                onClick={createOrders}
                                disabled={!canWrite || busy !== '' || !(todo.orders + todo.returns + changeTotal(plan.changes)) || blockingProblems.length > 0 || !info.registerAvailable || needsStart || mismatch}
                              >
                                {busy === 'create' ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
                                Process: {todo.orders} order{todo.orders === 1 ? '' : 's'}
                                {todo.returns ? `, ${todo.returns} return line${todo.returns === 1 ? '' : 's'}` : ''}
                                {changed ? `, ${changed} order change${plural(changed)}` : ''}
                              </Button>
                            </>;
                          })() : (
                          <Button
                            onClick={createOrders}
                            disabled={!canWrite || busy !== '' || !(plan.totals.orders + changeTotal(plan.changes)) || blockingProblems.length > 0 || !info.registerAvailable}
                          >
                            {busy === 'create' ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
                            {!plan.totals.orders && changeTotal(plan.changes) ? `Apply ${changeTotal(plan.changes)} order change${plural(changeTotal(plan.changes))}` : <>
                              Create {plan.totals.orders} order{plan.totals.orders === 1 ? '' : 's'}
                              {changeTotal(plan.changes) ? ` and apply ${changeTotal(plan.changes)} order change${plural(changeTotal(plan.changes))}` : ''}
                            </>}
                          </Button>
                          )}
                        </div>
                      </>
                    )}

                    {!plan && preview.missing?.length > 0 && (
                      <Notice tone="warn" icon={<AlertTriangle className="h-4 w-4" />} title="Match these columns to continue">
                        {preview.missing.map((m) => m.label).join(', ')}
                      </Notice>
                    )}
                  </>
                )}

                {result && (
                  <div className="mt-4">
                    <Notice
                      tone={result.rejected || result.partial ? 'bad' : (outside && heldCount(result).orders > 0) || changeCounts(result.changes)?.problems ? 'warn' : 'good'}
                      icon={result.rejected || result.partial ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                      title={resultMessage || (result.rejected ? 'Nothing was created' : 'Orders created')}
                    >
                      {result.created.length > 0 && (
                        <div className="mt-1 space-y-0.5">
                          <p className="mb-2">Open each pending order and confirm availability. After the stock check, generate shipping documents on {market} and attach the label and manifest PDFs to that order for WMS.</p>
                          {result.created.slice(0, 30).map((c) => (
                            <div key={c.order_id}>
                              {c.order_ref}: {readOrders && c.order_id
                                ? <Link className="underline font-medium" to={`/orders/${c.order_id}`}>{c.order_number}</Link>
                                : c.order_number}
                              {', '}{fmtRupees(c.total)}{c.stock_deducted ? ', stock taken off' : ', pending confirmation'}
                              {c.commission_tier ? `, ${TIER_WORDS[c.commission_tier]}` : ''}
                            </div>
                          ))}
                        </div>
                      )}
                      {result.problems.length > 0 && (
                        <ul className="mt-2 space-y-0.5 max-h-40 overflow-y-auto">
                          {result.problems.slice(0, 25).map((p, i) => <li key={i}>{p.message}</li>)}
                        </ul>
                      )}
                      {outside && <SheetMoneyLine totals={result.totals} />}
                    </Notice>
                    <SheetChanges value={result.changes} orderNo={words.orderNo} done />
                    {outside && <HeldOrdersView value={result.held} total={heldCount(result).orders} words={words} done />}
                    {outside && <HistoryNote value={result.history} />}
                    {outside && <MarketReturnsView value={result.returns} words={words} done />}
                  </div>
                )}
              </CardContent>
            </Card>

            {tata && <ChannelHistory key={historyVersion + 'bills'} channelId={channelId} source="channelOrders">
              {rows => {
                const bills = rows.filter(line => line.bill_number);
                return bills.length > 0 && <Card><CardContent className="p-5">
                    <h2 className="text-base font-semibold mb-3">Recent 1mg bill lines</h2>
                    <div className="overflow-auto max-h-72">
                      <table className="w-full text-xs text-left">
                        <thead><tr>{['Date', 'Order', 'Bill', 'Voucher', 'SKU', 'Units', 'Amount'].map(h =>
                          <th key={h} className="p-2">{h}</th>)}</tr></thead>
                        <tbody>{bills.map(b => <tr key={b.id} className="border-t">
                          <td className="p-2">{b.order_date}</td><td className="p-2">{b.order_ref}</td>
                          <td className="p-2">{b.bill_number}</td><td className="p-2">{b.voucher_type === 'SalesReturn' ? 'Return' : 'Sale'}</td>
                          <td className="p-2">{b.sku}</td><td className="p-2">{b.quantity}</td>
                          <td className="p-2">{fmtRupees(b.amount)}</td>
                        </tr>)}</tbody>
                      </table>
                    </div>
                  </CardContent></Card>;
              }}
            </ChannelHistory>}
            {/* ── History ──────────────────────────────────────────────── */}
            <Card>
              <CardContent className="p-5">
                <h2 className="text-base font-semibold flex items-center gap-2 mb-3">
                  <ClipboardList className="h-4 w-4 text-gray-500" /> Orders from this channel
                </h2>
                <ChannelHistory key={historyVersion + 'orders'} channelId={channelId} source="orderDocuments">
                  {documents => !documents.length ? (
                    <p className="text-sm text-gray-500">No orders have been imported from this channel yet.</p>
                  ) : (
                    <div className="border rounded-lg overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-gray-50 text-gray-600">
                          <tr>
                            <th className="text-left p-2">Marketplace order</th>
                            <th className="text-left p-2">Our order</th>
                            <th className="text-left p-2">Date</th>
                            <th className="text-left p-2">Buyer</th>
                            <th className="text-right p-2">Total</th>
                            <th className="text-left p-2">State</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {documents.slice(0, 50).map((d) => (
                            <tr key={d.id}>
                              <td className="p-2 font-mono">{d.order_ref}</td>
                              <td className="p-2">
                                {readOrders && d.order_id
                                  ? <Link className="underline font-medium" to={`/orders/${d.order_id}`}>{d.order_number}</Link>
                                  : <span className="text-gray-500">{d.order_number || '—'}</span>}
                              </td>
                              <td className="p-2">{d.order_date ?? '—'}</td>
                              <td className="p-2">{d.buyer_name ?? '—'}</td>
                              <td className="p-2 text-right tabular-nums">{d.total_minor != null ? fmtMinor(d.total_minor) : '-'}</td>
                              <td className="p-2">{d.status}{d.error ? ` (${d.error})` : ''}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </ChannelHistory>
                <RecentUploads key={historyVersion + 'uploads'} channelId={channelId} />
              </CardContent>
            </Card>
          </div>

          {/* ── Stock out ─────────────────────────────────────────────────── */}
          <div className="space-y-4">
            <Card>
              <CardContent className="p-5">
                <h2 className="text-base font-semibold flex items-center gap-2 mb-1">
                  <Download className="h-4 w-4 text-gray-500" /> Today's stock file
                </h2>
                {gate.locked && (
                  <div role="status" className="mt-2">
                    <Notice tone="warn" icon={<AlertTriangle className="h-4 w-4" />} title="The stock file is not available yet">
                      {gate.message}
                    </Notice>
                  </div>
                )}
                {(() => {
                  // The file made in the channel's configured layout (for HealthMug, kept as the other way below).
                  const ownLayout = <>
                    <p className="text-xs text-gray-500 mb-3">
                      {tata
                        ? <>We make this file from our own stock, in 1mg's own layout, for every SKU that is active on 1mg. Each SKU
                          carries its first expiring batch, that batch's expiry and MRP. No seller file is needed. The quantity is
                          what 1mg may sell: stock at that MRP, less anything held by open orders, less your {info.channel.inventory_buffer_pct}% safety buffer.
                          SKUs with no stock are listed with 0 so 1mg stops selling them.</>
                        : <>Your stock in {info.channel.display_name}'s own layout, ready to upload to them. The quantity is
                          what they may sell: stock, less anything held by open orders, less your {info.channel.inventory_buffer_pct}% safety buffer.</>}
                    </p>
                    <Button className="w-full" onClick={downloadStockFile} disabled={busy !== '' || gate.locked}>
                      {busy === 'export' ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Download className="h-4 w-4 mr-1" />}
                      {tata ? 'Download inventory file' : <>Download the {cfg?.export.format.toUpperCase()} file</>}
                    </Button>
                    <Button variant="ghost" size="sm" className="mt-1 w-full" onClick={downloadSample} disabled={busy !== ''}>
                      Download a one-row sample
                    </Button>
                    <div className="mt-3 text-[11px] text-gray-500">
                      <div className="font-medium text-gray-600 mb-0.5">Columns it will have</div>
                      {info.exportColumns.map((c) => c.header).join(', ') || 'None configured yet.'}
                    </div>
                  </>;
                  return healthmug ? <>
                    <ListStockFile key={channelId} channelId={channelId} platformCode={info.channel.platform_code} market={market}
                      locked={gate.locked} onRefused={() => refreshGate(channelId)} />
                    <details className="mt-4 border-t pt-3">
                      <summary className="cursor-pointer text-xs font-medium text-gray-700">Make it in our own layout instead</summary>
                      <div className="mt-2">{ownLayout}</div>
                    </details>
                  </> : ownLayout;
                })()}
                {(tata || healthmug) && canWrite && <p className="mt-3 text-[11px] text-gray-600">
                  Which SKUs are {tata ? 'active on 1mg' : 'listed on HealthMug'} is kept in <Link className="text-primary underline" to={channelLink('/channels/mapping', channelId)}>SKU mapping</Link>,
                  where you can update that list from {tata ? "1mg's inventory report or SKU map" : "HealthMug's product list"}.
                </p>}
                <ChannelHistory key={stockVersion} channelId={channelId} source="exportHistory">
                  {exports => exports.length > 0 && (
                    <div className="mt-4 border-t pt-3">
                      <div className="text-xs font-medium text-gray-600 mb-1">Files produced</div>
                      <ul className="space-y-1">
                        {exports.slice(0, 8).map((j, i, shown) => (
                          <li key={j.id} className="text-xs flex items-center justify-between gap-2">
                            <span className="min-w-0 break-words">
                              {localeDateTime(j.created_at, undefined, 'en-IN')}, {j.status}
                              {jobNote(j) ? `, ${jobNote(j)}` : ''}
                              <StockCounts summary={j.summary} />
                              {/* The list is read from today's catalogue, so it is offered once, beside the newest file with gaps. */}
                              <StockGaps summary={j.summary}
                                onDownload={shown.findIndex((x) => stockGaps(x.summary).length > 0) === i ? downloadGaps : undefined} />
                            </span>
                            {j.status === 'ready' && (
                              <Button size="sm" variant="ghost" onClick={() => downloadJob(j.id, j.file_name)}>
                                <Download className="h-3 w-3" />
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </ChannelHistory>
                {tata && <details className="mt-4 border-t pt-3">
                  <summary className="cursor-pointer text-xs font-medium text-gray-700">Fill a 1mg file instead</summary>
                  <p className="text-[11px] text-gray-500 mt-2 mb-3">The older way: upload the file from the seller panel and we change only its quantities.</p>
                  <Suspense fallback={<p>Loading inventory…</p>}>
                    <TataInventory key={channelId} id={channelId} columns={info.exportColumns} buffer={info.channel.inventory_buffer_pct} />
                  </Suspense>
                </details>}
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-5 text-xs text-gray-600 space-y-2">
                <div className="font-semibold text-sm text-gray-800">How this channel is set up</div>
                {cfg?.notes && <p>{cfg.notes}</p>}
                <ul className="space-y-1">
                  <li><strong>Commission:</strong> {TIER_WORDS[cfg?.commission_tier ?? 'retail']}, stamped on every order this file creates.</li>
                  <li>New orders wait for confirmation. Payment is {cfg?.orders.payment_status === 'completed' ? 'already collected by the marketplace' : 'pending'}{tata && ' for prepaid orders. COD stays pending'}.</li>
                  <li>{cfg?.orders.deduct_stock ? 'Confirmation checks and deducts stock.' : 'Confirmation checks availability. This channel keeps its stock count outside Growcord.'}</li>
                  <li>After confirmation, attach the PDFs from {market} to the order. The warehouse prints and scans the label before handover.</li>
                  {outside ? <>
                    <li><strong>Prices:</strong> {market}'s own MRP, price and discount, line for line as its sheet. Each order's total must match the file.</li>
                    <li><strong>Numbers:</strong> each order keeps your own order number and shows {market}'s order number beside it. {market}'s bill number and date go on the order; Growcord issues no invoice of its own for it.</li>
                    <li><strong>Returns:</strong> {market} refunds the buyer. Matched returns go to the returns desk; stock comes back when you book the goods in.</li>
                  </> : (
                  <li><strong>Prices and GST:</strong> exactly as the file states them. We never re-price a marketplace order.</li>
                  )}
                </ul>
                <p className="pt-1 text-gray-500">
                  {outside ? `The orders sheet is read in ${market}'s own columns.${healthmug ? '' : ' The stock file is made by us from our stock.'}`
                    : tata ? 'Match order columns before importing. The stock file is made by us from our stock.' : 'A super admin sets the columns and the commission tier for this channel.'}
                </p>
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </Page>
  );
}

/** The counts of a finished batch wise stock file, when the job's summary has them. */
function StockCounts({ summary }: { summary: any }) {
  const c = stockFileCounts(summary);
  if (!c) return null;
  return (
    <span className="block text-gray-600">
      {c.rows} rows, {c.zeroRows} with zero stock, {c.leftOut} left out (never had a batch)
      {c.leftOutCodes.length > 0 && <span title={c.leftOutCodes.join(', ')} className="ml-1 inline-flex align-middle"><Info className="h-3 w-3" aria-label={'Left out: ' + c.leftOutCodes.join(', ')} /></span>}
    </span>
  );
}

/** The catalogue gaps of a stock file job, in words; none when every count is 0 or the job states none. */
function stockGaps(summary: any): string[] {
  const n = (key: string) => (Number.isFinite(Number(summary?.[key])) ? Number(summary[key]) : 0);
  const rows = (count: number) => `${count.toLocaleString('en-IN')} row${plural(count)}`;
  const out: string[] = [];
  if (n('no_hsn')) out.push(`${rows(n('no_hsn'))} with no HSN code.`);
  if (n('no_gst_rate')) out.push(`${rows(n('no_gst_rate'))} with no GST rate, left blank.`);
  if (n('default_gst_rate')) out.push(`${rows(n('default_gst_rate'))} using the store's default GST rate, as no tax rule is set.`);
  return out;
}

/** How many files the job's zip holds, and what the catalogue is missing. */
function StockGaps({ summary, onDownload }: { summary: any; onDownload?: () => void }) {
  const files = Number(summary?.files) || 0;
  const each = Number(summary?.max_rows_per_file) || 0;
  const gaps = stockGaps(summary);
  return (
    <>
      {files > 1 && <span className="block text-gray-600">{files} files{each ? ` of up to ${each.toLocaleString('en-IN')} rows` : ''} in one zip</span>}
      {gaps.map((words) => <span key={words} className="block text-amber-800">{words}</span>)}
      {gaps.length > 0 && onDownload && (
        <button type="button" className="block underline text-primary" onClick={onDownload}>Download the list</button>
      )}
    </>
  );
}

const plural = (n: number) => (n === 1 ? '' : 's');
const units = (n: number | null) => (n === null ? '' : n.toLocaleString('en-IN'));
type Words = ReturnType<typeof channelWords>;

/** Whether an order (or the file) adds up to the file's own figures; nothing when the server did not say. */
function FileCheck({ value }: { value: unknown }) {
  const m = sheetMoney(value);
  if (m.matches === null) return null;
  return m.matches
    ? <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Matches the file</span>
    : <span className="inline-flex items-center gap-1 font-medium text-red-700">
        <AlertTriangle className="h-3.5 w-3.5" /> Does not match the file{m.fileTotal !== null ? ` (file: ${fmtRupees(m.fileTotal)})` : ''}
      </span>;
}

/** MKT-FILES-22DEC CONTRACT 2: the plan's totals, at the channel's own figures, and the file check. */
function SheetTotals({ totals, duplicates, held }: { totals: PlanTotals; duplicates: number; held: number }) {
  const m = sheetMoney(totals);
  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
        <Stat label="Orders to create" value={String(totals.orders)} tone="good" />
        <Stat label="Already here" value={String(duplicates)} />
        <Stat label="Held for you to fix" value={String(held)} />
        <Stat label="Units" value={String(totals.units)} />
        <Stat label="MRP" value={fmtRupeesOrDash(m.mrp)} />
        <Stat label="Discount" value={fmtRupeesOrDash(m.discount)} />
        <Stat label="Tax" value={fmtRupeesOrDash(m.tax)} />
        <Stat label="Total" value={fmtRupeesOrDash(m.total)} />
      </div>
      <p className="text-xs mb-3"><FileCheck value={totals} /></p>
    </>
  );
}

/** The same figures in one line, under the result of processing. */
function SheetMoneyLine({ totals }: { totals: PlanTotals | undefined }) {
  const m = sheetMoney(totals);
  if (m.total === null) return null;
  return (
    <p className="mt-2">
      MRP {fmtRupeesOrDash(m.mrp)}, discount {fmtRupeesOrDash(m.discount)}, tax {fmtRupeesOrDash(m.tax)}, total {fmtRupees(m.total)}.{' '}
      <FileCheck value={totals} />
    </p>
  );
}

/** Each planned order with the channel's order number and bill and its figures; a click shows its lines as the sheet's. */
function SheetOrders({ orders, total, words }: { orders: PlanOrder[]; total: number; words: Words }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!orders.length) return null;
  return (
    <div className="border rounded-lg overflow-auto max-h-[640px] mb-3">
      <table className="w-full text-xs">
        <thead className="bg-gray-50 text-gray-600 sticky top-0">
          <tr>
            <th className="text-left p-2">{words.orderNo}</th>
            <th className="text-left p-2">{words.billNo}</th>
            <th className="text-left p-2">Buyer</th>
            <th className="text-right p-2">Units</th>
            <th className="text-right p-2">MRP</th>
            <th className="text-right p-2">Discount</th>
            <th className="text-right p-2">Tax</th>
            <th className="text-right p-2">Total</th>
            <th className="text-left p-2">File</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {orders.map((o) => {
            const m = sheetMoney(o);
            const shown = open === o.order_ref;
            return (
              <Fragment key={o.order_ref}>
                <tr className={m.matches === false ? 'bg-red-50' : undefined}>
                  <td className="p-2 font-mono">
                    <button type="button" className="underline" aria-expanded={shown} title="Show the lines"
                      onClick={() => setOpen(shown ? null : o.order_ref)}>{o.channel_order_no ?? o.order_ref}</button>
                  </td>
                  <td className="p-2">{o.bill_no ?? ''}{o.bill_date && <span className="block text-gray-500">{o.bill_date}</span>}</td>
                  <td className="p-2">{o.buyer}{o.city ? `, ${o.city}` : ''}</td>
                  <td className="p-2 text-right">{o.units}</td>
                  <td className="p-2 text-right tabular-nums">{fmtRupeesOrDash(m.mrp)}</td>
                  <td className="p-2 text-right tabular-nums">{fmtRupeesOrDash(m.discount)}</td>
                  <td className="p-2 text-right tabular-nums">{fmtRupeesOrDash(m.tax)}</td>
                  <td className="p-2 text-right tabular-nums font-medium">{fmtRupeesOrDash(m.total)}</td>
                  <td className="p-2"><FileCheck value={o} /></td>
                </tr>
                {shown && (
                  <tr>
                    <td colSpan={9} className="p-2 bg-gray-50">
                      <table className="w-full text-[11px]">
                        <thead className="text-gray-500">
                          <tr>
                            <th className="text-right p-1">Row</th><th className="text-left p-1">SKU</th><th className="text-left p-1">Product</th>
                            <th className="text-right p-1">MRP</th><th className="text-right p-1">Price</th>
                            <th className="text-right p-1">Quantity</th><th className="text-right p-1">Discount</th>
                            <th className="text-right p-1">GST</th><th className="text-right p-1">Amount</th>
                            <th className="text-left p-1">Batch</th>
                          </tr>
                        </thead>
                        <tbody>
                          {o.items.map((l, i) => {
                            // As the sheet reads it: a pack line's MRP and Price per pack, Quantity in packs (review 1 S2).
                            const line = sheetLine(l);
                            return (
                            <tr key={String(l.row ?? i) + l.sku}>
                              <td className="p-1 text-right text-gray-500">{l.row ?? ''}</td>
                              <td className="p-1 font-mono">{l.sku}</td>
                              <td className="p-1">{l.name}</td>
                              <td className="p-1 text-right tabular-nums">{fmtRupeesOrDash(line.mrp)}</td>
                              <td className="p-1 text-right tabular-nums">{fmtRupeesOrDash(line.price)}</td>
                              <td className="p-1 text-right">
                                {line.quantity ?? l.quantity}
                                {line.packSize > 1
                                  ? <span className="block text-gray-500">pack of {line.packSize}{line.units != null ? `, ${line.units} units` : ''}</span> : null}
                              </td>
                              <td className="p-1 text-right tabular-nums">{fmtRupeesOrDash(line.discount)}</td>
                              <td className="p-1 text-right">{l.tax_rate != null ? `${l.tax_rate}%` : ''}</td>
                              <td className="p-1 text-right tabular-nums">{fmtRupeesOrDash(line.amount)}</td>
                              <td className="p-1">{l.batch ?? ''}</td>
                            </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      {o.lines > o.items.length && <p className="p-1 text-gray-500">Showing {o.items.length} of {o.lines} lines.</p>}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {total > orders.length && (
        <div className="p-2 text-[11px] text-gray-500 bg-gray-50">Showing {orders.length} of {total}; every order is processed.</div>
      )}
    </div>
  );
}

/**
 * BO 22 Dec: the orders held for you to fix. Each is an order with a line problem, listed with the server's words; it
 * is not created, every other order is, and a later sheet creates it once fixed. It does not stop Process.
 */
function HeldOrdersView({ value, total, words, done = false }: { value: unknown; total: number; words: Words; done?: boolean }) {
  const held = heldOrders(value);
  if (!held.length && !total) return null;
  const count = Math.max(total, held.length);
  return (
    <Notice tone="warn" icon={<AlertTriangle className="h-4 w-4" />}
      title={`Held for you to fix: ${count} order${plural(count)}`}>
      <p>
        {done ? 'Nothing was created for these.' : 'These are not created; every other order is.'} Fix them in {words.name}'s
        sheet or your catalogue, then upload the sheet again: they are created then, and nothing is created twice.
      </p>
      {held.length > 0 && (
        <div className="mt-2 max-h-60 overflow-auto rounded border bg-white text-gray-800">
          <table className="w-full text-[11px]">
            <thead className="text-gray-500">
              <tr>
                <th className="text-left p-1">{words.orderNo}</th><th className="text-left p-1">{words.billNo}</th>
                <th className="text-right p-1">File total</th><th className="text-left p-1">Why it is held</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {held.map((h) => (
                <tr key={h.channelOrderNo} className="align-top">
                  <td className="p-1 font-mono">
                    {h.channelOrderNo}
                    {h.rows.length > 0 && <span className="block text-gray-500 font-sans">Row{plural(h.rows.length)} {h.rows.join(', ')}</span>}
                  </td>
                  <td className="p-1">{h.billNo ?? ''}{h.billDate && <span className="block text-gray-500">{h.billDate}</span>}</td>
                  <td className="p-1 text-right tabular-nums">{fmtRupeesOrDash(h.fileTotal)}</td>
                  <td className="p-1">
                    <ul className="space-y-0.5">{h.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {count > held.length && (
            <p className="p-1 text-gray-500">Showing {held.length} of {count}.</p>
          )}
        </div>
      )}
    </Notice>
  );
}

/** CONTRACT 2: bills dated before the first bill date to process. */
function HistoryNote({ value }: { value: unknown }) {
  const h = historyCounts(value);
  if (!h || !h.bills) return null;
  return (
    <Notice tone="info" icon={<CalendarDays className="h-4 w-4" />}
      title={`Sold before your start date (not processed): ${h.bills} bill${plural(h.bills)}, ${h.lines} line${plural(h.lines)}`}>
      They are counted only and never become orders here.
    </Notice>
  );
}

/** CONTRACT 3: the sheet's return lines, matched to your orders or listed for a person. `done`: after processing. */
function MarketReturnsView({ value, words, done = false }: { value: unknown; words: Words; done?: boolean }) {
  const r = marketReturns(value);
  if (!r || !r.lines) return null;
  const { linked, unlinked } = r;
  return (
    <Notice tone="info" icon={<Undo2 className="h-4 w-4" />} title={`${r.lines} return line${plural(r.lines)} in this sheet`}>
      <ul className="space-y-0.5">
        {linked.lines !== null && (
          <li>
            <strong>Returns matched to your orders:</strong> {units(linked.lines)} line{plural(linked.lines)}, {units(linked.units)} units,{' '}
            {fmtRupeesOrDash(linked.fileAmount)} as in the sheet
            {done && linked.returns !== null ? `, ${linked.returns} return${plural(linked.returns)} raised on the returns desk` : ''}.
          </li>
        )}
        {unlinked.lines !== null && (
          <li>
            <strong>Returns of orders sold before your start date (for you to check):</strong> {units(unlinked.lines)} line{plural(unlinked.lines)},{' '}
            {units(unlinked.units)} units, {fmtRupeesOrDash(unlinked.fileAmount)} as in the sheet. No stock and no credit note for these.
          </li>
        )}
      </ul>
      <p className="mt-1">{words.name} refunds the buyer. Stock comes back only when you book the goods in on the returns desk.</p>
      {r.items.length > 0 && (
        <div className="mt-2 max-h-60 overflow-auto rounded border bg-white text-gray-800">
          <table className="w-full text-[11px]">
            <thead className="text-gray-500">
              <tr>
                <th className="text-left p-1">{words.orderNo}</th><th className="text-left p-1">{words.billNo}</th>
                <th className="text-left p-1">Matched</th><th className="text-right p-1">Units</th>
                <th className="text-right p-1">MRP</th><th className="text-right p-1">Price</th>
                <th className="text-right p-1">Amount</th><th className="text-left p-1">Return</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {r.items.map((i, n) => (
                <tr key={(i.orderRef || 'row') + n}>
                  <td className="p-1 font-mono">{i.orderRef || <span className="font-sans text-gray-500">No order number</span>}</td>
                  <td className="p-1">{i.billNo ?? ''}</td>
                  <td className="p-1">{i.linked ? 'Yes' : 'No, check it'}</td>
                  <td className="p-1 text-right">{units(i.units)}</td>
                  <td className="p-1 text-right tabular-nums">{fmtRupeesOrDash(i.mrp)}</td>
                  <td className="p-1 text-right tabular-nums">{fmtRupeesOrDash(i.unitPrice)}</td>
                  <td className="p-1 text-right tabular-nums">{fmtRupeesOrDash(i.fileAmount)}</td>
                  <td className="p-1">
                    {i.returnId
                      ? <Link className="underline font-medium" to={`/returns?open=${encodeURIComponent(i.returnId)}`}>{i.returnNumber ?? 'Open'}</Link>
                      : i.problem ?? ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Notice>
  );
}

/**
 * MKT-FILES-22DEC H3 (CONTRACT 4): HealthMug's own product list in, the same file out with your stock. Only Qty,
 * Available Qty and MRP are written; the summary is read first, then the file is made from the same upload.
 */
function ListStockFile({ channelId, platformCode, market, locked, onRefused }: {
  channelId: string; platformCode: string; market: string; locked: boolean; onRefused: () => void;
}) {
  const { toast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [summary, setSummary] = useState<ReturnType<typeof stockListSummary> | null>(null);
  const [working, setWorking] = useState<'' | 'check' | 'download'>('');

  async function choose(f: File) {
    setFile(null); setSummary(null);
    if (!/\.(csv|xlsx)$/i.test(f.name)) {
      toast({ title: 'Choose the product list', description: `Use ${market}'s product list as a CSV or XLSX file.`, variant: 'destructive' });
      return;
    }
    if (!f.size || f.size > 20 * 1024 * 1024) {
      toast({ title: 'That file cannot be used', description: 'The product list must be a file of up to 20 MB.', variant: 'destructive' });
      return;
    }
    setWorking('check');
    try {
      const s = stockListSummary(await channelsAPI.stockFromListSummary(channelId, f));
      if (s.rows === null) throw new Error('The server did not say what the file would hold. Please try again.');
      setFile(f); setSummary(s);
    } catch (e: any) {
      toast({ title: 'Could not read the product list', description: e?.response?.data?.message ?? e?.message ?? 'Please try again.', variant: 'destructive' });
    } finally { setWorking(''); }
  }

  async function download() {
    if (!file || working) return;
    setWorking('download');
    try {
      const { blob, fileName } = await channelsAPI.stockFromListFile(channelId, file, `${platformCode}-stock-${todayIso()}`);
      saveBlob(blob, fileName);
      toast({ title: 'Downloaded', description: fileName });
    } catch (e: any) {
      toast({ title: 'Could not make the stock file', description: e?.response?.data?.message ?? e?.message ?? 'Please try again.', variant: 'destructive' });
      onRefused();
    } finally { setWorking(''); }
  }

  const tiles: Array<[string, number | null]> = summary ? [
    ['Rows in the list', summary.rows], ['Yours', summary.ours], ['Packs', summary.packs],
    ['Zero stock', summary.zeroRows], ['Not yours (0 written)', summary.notOurs], ['Price above your MRP', summary.priceAboveMrp],
  ] : [];
  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-500">
        Upload {market}'s latest product list. You get the same file back: only Qty, Available Qty and MRP are filled from
        your stock, and every other column stays as {market} wrote it. A pack of N shows your units divided by N. SKUs you do
        not hold get 0.
      </p>
      <label className="block border-2 border-dashed rounded-lg p-4 text-center cursor-pointer hover:bg-gray-50 text-xs">
        <input type="file" className="hidden" accept=".csv,.xlsx" disabled={working !== ''} aria-label={`${market} product list`}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void choose(f); e.target.value = ''; }} />
        <FileSpreadsheet className="h-6 w-6 mx-auto text-gray-400 mb-1" />
        <span className="font-medium">{file ? file.name : `Choose ${market}'s product list`}</span>
        {working === 'check' && <Loader2 className="h-4 w-4 animate-spin mx-auto mt-2" />}
      </label>
      {summary && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {tiles.filter(([, v]) => v !== null).map(([label, v]) => <Stat key={label} label={label} value={units(v)} />)}
          </div>
          {summary.sharePct !== null && (
            <p className="text-[11px] text-gray-600">{market} gets {summary.sharePct}% of your units, after open orders and buffers.</p>
          )}
          {summary.priceAboveMrp ? (
            <p className="text-[11px] text-amber-800 break-words">
              {market}'s price is above your MRP on {summary.priceAboveMrp} row{plural(summary.priceAboveMrp)}. They are listed, never
              changed; fix the price on {market}.
              {summary.priceAboveMrpCodes.length > 0 && <span className="block font-mono mt-0.5">
                {summary.priceAboveMrpCodes.join(', ')}{summary.priceAboveMrp > summary.priceAboveMrpCodes.length ? ' and more' : ''}
              </span>}
            </p>
          ) : null}
          <Button className="w-full" onClick={download} disabled={working !== '' || locked}>
            {working === 'download' ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Download className="h-4 w-4 mr-1" />}
            Download {market} stock file
          </Button>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'good' }) {
  return (
    <div className={`rounded-lg border p-2.5 ${tone === 'good' ? 'border-emerald-200 bg-emerald-50' : 'bg-white'}`}>
      <div className="text-[11px] text-gray-500">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function Notice({ tone, icon, title, children }: {
  tone: 'good' | 'bad' | 'warn' | 'info'; icon: React.ReactNode; title: string; children?: React.ReactNode;
}) {
  const cls = tone === 'good' ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
    : tone === 'bad' ? 'border-red-200 bg-red-50 text-red-900'
    : tone === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-900'
    : 'border-blue-200 bg-blue-50 text-blue-900';
  return (
    <div className={`border rounded-lg p-3 mb-3 text-xs ${cls}`}>
      <div className="flex items-center gap-2 font-medium">{icon} {title}</div>
      <div className="mt-1">{children}</div>
    </div>
  );
}
