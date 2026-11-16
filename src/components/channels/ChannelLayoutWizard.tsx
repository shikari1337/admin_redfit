import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, FileSpreadsheet, RotateCcw, Save, UploadCloud } from 'lucide-react';
import { Btn, Chip, EmptyState, Field, SectionCard, SelectInput, TextInput } from '@/components/erp';
import { ErrorNote, Loading, Notice, useLoad } from '@/pages/panels/erp/shared';
import { channelsAPI } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatDateTime } from '../../utils/date';
import {
  copyChannelPreset, getChannelLayouts, previewChannelFile, putChannelLayout, resetChannelLayout,
  type ChannelLayout, type LayoutField, type RecordPreview,
} from '../../lib/v2/flow';

/**
 * THE MAPPING WIZARD (program FLOW, plan 35 section 8a, "Custom (files)"): the file's own headers on one side, our
 * fields on the other, guessed by name and by sample and pre-filled, with the first rows shown, saved as THIS
 * channel's layout for that kind of file. A channel that changes its file needs a mapping edit here, not a release.
 *
 * Kinds that come IN (orders, stock, returns, settlement, SKU mapping sheet): upload a sample file, check the guesses,
 * save. Kinds that go OUT (stock, dispatch, price files): write the channel's own column names. Reads
 * `GET /commerce/channels/{id}/layouts` and `POST .../import/preview`; saves `PUT .../layouts/{kind}`; the preset
 * buttons are `POST .../layouts/{kind}/copy-preset` and `DELETE .../layouts/{kind}` (`channels.manage`).
 */

interface Conn { id: string; platform_code: string; display_name?: string }
const SOURCE_WORDS: Record<string, string> = { store: 'Your own layout', platform: 'The platform\'s layout', growcord: 'Growcord\'s starting layout', none: 'No layout yet' };

const asFields = (v: any): LayoutField[] => (Array.isArray(v) ? v : []);
const asMap = (v: any): Record<string, string> => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string')) as Record<string, string> : {});

const ChannelLayoutWizard: React.FC = () => {
  const { hasPerm } = useAuth();
  const canManage = hasPerm('channels.manage');
  const [conns, setConns] = useState<Conn[]>([]);
  const [connsLoaded, setConnsLoaded] = useState(false);
  const [channelId, setChannelId] = useState('');
  const [kind, setKind] = useState<string | null>(null);

  useEffect(() => {
    channelsAPI.getConnections().then((c: Conn[]) => { setConns(c); if (c.length) setChannelId(c[0].id); }).catch(() => setConns([])).finally(() => setConnsLoaded(true));
  }, []);
  useEffect(() => { setKind(null); }, [channelId]);

  const layouts = useLoad(() => getChannelLayouts(channelId), [channelId], !!channelId);
  const current = layouts.data?.layouts.find((l) => l.kind === kind) ?? null;

  if (connsLoaded && conns.length === 0) {
    return <EmptyState icon={FileSpreadsheet} title="No channel yet" description="Connect a channel with files on the Channels page, then come back to match its columns." />;
  }

  return (
    <div className="space-y-4">
      <div className="max-w-sm">
        <Field label="Channel">
          <SelectInput value={channelId} onChange={(e) => setChannelId(e.target.value)} aria-label="Channel">
            {conns.map((c) => <option key={c.id} value={c.id}>{c.display_name || c.platform_code}</option>)}
          </SelectInput>
        </Field>
      </div>
      {layouts.loading && !layouts.data ? <Loading label="Reading the channel's file layouts" /> : layouts.error ? (
        <ErrorNote error={layouts.error} what="The file layouts" onRetry={() => void layouts.reload()} />
      ) : current ? (
        <Editor key={`${channelId}-${current.kind}`} channelId={channelId} layout={current} canManage={canManage}
          onBack={() => setKind(null)} onSaved={() => void layouts.reload()} />
      ) : (
        <SectionCard title="Which file do you want to set up" description="Each kind of file has its own layout for this channel. The channel's files can change; set the layout again when they do.">
          <ul className="divide-y divide-gray-100">
            {(layouts.data?.layouts ?? []).map((l) => (
              <li key={l.kind} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-gray-900">{l.label}</div>
                  <div className="text-xs text-gray-500">{l.direction === 'in' ? 'A file you upload' : 'A file you download'}{l.store_updated_at ? `, saved ${formatDateTime(l.store_updated_at, 'before')}` : ''}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Chip tone={l.source === 'store' ? 'green' : 'neutral'}>{SOURCE_WORDS[l.source] ?? l.source}</Chip>
                  {l.placeholder && <Chip tone="amber">starting point</Chip>}
                  <Btn size="sm" variant="outline" onClick={() => setKind(l.kind)}>{l.source === 'store' ? 'Change' : 'Set up'}</Btn>
                </div>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}
    </div>
  );
};

const Editor: React.FC<{ channelId: string; layout: ChannelLayout; canManage: boolean; onBack: () => void; onSaved: () => void }> = ({ channelId, layout, canManage, onBack, onSaved }) => {
  const fields = useMemo(() => asFields(layout.fields), [layout.fields]);
  const outbound = layout.direction === 'out';
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<RecordPreview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>(() => asMap(layout.mapping));
  const [guessed, setGuessed] = useState<Set<string>>(new Set());
  const [fmt, setFmt] = useState<string>(String(layout.options?.format ?? layout.store_options?.format ?? 'xlsx'));
  const [fileName, setFileName] = useState<string>(String(layout.options?.file_name ?? layout.store_options?.file_name ?? ''));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<string | null>(null);

  const readFile = useCallback(async (f: File) => {
    setBusy('read'); setError(null); setDone(null);
    try {
      const p = await previewChannelFile(channelId, f, layout.kind);
      setFile(f); setPreview(p);
      // Pre-filled: what applies now, then the guesses for what is still empty; only headers this file has.
      const have = new Set(p.headers);
      const next: Record<string, string> = {};
      const g = new Set<string>();
      for (const fld of fields) {
        const saved = asMap(layout.mapping)[fld.key];
        const guess = asMap(p.mapping)[fld.key] ?? asMap(p.guessed)[fld.key];
        if (saved && have.has(saved)) next[fld.key] = saved;
        else if (guess && have.has(guess)) { next[fld.key] = guess; g.add(fld.key); }
      }
      setMapping(next); setGuessed(g);
    } catch (e) { setError(e); } finally { setBusy(null); }
  }, [channelId, layout.kind, layout.mapping, fields]);

  const set = (key: string, header: string) => { setMapping((m) => { const n = { ...m }; if (header) n[key] = header; else delete n[key]; return n; }); setGuessed((g) => { const n = new Set(g); n.delete(key); return n; }); setDone(null); };

  const missing = fields.filter((f) => f.required && !mapping[f.key]?.trim());
  const used = Object.values(mapping).map((h) => h.trim().toLowerCase()).filter(Boolean);
  const dup = used.filter((h, i) => used.indexOf(h) !== i);
  const blocker = !canManage ? 'You need the Manage channels permission.'
    : (!outbound && !preview) ? 'Upload a sample file of this kind first.'
    : missing.length ? `Still to match: ${missing.map((m) => m.label).join(', ')}.`
    : dup.length ? `One column is matched to two fields: ${[...new Set(dup)].join(', ')}.` : null;

  const save = async () => {
    setBusy('save'); setError(null); setDone(null);
    try {
      const options = outbound ? { ...(layout.store_options ?? layout.options ?? {}), format: fmt, ...(fileName.trim() ? { file_name: fileName.trim() } : {}) } : undefined;
      await putChannelLayout(channelId, layout.kind, Object.fromEntries(Object.entries(mapping).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()])), options);
      setDone(`Saved as this channel's layout for "${layout.label}". Every file of this kind now uses it.`); onSaved();
    } catch (e) { setError(e); } finally { setBusy(null); }
  };
  const preset = async (reset: boolean) => {
    setBusy('preset'); setError(null); setDone(null);
    try {
      if (reset) await resetChannelLayout(channelId, layout.kind); else await copyChannelPreset(channelId, layout.kind);
      setDone(reset ? 'Back to the standard layout.' : 'Your own copy now starts from the standard layout. Change it and save.'); onSaved(); onBack();
    } catch (e) { setError(e); } finally { setBusy(null); }
  };

  const samples = (h?: string): string => (!h || !preview ? '' : preview.sample_rows.map((r) => r[h]).filter((v) => v !== undefined && v !== null && String(v).trim() !== '').slice(0, 3).map(String).join(',  '));
  const headers = preview?.headers ?? [];

  return (
    <SectionCard
      title={<span className="inline-flex items-center gap-2"><Btn variant="ghost" size="sm" onClick={onBack} aria-label="Back to the list of files"><ArrowLeft className="h-4 w-4" /></Btn>{layout.label}</span>}
      description={outbound ? 'Write the column names this channel expects in the file you send it, in the order shown.' : 'Upload a sample of the channel\'s file. Its own headers are on the left; the field each one fills is on the right.'}
      action={<Chip tone={layout.source === 'store' ? 'green' : 'neutral'}>{SOURCE_WORDS[layout.source] ?? layout.source}</Chip>}
    >
      <div className="space-y-4">
        {layout.placeholder && <Notice tone="warn">These column names are a starting point, not the channel's real file. Match a real file and save.</Notice>}

        {!outbound && (
          <div className="rounded-lg border border-dashed border-gray-300 p-4 text-center">
            <input ref={fileInput} type="file" accept=".csv,.xlsx,.xls" className="sr-only" aria-label="Choose a sample file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readFile(f); e.target.value = ''; }} />
            <Btn variant="outline" onClick={() => fileInput.current?.click()} disabled={busy === 'read'}><UploadCloud className="h-4 w-4" />{file ? 'Choose another file' : 'Choose a sample file'}</Btn>
            <p className="mt-2 text-xs text-gray-500">{file ? `${file.name}, ${preview?.row_count ?? 0} rows` : 'CSV or Excel. Nothing is imported: this only reads the headers.'}</p>
          </div>
        )}
        {busy === 'read' && <Loading label="Reading the file" />}

        {(outbound || preview) && (
          <div className="space-y-2">
            <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-3 text-xs font-medium text-gray-500 sm:grid">
              <span>{outbound ? 'What we send' : 'Their column'}</span><span>{outbound ? 'The channel\'s column name' : 'Our field'}</span>
            </div>
            <ul className="space-y-2">
              {fields.map((f) => {
                const h = mapping[f.key] ?? '';
                return (
                  <li key={f.key} className="grid gap-2 rounded-lg border border-gray-100 p-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-gray-900">{f.label}{f.required && <span className="ml-1 text-red-600" aria-label="required">*</span>}</div>
                      {f.hint && <div className="text-xs text-gray-500">{f.hint}</div>}
                      {!outbound && h && <div className="mt-0.5 truncate text-xs text-gray-500">e.g. {samples(h) || 'empty in the first rows'}</div>}
                    </div>
                    <div className="flex items-center gap-2">
                      {outbound ? (
                        <TextInput aria-label={`Column name for ${f.label}`} value={h} disabled={!canManage} placeholder={f.default_header ?? ''} className="w-full" onChange={(e) => set(f.key, e.target.value)} />
                      ) : (
                        <SelectInput aria-label={`Which column fills ${f.label}`} value={h} disabled={!canManage} onChange={(e) => set(f.key, e.target.value)} className="w-full">
                          <option value="">Not in the file</option>
                          {headers.map((x) => <option key={x} value={x}>{x}</option>)}
                        </SelectInput>
                      )}
                      {!outbound && guessed.has(f.key) && <Chip tone="blue">guessed</Chip>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {outbound && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="File type"><SelectInput value={fmt} onChange={(e) => setFmt(e.target.value)} disabled={!canManage}><option value="xlsx">Excel (xlsx)</option><option value="csv">CSV</option></SelectInput></Field>
            <Field label="File name ({date} and {channel} are filled in)"><TextInput value={fileName} onChange={(e) => setFileName(e.target.value)} disabled={!canManage} maxLength={80} /></Field>
          </div>
        )}

        {preview && preview.sample_rows.length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-medium text-gray-800">The first {preview.sample_rows.length} rows of the file</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead><tr className="border-b border-gray-200 text-left text-gray-500">{headers.map((h) => <th key={h} className="whitespace-nowrap px-2 py-1 font-medium">{h}</th>)}</tr></thead>
                <tbody>{preview.sample_rows.map((r, i) => <tr key={i} className="border-b border-gray-100">{headers.map((h) => <td key={h} className="max-w-[12rem] truncate px-2 py-1">{String(r[h] ?? '')}</td>)}</tr>)}</tbody>
              </table>
            </div>
          </details>
        )}

        {done && <Notice tone="good"><span className="inline-flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4" />{done}</span></Notice>}
        {error ? <ErrorNote error={error} /> : null}
        {blocker && canManage && (preview || outbound) && <p className="flex items-center gap-1.5 text-xs text-amber-700"><AlertTriangle className="h-3.5 w-3.5" />{blocker}</p>}

        <div className="flex flex-wrap items-center gap-2">
          <Btn onClick={() => void save()} disabled={!!blocker || busy === 'save'} title={blocker ?? undefined}><Save className="h-4 w-4" />Save as this channel's layout</Btn>
          {canManage && layout.source !== 'store' && Object.keys(asMap(layout.growcord_preset)).length > 0 && (
            <Btn variant="outline" onClick={() => void preset(false)} disabled={busy === 'preset'}>Start from the standard layout</Btn>
          )}
          {canManage && layout.source === 'store' && <Btn variant="ghost" onClick={() => void preset(true)} disabled={busy === 'preset'}><RotateCcw className="h-4 w-4" />Go back to the standard layout</Btn>}
        </div>
        <p className="text-xs text-gray-500">{errorHint}</p>
      </div>
    </SectionCard>
  );
};

const errorHint = 'A column can fill only one field. The server checks the layout again when you save and says what is wrong in words.';

export default ChannelLayoutWizard;
