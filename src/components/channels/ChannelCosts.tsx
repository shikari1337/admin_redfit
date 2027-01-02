import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api, channelsAPI } from '../../services/api';
import { loadStoreConfig } from '../../lib/storeConfig';
import {
  CHARGED_ON, FEE_KINDS, SCOPES, costsBlocker, costsBody, costsCurrency, costsDraft, feeHints, newFee, newRate, rateHints,
  type ChannelCostsView, type CostScope, type CostsDraft, type FeeDraft, type FeeKind, type RateDraft,
} from '../../lib/channelCosts';
import { formatMoney, toMoney } from '../../lib/v2/money';
import { formatDay, todayIso } from '../../utils/date';
import InfoTip from '../common/InfoTip';
import { CatalogItemPicker } from '../common/CatalogItemPicker';
import { ProductPicker } from '../reviews/ProductPicker';
import { WordSelect } from './WarehouseSteps';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';

const EMPTY: CostsDraft = { charged_on: '', commission: [], fees: [] };
/** A 404 for the connection itself (commerce `channel_not_found`); any other 404 is a server without the route. */
const GONE = 'commerce.channel_not_found';
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The server's own words, with the row it refused when it names one (the rows are sent in the order shown). */
function refusal(e: any, fallback: string): string {
  const body = e?.response?.data;
  const first = body?.errors?.[0];
  const words = first?.msg || body?.message || e?.message || fallback;
  const at = /(commission|fees)\D{0,3}(\d+)/.exec(String(first?.field ?? ''));
  return at ? `${at[1] === 'fees' ? 'Fee' : 'Commission rate'} ${Number(at[2]) + 1}: ${words}` : words;
}

/** What a saved rate is for. */
const rateFor = (r: RateDraft) => (r.scope === 'all'
  ? r.label || 'Every product'
  : `${{ category: 'Category', brand: 'Brand', product: 'Product' }[r.scope]}: ${r.label || 'Name not available'}`);

function SavedRow({ title, value, from, busy, onNew, onRemove }: {
  title: string; value: string; from: string; busy: boolean; onNew: () => void; onRemove: () => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
      <span className="min-w-0">
        <span className="block break-words font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{value}, from {formatDay(from, from)}</span>
      </span>
      <span className="flex gap-1">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onNew}>New rate</Button>
        <Button type="button" size="icon-sm" variant="outline" aria-label={`Remove ${title}, from ${formatDay(from, from)}`} disabled={busy} onClick={onRemove}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </span>
    </li>
  );
}

/**
 * "Commission and expenses" of one channel connection (CHANNEL-MONEY-2JAN B): what the channel charges, by dated rows,
 * for the dashboard's estimates. A saved row is never retyped: a change is a new row from its own day.
 */
export default function ChannelCosts({ connectionId, startOpen = false }: { connectionId: string; startOpen?: boolean }) {
  const { toast } = useToast();
  const [data, setData] = useState<ChannelCostsView | null>(null);
  const [loadError, setLoadError] = useState('');
  /** Why there is no card: the server has no such route yet, or the connection is gone. */
  const [absent, setAbsent] = useState<'' | 'not_served' | 'gone'>('');
  const [settingsCurrency, setSettingsCurrency] = useState('');
  const currency = costsCurrency(data, settingsCurrency);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<CostsDraft>(EMPTY);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [askRemove, setAskRemove] = useState(false);
  const counter = useRef(1);
  const nextId = () => counter.current++;

  const show = (view: ChannelCostsView) => { setDraft(costsDraft(view, nextId)); setTried(false); setError(''); };
  const load = async (thenOpen = false) => {
    setLoadError('');
    try {
      const view = await channelsAPI.getCosts(connectionId);
      if (!view || typeof view !== 'object') throw new Error('The server sent no settings.');
      setData(view);
      if (thenOpen) { show(view); setOpen(true); }
    } catch (e: any) {
      if (e?.response?.data?.code === GONE) setAbsent('gone');
      else if ([404, 405, 501].includes(Number(e?.response?.status))) setAbsent('not_served');
      else setLoadError(refusal(e, 'No answer from the server.'));
    }
  };
  useEffect(() => { void load(startOpen); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [connectionId]);

  // Only where the costs answer names no currency: the store settings as every screen reads them (loadStoreConfig).
  useEffect(() => {
    if (!open || currency) return;
    let alive = true;
    api.get('/settings').then((r: any) => {
      if (!alive || !r?.data || typeof r.data !== 'object') return;
      const code = loadStoreConfig(r.data).regional.currency;
      setSettingsCurrency(code);
      setDraft((d) => ({ ...d, fees: d.fees.map((f) => (!f.saved && !f.currency ? { ...f, currency: code } : f)) }));
    }).catch(() => { /* an amount fee then says the currency could not be read */ });
    return () => { alive = false; };
  }, [open, currency]);

  if (absent) {
    return (
      <div className="rounded-md border p-3 text-sm">
        <span className="font-medium">Commission and expenses</span>
        <span className="block text-xs text-muted-foreground">{absent === 'gone' ? 'This channel is no longer connected.' : 'This needs the next server update.'}</span>
      </div>
    );
  }
  if (loadError && !data) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm">
        <p role="alert" className="break-words text-destructive">Commission and expenses could not be loaded. {loadError}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void load()}>Try again</Button>
      </div>
    );
  }
  if (!data) return null;

  const isSet = data.set ?? !!data.costs;
  const maxRates = data.limits?.commission ?? Infinity;
  const maxFees = data.limits?.fees ?? Infinity;
  const summary = isSet
    ? `${count(data.costs?.commission?.length ?? 0, 'commission rate', 'commission rates')}, ${count(data.costs?.fees?.length ?? 0, 'fee', 'fees')}`
    : 'Not set';

  const patchRate = (id: number, change: Partial<RateDraft>) =>
    setDraft((d) => ({ ...d, commission: d.commission.map((r) => (r.id === id ? { ...r, ...change } : r)) }));
  const patchFee = (id: number, change: Partial<FeeDraft>) =>
    setDraft((d) => ({ ...d, fees: d.fees.map((f) => (f.id === id ? { ...f, ...change } : f)) }));
  const addRate = (like?: RateDraft) => setDraft((d) => ({ ...d, commission: [...d.commission, newRate(nextId(), todayIso(), like)] }));
  const addFee = (like?: FeeDraft) => setDraft((d) => ({ ...d, fees: [...d.fees, newFee(nextId(), todayIso(), currency, like)] }));
  const dropRate = (id: number) => setDraft((d) => ({ ...d, commission: d.commission.filter((r) => r.id !== id) }));
  const dropFee = (id: number) => setDraft((d) => ({ ...d, fees: d.fees.filter((f) => f.id !== id) }));

  /** Every saved row was taken out: that is a removal, not a save. */
  const emptied = isSet && !draft.commission.length && !draft.fees.length;

  const run = async (fn: () => Promise<ChannelCostsView>, done: string, fallback: string) => {
    setBusy(true);
    setError('');
    try {
      const fresh = await fn();
      setData(fresh);
      show(fresh);
      toast({ title: done });
    } catch (e: any) {
      setError(refusal(e, fallback));
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    setTried(true);
    const stop = costsBlocker(draft);
    if (stop) { setError(stop); return; }
    void run(() => channelsAPI.saveCosts(connectionId, costsBody(draft)), 'Commission and expenses saved', 'Could not save the commission and expenses.');
  };
  const remove = () => {
    setAskRemove(false);
    void run(() => channelsAPI.removeCosts(connectionId), 'Commission and expenses removed', 'Could not remove the commission and expenses.');
  };
  const feeValue = (f: FeeDraft) => {
    const money = toMoney(f.amount, f.currency);
    const value = f.kind === 'percent_of_sale' ? `${f.percent}%` : money ? formatMoney(money) : '';
    return `${value} ${{ per_order: 'on each order', percent_of_sale: 'of the sale', per_returned_order: 'on each returned order' }[f.kind] ?? ''}`.trim();
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm">
      <span>
        <span className="font-medium">Commission and expenses</span>
        <span className="block text-xs text-muted-foreground">{summary}</span>
      </span>
      <Button type="button" size="sm" variant="outline" onClick={() => { show(data); setOpen(true); }}>
        {isSet ? 'Change rates' : 'Set rates'}
      </Button>

      <Dialog open={open} onOpenChange={(v) => { if (!busy) setOpen(v); }}>
        <DialogContent className="w-[94vw] max-w-2xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Commission and expenses</DialogTitle>
            <DialogDescription>
              The dashboard uses these to estimate what this channel costs you. Nothing is posted to Books and no order changes.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-5 text-sm">
            <fieldset className="space-y-2" disabled={busy}>
              <legend className="font-medium">A percentage is taken on</legend>
              {CHARGED_ON.map(({ value, words }) => (
                <label key={value} className="flex items-start gap-2">
                  <input type="radio" name="charged-on" className="mt-1" checked={draft.charged_on === value}
                    onChange={() => setDraft((d) => ({ ...d, charged_on: value }))} />
                  <span>{words}</span>
                </label>
              ))}
              {!draft.charged_on && <p className="text-xs text-warn-ink">Choose one before saving.</p>}
              <p className="text-xs text-muted-foreground">Changing this changes the estimates of earlier orders too. A new rate or fee counts only from its own day.</p>
            </fieldset>

            <section className="space-y-3">
              <h3 className="flex items-center gap-1.5 font-medium">
                Commission
                <InfoTip text="The closest rate is used for each item: its product, then its brand, then its category, then every product. A category covers the products filed directly in it, not those in the categories under it. To change a rate, add a new one from the day it starts. Earlier orders keep the earlier rate. An order marked returned has no commission in the estimate." />
              </h3>
              {!draft.commission.length && <p className="text-muted-foreground">No commission is set.</p>}
              <ol className="space-y-3">
                {draft.commission.map((row) => {
                  if (row.saved) {
                    return <SavedRow key={row.id} title={rateFor(row)} value={`${row.percent}%`} from={row.from}
                      busy={busy} onNew={() => addRate(row)} onRemove={() => dropRate(row.id)} />;
                  }
                  const fid = (name: string) => `rate-${row.id}-${name}`;
                  const hints = tried ? rateHints(row, draft.commission) : [];
                  return (
                    <li key={row.id} className="space-y-3 rounded-md border p-3">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div>
                          <Label htmlFor={fid('scope')}>Applies to</Label>
                          <WordSelect id={fid('scope')} value={row.scope} words={SCOPES} disabled={busy}
                            onChange={(scope) => patchRate(row.id, { scope: scope as CostScope, ref: '', label: '' })} />
                        </div>
                        <div>
                          <Label htmlFor={fid('percent')}>Commission %</Label>
                          <Input id={fid('percent')} inputMode="decimal" value={row.percent} disabled={busy}
                            onChange={(e) => patchRate(row.id, { percent: e.target.value })} />
                        </div>
                        <div>
                          <Label htmlFor={fid('from')}>From</Label>
                          <Input id={fid('from')} type="date" value={row.from} disabled={busy}
                            onChange={(e) => patchRate(row.id, { from: e.target.value })} />
                        </div>
                      </div>
                      {(row.scope === 'category' || row.scope === 'brand') && (
                        <CatalogItemPicker kind={row.scope} value={row.ref ? [row.ref] : []} max={1} ordered={false} disabled={busy}
                          onChange={(ids) => patchRate(row.id, { ref: ids[0] ?? '' })} />
                      )}
                      {row.scope === 'product' && (
                        <ProductPicker label="" hint="Type at least 3 characters. The rate covers every pack of the product."
                          value={row.ref ? { product_id: row.ref, variation_id: null, name: row.label || 'Name not available' } : null}
                          onChange={(p) => patchRate(row.id, { ref: p?.product_id ?? '', label: p?.name ?? '' })} />
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-warn-ink">{hints.join(' ')}</p>
                        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => dropRate(row.id)}>Remove</Button>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <Button type="button" variant="outline" size="sm" disabled={busy || draft.commission.length >= maxRates} onClick={() => addRate()}>
                <Plus className="mr-1.5 h-4 w-4" />Add a commission rate
              </Button>
            </section>

            <section className="space-y-3">
              <h3 className="flex items-center gap-1.5 font-medium">
                Fees
                <InfoTip text="To change a fee, add a new rate for it from the day it starts. To stop a fee, add a new rate of zero. An order marked returned has only the fees set on each returned order, not those on each order or on the sale." />
              </h3>
              {!draft.fees.length && <p className="text-muted-foreground">No fees are set.</p>}
              <ol className="space-y-3">
                {draft.fees.map((row) => {
                  if (row.saved) {
                    return <SavedRow key={row.id} title={row.name} value={feeValue(row)} from={row.from}
                      busy={busy} onNew={() => addFee(row)} onRemove={() => dropFee(row.id)} />;
                  }
                  const fid = (name: string) => `fee-${row.id}-${name}`;
                  const hints = tried ? feeHints(row, draft.fees) : [];
                  const byPercent = row.kind === 'percent_of_sale';
                  return (
                    <li key={row.id} className="space-y-3 rounded-md border p-3">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <Label htmlFor={fid('name')}>Name</Label>
                          <Input id={fid('name')} maxLength={60} value={row.name} disabled={busy}
                            onChange={(e) => patchFee(row.id, { name: e.target.value })} />
                        </div>
                        <div>
                          <Label htmlFor={fid('kind')}>How it is charged</Label>
                          <WordSelect id={fid('kind')} value={row.kind} words={FEE_KINDS} disabled={busy}
                            onChange={(kind) => patchFee(row.id, { kind: kind as FeeKind })} />
                        </div>
                        <div>
                          <Label htmlFor={fid('value')}>{byPercent ? 'Percent' : row.currency ? `Amount (${row.currency})` : 'Amount'}</Label>
                          <Input id={fid('value')} inputMode="decimal" value={byPercent ? row.percent : row.amount} disabled={busy}
                            onChange={(e) => patchFee(row.id, byPercent ? { percent: e.target.value } : { amount: e.target.value })} />
                        </div>
                        <div>
                          <Label htmlFor={fid('from')}>From</Label>
                          <Input id={fid('from')} type="date" value={row.from} disabled={busy}
                            onChange={(e) => patchFee(row.id, { from: e.target.value })} />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-warn-ink">{hints.join(' ')}</p>
                        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => dropFee(row.id)}>Remove</Button>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <Button type="button" variant="outline" size="sm" disabled={busy || draft.fees.length >= maxFees} onClick={() => addFee()}>
                <Plus className="mr-1.5 h-4 w-4" />Add a fee
              </Button>
            </section>

            {emptied && <p className="text-warn-ink">No rate or fee is left. Use Remove all to show this channel's costs as not set.</p>}
            {error && <p role="alert" className="text-destructive">{error}</p>}
          </div>
          <DialogFooter className="gap-2">
            {isSet && (
              <Button type="button" variant={emptied ? 'destructive' : 'ghost'} className="sm:mr-auto" disabled={busy} onClick={() => setAskRemove(true)}>Remove all</Button>
            )}
            <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Close</Button>
            {!emptied && <Button type="button" disabled={busy} onClick={save}>{busy ? 'Saving' : 'Save rates'}</Button>}
          </DialogFooter>
          <Dialog open={askRemove} onOpenChange={setAskRemove}>
            <DialogContent className="w-[94vw] max-w-md">
              <DialogHeader>
                <DialogTitle>Remove all commission and expenses?</DialogTitle>
                <DialogDescription>Every rate and fee of this channel is removed, and the dashboard shows its costs as not set.</DialogDescription>
              </DialogHeader>
              <DialogFooter className="gap-2">
                <Button type="button" variant="outline" onClick={() => setAskRemove(false)}>Cancel</Button>
                <Button type="button" variant="destructive" onClick={remove}>Remove all</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </DialogContent>
      </Dialog>
    </div>
  );
}
