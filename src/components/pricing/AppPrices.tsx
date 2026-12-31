import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import {
  Btn, EmptyRow, Field, MoneyInput, RateInput, SectionCard, SelectInput, StatusChip, TableShell, TBody, Td, TextInput, Th, THead, Tr, inrMinor, rateText,
} from '@/components/erp';
import { CatalogItemPicker, categorySubtree, useCatalogItems } from '@/components/common/CatalogItemPicker';
import { ProductPicker, type PickedProduct } from '@/components/reviews/ProductPicker';
import { ConfirmDialog, ErrorNote, Loading, Notice, OnOff, useLoad, whyDisabled } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { formatDateTime, fromStoreDateTimeInput, storeDateTimeInput } from '@/utils/date';
import {
  APP_PRICE_CURRENCY, SCOPE_WORDS, changeAppPrice, clashOf, createAppPrice, deleteAppPrice, draftOf, draftProblem, generalRules, isAppPrice, listRules, scopeOf, stateOf,
  valueBody, type AppPriceDraft, type AppPriceRule, type AppPriceScope,
} from '@/lib/v2/appPrices';
import { PRICING_PERMS } from '@/lib/v2/pricing';

const BLANK: AppPriceDraft = {
  scope: 'pack', label: '', productId: null, variationId: null, categoryIds: [], kind: 'fixed_price', amount: null, percent: null,
  startsAt: null, endsAt: null,
};
const STATE_WORDS = { inactive: 'Off', scheduled: 'Starts later', expired: 'Ended', active: 'Running' } as const;

function priceText(r: AppPriceRule): string {
  const d = draftOf(r);
  if (d.kind === 'fixed_price') return d.amount === null ? 'Not given' : inrMinor(d.amount);
  return d.percent === null ? 'Not given' : `${rateText(d.percent)} off the selling price`;
}

/** App prices (lib/v2/appPrices.ts): what the store's app charges when it differs from the website. */
const AppPrices: React.FC = () => {
  const { hasPerm } = useAuth();
  const canManage = hasPerm(PRICING_PERMS.manage);
  const canDelete = hasPerm('products.delete');
  const list = useLoad(listRules, []);
  const categories = useCatalogItems('category');
  const now = Date.now();
  const rules = (list.data ?? []).filter(isAppPrice);
  const others = generalRules(list.data ?? [], now);

  /** The rule being changed, `new`, or nothing. */
  const [editing, setEditing] = useState<AppPriceRule | 'new' | null>(null);
  const [draft, setDraft] = useState<AppPriceDraft>(BLANK);
  const [picked, setPicked] = useState<PickedProduct | null>(null);
  const [roots, setRoots] = useState<string[]>([]);
  const [asked, setAsked] = useState<{ rule: AppPriceRule; what: 'on' | 'delete' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const set = (patch: Partial<AppPriceDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const open = (rule: AppPriceRule | 'new') => {
    setEditing(rule); setPicked(null); setRoots([]); setError(null);
    setDraft(rule === 'new' ? BLANK : draftOf(rule));
  };

  /** The draft with what the pickers chose. */
  const full = useMemo<AppPriceDraft>(() => {
    if (editing !== 'new') return draft;
    const names = roots.map((id) => categories.items.find((c) => c.id === id)?.name).filter(Boolean).join(', ');
    return {
      ...draft,
      productId: picked?.product_id ?? null,
      variationId: draft.scope === 'pack' ? picked?.variation_id ?? null : null,
      categoryIds: draft.scope === 'category' ? [...categorySubtree(categories.items, roots)] : [],
      label: draft.scope === 'store' ? 'every product' : draft.scope === 'category' ? names
        : [picked?.name, draft.scope === 'pack' ? picked?.sku : 'every pack'].filter(Boolean).join(', '),
    };
  }, [editing, draft, picked, roots, categories.items]);
  const clash = editing === 'new' && !draftProblem(full) ? clashOf(rules, full) : null;
  const off = whyDisabled(canManage, [draftProblem(full), clash && 'This already has an app price in the list. Change that one.'], 'Manage products');

  const run = async (work: () => Promise<unknown>, done: () => void) => {
    setBusy(true); setError(null);
    try { await work(); done(); await list.reload(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const save = () => run(
    () => (editing === 'new' ? createAppPrice(full) : changeAppPrice((editing as AppPriceRule).id, valueBody(full))),
    () => setEditing(null),
  );

  if (list.loading && !list.data) return <Loading label="Reading the app prices" />;
  if (list.error) return <ErrorNote error={list.error} what="App prices" onRetry={() => void list.reload()} />;

  return (
    <>
      <Notice tone="info">
        An app price is what a shopper pays in the app. The website and business prices stay as they are, and no price goes above the MRP. A coupon only for the app is on <Link to="/app/offers" className="underline">App offers</Link>.
      </Notice>
      {others.length > 0 && (
        <Notice tone="warn">
          Other price rules are running: {others.slice(0, 3).map((r) => r.name).join(', ')}{others.length > 3 ? ` and ${others.length - 3} more` : ''}. The app uses an app price in place of them, unless such a rule comes first. Check that an app price is not above what the website charges after them.
        </Notice>
      )}
      <SectionCard
        title="App prices"
        description="When two fit the same pack, the most exact one is used: the pack, then the product, the category, every product. A change shows in the app within a minute."
        action={canManage && !editing ? <Btn size="sm" onClick={() => open('new')}><Plus className="h-4 w-4" />New app price</Btn> : undefined}
      >
        {editing && (
          <div className="mb-4 space-y-4 rounded-lg border border-gray-200 p-4">
            {editing === 'new' ? (
              <>
                <Field label="For">
                  <SelectInput value={draft.scope} disabled={busy} onChange={(e) => {
                    const scope = e.target.value as AppPriceScope;
                    set({ scope, kind: scope === 'pack' ? draft.kind : 'percent_off_current' });
                    setPicked(null); setRoots([]);
                  }}>
                    {(Object.keys(SCOPE_WORDS) as AppPriceScope[]).map((s) => <option key={s} value={s}>{SCOPE_WORDS[s]}</option>)}
                  </SelectInput>
                </Field>
                {(draft.scope === 'pack' || draft.scope === 'product') && (
                  <ProductPicker value={picked} onChange={setPicked} label={draft.scope === 'pack' ? 'Pack' : 'Product'} />
                )}
                {draft.scope === 'category' && (
                  <div>
                    <CatalogItemPicker kind="category" value={roots} onChange={setRoots} ordered={false} disabled={busy} label="Categories" />
                    <p className="mt-1 text-xs text-gray-500">The categories under it today are included. One added later is not.</p>
                  </div>
                )}
              </>
            ) : <p className="font-medium text-gray-900">{editing.name}</p>}
            <div className="flex flex-wrap items-start gap-4">
              {full.scope === 'pack' && (
                <Field label="How">
                  <SelectInput value={draft.kind} disabled={busy} onChange={(e) => set({ kind: e.target.value as AppPriceDraft['kind'] })}>
                    <option value="fixed_price">Set the price</option>
                    <option value="percent_off_current">Percent off the selling price</option>
                  </SelectInput>
                </Field>
              )}
              {draft.kind === 'fixed_price' ? (
                <Field label="App price">
                  <MoneyInput value={draft.amount} currency={APP_PRICE_CURRENCY} disabled={busy} aria-label="App price" onChange={(amount) => set({ amount })} />
                </Field>
              ) : (
                <Field label="Off the selling price">
                  <RateInput value={draft.percent} disabled={busy} aria-label="Percent off the selling price" onChange={(percent) => set({ percent })} />
                </Field>
              )}
              <Field label="From (optional)">
                <TextInput type="datetime-local" value={draft.startsAt ? storeDateTimeInput(draft.startsAt) : ''} disabled={busy}
                  onChange={(e) => set({ startsAt: fromStoreDateTimeInput(e.target.value) })} />
              </Field>
              <Field label="Until (optional)">
                <TextInput type="datetime-local" value={draft.endsAt ? storeDateTimeInput(draft.endsAt) : ''} disabled={busy}
                  onChange={(e) => set({ endsAt: fromStoreDateTimeInput(e.target.value) })} />
              </Field>
            </div>
            <p className="text-xs text-gray-500">
              Times are on the store's clock. {editing === 'new' ? 'A new app price is saved off. Turn it on in the list.' : editing.is_active ? 'This one is on: saving changes what the app charges.' : ''} A pack priced by the ERP is only ever lowered by an app price, never raised.
            </p>
            {error ? <ErrorNote error={error} what="Saving the app price" /> : null}
            <div className="flex flex-wrap items-center gap-2">
              <Btn onClick={() => void save()} disabled={busy || !!off} title={off ?? undefined}>{busy ? 'Saving' : 'Save'}</Btn>
              <Btn variant="outline" disabled={busy} onClick={() => setEditing(null)}>Cancel</Btn>
              {off && <span className="text-xs text-gray-500">{off}</span>}
            </div>
          </div>
        )}
        {error && !editing && !asked ? <ErrorNote error={error} what="Changing the app price" /> : null}
        <TableShell>
          <table className="w-full text-sm">
            <THead>
              <Th>For</Th>
              <Th>App price</Th>
              <Th>When</Th>
              <Th>State</Th>
              <Th>On</Th>
              <Th><span className="sr-only">Change</span></Th>
            </THead>
            <TBody>
              {rules.length === 0 && <EmptyRow colSpan={6}>No app price yet. The app shows the website's prices.</EmptyRow>}
              {rules.map((r) => {
                const st = stateOf(r, now);
                return (
                  <Tr key={r.id}>
                    <Td>
                      <div className="font-medium text-gray-900">{r.name.replace(/^App price: /, '')}</div>
                      <div className="text-xs text-gray-500">{SCOPE_WORDS[scopeOf(r)]}</div>
                    </Td>
                    <Td className="tabular-nums">{priceText(r)}</Td>
                    <Td className="text-xs text-gray-600">
                      {!r.starts_at && !r.ends_at ? 'Always' : <>{r.starts_at && <>From {formatDateTime(r.starts_at)}<br /></>}{r.ends_at && <>until {formatDateTime(r.ends_at)}</>}</>}
                    </Td>
                    <Td><StatusChip status={st} label={STATE_WORDS[st]} /></Td>
                    <Td>
                      <OnOff on={r.is_active} label={`${r.name} is on`} disabled={!canManage || busy} onToggle={() => {
                        setError(null);
                        if (r.is_active) void run(() => changeAppPrice(r.id, { is_active: false }), () => {});
                        else setAsked({ rule: r, what: 'on' });
                      }} />
                    </Td>
                    <Td>
                      <span className="flex justify-end gap-1">
                        {canManage && <Btn size="sm" variant="ghost" disabled={busy} onClick={() => open(r)} aria-label={`Change ${r.name}`}><Pencil className="h-4 w-4" />Change</Btn>}
                        {canDelete && <Btn size="sm" variant="ghost" disabled={busy} onClick={() => { setError(null); setAsked({ rule: r, what: 'delete' }); }} aria-label={`Delete ${r.name}`}><Trash2 className="h-4 w-4" /></Btn>}
                      </span>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </table>
        </TableShell>
      </SectionCard>
      <ConfirmDialog
        open={!!asked}
        title={asked?.what === 'delete' ? 'Delete this app price?' : 'Turn this app price on?'}
        confirmLabel={asked?.what === 'delete' ? 'Delete' : 'Turn on'}
        danger={asked?.what === 'delete'}
        busy={busy}
        onClose={() => setAsked(null)}
        onConfirm={() => {
          if (!asked) return;
          const { rule, what } = asked;
          void run(() => (what === 'delete' ? deleteAppPrice(rule.id) : changeAppPrice(rule.id, { is_active: true })), () => setAsked(null));
        }}
      >
        {asked && <p>{asked.rule.name.replace(/^App price: /, '')}: {priceText(asked.rule)}.</p>}
        <p>{asked?.what === 'delete' ? 'The app goes back to the website price.' : 'Shoppers in the app see and pay this price within a minute.'}</p>
        {error ? <ErrorNote error={error} /> : null}
      </ConfirmDialog>
    </>
  );
};

export default AppPrices;
