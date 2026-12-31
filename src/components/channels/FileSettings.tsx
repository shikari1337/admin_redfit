import { useEffect, useState } from 'react';
import { Settings2 } from 'lucide-react';
import { channelsAPI, type ChannelFileSetting, type ChannelFileSettings } from '../../services/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { groupRuns } from '../../lib/channelDesk';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';

const SOURCE_WORDS: Record<string, string> = {
  store: 'Set by this store',
  preset: 'Standard for this marketplace',
  default: 'Standard setting',
};
const FIELD = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';

const optionsOf = (f: ChannelFileSetting) =>
  (f.kind === 'yes_no' ? [{ value: 'true', words: 'Yes' }, { value: 'false', words: 'No' }]
    : (f.options ?? []).map((o) => (typeof o === 'string' ? { value: o, words: o } : o)));
const textOf = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const wordsOf = (f: ChannelFileSetting, v: unknown) =>
  (v === null || v === undefined ? 'none' : optionsOf(f).find((o) => o.value === String(v))?.words ?? String(v));

/**
 * The Settings control of a channel's daily files (CHANNEL-STEPS-31DEC): the server's own list of fields, drawn by
 * kind. Draws nothing for a channel with none.
 */
export default function FileSettings({ channelId, canWrite, working, onSaved }: {
  channelId: string; canWrite: boolean; working: boolean; onSaved: () => void;
}) {
  const { toast } = useToast();
  const [data, setData] = useState<ChannelFileSettings | null>(null);
  const [loadError, setLoadError] = useState('');
  const [open, setOpen] = useState(false);
  // Changed fields only, by key: the typed text, or null to go back to the standard.
  const [draft, setDraft] = useState<Record<string, string | null>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoadError('');
    try {
      const d = await channelsAPI.getFileSettings(channelId);
      if (!Array.isArray(d?.fields)) throw new Error('The server sent no settings.');
      setData(d);
    } catch (e: any) {
      setLoadError(e?.response?.data?.message || e?.message || 'No answer from the server.');
    }
  };
  useEffect(() => { void load(); }, [channelId]);

  if (data && !data.fields.length) return null;
  if (!data && !loadError) return null;

  const show = () => { setDraft({}); setErrors({}); setError(''); setOpen(true); };
  const change = (key: string, v: string | null) => {
    setDraft((d) => ({ ...d, [key]: v }));
    setErrors(({ [key]: _gone, ...rest }) => rest);
  };

  async function save() {
    if (!canWrite || busy || working || !data) return;
    const values: Record<string, string | number | boolean | null> = {};
    for (const f of data.fields) {
      if (!(f.key in draft)) continue;
      const text = draft[f.key]?.trim() ?? '';
      values[f.key] = !text ? null : f.kind === 'number' ? Number(text) : f.kind === 'yes_no' ? text === 'true' : text;
    }
    setBusy(true); setError(''); setErrors({});
    try {
      const fresh = await channelsAPI.saveFileSettings(channelId, values);
      setData(fresh);
      setDraft({});
      setOpen(false);
      toast({ title: 'File settings saved' });
      onSaved();
    } catch (e: any) {
      const refused = e?.response?.data;
      const byField: Array<{ field?: string; message?: string }> = refused?.details?.errors ?? [];
      const known = byField.filter((x) => x.field && data.fields.some((f) => f.key === x.field));
      setErrors(Object.fromEntries(known.map((x) => [x.field as string, x.message ?? 'Check this value.'])));
      setError(known.length ? 'Check the marked settings.' : refused?.message || e?.message || 'Could not save the settings.');
      // With no answer, or a gateway or server error, the save may have been stored: drop the plan and read again.
      if (!e?.response || e.response.status >= 500) { onSaved(); void load(); }
    } finally { setBusy(false); }
  }

  return (
    <>
      <Button type="button" variant="outline" onClick={show}><Settings2 className="mr-1.5 h-4 w-4" />Settings</Button>
      <Dialog open={open} onOpenChange={(v) => { if (!busy) setOpen(v); }}>
        <DialogContent className="w-[94vw] max-w-lg max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>File settings</DialogTitle>
            <DialogDescription>How this channel's daily files are made and read.</DialogDescription>
          </DialogHeader>
          {loadError && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <p role="alert" className="text-destructive">File settings could not be loaded. {loadError}</p>
              <Button type="button" size="sm" variant="outline" onClick={() => void load()}>Try again</Button>
            </div>
          )}
          <div className="space-y-4 text-sm">
            {groupRuns(data?.fields ?? []).map((run) => (
              <div key={run.fields[0].key} className="space-y-4">
                {run.label && <h3 className="font-semibold">{run.label}</h3>}
            {run.fields.map((f) => {
              const id = `file-setting-${f.key}`;
              const reset = f.key in draft && !draft[f.key]?.trim();
              const standard = textOf(f.default);
              const value = f.key in draft ? draft[f.key] ?? textOf(f.default) : textOf(f.value);
              const disabled = !canWrite || busy;
              return (
                <div key={f.key} className="space-y-1">
                  <label htmlFor={id} className="font-medium">{f.label}</label>
                  {f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
                  {f.kind === 'yes_no' || f.kind === 'choice' ? (
                    <select id={id} className={FIELD} value={value} disabled={disabled} onChange={(e) => change(f.key, e.target.value)}>
                      {!value && <option value="">Select</option>}
                      {optionsOf(f).map((o) => <option key={o.value} value={o.value}>{o.words}</option>)}
                    </select>
                  ) : f.kind === 'words' ? (
                    <Textarea id={id} rows={2} value={value} disabled={disabled} onChange={(e) => change(f.key, e.target.value)} />
                  ) : (
                    <Input id={id} type={f.kind === 'number' ? 'number' : 'text'} min={f.min ?? undefined} max={f.max ?? undefined}
                      step={f.kind === 'number' ? 1 : undefined} value={value} disabled={disabled}
                      onChange={(e) => change(f.key, e.target.value)} />
                  )}
                  {f.kind === 'words' && !value.trim() && standard && (
                    <p className="text-xs break-words">The standard words apply: {standard}</p>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{reset ? 'Goes back to the standard when saved' : SOURCE_WORDS[f.source] ?? f.source}</span>
                    {canWrite && f.source === 'store' && !reset && (
                      <button type="button" className="underline" disabled={busy} onClick={() => change(f.key, null)}>
                        Use the standard ({wordsOf(f, f.default)})
                      </button>
                    )}
                  </div>
                  {errors[f.key] && <p role="alert" className="text-destructive">{errors[f.key]}</p>}
                </div>
              );
            })}
              </div>
            ))}
            {!canWrite && <p className="text-muted-foreground">Changing these needs channel management access.</p>}
            {working && <p className="text-muted-foreground">Save once the file check has finished.</p>}
            {error && <p role="alert" className="text-destructive">{error}</p>}
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Close</Button>
            {canWrite && (
              <Button type="button" disabled={busy || working || !Object.keys(draft).length} onClick={() => void save()}>{busy ? 'Saving…' : 'Save settings'}</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
