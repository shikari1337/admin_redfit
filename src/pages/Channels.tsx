import { useEffect, useState } from 'react';
import { channelsAPI } from '../services/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { Link } from 'react-router-dom';
import { localeDateTime } from '../utils/date';
import { META_ROUTES } from './panels/marketing/meta/routes';
import ChannelDoorsPanel, { CONNECTED_AS } from '../components/channels/ChannelDoorsPanel';
import { getChannelDoors, type ChannelDoors } from '../lib/v2/flow';
import { useAuth } from '../contexts/AuthContext';
import {
  Plug, RefreshCw, Trash2, Settings2, Rss, CheckCircle2, XCircle, Link2, ExternalLink, ClipboardList, Upload,
  AlertTriangle, Loader2, Workflow, FilePlus2,
} from 'lucide-react';

interface FieldDef { key: string; label: string; type: string; required?: boolean; secret?: boolean; default?: string; options?: string[]; }
interface Platform {
  code: string; name: string; platform_type: 'marketplace' | 'listing' | 'social' | 'offline' | 'online';
  icon_url?: string; api_docs_url?: string;
  config_schema: { fields?: FieldDef[]; capabilities?: Record<string, boolean>; note?: string; adapter?: string; native?: boolean };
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

const TYPE_BADGE: Record<string, string> = {
  marketplace: 'bg-blue-100 text-blue-700',
  listing: 'bg-green-100 text-green-700',
  social: 'bg-purple-100 text-purple-700',
  online: 'bg-indigo-100 text-indigo-700',
  offline: 'bg-amber-100 text-amber-800',
};
const typeBadge = (t: string) => TYPE_BADGE[t] || 'bg-gray-100 text-gray-700';
const initials = (n: string) => n.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
const isCatalog = (code: string) => ['google_shopping', 'facebook_catalog', 'whatsapp_catalog'].includes(code);

// NATIVE channels have no external API and none is wanted: the online store
// (its stock IS the pool), the offline/manual channel, and owner-created custom
// channels. Mirrors commerce domain/channels/registry.rs NATIVE_PLATFORMS: they are
// never pushed and never tested, so offering "Test" / "Sync now" here only ever
// produced a failure for a channel that is working exactly as designed.
const NATIVE_CODES = ['online_store', 'offline', 'custom'];
const isNative = (code: string, config?: Record<string, any>, schema?: Platform['config_schema']) =>
  NATIVE_CODES.includes(code) || schema?.native === true || config?.native === true || config?.custom === true;
const NATIVE_HELP: Record<string, string> = {
  online_store: 'Your own website, already selling. Nothing syncs: its stock is the shared pool and its orders are in Orders.',
  offline: 'No API to sync. Record its sales with Manual Order and its stock with a ledgered adjustment; both count here.',
  custom: "No API to sync. Upload this channel's stock or order file on Excel Import.",
};
const nativeHelp = (code: string) => NATIVE_HELP[code] ?? NATIVE_HELP.custom;

export default function Channels() {
  const { toast } = useToast();
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogPlatform, setDialogPlatform] = useState<Platform | null>(null);
  const [editing, setEditing] = useState<Connection | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [saving, setSaving] = useState(false);
  // The connection an action (test, sync, feed, remove) is running on, so its buttons show it and cannot double fire.
  const [busyId, setBusyId] = useState<string | null>(null);
  // FLOW-12 (plan 35 section 8a): how each connection works (plugin, files or mixed), read per connection.
  const { hasPerm } = useAuth();
  const [doors, setDoors] = useState<Record<string, ChannelDoors>>({});
  const [howOpen, setHowOpen] = useState<Connection | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customNotes, setCustomNotes] = useState('');
  const [customBusy, setCustomBusy] = useState(false);

  const readDoors = async (list: Connection[]) => {
    const out: Record<string, ChannelDoors> = {};
    await Promise.all(list.map(async (c) => { try { out[c.id] = await getChannelDoors(c.id); } catch { /* an older server has no doors: the card simply shows no mode */ } }));
    setDoors(out);
  };

  const addCustom = async () => {
    setCustomBusy(true);
    try {
      await channelsAPI.createCustomChannel(customName.trim(), customNotes.trim() || undefined);
      toast({ title: 'Channel added', description: customName.trim() });
      setCustomOpen(false); setCustomName(''); setCustomNotes('');
      await load();
    } catch (e: any) {
      toast({ title: 'The channel was not added', description: errText(e, 'Try again.'), variant: 'destructive' });
    } finally { setCustomBusy(false); }
  };

  const load = async () => {
    setLoading(true);
    const [p, c, l] = await Promise.all([
      channelsAPI.getPlatforms(), channelsAPI.getConnections(), channelsAPI.getLogs({ limit: 50 }),
    ]);
    setPlatforms(p); setConnections(c); setLogs(l); setLoading(false);
    void readDoors(c);
  };
  useEffect(() => { load(); }, []);

  const connFor = (code: string) => connections.find((c) => c.platform_code === code);

  const openConfigure = (platform: Platform, conn?: Connection) => {
    setDialogPlatform(platform);
    setEditing(conn ?? null);
    // A native channel never pushes, so it is created with the sync flags OFF
    // and no schedule — the row then says what it actually does.
    const native = isNative(platform.code, conn?.config, platform.config_schema);
    const base: Record<string, any> = {
      display_name: conn?.display_name ?? platform.name,
      is_active: conn?.is_active ?? true,
      sync_inventory: conn?.sync_inventory ?? !native,
      sync_listings: conn?.sync_listings ?? (!native && isCatalog(platform.code)),
      sync_orders: conn?.sync_orders ?? false,
      inventory_buffer_pct: bufferPct(conn?.inventory_buffer_pct ?? 0),
      push_schedule: conn?.push_schedule ?? (native ? '' : '*/15 * * * *'),
      pull_schedule: conn?.pull_schedule ?? (native ? '' : '*/30 * * * *'),
    };
    for (const f of platform.config_schema.fields ?? []) {
      base[f.key] = f.secret ? '' : (conn?.config?.[f.key] ?? f.default ?? '');
    }
    setForm(base);
  };

  const save = async () => {
    if (!dialogPlatform) return;
    setSaving(true);
    try {
      const fields: Record<string, any> = {};
      for (const f of dialogPlatform.config_schema.fields ?? []) {
        // Skip empty secret fields on edit → keeps the stored value
        if (f.secret && (form[f.key] === '' || form[f.key] === undefined)) continue;
        fields[f.key] = form[f.key];
      }
      const native = isNative(dialogPlatform.code, editing?.config, dialogPlatform.config_schema);
      const payload: Record<string, any> = {
        platform_code: dialogPlatform.code,
        display_name: form.display_name,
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
      if (editing) await channelsAPI.updateConnection(editing.id, payload);
      else await channelsAPI.createConnection(payload);
      toast({ title: editing ? 'Channel updated' : 'Channel connected' });
      setDialogPlatform(null); setEditing(null);
      await load();
    } catch (e: any) {
      toast({ title: 'Save failed', description: errText(e, 'Please try again.'), variant: 'destructive' });
    } finally { setSaving(false); }
  };

  /** Runs one action on a connection with its buttons held, and says what went wrong instead of failing silently. */
  const act = async (conn: Connection, what: string, fn: () => Promise<void>) => {
    if (busyId) return;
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
        ? nativeHelp(conn.platform_code)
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
    if (!confirm(`Disconnect ${conn.display_name || conn.platform_code}? Its SKU mappings will be removed too.`)) return;
    return act(conn, 'Disconnect', async () => {
      await channelsAPI.deleteConnection(conn.id);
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
      await navigator.clipboard.writeText(conn.feed_url).catch(() => {});
      toast({ title: 'Feed URL copied', description: conn.feed_url });
      return;
    }
    const res = await channelsAPI.rotateFeedToken(conn.id);
    if (res?.feed_url) {
      await navigator.clipboard.writeText(res.feed_url).catch(() => {});
      toast({ title: 'Feed URL copied', description: res.feed_url });
      await load();
    }
  });
  // Explicit, separate action for actually invalidating the old URL.
  const rotateFeed = (conn: Connection) => {
    if (!confirm('Make a NEW feed URL? If the current one is already added in Google Merchant Center or Meta Commerce Manager, it stops working there until you replace it.')) return;
    return act(conn, 'New feed URL', async () => {
      const res = await channelsAPI.rotateFeedToken(conn.id);
      if (res?.feed_url) {
        await navigator.clipboard.writeText(res.feed_url).catch(() => {});
        toast({ title: 'New feed URL copied', description: 'Replace it in Merchant Center or Commerce Manager too.' });
        await load();
      }
    });
  };

  const enabledCount = connections.filter((c) => c.is_active).length;
  const pausedCount = connections.length - enabledCount;
  const ownChannels = connections.filter((c) => !platforms.some((p) => p.code === c.platform_code));
  const nameOf = (id?: string, code?: string) => {
    const c = id ? connections.find((x) => x.id === id) : undefined;
    return c?.display_name || c?.platform_code || code || '';
  };
  // What to act on first: an active, API-synced channel whose last push failed, or whose newest run failed.
  const attention = connections
    .filter((c) => c.is_active && !isNative(c.platform_code, c.config))
    .map((c) => {
      const newest = logs.find((l) => l.channel_id === c.id && l.direction !== 'test');
      const failedRun = newest && (newest.status === 'failed' || newest.status === 'partial') ? newest : undefined;
      const reason = c.last_error || (failedRun ? (logError(failedRun) || `The last ${failedRun.direction ?? 'sync'} run ${failedRun.status === 'partial' ? 'was only partly accepted' : 'failed'}.`) : '');
      return { conn: c, reason, when: failedRun?.created_at ?? c.last_push_at };
    })
    .filter((a) => a.reason);
  const platformOf = (code: string) => platforms.find((p) => p.code === code);

  return (
    <div className="p-4 sm:p-6 space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold flex items-center gap-2"><Plug className="h-6 w-6" /> Multi-Channel Sync</h1>
          <p className="text-sm text-muted-foreground">
            Sync stock and listings to marketplaces and catalog channels.
            {!loading && connections.length > 0 && <> {enabledCount} active{pausedCount > 0 ? `, ${pausedCount} paused` : ''}.</>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasPerm('channels.manage') && (
            <Button variant="outline" onClick={() => setCustomOpen(true)}><FilePlus2 className="h-4 w-4 mr-2" /> Connect with files</Button>
          )}
          <Button asChild variant="outline"><Link to="/channels/mapping"><Link2 className="h-4 w-4 mr-2" /> Mapping</Link></Button>
        </div>
      </div>

      {/* What to act on first: channels whose last push or newest run failed. */}
      {!loading && attention.length > 0 && (
        <Card className="border-red-200 bg-red-50">
          <CardContent className="p-4 space-y-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-red-900">
              <AlertTriangle className="h-4 w-4" /> {attention.length} channel{attention.length === 1 ? ' needs' : 's need'} attention
            </h2>
            <ul className="space-y-2">
              {attention.map(({ conn, reason, when }) => {
                const p = platformOf(conn.platform_code);
                return (
                  <li key={conn.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-white p-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-gray-900">{conn.display_name || p?.name || conn.platform_code}</div>
                      <div className="break-words text-xs text-red-700">{reason}</div>
                      {when && <div className="text-[11px] text-gray-500">{localeDateTime(when)}</div>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {p && <Button size="sm" variant="outline" onClick={() => openConfigure(p, conn)}><Settings2 className="h-3.5 w-3.5 mr-1" /> Configure</Button>}
                      <Button size="sm" variant="outline" disabled={busyId === conn.id} onClick={() => test(conn)}><CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Test</Button>
                      <Button size="sm" disabled={busyId === conn.id} onClick={() => sync(conn)}>
                        {busyId === conn.id ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 mr-1" />} Sync now
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading channels</p>
      ) : platforms.length === 0 ? (
        <Card><CardContent className="p-6 text-sm text-muted-foreground">
          No channels have been enabled by the platform administrator yet. Ask your super admin to enable channels in the platform Channels registry.
        </CardContent></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {platforms.map((p) => {
            const conn = connFor(p.code);
            const native = isNative(p.code, conn?.config, p.config_schema);
            return (
              <Card key={p.code} className="overflow-hidden">
                <CardContent className="p-5 space-y-3">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-lg bg-gray-100 flex items-center justify-center font-semibold text-gray-600">
                        {p.icon_url ? <img src={p.icon_url} alt="" className="h-6 w-6" /> : initials(p.name)}
                      </div>
                      <div>
                        <div className="font-medium">{p.name}</div>
                        <span className={`text-xs px-2 py-0.5 rounded ${typeBadge(p.platform_type)}`}>{p.platform_type}</span>
                      </div>
                    </div>
                    {conn && (conn.is_active
                      ? <Badge className="bg-green-100 text-green-700">Connected</Badge>
                      : <Badge variant="secondary">Paused</Badge>)}
                  </div>
                  {(p.code === 'facebook_catalog' || p.code === 'whatsapp_catalog') && (
                    <Link to={META_ROUTES.catalog} className="block text-xs font-medium text-primary hover:underline">Open Meta catalog</Link>
                  )}

                  {conn ? (
                    <>
                      <ModeChips conn={conn} doors={doors[conn.id]} logs={logs} onOpen={() => setHowOpen(conn)} />
                      <div className="text-xs text-muted-foreground space-y-1">
                        {native ? (
                          <div>{nativeHelp(p.code)}</div>
                        ) : (
                          <>
                            <div>Sync: {[conn.sync_inventory && 'Stock', conn.sync_listings && 'Listings', conn.sync_orders && 'Orders'].filter(Boolean).join(', ') || 'none'}</div>
                            {bufferPct(conn.inventory_buffer_pct) > 0 && <div>Safety buffer: {bufferPct(conn.inventory_buffer_pct)}%</div>}
                            {conn.last_push_at && <div>Last push: {localeDateTime(conn.last_push_at)}</div>}
                            {conn.last_error && <div className="text-red-600 flex items-start gap-1 break-words"><XCircle className="mt-0.5 h-3 w-3 shrink-0" /> {conn.last_error}</div>}
                          </>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button size="sm" variant="outline" onClick={() => openConfigure(p, conn)}><Settings2 className="h-3.5 w-3.5 mr-1" /> Configure</Button>
                        {/* Test / Sync now are meaningless on a native channel: there is
                            no endpoint behind them. They used to report a failure for a
                            channel that was working exactly as designed. */}
                        {!native && <Button size="sm" variant="outline" disabled={busyId === conn.id} onClick={() => test(conn)}><CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Test</Button>}
                        {!native && (
                          <Button size="sm" variant="outline" disabled={busyId === conn.id} onClick={() => sync(conn)}>
                            {busyId === conn.id ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5 mr-1" />} Sync now
                          </Button>
                        )}
                        {native && p.code !== 'online_store' &&
                          <Button size="sm" variant="outline" asChild><Link to="/channels/import"><Upload className="h-3.5 w-3.5 mr-1" /> Import file</Link></Button>}
                        {!native && (isCatalog(p.code) || p.config_schema.capabilities?.feed) &&
                          <Button size="sm" variant="outline" disabled={busyId === conn.id} onClick={() => getFeed(conn)}><Rss className="h-3.5 w-3.5 mr-1" /> Feed URL</Button>}
                        <Button size="sm" variant="ghost" className="text-red-600" disabled={busyId === conn.id} onClick={() => remove(conn)} aria-label="Disconnect"><Trash2 className="h-3.5 w-3.5" /></Button>
                      </div>
                      {!native && conn.feed_url && (
                        <div className="text-xs bg-gray-50 rounded p-2 border space-y-1">
                          <div className="break-all">{conn.feed_url}</div>
                          <button
                            type="button"
                            onClick={() => rotateFeed(conn)}
                            className="text-red-600 hover:underline"
                          >
                            Regenerate (breaks the URL above)
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="space-y-2 pt-1">
                      {native && <p className="text-xs text-muted-foreground">{nativeHelp(p.code)}</p>}
                      <div className="flex items-center justify-between">
                        {p.api_docs_url
                          ? <a href={p.api_docs_url} target="_blank" rel="noreferrer" className="text-xs text-primary flex items-center gap-1">Docs <ExternalLink className="h-3 w-3" /></a>
                          : <span />}
                        <Button size="sm" onClick={() => openConfigure(p)}>
                          <Plug className="h-3.5 w-3.5 mr-1" /> {native ? 'Add channel' : 'Connect'}
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Channels the owner created themselves (on Excel Import) have no
          registry platform, so the grid above could never show them; they were
          invisible everywhere except the import wizard's dropdown. */}
      {ownChannels.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-medium text-sm text-muted-foreground">Your own channels</h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {ownChannels.map((conn) => (
              <Card key={conn.id}>
                <CardContent className="p-5 space-y-3">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-lg bg-gray-100 flex items-center justify-center font-semibold text-gray-600">
                        {initials(conn.display_name || conn.platform_code)}
                      </div>
                      <div>
                        <div className="font-medium">{conn.display_name || conn.platform_code}</div>
                        <span className={`text-xs px-2 py-0.5 rounded ${typeBadge('offline')}`}>custom</span>
                      </div>
                    </div>
                    {conn.is_active ? <Badge className="bg-green-100 text-green-700">Active</Badge> : <Badge variant="secondary">Paused</Badge>}
                  </div>
                  <ModeChips conn={conn} doors={doors[conn.id]} logs={logs} onOpen={() => setHowOpen(conn)} />
                  <div className="text-xs text-muted-foreground">{nativeHelp('custom')}</div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button size="sm" variant="outline" asChild><Link to="/channels/import"><Upload className="h-3.5 w-3.5 mr-1" /> Import file</Link></Button>
                    <Button size="sm" variant="ghost" className="text-red-600" disabled={busyId === conn.id} onClick={() => remove(conn)} aria-label="Disconnect"><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Recent sync activity */}
      <Card>
        <CardContent className="p-5">
          <h2 className="font-medium flex items-center gap-2 mb-3"><ClipboardList className="h-4 w-4" /> Recent sync activity</h2>
          {loading ? (
            <p className="text-sm text-muted-foreground">Loading</p>
          ) : logs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sync runs yet. Runs appear here after Test, Sync now or the scheduled push.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground border-b">
                  <tr><th className="py-2 pr-4">When</th><th className="pr-4">Channel</th><th className="pr-4">Run</th><th className="pr-4">Status</th><th className="pr-4 text-right">Accepted</th><th className="text-right">Refused</th></tr>
                </thead>
                <tbody>
                  {logs.map((l) => {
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

      {/* How one channel works: the door of each step, and the profile (FLOW-12). */}
      <Dialog open={!!howOpen} onOpenChange={(o) => { if (!o) setHowOpen(null); }}>
        <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
          <DialogHeader><DialogTitle>How {howOpen?.display_name || howOpen?.platform_code} works</DialogTitle></DialogHeader>
          {howOpen && <ChannelDoorsPanel channelId={howOpen.id} name={howOpen.display_name || howOpen.platform_code} onChanged={() => void load()} />}
        </DialogContent>
      </Dialog>

      <Dialog open={customOpen} onOpenChange={(o) => { if (!o && !customBusy) setCustomOpen(false); }}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Connect a channel with files</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            For any channel, with or without an API. You upload the channel's order file and download the stock file it expects. The first time, you match the file's columns to ours.
          </p>
          <div className="space-y-3">
            <div><Label htmlFor="custom-name">Channel name</Label><Input id="custom-name" value={customName} maxLength={80} onChange={(e) => setCustomName(e.target.value)} placeholder="For example: Tata 1mg" /></div>
            <div><Label htmlFor="custom-notes">Note for your team (optional)</Label><Input id="custom-notes" value={customNotes} maxLength={300} onChange={(e) => setCustomNotes(e.target.value)} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCustomOpen(false)} disabled={customBusy}>Cancel</Button>
            <Button onClick={() => void addCustom()} disabled={customBusy || customName.trim().length < 2}>{customBusy ? 'Adding' : 'Add the channel'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Configure dialog */}
      <Dialog open={!!dialogPlatform} onOpenChange={(o) => { if (!o) { setDialogPlatform(null); setEditing(null); } }}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Configure' : 'Connect'} {dialogPlatform?.name}</DialogTitle>
          </DialogHeader>
          {dialogPlatform && (
            <div className="space-y-4">
              {dialogPlatform.config_schema.note && (
                <p className="text-xs bg-amber-50 text-amber-800 rounded p-2 border border-amber-200">{dialogPlatform.config_schema.note}</p>
              )}
              <div>
                <Label>Display name</Label>
                <Input value={form.display_name || ''} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
              </div>

              {(dialogPlatform.config_schema.fields ?? []).map((f) => (
                <div key={f.key}>
                  <Label>{f.label}{f.required && <span className="text-red-500"> *</span>}</Label>
                  {f.type === 'select' ? (
                    <Select value={form[f.key] ?? ''} onValueChange={(v) => setForm({ ...form, [f.key]: v })}>
                      <SelectTrigger><SelectValue placeholder="Select…" /></SelectTrigger>
                      <SelectContent>
                        {(f.options ?? []).map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      type={f.secret ? 'password' : 'text'}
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
                      {form.is_active ? 'On: stock and listings sync as set below.' : 'Paused: nothing is pushed or pulled until you turn it back on.'}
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
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setDialogPlatform(null); setEditing(null); }}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : editing ? 'Save' : 'Connect'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The connection's mode and health in two chips, and the way into how it works. */
function ModeChips({ conn, doors, logs, onOpen }: { conn: Connection; doors?: ChannelDoors; logs: SyncLog[]; onOpen: () => void }) {
  const newest = logs.find((l) => l.channel_id === conn.id && l.direction !== 'test');
  const failed = !!conn.last_error || (newest && (newest.status === 'failed' || newest.status === 'partial'));
  const health = !conn.is_active ? { text: 'Paused', cls: 'bg-gray-100 text-gray-700' }
    : failed ? { text: 'Needs attention', cls: 'bg-red-100 text-red-700' }
    : newest ? { text: 'Working', cls: 'bg-green-100 text-green-700' }
    : { text: 'Not run yet', cls: 'bg-amber-100 text-amber-800' };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {doors && <span className="rounded bg-blue-50 px-2 py-0.5 text-xs text-blue-700">{CONNECTED_AS[doors.connected_as] ?? doors.connected_as}</span>}
      <span className={`rounded px-2 py-0.5 text-xs ${health.cls}`}>{health.text}</span>
      <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={onOpen}><Workflow className="mr-1 h-3.5 w-3.5" /> How it works</Button>
    </div>
  );
}
