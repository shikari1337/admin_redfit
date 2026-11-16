import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Download, UploadCloud } from 'lucide-react';
import { Btn, Chip, Field, SectionCard, SelectInput } from '@/components/erp';
import { ErrorNote, Loading, Notice, useLoad } from '@/pages/panels/erp/shared';
import { useAuth } from '../../contexts/AuthContext';
import { EVERY } from './ChannelDoorsPanel';
import { errorText } from '../../lib/v2/erp';
import { saveBlob } from '../../lib/saveBlob';
import { fmtRupees } from '../../lib/money';
import {
  applyRecordFile, downloadDispatchFile, downloadPriceFile, getChannelDoors, getDispatchPending, previewChannelFile,
  putChannelDoors, recordRefusal,
  type RecordFile, type RecordPreview,
} from '../../lib/v2/flow';

/**
 * THE OTHER FILES OF A CHANNEL (program FLOW, plan 35 section 8a): the dispatch confirmation and the price file that
 * go OUT, and the returns, settlement and SKU mapping files that come IN, each with the same mapping tool as the
 * order file. An incoming file is read first and shown with every problem by row; nothing is written until a person
 * approves it, and a file is all or nothing: a file with problems writes nothing and says so, never a partial
 * success shown as success.
 *
 * `GET` and `POST /commerce/channels/{id}/export-dispatch`, `GET .../export-price/file`, and for the incoming files
 * `POST .../import/preview` then `POST .../import/apply` with the purpose `returns`, `settlement` or `sku_mappings`
 * (`channels.read`, `channels.manage`).
 */

export type RecordKind = 'dispatch' | 'price' | 'returns' | 'settlement' | 'sku_mappings';

const IN_WORDS: Record<string, { title: string; text: string; after: string }> = {
  returns: { title: 'Returns file', text: 'The channel\'s list of returned and refused parcels. Each one opens the same receiving step as a return of your own.', after: 'returns' },
  settlement: { title: 'Settlement file', text: 'What the channel paid you and what it kept: sales, commission, fees, shipping, TCS and returns. It is matched order by order.', after: 'settlement lines' },
  sku_mappings: { title: 'SKU mapping sheet', text: 'Your SKU against the channel\'s own code, with the pack multiplier (how many of your units one of theirs holds).', after: 'mappings' },
};

/** The stock file made by itself, and where the last one is kept. */
export const InventoryFileSchedule: React.FC<{ channelId: string }> = ({ channelId }) => {
  const { hasPerm } = useAuth();
  const canManage = hasPerm('channels.manage');
  const doors = useLoad(() => getChannelDoors(channelId), [channelId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (doors.error) return null;
  return (
    <div className="mt-3 border-t pt-3">
      <Field label="Make this file by itself">
        <SelectInput aria-label="How often the stock file is made" className="h-8 text-xs" disabled={!canManage || busy || !doors.data} value={String(doors.data?.inventory_file_every_minutes ?? 0)}
          onChange={async (e) => { setBusy(true); setError(null); try { await putChannelDoors(channelId, { inventory_file_every_minutes: Number(e.target.value) }); await doors.reload(); } catch (x) { setError(x); } finally { setBusy(false); } }}>
          {EVERY.map(([m, w]) => <option key={m} value={m}>{w}</option>)}
        </SelectInput>
      </Field>
      <p className="mt-1 text-[11px] text-gray-500">The latest file is kept in the list below, so you can download it again.</p>
      {error ? <p role="alert" className="mt-1 text-xs text-red-700">{errorText(error)}</p> : null}
    </div>
  );
};

const Dispatch: React.FC<{ channelId: string; canManage: boolean }> = ({ channelId, canManage }) => {
  const pending = useLoad(() => getDispatchPending(channelId), [channelId]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const items = pending.data?.items ?? [];
  const get = async () => {
    setBusy(true); setNote(null);
    try { const f = await downloadDispatchFile(channelId); saveBlob(f.blob, f.fileName); setNote({ tone: 'good', text: `Downloaded ${f.fileName}. These parcels are now marked as told to the channel.` }); await pending.reload(); }
    catch (e) { setNote({ tone: 'bad', text: errorText(e) }); } finally { setBusy(false); }
  };
  return (
    <SectionCard title="Dispatch file" description="What has shipped, in the channel's layout: order, AWB, courier and date. Downloading it marks those parcels as told, so each goes in one file only.">
      {pending.loading && !pending.data ? <Loading label="Reading the parcels waiting to be told" /> : pending.error ? <ErrorNote error={pending.error} what="The dispatch list" onRetry={() => void pending.reload()} /> : (
        <div className="space-y-3">
          {pending.data?.door === 'api' && <Notice tone="info">This channel takes dispatch notices by its API. Use Tell the channel on the channel's How it works page, or download the file anyway.</Notice>}
          {note && <Notice tone={note.tone}>{note.text}</Notice>}
          {items.length === 0 ? <p className="text-sm text-gray-500">No shipped parcel is waiting. When the warehouse hands parcels to the courier, they appear here.</p> : (
            <div className="max-h-56 overflow-auto">
              <table className="w-full min-w-[30rem] text-xs">
                <thead><tr className="border-b border-gray-200 text-left text-gray-500"><th className="py-1 pr-2 font-medium">Channel order</th><th className="px-2 font-medium">SKU</th><th className="px-2 text-right font-medium">Units</th><th className="px-2 font-medium">AWB</th><th className="pl-2 font-medium">Courier</th></tr></thead>
                <tbody>{items.slice(0, 100).map((i, n) => <tr key={`${i.order_ref}-${i.item_ref}-${n}`} className="border-b border-gray-100"><td className="py-1 pr-2">{i.order_ref}</td><td className="px-2">{i.external_sku ?? i.sku}</td><td className="px-2 text-right tabular-nums">{i.quantity}</td><td className="px-2">{i.awb}</td><td className="pl-2">{i.courier}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          <Btn onClick={() => void get()} disabled={!canManage || busy || items.length === 0} title={canManage ? undefined : 'You need the Manage channels permission.'}><Download className="h-4 w-4" />Download the dispatch file ({pending.data?.total ?? 0} lines)</Btn>
        </div>
      )}
    </SectionCard>
  );
};

const Price: React.FC<{ channelId: string }> = ({ channelId }) => {
  const [fmt, setFmt] = useState<'xlsx' | 'csv'>('xlsx');
  const [onlyMapped, setOnlyMapped] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const get = async () => {
    setBusy(true); setNote(null);
    try { const f = await downloadPriceFile(channelId, fmt, onlyMapped); saveBlob(f.blob, f.fileName); setNote({ tone: 'good', text: `Downloaded ${f.fileName}.` }); }
    catch (e) { setNote({ tone: 'bad', text: errorText(e) }); } finally { setBusy(false); }
  };
  return (
    <SectionCard title="Price file" description="Your selling prices in the channel's layout, per the channel's own SKU code and unit (a pack multiplier is applied). Upload it to the channel.">
      <div className="space-y-3">
        {note && <Notice tone={note.tone}>{note.text}</Notice>}
        <div className="flex flex-wrap items-end gap-3">
          <Field label="File type"><SelectInput value={fmt} onChange={(e) => setFmt(e.target.value as 'xlsx' | 'csv')} aria-label="Price file type"><option value="xlsx">Excel (xlsx)</option><option value="csv">CSV</option></SelectInput></Field>
          <label className="flex items-center gap-2 pb-2 text-sm text-gray-700"><input type="checkbox" checked={onlyMapped} onChange={(e) => setOnlyMapped(e.target.checked)} />Only products with a channel SKU code</label>
          <Btn onClick={() => void get()} disabled={busy}><Download className="h-4 w-4" />Download the price file</Btn>
        </div>
      </div>
    </SectionCard>
  );
};

/** One incoming record file: read it, show every problem by row, approve, apply; all or nothing. */
export const RecordFileIn: React.FC<{ channelId: string; purpose: 'returns' | 'settlement' | 'sku_mappings'; canManage: boolean; onApplied?: () => void }> = ({ channelId, purpose, canManage, onApplied }) => {
  const words = IN_WORDS[purpose];
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<RecordPreview | null>(null);
  const [result, setResult] = useState<RecordFile | null>(null);
  const [applied, setApplied] = useState<RecordFile | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => { setFile(null); setPreview(null); setResult(null); setApplied(null); setError(null); }, [channelId]);

  const read = async (f: File) => {
    setBusy('read'); setError(null); setApplied(null); setResult(null);
    try { setFile(f); setPreview(await previewChannelFile(channelId, f, purpose)); } catch (e) { setError(e); setPreview(null); } finally { setBusy(null); }
  };
  const plan = preview?.record_plan ?? null;
  const missing = preview?.missing ?? [];
  const problems = (plan?.problems ?? []);
  const ok = !!plan && missing.length === 0 && problems.length === 0 && !plan.rejected;

  const apply = async () => {
    if (!file || !preview) return;
    setBusy('apply'); setError(null);
    try {
      const r = await applyRecordFile(channelId, file, purpose, preview.mapping ?? preview.guessed ?? {}, false);
      // A file counts as done only when the server says every record was written and nothing was refused.
      if (r.rejected || (r.problems ?? []).length > 0 || r.written < r.records) { setResult(r); }
      else { setApplied(r); setPreview(null); setFile(null); onApplied?.(); }
    } catch (e) {
      const refused = recordRefusal(e);
      if (refused) setResult(refused); else setError(e);
    } finally { setBusy(null); }
  };

  return (
    <SectionCard title={words.title} description={words.text}>
      <div className="space-y-3">
        <div className="rounded-lg border border-dashed border-gray-300 p-3 text-center">
          <input ref={input} type="file" accept=".csv,.xlsx,.xls" className="sr-only" aria-label={`Choose the ${words.title.toLowerCase()}`} onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ''; }} />
          <Btn variant="outline" onClick={() => input.current?.click()} disabled={!canManage || busy !== null}><UploadCloud className="h-4 w-4" />{file ? 'Choose another file' : 'Choose the file'}</Btn>
          <p className="mt-1 text-xs text-gray-500">{!canManage ? 'You need the Manage channels permission.' : file ? `${file.name}, ${preview?.row_count ?? 0} rows. Nothing is saved until you approve it.` : 'CSV or Excel. It is read first and checked row by row.'}</p>
        </div>
        {busy === 'read' && <Loading label="Reading the file" />}
        {error ? <ErrorNote error={error} /> : null}

        {preview && (
          <div className="space-y-2">
            {missing.length > 0 && (
              <Notice tone="warn" title="Some columns are not matched yet">
                Still to match: {missing.map((m) => m.label).join(', ')}. <Link to="/channels/mapping?tab=layouts" className="font-medium underline">Set up this file's columns</Link>, then choose the file again.
              </Notice>
            )}
            {plan && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Chip>{plan.rows} rows</Chip><Chip>{plan.records} records</Chip>{plan.known > 0 && <Chip tone="blue">{plan.known} already here</Chip>}
                {Object.entries(plan.by_kind ?? {}).map(([k, v]) => <Chip key={k} tone="neutral">{k.replace(/_/g, ' ')}: {fmtRupees(v)}</Chip>)}
              </div>
            )}
            {plan && plan.unmatched.length > 0 && <Notice tone="warn" title="Codes with no SKU match">{plan.unmatched.slice(0, 20).join(', ')}{plan.unmatched.length > 20 ? ', and more' : ''}. Map them on the SKU mapping tab, then choose the file again.</Notice>}
            {problems.length > 0 && <ProblemList problems={problems} />}
            {ok && <Notice tone="good">Every row is right. Approving writes {plan.records} {words.after} in one go.</Notice>}
            {!ok && plan && problems.length > 0 && <p className="text-xs text-gray-600">This file is all or nothing: with problems in it, nothing is saved. Fix the rows above in the file and choose it again.</p>}
            <Btn variant="success" onClick={() => void apply()} disabled={!canManage || !ok || busy === 'apply'}><CheckCircle2 className="h-4 w-4" />Approve and save</Btn>
          </div>
        )}

        {result && (
          <div className="space-y-2">
            <Notice tone="bad" title="Nothing was saved"><span>The file was refused as a whole. {result.written > 0 ? `The server reports ${result.written} of ${result.records} records written: check the list before you upload again.` : 'Fix the rows below and choose the file again.'}</span></Notice>
            <ProblemList problems={result.problems ?? []} />
          </div>
        )}
        {applied && <Notice tone="good"><span className="inline-flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4" />Saved {applied.written} {words.after}{applied.known ? `, ${applied.known} were already here` : ''}.</span></Notice>}
      </div>
    </SectionCard>
  );
};

const ProblemList: React.FC<{ problems: RecordFile['problems'] }> = ({ problems }) => (
  <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
    <div className="mb-1 flex items-center gap-1.5 font-medium"><AlertTriangle className="h-3.5 w-3.5" />{problems.length} problem{problems.length === 1 ? '' : 's'}, by row</div>
    <ul className="max-h-48 space-y-0.5 overflow-y-auto">
      {problems.slice(0, 100).map((p, i) => <li key={i}>{p.row ? `Row ${p.row}` : 'File'}{p.line ? `, line ${p.line}` : ''}{p.field ? `, ${p.field}` : ''}: {p.message}</li>)}
    </ul>
    {problems.length > 100 && <p className="mt-1">And {problems.length - 100} more.</p>}
  </div>
);

const ChannelRecordFiles: React.FC<{ channelId: string; channelName?: string; kinds: RecordKind[] }> = ({ channelId, channelName, kinds }) => {
  const { hasPerm } = useAuth();
  const canManage = hasPerm('channels.manage');
  return (
    <div className="mt-4 space-y-4">
      <div>
        <h2 className="text-base font-semibold text-gray-900">The other files{channelName ? ` for ${channelName}` : ''}</h2>
        <p className="text-xs text-gray-500">The dispatch and price files go out; the returns and settlement files come in. Each uses the layout set up on Mapping, File columns.</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        {kinds.includes('dispatch') && <Dispatch channelId={channelId} canManage={canManage} />}
        {kinds.includes('price') && <Price channelId={channelId} />}
        {kinds.includes('returns') && <RecordFileIn channelId={channelId} purpose="returns" canManage={canManage} />}
        {kinds.includes('settlement') && <RecordFileIn channelId={channelId} purpose="settlement" canManage={canManage} />}
        {kinds.includes('sku_mappings') && <RecordFileIn channelId={channelId} purpose="sku_mappings" canManage={canManage} />}
      </div>
    </div>
  );
};

export default ChannelRecordFiles;
