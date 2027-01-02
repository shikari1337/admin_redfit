import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { channelKind, channelLink, matchesChannel, setupError } from '../lib/channelDesk';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { channelsAPI } from '../services/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { Link, useSearchParams } from 'react-router-dom';
import { localeDateTime } from '../utils/date';
import { META_ROUTES } from './panels/marketing/meta/routes';
import { useDateRange } from '../components/panelAnalytics/DateRangeBar';
import { AreaFigures, useAreaPanel } from '../components/panelAnalytics/AreaFigures';
import {
  areaFigureOf, areaGroupOf, areaLink, areaTile, storeMoneyOf, type AreaPanelAnswer,
} from '../components/panelAnalytics/areaPanel';
import InfoTip from '../components/common/InfoTip';
import WarehouseSteps from '../components/channels/WarehouseSteps';
import ChannelCosts from '../components/channels/ChannelCosts';
import { fmtRupees } from '../lib/money';
import {
  RefreshCw, Trash2, Settings2, Rss, CheckCircle2, ExternalLink, ClipboardList,
  AlertTriangle, Loader2, Search, Plus, ArrowRight, MoreHorizontal, Store, FileSpreadsheet,
  ShoppingBag, Radio, ChevronRight, ArrowLeft, X,
} from 'lucide-react';

interface FieldDef { key: string; label: string; type: string; required?: boolean; secret?: boolean; default?: string; options?: string[]; }
interface Platform {
  code: string; name: string; platform_type: 'marketplace' | 'listing' | 'social' | 'offline' | 'online';
  icon_url?: string; api_docs_url?: string;
  config_schema: { fields?: FieldDef[]; capabilities?: Record<string, boolean>; note?: string; adapter?: string; native?: boolean; file_based?: boolean; file_channel?: { file_based?: boolean } };
}
interface Connection {
  id: string; platform_code: string; display_name?: string;
  credentials: Record<string, { set: boolean; preview: string }>;
  config: Record<string, any>; is_active: boolean;
  sync_inventory: boolean; sync_listings: boolean; sync_orders: boolean;
  /** A decimal on v2 (sent back as text, "10.00"). */
  inventory_buffer_pct: number | string; push_schedule?: string; pull_schedule?: string;
  last_push_at?: string; last_error?: string; feed_url?: string | null;
}
interface SyncLog {
  id: string; channel_id?: string; platform_code?: string; direction?: string; status?: string;
  items_total?: number; items_ok?: number; items_error?: number; created_at?: string;
  error_detail?: { message?: string; errors?: Array<{ external_id?: string; message?: string }> } | null;
}

/** The channel's own words for a failed run: the first item error, or the run's message. */
const logError = (l: SyncLog): string => {
  const d = l.error_detail;
  if (!d || typeof d !== 'object') return '';
  const first = Array.isArray(d.errors) ? d.errors.find((e) => e?.message) : undefined;
  if (first?.message) return first.external_id ? `${first.external_id}: ${first.message}` : first.message;
  return typeof d.message === 'string' ? d.message : '';
};
const errText = (e: any, fallback: string): string => e?.response?.data?.message || e?.message || fallback;
/** The store's buffer is a whole percent from 0 to 100 on v2 (`u8`). */
const bufferPct = (v: unknown): number => Math.min(100, Math.max(0, Math.round(Number(v) || 0)));

const isCatalog = (code: string) => channelKind(code) === 'Catalog';
const isNative = (code: string, config?: Connection['config'], schema?: Platform['config_schema']) =>
  ['File', 'Store'].includes(channelKind(code, config, schema));
const filePlatform = (p: Platform, conn?: Connection | null) =>
  channelKind(p.code, conn?.config, p.config_schema) === 'File';
const custom: Platform = { code: 'custom', name: 'Custom channel', platform_type: 'marketplace', config_schema: {} };
const guides = {
  Store: { icon: Store, color: 'bg-emerald-50 text-emerald-800', note: 'Orders enter Growcord directly and retain their original source.' },
  File: { icon: FileSpreadsheet, color: 'bg-blue-50 text-blue-800', note: 'Match SKUs, import orders and prepare stock files for the seller portal.' },
  Marketplace: { icon: ShoppingBag, color: 'bg-orange-50 text-orange-800', note: 'Set up marketplace credentials and choose the available sync options.' },
  Catalog: { icon: Radio, color: 'bg-violet-50 text-violet-800', note: 'Publish products through a hosted feed or a connected catalog.' },
};
function badge(kind: keyof typeof guides) {
  const { icon: Icon, color } = guides[kind];
  return <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${color}`}><Icon className="h-5 w-5" aria-hidden /></span>;
}

/**
 * The sales channels' figures (ADMIN-BUILD-1 L4): the insights channels panel (L2 INSIGHTS-PANELS-1) through the one
 * reader of area answers (areaPanel.ts). Connections and SKU mappings stand as they are now; the register and the
 * orders by sales channel follow the dates, each against the period before. A figure opens a list only where that
 * list then holds exactly its rows: the connections here (`?state=`), the orders list by channel and days. The orders by
 * sales channel (counts and sales value) show only with orders.read, as the catalogue's sold figure (review 1 N1).
 */
function ChannelFigures({ channelName, readOrders }: { channelName: (code: string) => string; readOrders: boolean }) {
  const dates = useDateRange('30d');
  const panel = useAreaPanel<AreaPanelAnswer>('channels', dates.range);
  const now = panel.now;
  const before = panel.before;
  const lines = areaFigureOf(now, 'register_lines')?.count;
  const figures = [
    areaTile(now, before, 'connections', { label: 'Channels connected', to: '/channels?state=all' }),
    areaTile(now, before, 'active_connections', {
      label: <>Selling now <InfoTip text="Channels that are switched on, including any that need attention. Paused channels are left out." /></>,
      linkLabel: 'Selling now: open the list', to: '/channels?state=on',
    }),
    areaTile(now, before, 'mapped_skus', {
      label: <>SKUs mapped <InfoTip text="Active SKU mappings on every channel. SKU mapping shows one channel at a time, so this figure opens no list." /></>,
      to: null,
    }),
    areaTile(now, before, 'mapping_errors', {
      label: <>Mapping errors <InfoTip text="Active SKU mappings whose last push or pull failed. SKU mapping cannot show only these yet, so this figure opens no list." /></>,
      goodWhen: 'down', to: null,
    }),
    areaTile(now, before, 'register_lines', {
      label: <>Marketplace register <InfoTip text="The value of the marketplace order lines in the channel register for these days, by the channel's own order day. The register is read one channel at a time, so this figure opens no list." /></>,
      to: null, sub: typeof lines === 'number' ? `${lines.toLocaleString('en-IN')} lines` : undefined,
    }),
  ];
  const byChannel = areaGroupOf(now, 'orders_by_channel')?.figures ?? [];
  return (
    <section className="space-y-3" aria-label="Channel figures">
      <AreaFigures title="Channel figures" dates={dates} figures={figures} loading={panel.loading} error={panel.error}
        status={panel.status} testId="channel-figures" />
      {readOrders && byChannel.length > 0 && (
        <Card>
          <CardContent className="p-4">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              Orders by sales channel
              <InfoTip text="Orders placed in these days through each sales channel, in any status. The amount is the sales among them, cancelled orders and replacements left out." />
            </h2>
            <ul className="mt-2 divide-y text-sm" data-testid="channel-orders">
              {byChannel.map((f) => {
                const to = f.opens?.exact ? areaLink(f.opens) : undefined;
                const name = f.key === 'unset' ? 'No channel recorded' : channelName(f.key);
                const value = storeMoneyOf(f);
                const row = (
                  <>
                    <span className="min-w-0 truncate font-medium">{name}</span>
                    <span className="ml-auto tabular-nums">{f.count.toLocaleString('en-IN')} orders</span>
                    <span className="w-28 text-right tabular-nums text-muted-foreground">{value === null ? '' : fmtRupees(value)}</span>
                    {to && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
                  </>
                );
                return (
                  <li key={f.key}>
                    {to
                      ? <Link to={to} aria-label={`${name}: open its orders`} className="flex items-center gap-3 py-2 hover:underline">{row}</Link>
                      : <div className="flex items-center gap-3 py-2">{row}</div>}
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}
    </section>
  );
}

export default function Channels() {
  const { toast } = useToast();
  const { hasPerm, canAccess, modulesLoaded } = useAuth();
  const manage = hasPerm('channels.manage');
  const readOrders = hasPerm('orders.read');
  const [params, setParams] = useSearchParams();
  const account = params.get('channel') || '';
  const [pick, setPick] = useState(false);
  useEffect(() => {
    if (params.get('add') === '1' && manage) {
      setPick(true);
      const next = new URLSearchParams(params);
      next.delete('add'); setParams(next, { replace: true });
    }
  }, [params, manage, setParams]);
  const [find, setFind] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const [kindFilter, setKindFilter] = useState('');
  const [problem, setProblem] = useState('');
  const [logIssue, setLogIssue] = useState(false);
  const [validation, setValidation] = useState('');
  const [disconnect, setDisconnect] = useState<Connection | null>(null);
  const [created, setCreated] = useState('');
  const [activity, setActivity] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);
  const showAll = () => { setQuery(''); setFilter('All'); setKindFilter(''); setActivity(''); setParams({}); };
  // A channel figure opens this list at a state: `?state=all` every channel, `?state=on` the ones switched on (Paused
  // left out). The address is the starting state, then it leaves the address with replace (as `?add=1` does), so the
  // Back button goes past this page and never lands on the link again (review 1 S1; showAll's setParams pushes).
  const linkState = params.get('state');
  useEffect(() => {
    if (linkState !== 'all' && linkState !== 'on') return;
    setQuery(''); setKindFilter(''); setActivity('');
    setFilter(linkState === 'on' ? 'On' : 'All');
    setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkState]);
  // The figures read the insights channels panel: the Analytics product as well as this page's own gate.
  const showFigures = hasPerm('channels.read') && modulesLoaded && canAccess('analytics') && canAccess('channel_sync');
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogPlatform, setDialogPlatform] = useState<Platform | null>(null);
  const [editing, setEditing] = useState<Connection | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  /** The configure window was opened by a "not set" link, so its commission and expenses open at once. */
  const [openCosts, setOpenCosts] = useState(false);
  const [saving, setSaving] = useState(false);
  // The connection an action (test, sync, feed, remove) is running on, so its buttons show it and cannot double fire.
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true); setProblem(''); setLogIssue(false);
    try {
      const [p, c, l] = await Promise.all([
        channelsAPI.getPlatforms(true), channelsAPI.getConnections(true),
        channelsAPI.getLogs({ limit: 50 }, true).catch(() => { setLogIssue(true); return []; }),
      ]);
      if (![p,c,l].every(Array.isArray)) throw new Error('Invalid channel response.');
      setPlatforms(p.map((v: Platform) => ({ ...v, config_schema: v.config_schema ?? {} })));
      setConnections(c); setLogs(l);
    } catch (e) { setProblem(errText(e, 'Could not load the channels.')); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const openConfigure = (platform: Platform, conn?: Connection) => {
    if (!manage) return;
    setValidation(''); setPick(false); setOpenCosts(false);
    setDialogPlatform(platform);
    setEditing(conn ?? null);
    // A native channel never pushes, so it is created with the sync flags OFF
    // and no schedule — the row then says what it actually does.
    const native = isNative(platform.code, conn?.config, platform.config_schema);
    const base: Record<string, any> = {
      display_name: conn?.display_name ?? (platform.code === 'custom' || connections.some(c => c.platform_code === platform.code) ? '' : platform.name),
      notes: conn?.config?.notes ?? '',
      is_active: conn?.is_active ?? true,
      sync_inventory: conn?.sync_inventory ?? !native,
      sync_listings: conn?.sync_listings ?? (!native && isCatalog(platform.code)),
      sync_orders: conn?.sync_orders ?? false,
      inventory_buffer_pct: bufferPct(conn?.inventory_buffer_pct ?? 0),
      push_schedule: conn?.push_schedule ?? (native ? '' : '*/15 * * * *'),
      pull_schedule: conn?.pull_schedule ?? (native ? '' : '*/30 * * * *'),
    };
    for (const f of filePlatform(platform, conn) ? [] : platform.config_schema.fields ?? []) {
      base[f.key] = f.secret ? '' : (conn?.config?.[f.key] ?? f.default ?? '');
    }
    setForm(base);
  };

  // CHANNEL-MONEY-2JAN: the dashboard's "Not set" link names a connection (`?costs=<id>`; a sales channel's code from an
  // older server). It opens on its commission and expenses; with several accounts, or none, the page says what to do. The word then leaves the
  // address, as `?state=` does.
  const costsOf = params.get('costs');
  useEffect(() => {
    if (!costsOf || loading || problem) return;
    setParams({}, { replace: true });
    if (!manage) return;
    const byId = connections.filter((c) => c.id === costsOf);
    const mine = byId.length ? byId : connections.filter((c) => c.platform_code === costsOf);
    const code = mine[0]?.platform_code;
    const platform = platforms.find((p) => p.code === code) ?? (code === 'custom' ? custom : undefined);
    if (mine.length === 1 && platform) { openConfigure(platform, mine[0]); setOpenCosts(true); return; }
    if (mine.length > 1) setQuery(costsOf);
    toast(mine.length
      ? { title: 'Choose the account', description: 'Open its actions, then Configure, to set its commission and expenses.' }
      : { title: 'This channel is not connected', description: 'Commission and expenses are set on a channel connected on this page.' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [costsOf, loading, problem]);

  const save = async () => {
    if (!dialogPlatform || !manage || saving) return;
    const name = String(form.display_name || '').trim();
    const invalid = setupError(name, form.inventory_buffer_pct, connections, editing?.id);
    if (invalid) { setValidation(invalid); return; }
    const file = filePlatform(dialogPlatform, editing);
    if (!file) {
      const missing = dialogPlatform.config_schema.fields?.find(f => f.required &&
        !String(form[f.key] ?? '').trim() && !(f.secret && editing?.credentials?.[f.key]?.set));
      if (missing) { setValidation('Enter ' + missing.label + ' to continue.'); return; }
    }
    setValidation('');
    setSaving(true);
    try {
      const fields: Record<string, any> = {};
      for (const f of filePlatform(dialogPlatform, editing) ? [] : dialogPlatform.config_schema.fields ?? []) {
        // Skip empty secret fields on edit → keeps the stored value
        if (f.secret && (form[f.key] === '' || form[f.key] === undefined)) continue;
        fields[f.key] = form[f.key];
      }
      const native = isNative(dialogPlatform.code, editing?.config, dialogPlatform.config_schema);
      const payload: Record<string, any> = {
        platform_code: dialogPlatform.code,
        display_name: name,
        fields,
        sync_inventory: form.sync_inventory,
        sync_listings: form.sync_listings,
        sync_orders: form.sync_orders,
        inventory_buffer_pct: bufferPct(form.inventory_buffer_pct),
        push_schedule: form.push_schedule,
        pull_schedule: form.pull_schedule,
      };
      // Pausing is a change to an existing connection (the create body has no switch: a new channel starts on).
      if (editing) payload.is_active = !!form.is_active;
      if (native) { delete payload.push_schedule; delete payload.pull_schedule; }
      if (file) {
        payload.sync_orders = payload.sync_inventory = payload.sync_listings = false;
      }
      if (editing) {
        if (!Object.keys(fields).length) delete payload.fields;
        if (dialogPlatform.code === 'custom') payload.config = { notes: form.notes.trim() };
        await channelsAPI.updateConnection(editing.id, payload);
      } else {
        const added = dialogPlatform.code === 'custom'
          ? await channelsAPI.createCustomChannel(name, form.notes.trim() || undefined)
          : await channelsAPI.createConnection(payload);
        showAll(); setCreated(added?.id ?? '');
      }
      toast({ title: editing ? 'Channel updated' : 'Channel connected' });
      setDialogPlatform(null); setEditing(null); setForm({});
      await load();
    } catch (e: any) {
      setValidation(errText(e, 'Could not save the channel. Please try again.'));
    } finally { setSaving(false); }
  };

  /** Runs one action on a connection with its buttons held, and says what went wrong instead of failing silently. */
  const act = async (conn: Connection, what: string, fn: () => Promise<void>) => {
    if (!manage || busyId) return;
    setBusyId(conn.id);
    try { await fn(); }
    catch (e: any) { toast({ title: `${what} failed`, description: errText(e, 'Please try again.'), variant: 'destructive' }); }
    finally { setBusyId(null); }
  };

  const test = (conn: Connection) => act(conn, 'Test', async () => {
    const res = await channelsAPI.testConnection(conn.id);
    toast({
      title: res?.ok ? 'Connection OK' : 'Connection failed',
      description: res?.message,
      variant: res?.ok ? undefined : 'destructive',
    });
    await load();
  });
  const sync = (conn: Connection) => act(conn, 'Sync', async () => {
    toast({ title: 'Sync started', description: 'Pushing current stock to the channel.' });
    const res = await channelsAPI.syncNow(conn.id);
    if (res) {
      toast({
        title: res.error ? 'Sync finished with errors' : 'Sync complete',
        description: `${res.ok} of ${res.total} items accepted, ${res.error} refused.`,
        variant: res.error && !res.ok ? 'destructive' : undefined,
      });
    } else {
      // The engine returns nothing whenever it deliberately skips a push. That
      // used to surface as SILENCE: the button looked dead, so people clicked
      // it again (visible as paired entries in the activity log). Say why.
      const reason = isNative(conn.platform_code, conn.config)
        ? 'This channel does not use a scheduled sync.'
        : (isCatalog(conn.platform_code) && (conn.config?.connect_method ?? 'feed') === 'feed')
          ? 'This channel pulls your hosted feed URL on its own schedule, so there is nothing to push from here.'
          : !conn.is_active
            ? 'This channel is paused. Turn it back on in Configure.'
            : 'No SKUs are mapped to this channel yet, or inventory sync is off for it. Check Mapping.';
      toast({ title: 'Nothing to push', description: reason });
    }
    await load();
  });
  const remove = (conn: Connection) => {
    return act(conn, 'Disconnect', async () => {
      await channelsAPI.deleteConnection(conn.id);
      setDisconnect(null);
      if (account === conn.id) showAll();
      if (activity === conn.id) setActivity('');
      toast({ title: 'Channel disconnected' });
      await load();
    });
  };
  // Copies the EXISTING feed URL without touching the token; only mints a new
  // one the first time (no token yet). Re-clicking this to re-copy the link
  // must never invalidate a URL already registered in Merchant Center / Commerce
  // Manager; that used to happen because this always rotated the token.
  const getFeed = (conn: Connection) => act(conn, 'Feed URL', async () => {
    if (conn.feed_url) {
      await navigator.clipboard.writeText(conn.feed_url);
      toast({ title: 'Feed URL copied' });
      return;
    }
    const res = await channelsAPI.rotateFeedToken(conn.id);
    if (res?.feed_url) {
      await navigator.clipboard.writeText(res.feed_url);
      toast({ title: 'Feed URL copied' });
      await load();
    }
  });
  // Explicit, separate action for actually invalidating the old URL.
  const rotateFeed = (conn: Connection) => {
    if (!confirm('Make a NEW feed URL? If the current one is already added in Google Merchant Center or Meta Commerce Manager, it stops working there until you replace it.')) return;
    return act(conn, 'New feed URL', async () => {
      const res = await channelsAPI.rotateFeedToken(conn.id);
      if (res?.feed_url) {
        await navigator.clipboard.writeText(res.feed_url);
        toast({ title: 'New feed URL copied', description: 'Replace it in Merchant Center or Commerce Manager too.' });
        await load();
      }
    });
  };

  const available = platforms.filter(p => p.code !== 'custom' && (channelKind(p.code, undefined, p.config_schema) !== 'Store' || !connections.some(c => c.platform_code === p.code)));
  const choices = [...available, custom].filter(p => matchesChannel(find, p.name, p.code, channelKind(p.code,undefined,p.config_schema)));
  const records = connections.map(c => {
    const p = platforms.find(p => p.code === c.platform_code) ?? (c.platform_code === 'custom' ? custom : undefined);
    const kind = channelKind(c.platform_code, c.config, p?.config_schema);
    const latest = logs.find(l => l.channel_id === c.id && l.direction !== 'test');
    const failed = latest && ['failed','partial'].includes(latest.status ?? '');
    const issue = c.is_active && (c.last_error || (failed && latest ? logError(latest) || 'Review the last sync.' : ''));
    const state = !c.is_active ? 'Paused' : issue ? 'Needs attention' : 'Active';
    return { c, p, kind, state, issue, name: c.display_name || p?.name || c.platform_code };
  });
  const statuses = ['All','Active','Needs attention','Paused'];
  const scoped = records.filter(r => (!account || account === r.c.id) && (!kindFilter || kindFilter === r.kind) && matchesChannel(query, r.name, r.p?.name, r.c.platform_code, r.kind));
  // 'On' (the Selling now figure): switched on, whether Active or Needs attention.
  const visible = scoped.filter(r => filter === 'All' || filter === r.state || (filter === 'On' && r.c.is_active));
  /** A sales channel code's name: the platform's, else the store's own name for its connection, else the code. */
  const channelName = (code: string) => platforms.find(p => p.code === code)?.name
    || connections.find(c => c.platform_code === code)?.display_name || code.replace(/_/g, ' ');
  const added = records.find(r => r.c.id === created);
  const nameOf = (id?: string, code?: string) => records.find(r => r.c.id === id)?.name || code || '—';
  const history = logs.filter(l => (!(activity || account) || l.channel_id === (activity || account)) &&
    (!failedOnly || ['partial','failed'].includes(l.status ?? '')));
  const add = () => { setFind(''); setPick(true); };
  const fileSetup = dialogPlatform && filePlatform(dialogPlatform, editing);
  const logFor = (id: string) => {
    setActivity(id); setFailedOnly(false);
    document.getElementById('channel-history')?.scrollIntoView({ block: 'start' });
  };
  return (
    <div className="mx-auto w-full max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Sales channels</h1>
          <p className="mt-1 text-sm text-muted-foreground">Manage where orders come from. Growcord Books handles billing across channels.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Refresh channels" onClick={load} disabled={loading || !!busyId}>
            <RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
          </Button>
          {readOrders && <Button variant="outline" asChild><Link to="/orders">All orders</Link></Button>}
          {hasPerm('orders.manage') && <Button variant="outline" asChild><Link to="/orders/new">New order</Link></Button>}
          {manage && <Button onClick={add} disabled={loading || !!problem}><Plus className="mr-1.5 h-4 w-4"/>Add channel</Button>}
        </div>
      </div>
      {showFigures && <ChannelFigures channelName={channelName} readOrders={readOrders} />}
      {problem ? <Card><CardContent className="flex items-center justify-between gap-3 p-5">
        <p role="alert" className="break-words text-sm text-destructive">{problem}</p><Button variant="outline" onClick={load}>Retry</Button>
      </CardContent></Card> : loading ? <p role="status" className="flex gap-2 p-6 text-sm"><Loader2 className="h-4 w-4 animate-spin"/>Loading channels…</p> : <>
      {added && <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
        <CheckCircle2 className="h-5 w-5"/><div className="min-w-0 flex-1"><strong>{added.name} added</strong>
        <p>{guides[added.kind].note}</p></div>
        {added.kind !== 'Store' && manage && <Button asChild size="sm"><Link to={channelLink('/channels/mapping',created)}>Map SKUs</Link></Button>}
        {added.kind === 'File' && <Button asChild size="sm" variant="outline"><Link to={channelLink('/channels/daily',created)}>Daily files</Link></Button>}
        <Button aria-label="Dismiss" variant="ghost" size="icon-sm" onClick={() => setCreated('')}><X className="h-4 w-4"/></Button>
      </div>}
      <Card className="overflow-hidden">
        <CardContent className="p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
            <div className="grid w-full grid-cols-2 gap-1 sm:flex sm:w-auto sm:items-center" aria-label="Channel status" role="group">
              {statuses.map(s => {
                const count = scoped.filter(r => s === 'All' || r.state === s).length;
                return <button key={s} type="button" aria-pressed={filter === s} onClick={() => setFilter(s)}
                  className={`inline-flex shrink-0 items-center justify-between gap-1 rounded-md px-2 py-2 text-xs sm:gap-2 sm:px-3 sm:text-sm font-medium ${filter === s ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted'}`}>
                  {s}<span className={`rounded px-1.5 text-xs tabular-nums ${s === 'Needs attention' && count ? 'bg-amber-100 text-amber-900' : 'bg-current/10'}`}>{count}</span></button>;
              })}
            </div>
            <div className="flex w-full flex-wrap gap-2 lg:w-auto">
              <select aria-label="Filter by channel type" className="rounded-md border bg-background px-2 py-1.5 text-sm" value={kindFilter} onChange={e => setKindFilter(e.target.value)}>
                <option value="">All types</option>
                <option value="Store">Direct orders</option><option value="File">File exchange</option>
                <option value="Marketplace">Marketplace</option><option value="Catalog">Catalog</option>
              </select>
              <div className="relative w-full sm:min-w-52 sm:flex-1 lg:w-56"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground"/>
              <Input aria-label="Search channels" placeholder="Search channels" value={query} onChange={e => setQuery(e.target.value)} className="pl-9"/></div></div>
          </div>
          {account && <div className="flex items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2 text-sm">
            {records.find(r => r.c.id === account)?.name || 'This channel is unavailable in this store.'}
            <Button size="sm" variant="outline" onClick={showAll}>Show all channels</Button>
          </div>}
          {filter === 'On' && <div className="flex items-center justify-between gap-2 border-b px-4 py-2 text-sm" data-testid="channels-on">
            Channels switched on, including any that need attention
            <Button size="sm" variant="outline" onClick={showAll}>Show all channels</Button>
          </div>}
          {!visible.length ? <div className="mx-auto max-w-md space-y-3 p-8 text-center">
            <Store className="mx-auto h-8 w-8 text-muted-foreground"/>
            <h2 className="font-medium">{connections.length ? 'No matching channels' : 'Add your first sales channel'}</h2>
            <p className="text-sm text-muted-foreground">{connections.length ? 'Try a different name or status.' : manage ? 'Choose a store, marketplace or catalog. You can also add a channel that uses spreadsheets.' : 'A channel manager can connect your sales accounts here.'}</p>
            {connections.length ? <Button variant="outline" onClick={showAll}>Clear filters</Button> : manage && <Button onClick={add}>Choose a channel</Button>}
          </div> : <ul className="divide-y">
            {visible.map(({ c, p, name, issue, kind, state }) => {
              const files = kind === 'File';
              const native = files || kind === 'Store';
              const feed = kind === 'Catalog' || p?.config_schema.capabilities?.feed;
              const feedOnly = kind === 'Catalog' && (c.config?.connect_method ?? 'feed') === 'feed';
              const syncs = [c.sync_orders && 'Orders',c.sync_inventory && 'Stock',c.sync_listings && 'Listings'].filter(Boolean).join(' · ');
              const busy = !!busyId;
              return <li key={c.id} className="space-y-3 p-4 sm:px-5 sm:py-5">
                <div className="grid items-center gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(145px,0.8fr)_130px_356px]">
                  <div className="flex min-w-0 items-center gap-3">
                    {badge(kind)}
                    <div className="min-w-0"><h2 className="break-words text-sm font-semibold">{name}</h2>
                      <p className="text-xs text-muted-foreground">{p?.name && p.name !== name ? p.name + ' · ' : ''}{kind === 'File' ? 'File exchange' : kind}</p>
                    </div>
                  </div>
                  <div className="text-sm">
                    <p>{files ? 'Orders and inventory' : kind === 'Store' ? 'Direct orders' : feedOnly ? 'Hosted feed' : syncs || 'Sync off'}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{files ? bufferPct(c.inventory_buffer_pct) + '% stock buffer' : kind === 'Store' ? 'Shared stock' : c.last_push_at ? 'Last push ' + localeDateTime(c.last_push_at) : 'No push recorded'}</p>
                  </div>
                  <div><Badge variant={issue ? 'warn' : c.is_active ? 'good' : 'neutral'}>{state}</Badge></div>
                  <div className="flex flex-wrap items-center gap-2 xl:justify-end">
                    {c.is_active && files && <Button size="sm" variant="outline" asChild><Link to={channelLink('/channels/daily',c.id)}>Daily files<ArrowRight className="ml-2 h-3.5 w-3.5"/></Link></Button>}
                    {c.is_active && kind !== 'Catalog' && readOrders && c.platform_code !== 'custom' &&
                      <Button size="sm" variant="outline" asChild><Link to={'/orders?channel='+encodeURIComponent(c.platform_code)}>{connections.filter(x => x.platform_code === c.platform_code).length > 1 ? 'Platform orders' : 'Orders'}</Link></Button>}
                    {c.is_active && kind === 'Catalog' && c.platform_code !== 'google_shopping' && hasPerm('marketing.read') && canAccess('connectors') &&
                      <Button size="sm" variant="outline" asChild><Link to={META_ROUTES.catalog}>Meta catalog</Link></Button>}
                    {manage && c.is_active && kind !== 'Store' && <Button size="sm" variant="outline" asChild><Link to={channelLink('/channels/mapping',c.id)}>Map SKUs</Link></Button>}
                    {manage && !c.is_active && p && <Button size="sm" variant="outline" onClick={() => openConfigure(p,c)}>Review settings</Button>}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={'Actions for '+name} disabled={busy}>
                        {busyId === c.id ? <Loader2 className="h-4 w-4 animate-spin"/> : <MoreHorizontal className="h-4 w-4"/>}
                      </Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-52">
                        {c.is_active && c.platform_code === 'offline' && hasPerm('orders.manage') &&
                          <DropdownMenuItem asChild><Link to="/orders/new"><Plus className="mr-2 h-4 w-4"/>Create order</Link></DropdownMenuItem>}
                        {manage && p && <DropdownMenuItem onSelect={() => openConfigure(p,c)}><Settings2 className="mr-2 h-4 w-4"/>Configure</DropdownMenuItem>}
                        {manage && c.is_active && files && <DropdownMenuItem asChild><Link to={channelLink('/channels/import',c.id)}><ClipboardList className="mr-2 h-4 w-4"/>Register imports</Link></DropdownMenuItem>}
                        <DropdownMenuItem onSelect={() => logFor(c.id)}><ClipboardList className="mr-2 h-4 w-4"/>Sync activity</DropdownMenuItem>
                        {manage && !native && p && <>
                          <DropdownMenuItem onSelect={() => test(c)}><CheckCircle2 className="mr-2 h-4 w-4"/>Test connection</DropdownMenuItem>
                          {!feedOnly && <DropdownMenuItem disabled={!c.is_active || !c.sync_inventory} onSelect={() => sync(c)}><RefreshCw className="mr-2 h-4 w-4"/>Sync stock</DropdownMenuItem>}
                          {feed && <DropdownMenuItem onSelect={() => getFeed(c)}><Rss className="mr-2 h-4 w-4"/>{c.feed_url ? 'Copy feed URL' : 'Create feed URL'}</DropdownMenuItem>}
                          {c.feed_url && <DropdownMenuItem onSelect={() => rotateFeed(c)}>Regenerate feed URL</DropdownMenuItem>}
                        </>}
                        {manage && <><DropdownMenuSeparator/><DropdownMenuItem className="text-destructive" onSelect={() => setDisconnect(c)}><Trash2 className="mr-2 h-4 w-4"/>Disconnect</DropdownMenuItem></>}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
                {issue && <div className="flex items-start gap-2 break-words rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-950"><AlertTriangle className="h-4 w-4 shrink-0"/>{issue}</div>}
              </li>;
            })}
          </ul>}
        </CardContent>
      </Card>

      {/* Recent sync activity */}
      <Card>
        <CardContent className="scroll-mt-20 p-5" id="channel-history">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 font-semibold"><ClipboardList className="h-4 w-4" />Recent sync activity</h2>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <select aria-label="Activity by channel" className="max-w-52 rounded-md border bg-background px-2 py-1.5" value={activity || account}
                onChange={e => { setActivity(e.target.value); if (account) setParams({}); }}>
                <option value="">All channels</option>
                {records.map(r => <option key={r.c.id} value={r.c.id}>{r.name}</option>)}
              </select>
              <label className="inline-flex items-center gap-2"><input type="checkbox" checked={failedOnly} onChange={e => setFailedOnly(e.target.checked)}/>Issues only</label>
            </div>
          </div>
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading</p>
          ) : logIssue ? <p role="alert">Activity unavailable. Refresh to try again.</p> : !history.length ? (
            <p className="text-sm text-muted-foreground">No matching runs in the latest 50 events. File imports appear under Daily files.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground border-b">
                  <tr><th className="py-2 pr-4">When</th><th className="pr-4">Channel</th><th className="pr-4">Run</th><th className="pr-4">Status</th><th className="pr-4 text-right">Accepted</th><th className="text-right">Refused</th></tr>
                </thead>
                <tbody>
                  {history.map((l) => {
                    const why = l.status !== 'success' ? logError(l) : '';
                    return (
                      <tr key={l.id} className="border-b last:border-0 align-top">
                        <td className="py-2 pr-4 whitespace-nowrap">{localeDateTime(l.created_at)}</td>
                        <td className="py-2 pr-4">{nameOf(l.channel_id, l.platform_code)}</td>
                        <td className="py-2 pr-4">{l.direction}</td>
                        <td className="py-2 pr-4">
                          <span className={`px-2 py-0.5 rounded text-xs ${l.status === 'success' ? 'bg-green-100 text-green-700' : l.status === 'partial' ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'}`}>{l.status}</span>
                          {why && <div className="mt-1 max-w-xs break-words text-xs text-red-700">{why}</div>}
                        </td>
                        <td className="py-2 pr-4 text-right tabular-nums">{l.items_ok ?? 0} of {l.items_total ?? 0}</td>
                        <td className="py-2 text-right tabular-nums text-red-600">{l.items_error || 0}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      </>}
      <Dialog open={pick && manage} onOpenChange={v => { setPick(v); if (!v) setFind(''); }}>
        <DialogContent className="max-h-[90vh] w-[94vw] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add a sales channel</DialogTitle>
            <DialogDescription>Choose a platform enabled for this store. For another seller portal, choose Custom channel.</DialogDescription>
          </DialogHeader>
          <Input autoFocus aria-label="Find a platform" placeholder="Search platforms" value={find} onChange={e => setFind(e.target.value)}/>
          {loading ? <p>Loading platforms…</p> : problem ? <p role="alert">{problem}</p> :
            <div className="space-y-2">
              {choices.map(p => {
                const kind = channelKind(p.code, undefined, p.config_schema);
                return <button key={p.code} className="flex w-full items-center gap-3 rounded-xl border p-3 text-left hover:border-primary hover:bg-muted/50" onClick={() => openConfigure(p)}>
                  {badge(kind)}
                  <span className="min-w-0 flex-1"><strong className="block text-sm">{p.name}</strong>
                    <span className="block text-xs text-muted-foreground">{p.code === 'custom' ? 'Give a file-based sales source its own name and order register.' : connections.some(c => c.platform_code === p.code) ? 'Add another account with a distinct name and its own SKU mappings.' : guides[kind].note}</span></span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground"/>
                </button>;
              })}
              {!choices.length && <p className="py-6 text-center text-sm text-muted-foreground">No available platform matches. Check your existing connections or clear the search.</p>}
            </div>}
        </DialogContent>
      </Dialog>
      <Dialog open={!!disconnect && manage} onOpenChange={o => { if (!o && !busyId) setDisconnect(null); }}>
        <DialogContent className="w-[94vw] max-w-md">
          <DialogHeader>
            <DialogTitle>Disconnect {disconnect?.display_name || disconnect?.platform_code}?</DialogTitle>
            <DialogDescription>Pause this account to keep its history, SKU mappings and stock limits. Disconnecting permanently removes the account and its mappings and limits. Reconnecting creates a separate account and may allow duplicate imports.</DialogDescription>
          </DialogHeader>
          <DialogFooter><Button variant="outline" disabled={!!busyId} onClick={() => setDisconnect(null)}>Cancel</Button>
            {disconnect?.is_active && <Button disabled={!!busyId} onClick={() => { setDisconnect(null); void act(disconnect, 'Pause', async () => {
              await channelsAPI.updateConnection(disconnect.id, { is_active: false });
              toast({ title: 'Channel paused' });
              await load();
            }); }}>Pause instead</Button>}
            <Button variant="destructive" disabled={!!busyId} onClick={() => disconnect && remove(disconnect)}>Disconnect channel</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!dialogPlatform && manage} onOpenChange={(o) => { if (!o && !saving) { setDialogPlatform(null); setEditing(null); setForm({}); } }}>
        <DialogContent className="w-[94vw] max-w-lg max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            {!editing && <button type="button" disabled={saving} className="mb-2 flex items-center gap-1 text-xs text-muted-foreground" onClick={() => {setDialogPlatform(null);setPick(true);setForm({});}}><ArrowLeft className="h-3 w-3"/>All platforms</button>}
            <DialogTitle>{editing ? 'Configure' : 'Add'} {dialogPlatform?.name}</DialogTitle>
            <DialogDescription>{dialogPlatform && guides[channelKind(dialogPlatform.code,editing?.config,dialogPlatform.config_schema)].note}</DialogDescription>
          </DialogHeader>
          {dialogPlatform && (
            <div className="space-y-4">
              {validation && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">{validation}</p>}
              {!fileSetup && dialogPlatform.api_docs_url?.startsWith('https://') && <a className="inline-flex items-center gap-1 text-sm text-primary" href={dialogPlatform.api_docs_url} target="_blank" rel="noreferrer">Setup guide <ExternalLink className="h-3 w-3"/></a>}
              {!fileSetup && dialogPlatform.config_schema.note && (
                <p className="text-xs bg-amber-50 text-amber-800 rounded p-2 border border-amber-200">{dialogPlatform.config_schema.note}</p>
              )}
              <div>
                <Label htmlFor="channel-name">Display name</Label>
                <Input id="channel-name" placeholder="Name shown to staff" value={form.display_name || ''} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
              </div>

              {dialogPlatform.code === 'custom' && <div><Label htmlFor="channel-notes">Notes (optional)</Label>
                <Input id="channel-notes" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })}/></div>}
              {fileSetup && (editing || dialogPlatform.code !== 'custom') && <div>
                <Label htmlFor="buffer">Stock buffer (%)</Label>
                <Input id="buffer" type="number" min={0} max={100} step={1} value={form.inventory_buffer_pct}
                  onChange={e => setForm({ ...form, inventory_buffer_pct: e.target.value })} />
                <p className="mt-1 text-xs text-muted-foreground">Hold back this percentage of available stock from the seller file.</p>
              </div>}
              {!fileSetup && (dialogPlatform.config_schema.fields ?? []).map((f) => (
                <div key={f.key}>
                  <Label htmlFor={'channel-'+f.key}>{f.label}{f.required && <span className="text-red-500"> *</span>}</Label>
                  {f.type === 'select' ? (
                    <Select value={form[f.key] ?? ''} onValueChange={(v) => setForm({ ...form, [f.key]: v })}>
                      <SelectTrigger id={'channel-'+f.key}><SelectValue placeholder="Select…" /></SelectTrigger>
                      <SelectContent>
                        {(f.options ?? []).map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      id={'channel-'+f.key} type={f.secret ? 'password' : 'text'}
                      value={form[f.key] ?? ''}
                      placeholder={f.secret && editing?.credentials?.[f.key]?.set ? `•••• ${editing.credentials[f.key].preview} (leave blank to keep)` : ''}
                      onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                    />
                  )}
                </div>
              ))}

              {/* Pausing keeps the connection, its credentials and its mappings, and stops every push and pull. */}
              {editing && (
                <label className="flex items-start justify-between gap-3 rounded-md border p-3 text-sm">
                  <span>
                    <span className="font-medium">Selling on this channel</span>
                    <span className="block text-xs text-muted-foreground">
                      {form.is_active ? 'Enabled for this store.' : 'Paused. Settings and SKU mappings are kept.'}
                    </span>
                  </span>
                  <Switch checked={!!form.is_active} onCheckedChange={(v) => setForm({ ...form, is_active: v })} />
                </label>
              )}

              {/* A native channel has nothing to sync, no oversell risk to buffer
                  against and no schedule to run; showing those controls only
                  implied a sync that never happens. */}
              {!isNative(dialogPlatform.code, editing?.config, dialogPlatform.config_schema) && (
                <>
                  <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
                    <label className="flex items-center gap-2 text-sm"><Switch checked={!!form.sync_inventory} onCheckedChange={(v) => setForm({ ...form, sync_inventory: v })} /> Stock</label>
                    <label className="flex items-center gap-2 text-sm"><Switch checked={!!form.sync_listings} onCheckedChange={(v) => setForm({ ...form, sync_listings: v })} /> Listings</label>
                    <label className="flex items-center gap-2 text-sm"><Switch checked={!!form.sync_orders} onCheckedChange={(v) => setForm({ ...form, sync_orders: v })} /> Orders</label>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <Label>Safety buffer %</Label>
                      <Input type="number" min={0} max={100} step={1} value={form.inventory_buffer_pct ?? 0} onChange={(e) => setForm({ ...form, inventory_buffer_pct: e.target.value })} />
                      <p className="text-[11px] text-muted-foreground mt-1">Hold back this share of stock from the channel to avoid overselling. Whole numbers, 0 to 100.</p>
                    </div>
                    <div>
                      <Label>Push schedule (cron)</Label>
                      <Input value={form.push_schedule ?? ''} onChange={(e) => setForm({ ...form, push_schedule: e.target.value })} />
                    </div>
                    {form.sync_orders && (
                      <div>
                        <Label>Order pull schedule (cron)</Label>
                        <Input value={form.pull_schedule ?? ''} onChange={(e) => setForm({ ...form, pull_schedule: e.target.value })} />
                      </div>
                    )}
                  </div>
                </>
              )}
              {editing && <WarehouseSteps key={editing.id} connectionId={editing.id} />}
              {editing && <ChannelCosts key={`costs-${editing.id}`} connectionId={editing.id} startOpen={openCosts} />}
            </div>
          )}
          <DialogFooter>
            <Button disabled={saving} variant="outline" onClick={() => { setDialogPlatform(null); setEditing(null); setForm({}); }}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Add channel'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
