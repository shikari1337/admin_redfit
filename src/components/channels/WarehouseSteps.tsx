import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { channelsAPI, type ChannelAsk, type ChannelFulfilment, type ChannelProfile, type ChannelWord } from '../../services/api';
import { detailKey } from '../../lib/channelDesk';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';

/** A detail being edited. `key` is empty until a new one is first saved; `choices` is one per line. */
type Row = {
  id: number; key: string; step: string; kind: string; label: string; hint: string;
  required: boolean; choices: string; role: string;
};
type Draft = { ships: string; note: string; rows: Row[] };

const NONE = 'none';
const MAX_DETAILS = 20;
const SOURCE_WORDS: Record<string, string> = {
  store: "This store's own steps",
  preset: 'Standard steps for this marketplace',
  default: 'General marketplace steps',
};

const errText = (e: any, fallback: string): string => e?.response?.data?.message || e?.message || fallback;
const choicesOf = (text: string) => text.split('\n').map((s) => s.trim()).filter(Boolean);

const FILE_ROLES = ['label', 'invoice', 'manifest'];

/** Mirrors of the server's rules, as hints only: the server decides on Save. */
const roleFits = (role: string, kind: string) => {
  if (role === 'awb') return kind === 'text' || kind === 'scan';
  if (role === 'carrier') return kind === 'text' || kind === 'choice' || kind === 'courier';
  if (FILE_ROLES.includes(role)) return kind === 'file';
  return true;
};
function hintsFor(row: Row, rows: Row[]): string[] {
  const out: string[] = [];
  if (!row.label.trim()) out.push('Enter a label.');
  if (row.kind === 'choice') {
    const c = choicesOf(row.choices);
    if (!c.length || c.length > 30) out.push('Enter 1 to 30 choices, one on each line.');
    if (c.some((x) => x.length > 60)) out.push('Keep each choice to 60 characters.');
    if (new Set(c).size !== c.length) out.push('Each choice can appear only once.');
  }
  if (row.kind === 'file' && !FILE_ROLES.includes(row.role)) {
    out.push('A file needs a meaning: the label, the invoice or the manifest.');
  }
  if (row.role && !roleFits(row.role, row.kind)) out.push('This meaning does not fit this kind.');
  if (row.role && rows.some((r) => r.id !== row.id && r.role === row.role)) out.push('Another detail already has this meaning.');
  return out;
}

export function WordSelect({ id, value, words, onChange, disabled }: {
  id: string; value: string; words: ChannelWord[]; onChange: (v: string) => void; disabled: boolean;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent>
        {words.map((w) => <SelectItem key={w.value} value={w.value}>{w.words}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

/**
 * "Warehouse steps" of one marketplace connection (CHANNEL-STEPS-31DEC): who ships its parcels and what the floor is
 * asked. Draws nothing for a channel that is not a marketplace (the server's flag) or on a backend without the route.
 */
export default function WarehouseSteps({ connectionId }: { connectionId: string }) {
  const { toast } = useToast();
  const [data, setData] = useState<ChannelFulfilment | null>(null);
  const [loadError, setLoadError] = useState('');
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>({ ships: 'channel', note: '', rows: [] });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [askReset, setAskReset] = useState(false);
  const nextId = useRef(1);

  const toDraft = (p: ChannelProfile): Draft => ({
    ships: p.ships,
    note: p.note ?? '',
    rows: (p.asks ?? []).map((a) => ({
      id: nextId.current++, key: a.key, step: a.step, kind: a.kind, label: a.label, hint: a.hint ?? '',
      required: !!a.required, choices: (a.options ?? []).join('\n'), role: a.role ?? '',
    })),
  });

  const load = async () => {
    setLoadError('');
    try {
      const d = await channelsAPI.getFulfilment(connectionId);
      if (d?.marketplace !== false && !d?.profile) throw new Error('The server sent no steps.');
      setData(d);
    } catch (e: any) {
      setLoadError(errText(e, 'No answer from the server.'));
    }
  };
  useEffect(() => { void load(); }, [connectionId]);

  if (loadError && !data) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
        <p role="alert" className="break-words text-destructive">Warehouse steps could not be loaded. {loadError}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void load()}>Try again</Button>
      </div>
    );
  }
  if (!data?.marketplace) return null;

  const start = () => { setDraft(toDraft(data.profile)); setError(''); setOpen(true); };
  const patch = (id: number, change: Partial<Row>) =>
    setDraft((d) => ({ ...d, rows: d.rows.map((r) => (r.id === id ? { ...r, ...change } : r)) }));
  const move = (from: number, by: number) => setDraft((d) => {
    const rows = d.rows.slice();
    const [row] = rows.splice(from, 1);
    rows.splice(from + by, 0, row);
    return { ...d, rows };
  });
  const add = () => setDraft((d) => ({
    ...d,
    rows: [...d.rows, {
      id: nextId.current++, key: '', step: data.steps[0]?.value ?? 'confirm', kind: data.kinds[0]?.value ?? 'text',
      label: '', hint: '', required: false, choices: '', role: '',
    }],
  }));

  const profile = (): ChannelProfile => {
    const note = draft.note.trim();
    const taken = draft.rows.map((r) => r.key).filter(Boolean);
    const asks: ChannelAsk[] = draft.ships === 'store' ? [] : draft.rows.map((r) => {
      let key = r.key;
      if (!key) { key = detailKey(r.label, taken); taken.push(key); }
      const hint = r.hint.trim();
      return {
        key, step: r.step, kind: r.kind, label: r.label.trim(), required: r.required,
        options: r.kind === 'choice' ? choicesOf(r.choices) : [],
        ...(hint ? { hint } : {}), ...(r.role ? { role: r.role } : {}),
      };
    });
    return { ships: draft.ships, ...(note ? { note } : {}), asks };
  };

  const run = async (fn: () => Promise<ChannelFulfilment>, done: string, fallback: string) => {
    setBusy(true);
    setError('');
    try {
      const fresh = await fn();
      setData(fresh);
      setDraft(toDraft(fresh.profile));
      toast({ title: done });
    } catch (e: any) {
      setError(errText(e, fallback));
    } finally {
      setBusy(false);
    }
  };
  const save = () => run(() => channelsAPI.saveFulfilment(connectionId, profile()), 'Warehouse steps saved', 'Could not save the warehouse steps.');
  const reset = () => {
    setAskReset(false);
    void run(() => channelsAPI.resetFulfilment(connectionId), 'Standard steps are back in use', 'Could not go back to the standard steps.');
  };
  const source = SOURCE_WORDS[data.source] ?? data.source;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm">
      <span>
        <span className="font-medium">Warehouse steps</span>
        <span className="block text-xs text-muted-foreground">{source}</span>
      </span>
      <Button type="button" size="sm" variant="outline" onClick={start}>Change steps</Button>

      <Dialog open={open} onOpenChange={(v) => { if (!busy) setOpen(v); }}>
        <DialogContent className="w-[94vw] max-w-2xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Warehouse steps</DialogTitle>
            <DialogDescription>{source}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            <fieldset className="space-y-2" disabled={busy}>
              <legend className="font-medium">Who ships</legend>
              {([['channel', 'The marketplace ships and collects the parcel'], ['store', 'We ship it with our own courier']] as const).map(([value, words]) => (
                <label key={value} className="flex items-start gap-2">
                  <input type="radio" name="ships" className="mt-1" checked={draft.ships === value}
                    onChange={() => setDraft((d) => ({ ...d, ships: value }))} />
                  <span>{words}</span>
                </label>
              ))}
            </fieldset>

            <div>
              <Label htmlFor="steps-note">Note for the floor (optional)</Label>
              <Textarea id="steps-note" rows={2} maxLength={200} value={draft.note} disabled={busy}
                onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))} />
            </div>

            {draft.ships === 'store' ? (
              <p className="text-muted-foreground">Details are asked only when the marketplace ships the parcel.</p>
            ) : (
              <div className="space-y-3">
                <h3 className="font-medium">Details asked</h3>
                {!draft.rows.length && <p className="text-muted-foreground">No details are asked.</p>}
                <ol className="space-y-3">
                  {draft.rows.map((row, i) => {
                    const fid = (name: string) => `detail-${row.id}-${name}`;
                    const name = row.label.trim() || 'detail ' + (i + 1);
                    const hints = hintsFor(row, draft.rows);
                    const roles = data.roles.filter((r) => r.value === row.role || roleFits(r.value, row.kind));
                    return (
                      <li key={row.id} className="space-y-3 rounded-md border p-3">
                        <div>
                          <Label htmlFor={fid('label')}>Label</Label>
                          <Input id={fid('label')} maxLength={80} value={row.label} disabled={busy}
                            onChange={(e) => patch(row.id, { label: e.target.value })} />
                        </div>
                        <div className="grid gap-3 sm:grid-cols-3">
                          <div>
                            <Label htmlFor={fid('step')}>Asked at</Label>
                            <WordSelect id={fid('step')} value={row.step} words={data.steps} disabled={busy}
                              onChange={(step) => patch(row.id, { step })} />
                          </div>
                          <div>
                            <Label htmlFor={fid('kind')}>Kind</Label>
                            <WordSelect id={fid('kind')} value={row.kind} words={data.kinds} disabled={busy}
                              onChange={(kind) => patch(row.id, { kind, role: roleFits(row.role, kind) ? row.role : '' })} />
                          </div>
                          <div>
                            <Label htmlFor={fid('role')}>Meaning</Label>
                            <WordSelect id={fid('role')} value={row.role || NONE} disabled={busy}
                              words={[{ value: NONE, words: 'None' }, ...roles]}
                              onChange={(role) => patch(row.id, { role: role === NONE ? '' : role })} />
                          </div>
                        </div>
                        {row.kind === 'choice' && (
                          <div>
                            <Label htmlFor={fid('choices')}>Choices, one on each line</Label>
                            <Textarea id={fid('choices')} rows={3} value={row.choices} disabled={busy}
                              onChange={(e) => patch(row.id, { choices: e.target.value })} />
                          </div>
                        )}
                        <div>
                          <Label htmlFor={fid('hint')}>Hint shown to staff (optional)</Label>
                          <Input id={fid('hint')} maxLength={160} value={row.hint} disabled={busy}
                            onChange={(e) => patch(row.id, { hint: e.target.value })} />
                        </div>
                        {hints.length > 0 && <p className="text-xs text-warn-ink">{hints.join(' ')}</p>}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex items-center gap-2">
                            <Switch checked={row.required} disabled={busy} onCheckedChange={(required) => patch(row.id, { required })} />
                            Required
                          </label>
                          <div className="flex gap-1">
                            <Button type="button" variant="outline" size="icon-sm" aria-label={`Move ${name} up`} disabled={busy || i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
                            <Button type="button" variant="outline" size="icon-sm" aria-label={`Move ${name} down`} disabled={busy || i === draft.rows.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
                            <Button type="button" variant="outline" size="icon-sm" aria-label={`Remove ${name}`} disabled={busy}
                              onClick={() => setDraft((d) => ({ ...d, rows: d.rows.filter((r) => r.id !== row.id) }))}><Trash2 className="h-4 w-4" /></Button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
                <Button type="button" variant="outline" size="sm" disabled={busy || draft.rows.length >= MAX_DETAILS} onClick={add}>
                  <Plus className="mr-1.5 h-4 w-4" />Add a detail
                </Button>
              </div>
            )}

            {error && <p role="alert" className="text-destructive">{error}</p>}
          </div>
          <DialogFooter className="gap-2">
            {data.source === 'store' && (
              <Button type="button" variant="ghost" className="sm:mr-auto" disabled={busy} onClick={() => setAskReset(true)}>Use the standard steps</Button>
            )}
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Close</Button>
            <Button type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save steps'}</Button>
          </DialogFooter>
          <Dialog open={askReset} onOpenChange={setAskReset}>
            <DialogContent className="w-[94vw] max-w-md">
              <DialogHeader>
                <DialogTitle>Use the standard steps?</DialogTitle>
                <DialogDescription>This store's own steps for this channel are removed.</DialogDescription>
              </DialogHeader>
              <DialogFooter className="gap-2">
                <Button type="button" variant="outline" onClick={() => setAskReset(false)}>Cancel</Button>
                <Button type="button" onClick={reset}>Use the standard steps</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </DialogContent>
      </Dialog>

    </div>
  );
}
