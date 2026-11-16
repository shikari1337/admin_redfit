import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, RefreshCw, Save } from 'lucide-react';
import { Btn, Chip, Field, SectionCard, SelectInput, TextInput } from '@/components/erp';
import { ErrorNote, Loading, Notice, useLoad, whyDisabled } from '@/pages/panels/erp/shared';
import { channelsAPI } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { errorText } from '../../lib/v2/erp';
import { saveBlob } from '../../lib/saveBlob';
import { formatDateTime } from '../../utils/date';
import {
  confirmChannelDispatch, downloadInventoryFile, downloadPriceFile, getChannelDoors, getChannelProfile, pullChannelOrders,
  pushChannelPrices, putChannelDoors, putChannelProfile,
  type ChannelDoor, type ChannelDoors, type ChannelProfile,
} from '../../lib/v2/flow';

/**
 * HOW ONE CHANNEL WORKS (program FLOW, plan 35 section 8a, "Orders from other channels"): a channel connects as an API
 * plugin, as files, or as both (mixed); this says which door each step uses (orders, stock, dispatch, price,
 * returns, settlement), when it last ran, lets a person move a step to its file, and holds the channel's profile
 * (who ships, whose invoice, the packing note, the manifest group).
 *
 * Reads `GET /commerce/channels/{id}/doors` and `/profile`; writes `PUT .../doors` and `PUT .../profile`
 * (`channels.manage`). The step buttons are `POST .../orders/pull`, `.../dispatch/confirm`, `.../prices/push` and the
 * price and stock file downloads. The legs a plugin does not declare can only go by file, and the page says why.
 */

export const CONNECTED_AS: Record<string, string> = { plugin: 'API plugin', custom: 'Files', mixed: 'Mixed: API and files' };
const DOOR_WORDS: Record<string, string> = { api: 'The channel\'s API', file: 'A file', panel: 'The channel\'s own panel' };
export const EVERY: Array<[number, string]> = [[0, 'By hand only'], [15, 'Every 15 minutes'], [30, 'Every 30 minutes'], [60, 'Every hour'], [120, 'Every 2 hours'], [360, 'Every 6 hours'], [720, 'Every 12 hours'], [1440, 'Once a day']];

/** The log direction the API door of a step writes (`channel_sync_logs.direction`), where one is recorded. */
const LOG_DIRECTION: Record<string, string> = { push_stock: 'push', pull_orders: 'order_pull', confirm_dispatch: 'dispatch', push_price: 'price' };
/** The file purpose a file door of a step records (`channel_imports.purpose`). */
const FILE_PURPOSE: Record<string, string> = { pull_orders: 'orders', read_returns: 'returns', read_settlement: 'settlement' };

const ChannelDoorsPanel: React.FC<{ channelId: string; name: string; onChanged?: () => void }> = ({ channelId, name, onChanged }) => {
  const { hasPerm } = useAuth();
  const canManage = hasPerm('channels.manage');
  const doors = useLoad(() => getChannelDoors(channelId), [channelId]);
  const profile = useLoad(() => getChannelProfile(channelId), [channelId]);
  const [logs, setLogs] = useState<any[]>([]);
  const [imports, setImports] = useState<any[]>([]);
  const [exportsList, setExports] = useState<any[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: 'good' | 'bad' | 'warn'; text: string } | null>(null);

  const readRuns = useCallback(() => {
    channelsAPI.getLogs({ channelId, limit: 100 } as any).then((l: any) => setLogs(Array.isArray(l) ? l : [])).catch(() => setLogs([]));
    channelsAPI.importHistory(channelId).then((l: any) => setImports(Array.isArray(l) ? l : [])).catch(() => setImports([]));
    channelsAPI.exportHistory(channelId).then((l: any) => setExports(Array.isArray(l) ? l : [])).catch(() => setExports([]));
  }, [channelId]);
  useEffect(() => { readRuns(); }, [readRuns]);

  const lastRan = (d: ChannelDoor): string => {
    let at: string | undefined;
    if (d.door === 'api' || d.door === 'panel') {
      const dir = LOG_DIRECTION[d.leg];
      at = dir ? logs.filter((l) => l.direction === dir && l.channel_id === channelId).map((l) => l.created_at).filter(Boolean).sort().pop() : undefined;
      if (!dir) return 'Not recorded';
    } else if (d.leg === 'push_stock') {
      at = exportsList.map((j) => j.created_at).filter(Boolean).sort().pop();
    } else if (FILE_PURPOSE[d.leg]) {
      at = imports.filter((i) => i.purpose === FILE_PURPOSE[d.leg] && i.status !== 'failed').map((i) => i.created_at).filter(Boolean).sort().pop();
    } else return 'Not recorded';
    return at ? formatDateTime(at, 'not recorded') : 'Never';
  };

  const apply = async (key: string, fn: () => Promise<ChannelDoors>) => {
    setBusy(key); setNote(null);
    try { await fn(); await doors.reload(); onChanged?.(); } catch (e) { setNote({ tone: 'bad', text: errorText(e) }); } finally { setBusy(null); }
  };

  const act = async (key: string, fn: () => Promise<string>) => {
    setBusy(key); setNote(null);
    try { setNote({ tone: 'good', text: await fn() }); readRuns(); } catch (e) { setNote({ tone: 'bad', text: errorText(e) }); } finally { setBusy(null); }
  };

  const d = doors.data;
  return (
    <div className="space-y-5">
      {note && <Notice tone={note.tone}>{note.text}</Notice>}
      <SectionCard
        title="Where each step goes"
        description={`For ${name}. A step goes through the channel's API when the plugin can do it, or by a file you upload or download. Mixed is fine: stock by API and orders by file, for example.`}
        action={d ? <Chip tone={d.connected_as === 'mixed' ? 'amber' : 'blue'}>{CONNECTED_AS[d.connected_as] ?? d.connected_as}</Chip> : undefined}
      >
        {doors.loading && !d ? <Loading label="Reading the channel's steps" /> : doors.error ? (
          <ErrorNote error={doors.error} what="The channel's steps" onRetry={() => void doors.reload()} />
        ) : d ? (
          <div className="space-y-4">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm">
                <thead>
                  <tr className="border-b border-gray-200 text-left text-xs text-gray-500">
                    <th className="py-2 pr-3 font-medium">Step</th><th className="px-2 font-medium">Goes by</th><th className="px-2 font-medium">Last ran</th><th className="pl-2 font-medium">Do it now</th>
                  </tr>
                </thead>
                <tbody>
                  {d.doors.map((x) => (
                    <tr key={x.leg} className="border-b border-gray-100 align-top last:border-0">
                      <td className="py-2 pr-3 font-medium text-gray-900">{x.label}</td>
                      <td className="px-2">
                        {x.declared ? (
                          <SelectInput aria-label={`How ${x.label} goes`} value={x.door === 'api' ? 'api' : 'file'} disabled={!canManage || busy === x.leg}
                            onChange={(e) => void apply(x.leg, () => putChannelDoors(channelId, { doors: { [x.leg]: e.target.value as 'api' | 'file' } }))} className="h-8">
                            <option value="api">The channel's API</option>
                            <option value="file">A file</option>
                          </SelectInput>
                        ) : (
                          <span className="text-gray-700">{DOOR_WORDS[x.door] ?? x.door}</span>
                        )}
                        {x.reason && <div className="mt-0.5 max-w-xs text-xs text-gray-500">{x.reason}</div>}
                      </td>
                      <td className="px-2 text-gray-700">{lastRan(x)}</td>
                      <td className="pl-2">
                        <div className="flex flex-wrap gap-1.5">
                          {x.leg === 'pull_orders' && (x.door === 'api'
                            ? <Btn size="sm" variant="outline" disabled={!canManage || busy === 'pull'} onClick={() => void act('pull', async () => {
                                const r = await pullChannelOrders(channelId); const p = r.report;
                                return p ? `Pulled ${p.pulled} orders: ${p.created.length} created, ${p.duplicates} already here, ${p.parked.length} waiting for a SKU match${p.error ? `. The channel said: ${p.error}` : ''}.` : 'Nothing was pulled.';
                              })}><RefreshCw className="h-3.5 w-3.5" />Pull orders</Btn>
                            : <Btn size="sm" variant="outline" asChild><Link to="/channels/daily">Upload the orders file</Link></Btn>)}
                          {x.leg === 'push_stock' && x.door !== 'api' && (
                            <Btn size="sm" variant="outline" disabled={busy === 'stock'} onClick={() => void act('stock', async () => { const f = await downloadInventoryFile(channelId); saveBlob(f.blob, f.fileName); return `Downloaded ${f.fileName}.`; })}><Download className="h-3.5 w-3.5" />Stock file</Btn>
                          )}
                          {x.leg === 'confirm_dispatch' && (x.door === 'api'
                            ? <Btn size="sm" variant="outline" disabled={!canManage || busy === 'dispatch'} onClick={() => void act('dispatch', async () => {
                                const r = (await confirmChannelDispatch(channelId)).result;
                                return r ? `Told the channel about ${r.ok} of ${r.total} parcels${r.error ? `, ${r.error} refused` : ''}.` : 'Nothing was waiting to be sent.';
                              })}>Tell the channel</Btn>
                            : <Btn size="sm" variant="outline" asChild><Link to="/channels/daily">Dispatch file</Link></Btn>)}
                          {x.leg === 'push_price' && (x.door === 'api'
                            ? <Btn size="sm" variant="outline" disabled={!canManage || busy === 'price'} onClick={() => void act('price', async () => {
                                const r = (await pushChannelPrices(channelId)).result;
                                return r ? `Sent ${r.ok} of ${r.total} prices${r.error ? `, ${r.error} refused` : ''}.` : 'Nothing was sent.';
                              })}>Send prices</Btn>
                            : <Btn size="sm" variant="outline" disabled={busy === 'pricefile'} onClick={() => void act('pricefile', async () => { const f = await downloadPriceFile(channelId); saveBlob(f.blob, f.fileName); return `Downloaded ${f.fileName}.`; })}><Download className="h-3.5 w-3.5" />Price file</Btn>)}
                          {(x.leg === 'read_returns' || x.leg === 'read_settlement') && x.door !== 'api' && (
                            <Btn size="sm" variant="outline" asChild><Link to="/channels/daily">Upload the file</Link></Btn>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.undocumented.length > 0 && (
              <p className="text-xs text-gray-500">
                Not possible by API yet, because the channel has not published what is needed: {d.undocumented.map((u) => `${u.label} (${u.needs})`).join('; ')}. These go by file.
              </p>
            )}
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Make the stock file by itself">
                <SelectInput aria-label="How often the stock file is made" value={String(d.inventory_file_every_minutes ?? 0)} disabled={!canManage || busy === 'every'} className="h-8"
                  onChange={(e) => void apply('every', () => putChannelDoors(channelId, { inventory_file_every_minutes: Number(e.target.value) }))}>
                  {EVERY.map(([m, w]) => <option key={m} value={m}>{w}</option>)}
                </SelectInput>
              </Field>
              <p className="max-w-md pb-1 text-xs text-gray-500">The latest file is kept on the Daily file page, under Files produced, so you can download it again.</p>
            </div>
          </div>
        ) : null}
      </SectionCard>

      <ProfileForm channelId={channelId} loaded={profile} canManage={canManage} />
    </div>
  );
};

/** The channel profile as plain choices. */
const ProfileForm: React.FC<{ channelId: string; loaded: ReturnType<typeof useLoad<ChannelProfile>>; canManage: boolean }> = ({ channelId, loaded, canManage }) => {
  const [p, setP] = useState<ChannelProfile | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (loaded.data) { setP(loaded.data); setDirty(false); } }, [loaded.data]);
  const set = (patch: Partial<ChannelProfile>) => { setP((x) => (x ? { ...x, ...patch } : x)); setDirty(true); setSaved(false); };
  const off = whyDisabled(canManage, [!dirty && 'Nothing has changed.', !p?.manifest_group.trim() && 'The manifest group needs a name.'], 'Manage channels');
  const save = async () => {
    if (!p) return;
    setBusy(true); setError(null); setSaved(false);
    try {
      const { customer_messages: _drop, ...body } = p;
      const next = await putChannelProfile(channelId, { ...body, operator_gstin: p.operator_gstin?.trim() ? p.operator_gstin.trim().toUpperCase() : null, packing_note: p.packing_note?.trim() ? p.packing_note : null });
      setP(next); setDirty(false); setSaved(true);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <SectionCard title="How this channel's orders are handled" description="A channel order is an order: it goes through the same pick and pack screens. These choices say what is different about it.">
      {loaded.loading && !p ? <Loading label="Reading the channel profile" /> : loaded.error ? (
        <ErrorNote error={loaded.error} what="The channel profile" onRetry={() => void loaded.reload()} />
      ) : p ? (
        <div className="space-y-5">
          <fieldset>
            <legend className="mb-1 text-xs font-medium text-gray-600">Who ships the parcel</legend>
            {([['channel', 'The channel ships it', 'Its label and tracking number are fetched or uploaded. Growcord Ship books nothing for it.'], ['self', 'We ship it', 'Our courier is chosen as for the website, and the tracking number is sent back to the channel.']] as const).map(([v, l, t]) => (
              <label key={v} className="mb-1.5 flex gap-2 text-sm"><input type="radio" name="ships" checked={p.ships === v} disabled={!canManage} onChange={() => set({ ships: v })} className="mt-1" /><span><span className="font-medium text-gray-900">{l}</span><span className="block text-xs text-gray-500">{t}</span></span></label>
            ))}
          </fieldset>
          <fieldset>
            <legend className="mb-1 text-xs font-medium text-gray-600">Whose invoice goes with the parcel</legend>
            {([['ours', 'Our tax invoice to the buyer', 'The usual choice for marketplaces.'], ['channel', 'The channel\'s own invoice', 'Our invoice is not issued for these orders.']] as const).map(([v, l, t]) => (
              <label key={v} className="mb-1.5 flex gap-2 text-sm"><input type="radio" name="invoice" checked={p.invoice === v} disabled={!canManage} onChange={() => set({ invoice: v })} className="mt-1" /><span><span className="font-medium text-gray-900">{l}</span><span className="block text-xs text-gray-500">{t}</span></span></label>
            ))}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Manifest group (parcels of this channel are handed over together)">
              <TextInput value={p.manifest_group} maxLength={60} disabled={!canManage} onChange={(e) => set({ manifest_group: e.target.value })} />
            </Field>
            <Field label="The channel's GSTIN, for the tax return (optional, checked when you save)">
              <TextInput value={p.operator_gstin ?? ''} maxLength={15} disabled={!canManage} onChange={(e) => set({ operator_gstin: e.target.value.toUpperCase() })} />
            </Field>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-gray-600">Packing note, shown on the pack screen (for example: use the channel's tape and slip)</span>
            <textarea rows={2} maxLength={300} value={p.packing_note ?? ''} disabled={!canManage} onChange={(e) => set({ packing_note: e.target.value })}
              className="rounded-lg border border-gray-200 px-3 py-2 text-sm shadow-sm focus:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-200" />
          </label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={p.ship_by_priority} disabled={!canManage} onChange={(e) => set({ ship_by_priority: e.target.checked })} className="mt-1" /><span>Pack the orders with the earliest ship by time first</span></label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={p.tcs_collected} disabled={!canManage} onChange={(e) => set({ tcs_collected: e.target.checked })} className="mt-1" /><span>The channel collects TCS on these sales</span></label>
          <label className="flex items-start gap-2 text-sm text-gray-500"><input type="checkbox" checked={false} disabled className="mt-1" /><span>Messages to the customer: never. The channel owns the customer, so none are sent for its orders.</span></label>
          <div className="flex flex-wrap items-center gap-3">
            <Btn onClick={() => void save()} disabled={!!off || busy} title={off ?? undefined}><Save className="h-4 w-4" />Save</Btn>
            {off && (dirty || !canManage) && <span className="text-xs text-amber-700">{off}</span>}
            {saved && <span className="text-sm text-emerald-700" role="status">Saved.</span>}
          </div>
          {error ? <ErrorNote error={error} /> : null}
        </div>
      ) : null}
    </SectionCard>
  );
};

export default ChannelDoorsPanel;
