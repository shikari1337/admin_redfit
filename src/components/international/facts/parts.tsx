/**
 * Small shared parts of the Product facts tab (INTL-ADMIN-2 part 1): the calm "not set up yet" state, one fact input
 * (typed by kind), the paged group and pack reads, and the pack line. Nothing here defaults a fact a person reads from a
 * label.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Field, SelectInput, TextInput } from '@/components/erp';
import { countryFor, useCountries } from '@/lib/v2/reference';
import InfoTip from '@/components/common/InfoTip';
import { productFactsApi, refusalOf, type FactGroup, type FactGroups, type FactPack, type GroupKey, type GroupsFactsFilter } from '@/lib/v2/productFacts';
import { FACT_META, factLabel, packWords } from '../intlWords';

/** The product register is not set up on this server yet: plain words, no error styling, no retry. */
export const NotSetUp: React.FC = () => (
  <p className="px-5 py-4 text-sm text-gray-700">
    This part fills in once the product register is set up. Every product gets its product id first, and Growcord sets that
    up for you. Nothing is wrong with your catalogue and there is nothing to do yet.
  </p>
);

/** Country of manufacture: a pick from the reference list (the value is the country's code), never typed text. */
const CountryInput: React.FC<{ value: string; onChange: (v: string) => void; disabled?: boolean; label: React.ReactNode; problem?: string }> = ({ value, onChange, disabled, label, problem }) => {
  const countries = useCountries();
  const code = countryFor(value, countries)?.code ?? '';
  return (
    <Field label={label}>
      <SelectInput value={code} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        <option value="">Not typed yet</option>
        {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
      </SelectInput>
      {value && !code && <span className="text-xs text-amber-700">The catalogue's value is not a country the list knows. Choose the country from the list.</span>}
      {problem && <span className="text-xs text-amber-700">{problem}</span>}
    </Field>
  );
};

/** One fact's input, by the kind the contract gives it. `value` is the text typed; a yes or no is 'true' or 'false'. */
export const FactInput: React.FC<{
  field: string; value: string; onChange: (v: string) => void; disabled?: boolean; extraTip?: string; problem?: string;
}> = ({ field, value, onChange, disabled, extraTip, problem }) => {
  const meta = FACT_META[field];
  const tip = [meta?.tip, extraTip].filter(Boolean).join(' ');
  const label = <>{factLabel(field)}{tip ? <> <InfoTip text={tip} /></> : null}</>;
  const why = problem ? <span className="text-xs text-amber-700">{problem}</span> : null;
  if (meta?.kind === 'country') return <CountryInput value={value} onChange={onChange} disabled={disabled} label={label} problem={problem} />;
  if (meta?.kind === 'bool') {
    return (
      <Field label={label}>
        <SelectInput value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          <option value="">Not typed yet</option>
          <option value="true">Yes</option>
          <option value="false">No</option>
        </SelectInput>
        {why}
      </Field>
    );
  }
  if (meta?.kind === 'choice') {
    return (
      <Field label={label}>
        <SelectInput value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
          <option value="">Not typed yet</option>
          {(meta.choices ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
        </SelectInput>
        {why}
      </Field>
    );
  }
  return (
    <Field label={label}>
      <TextInput
        value={value} disabled={disabled} autoComplete="off"
        inputMode={meta?.kind === 'decimal' ? 'decimal' : meta?.kind === 'int' ? 'numeric' : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {why}
    </Field>
  );
};

/** A fact's plain label; a fact the label map does not hold reads "Another fact", never its field name. */
export const heldLabel = (field: string): string => FACT_META[field]?.label ?? 'Another fact';

/** A typed value as the contract wants it, or an error line for the field; empty is "not given". */
export function readFact(field: string, text: string): { value?: string | number | boolean; problem?: string } {
  const t = text.trim();
  if (!t) return {};
  const kind = FACT_META[field]?.kind;
  if (kind === 'bool') return { value: t === 'true' };
  if (kind === 'country') return { value: countryFor(t)?.code ?? t };
  if (kind === 'int') return /^\d{1,9}$/.test(t) ? { value: Number(t) } : { problem: `${factLabel(field)}: whole number only.` };
  if (kind === 'decimal') return /^\d+(\.\d+)?$/.test(t) ? { value: t } : { problem: `${factLabel(field)}: a number such as 12 or 0.5.` };
  return { value: t };
}

/** The group a row stands for, as the reads ask for it. */
export const keyOf = (g: FactGroup): GroupKey => ({
  brand_id: g.brand_id, remedy_key: g.remedy_key, form: g.form, pack_quantity: g.pack_quantity, pack_unit: g.pack_unit,
});
export const groupName = (g: FactGroup): string => [g.remedy ?? 'Remedy not named', g.form, packWords(g.pack_quantity, g.pack_unit)].filter(Boolean).join(', ');

/** A pack's line: its potency and its pack. */
export const packLine = (p: FactPack): string =>
  [p.potency_value ? `${p.potency_value}${p.potency_scale ? ` ${p.potency_scale}` : ''}` : 'No potency', packWords(p.pack_quantity, p.pack_unit)].join(', ');

const GROUP_PAGE = 200;
export interface GroupFilter { brand_id: string; form: string; facts?: GroupsFactsFilter }

/** The server refused the `facts` parameter (a server before INTL-FACTS-2): the screen then filters the pages itself. */
const refusedFactsParam = (e: unknown): boolean => {
  const r = refusalOf(e);
  const errs = r.details.errors;
  return r.details.field === 'facts' || (Array.isArray(errs) && errs.some((x) => (x as { field?: string })?.field === 'facts'));
};
const keepsFilter = (g: FactGroup, facts: GroupsFactsFilter | undefined): boolean =>
  !facts || (facts === 'pending' ? g.with_pending_facts > 0 : facts === 'none' ? g.with_no_facts > 0 : g.with_accepted_facts > 0);

/**
 * The groups of the store a page at a time, as the server sends them. The maker list is the answer's `makers` (the whole
 * filtered set) when the server sends it, else what the pages read so far hold. `refresh` reads the pages already shown again.
 */
export function useFactGroups(storeId: string | undefined, filter: GroupFilter) {
  const [rows, setRows] = useState<FactGroup[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(!!storeId);
  const [error, setError] = useState<unknown>(null);
  const [seenMakers, setSeenMakers] = useState<Map<string, string>>(new Map());
  const [serverMakers, setServerMakers] = useState<{ list: Map<string, string>; truncated: boolean } | null>(null);
  const [forms, setForms] = useState<Set<string>>(new Set());
  const [serverFilters, setServerFilters] = useState(true);
  // How many groups the server sent in all, before any filtering the screen does itself.
  const [looked, setLooked] = useState(0);
  const seq = useRef(0);
  const shown = useRef(0);
  shown.current = rows.length;

  const page = useCallback(async (skip: number, useFacts: boolean) => productFactsApi.groups(storeId as string, {
    limit: GROUP_PAGE, ...(skip ? { skip } : {}),
    ...(filter.brand_id ? { brand_id: filter.brand_id } : {}), ...(filter.form ? { form: filter.form } : {}),
    ...(useFacts && filter.facts ? { facts: filter.facts } : {}),
  }), [storeId, filter.brand_id, filter.form, filter.facts]);

  const take = useCallback((p: FactGroups) => {
    setSeenMakers((old) => {
      const m = new Map(old);
      p.groups.forEach((g) => { if (g.brand_id && g.brand) m.set(g.brand_id, g.brand); });
      return m;
    });
    if (p.makers) setServerMakers({ list: new Map(p.makers.filter((m) => m.name).map((m) => [m.brand_id, m.name as string])), truncated: p.makers_truncated === true });
    setForms((old) => {
      const f = new Set(old);
      p.groups.forEach((g) => { if (g.form) f.add(g.form); });
      return f;
    });
  }, []);

  /** Reads from the first page; `count` is how many groups to have again (the pages already shown). */
  const load = useCallback(async (skip?: number, count = 0) => {
    if (!storeId) return;
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      let useFacts = serverFilters;
      let from = skip ?? 0;
      let got: FactGroup[] = [];
      let readRaw = 0;
      let nextSkip: number | null = null;
      for (;;) {
        let p: FactGroups;
        try {
          p = await page(from, useFacts);
        } catch (e) {
          if (useFacts && filter.facts && refusedFactsParam(e)) { useFacts = false; setServerFilters(false); p = await page(from, false); } else throw e;
        }
        if (mine !== seq.current) return;
        take(p);
        readRaw += p.groups.length;
        got = [...got, ...p.groups.filter((g) => useFacts || keepsFilter(g, filter.facts))];
        nextSkip = p.next_skip ?? null;
        from = nextSkip ?? 0;
        if (nextSkip === null || got.length >= count) break;
      }
      setRows((old) => (skip ? [...old, ...got] : got));
      setNext(nextSkip);
      setLooked((old) => (skip ? old : 0) + readRaw);
    } catch (e) {
      if (mine === seq.current) { setError(e); if (!skip) setRows([]); }
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [storeId, page, take, serverFilters, filter.facts]);

  useEffect(() => {
    void load();
    return () => { seq.current += 1; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId, filter.brand_id, filter.form, filter.facts]);

  return {
    rows, loading, error, hasMore: next !== null,
    more: () => { if (next !== null) void load(next); },
    reload: () => load(),
    /** Reads again, keeping the pages already shown. */
    refresh: () => load(undefined, shown.current),
    // the server's whole set, plus every maker read so far (so the chosen maker stays in the list when a filter narrows the set)
    makers: new Map([...seenMakers, ...(serverMakers?.list ?? [])]), makersTruncated: serverMakers?.truncated === true, forms,
    /** True while the server filters by `facts` (else the screen filters the pages it reads). */
    serverFiltered: serverFilters,
    /** Groups read from the server so far (what "looked through" counts on a server that cannot filter). */
    looked,
  };
}

/** One group's packs, a page at a time. */
export function useGroupPacks(storeId: string | undefined, group: GroupKey) {
  const [rows, setRows] = useState<FactPack[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const seq = useRef(0);
  const key = JSON.stringify(group);

  const load = useCallback(async (cursor?: string) => {
    if (!storeId) return;
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const page = await productFactsApi.packs(storeId, JSON.parse(key) as GroupKey, { limit: 500, ...(cursor ? { cursor } : {}) });
      if (mine !== seq.current) return;
      setRows((old) => (cursor ? [...old, ...page.packs] : page.packs));
      setNext(page.next_cursor ?? null);
    } catch (e) {
      if (mine === seq.current) { setError(e); if (!cursor) setRows([]); }
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [storeId, key]);

  useEffect(() => {
    void load();
    return () => { seq.current += 1; };
  }, [load]);

  return { rows, loading, error, hasMore: next !== null, more: () => { if (next) void load(next); }, reload: () => load() };
}
