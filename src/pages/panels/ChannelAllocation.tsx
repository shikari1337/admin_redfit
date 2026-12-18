import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { channelLink, stockLimit, type CapMode } from '../../lib/channelDesk';
import { Boxes, Search, Save, Loader2, Check } from 'lucide-react';
import { channelAllocationAPI } from '../../services/api';
import {
  Page, PageHeader, SectionCard, Btn, Field, TextInput, SelectInput,
  TableShell, THead, Th, TBody, Tr, Td, EmptyRow, Chip, StatCard, StatGrid,
} from '../../components/erp';

// Caps change published quantities only. An uncapped seller can still expose the full buffered pool.
interface ChannelRow {
  channel_id: string;
  platform_code: string;
  display_name: string | null;
  buffer_pct: number;
  buffer_qty: number;
  buffered: number;
  cap_units: number | null;
  cap_pct: number | null;
  capped: boolean;
  published: number;
}
interface Preview {
  variation: { id: string; sku: string | null; name: string | null; product_id: string | null; pool: number };
  enabled: boolean;
  channels: ChannelRow[];
  published_sum: number;
  unallocated: number;
}

interface EditState { mode: CapMode; value: string; saving?: boolean; saved?: boolean; dirty?: boolean }

const ChannelAllocation: React.FC = () => {
  const [params] = useSearchParams();
  const account = params.get('channel') || '';
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [flagError, setFlagError] = useState(false);
  const [attempt, retry] = useState(0);
  const requested = params.get('sku') || '';
  const [flagBusy, setFlagBusy] = useState(false);
  const [sku, setSku] = useState('');
  const [data, setData] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const [edits, setEdits] = useState<Record<string, EditState>>({});

  useEffect(() => {
    let ignore = false;
    setFlagError(false);
    channelAllocationAPI.getConfig().then(c => { if (!ignore) setEnabled(c.enabled); })
      .catch(() => { if (!ignore) setFlagError(true); });
    return () => { ignore = true; };
  }, [attempt]);

  const busy = loading || flagBusy || Object.values(edits).some(ed => ed.saving);
  const seedEdits = (p: Preview, savedId?: string) => {
    const next: Record<string, EditState> = {};
    for (const c of p.channels) {
      next[c.channel_id] = c.cap_units != null
        ? { mode: 'units', value: String(c.cap_units) }
        : c.cap_pct != null
          ? { mode: 'pct', value: String(c.cap_pct) }
          : { mode: 'none', value: '' };
    }
    if (data?.variation.id === p.variation.id) {
      for (const id of Object.keys(next)) {
        if (id === savedId) next[id].saved = true;
        else if (edits[id]?.dirty) next[id] = edits[id];
      }
    }
    setEdits(next);
  };

  const load = async (term?: string, savedId?: string) => {
    const key = (term ?? sku).trim();
    if (!key) return;
    setLoading(true); setMsg('');
    try {
      const p = await channelAllocationAPI.preview(key);
      if (typeof p?.enabled !== 'boolean' || !p.variation?.id || !Array.isArray(p.channels)) throw new Error('Invalid preview.');
      setData(p); seedEdits(p, savedId); setEnabled(p.enabled); setFlagError(false);
      setSku(p.variation.sku || key);
    } catch (e: any) {
      setData(null); setEdits({});
      setMsg(savedId ? 'The save was submitted. Refresh this SKU to verify the result.' :
        e?.response?.data?.message ?? 'Could not load this SKU. Check the SKU and try again.');
    } finally { setLoading(false); }
  };

  useEffect(() => {
    if (requested && enabled !== null && !flagError) void load(requested);
    // Only prefill on opening a mapped product, never override the subsequent search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested, enabled === null, flagError]);

  const toggleFlag = async () => {
    if (enabled === null || flagError || !confirm((enabled ? 'Disable' : 'Enable') + ' stock limits across all channels in this store?')) return;
    setFlagBusy(true); setMsg('');
    try {
      const c = await channelAllocationAPI.setEnabled(!enabled);
      if (typeof c?.enabled !== 'boolean') throw new Error('Missing switch state.');
      setEnabled(c.enabled);
      if (data) await load(data.variation.id);
    } catch (e: any) {
      setMsg(e?.response?.data?.message ?? 'Could not change the switch. Please try again.');
    } finally { setFlagBusy(false); }
  };

  const setEdit = (chId: string, patch: Partial<EditState>) =>
    setEdits((e) => ({ ...e, [chId]: { ...e[chId], ...patch, saved: false, dirty: true } }));

  const saveRow = async (c: ChannelRow) => {
    if (!data) return;
    const ed = edits[c.channel_id];
    if (busy || !ed) return;
    const limit = stockLimit(ed.mode, ed.value);
    if (!limit) {
      setMsg(ed.mode === 'units' ? 'Enter whole units from 0 to 10,000,000.' : 'Enter 0 to 100% with up to two decimal places.');
      return;
    }
    setEdit(c.channel_id, { saving: true });
    setMsg('');
    try {
      const existing = (await channelAllocationAPI.list({ channelId: c.channel_id, variationId: data.variation.id }))
        .find((a: any) => a?.channel_id === c.channel_id && a?.variation_id === data.variation.id);
      // Active rows with two null values still count in proportional allocation.
      // Deactivate the row for Unlimited so its target cannot reduce another seller's share.
      if (existing?.id) {
        await channelAllocationAPI.update(existing.id, limit);
      } else if (limit.active) {
        await channelAllocationAPI.save({
          channel_id: c.channel_id, variation_id: data.variation.id, ...limit,
          channel_code: c.platform_code, product_id: data.variation.product_id ?? undefined,
        });
      }
      await load(data.variation.id, c.channel_id);
    } catch (e: any) {
      setMsg(e?.response?.data?.message ?? 'Could not save the cap.');
      setEdit(c.channel_id, { saving: false });
    }
  };

  const v = data?.variation;

  return (
    <Page>
      <PageHeader
        title="Stock allocation"
        icon={Boxes}
        description="Set how much stock each channel can advertise. The switch applies to the whole store and leaves physical stock unchanged."
        actions={<Btn asChild variant="outline"><Link to="/channels">Channels</Link></Btn>}
      />

      {flagError ? <p role="alert">Could not read stock limits. <Btn variant="outline" onClick={() => retry(n => n+1)}>Retry</Btn></p>
        : enabled === null ? <p role="status">Checking stock limits…</p> : <>
      <SectionCard>
        <div className="flex flex-wrap items-center justify-between gap-3 p-1">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-gray-900">Per-channel caps</span>
              <Chip tone={enabled ? 'green' : 'neutral'}>{enabled ? 'On' : 'Off'}</Chip>
            </div>
            <p className="mt-1 max-w-2xl text-sm text-gray-500">
              {enabled
                ? 'Caps are active. Channels without a limit can still advertise all their buffered stock.'
                : 'Each channel can advertise its buffered stock. Set limits below before turning them on.'}
            </p>
          </div>
          <Btn variant={enabled ? 'dangerOutline' : 'success'} onClick={toggleFlag} disabled={busy}>
            {flagBusy ? <Loader2 className="animate-spin" /> : enabled ? 'Turn off caps' : 'Turn on caps'}
          </Btn>
        </div>
      </SectionCard>

      </>}
      {/* SKU search */}
      <SectionCard>
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (!busy && enabled !== null && !flagError) void load(); }}>
          <Field label="Find a product by SKU" className="w-full flex-1 sm:min-w-[280px]">
            <TextInput disabled={busy} value={sku} onChange={(e) => setSku(e.target.value)} placeholder="e.g. HM-ARN-30CH-30ML" />
          </Field>
          <Btn type="submit" disabled={busy || !sku.trim() || enabled === null || flagError}>
            {loading ? <Loader2 className="animate-spin" /> : <Search />} See its pool
          </Btn>
        </form>
        {msg && <p role="alert" className="mt-2 text-sm text-red-600">{msg}</p>}
      </SectionCard>

      {v && data && (
        <>
          <StatGrid>
            <StatCard label="Product" value={v.sku || '—'} sub={v.name || undefined} />
            <StatCard label="Shared pool (sellable)" value={v.pool} sub="stock minus reserved" />
            <StatCard label="Promised across channels" value={data.published_sum} tone={data.published_sum > v.pool ? 'warn' : 'default'} />
            <StatCard label="Unallocated" value={data.unallocated} sub="not promised to anyone" />
          </StatGrid>

          <SectionCard
            title="Per channel"
            description={enabled
              ? 'Set a unit limit or percentage of buffered stock. The preview reflects saved settings.'
              : 'Caps are off. The preview shows buffered stock. Save limits here before turning them on.'}
          >
            {data.channels.length === 0 ? (
              <p className="p-2 text-sm text-gray-500">
                This SKU is not mapped to any active channel yet. Add it in <Link to={channelLink('/channels/mapping',account)} className="text-primary underline">SKU mapping</Link> first.
              </p>
            ) : (
              /* One <table> inside the shell, the Th straight in THead (it draws its own row), as every other page. */
              <TableShell>
                <table className="w-full text-sm">
                <THead>
                  <Th>Channel</Th>
                  <Th num>Channel sees (buffered)</Th>
                  <Th>Cap type</Th>
                  <Th num>Cap value</Th>
                  <Th num>Publish preview</Th>
                  <Th />
                </THead>
                <TBody>
                  {data.channels.map((c) => {
                    const ed = edits[c.channel_id] ?? { mode: 'none', value: '' };
                    return (
                      <Tr key={c.channel_id}>
                        <Td>
                          <div className="font-medium text-gray-900">{c.display_name || c.platform_code} {account === c.channel_id && <Chip tone="green">Selected</Chip>}</div>
                          <div className="font-mono text-xs text-gray-400">{c.platform_code}</div>
                        </Td>
                        <Td num className="tabular-nums">{c.buffered}</Td>
                        <Td>
                          <SelectInput
                            disabled={busy}
                            aria-label={'Limit type for ' + (c.display_name || c.platform_code)}
                            value={ed.mode}
                            onChange={(e) => setEdit(c.channel_id, { mode: e.target.value as CapMode, value: '' })}
                            className="h-8 w-28"
                          >
                            <option value="none">Unlimited</option>
                            <option value="units">Units</option>
                            <option value="pct">% buffered</option>
                          </SelectInput>
                        </Td>
                        <Td num>
                          <TextInput
                            type="number" min={0} max={ed.mode === 'pct' ? 100 : 10000000} step={ed.mode === 'pct' ? 0.01 : 1}
                            aria-label={'Limit for ' + (c.display_name || c.platform_code)}
                            disabled={busy || ed.mode === 'none'}
                            value={ed.value}
                            onChange={(e) => setEdit(c.channel_id, { value: e.target.value })}
                            className="h-8 w-24 text-right"
                            placeholder={ed.mode === 'none' ? '—' : ed.mode === 'pct' ? '%' : 'units'}
                          />
                        </Td>
                        <Td num>
                          <span className={`tabular-nums font-semibold ${enabled && c.capped ? 'text-emerald-700' : 'text-gray-900'}`}>{c.published}</span>
                        </Td>
                        <Td num>
                          <Btn size="sm" variant="outline" onClick={() => saveRow(c)} disabled={busy || !ed.dirty}>
                            {ed.saving ? <Loader2 className="animate-spin" /> : ed.saved ? <Check className="text-emerald-600" /> : <Save />}
                            Save
                          </Btn>
                        </Td>
                      </Tr>
                    );
                  })}
                  {data.channels.length === 0 && <EmptyRow colSpan={6}>No channels.</EmptyRow>}
                </TBody>
                </table>
              </TableShell>
            )}

            {data.published_sum > v.pool && (
              <p role="alert" className="mt-3 text-sm font-medium text-amber-800">
                Risk of overselling. Channels can advertise {data.published_sum - v.pool} more units than the shared pool.
                Review each account’s limits and buffers.
              </p>
            )}
          </SectionCard>
        </>
      )}
    </Page>
  );
};

export default ChannelAllocation;
