/**
 * The settings group International, read only (INTL-ADMIN-1; INTL-ORG-1 E4/C1): every key the registry declares,
 * grouped by who holds it (Growcord, the organisation, the store, or a pair), with its type, starting value, lock and
 * floor. The registry carries no store's values; where the organisation read of stores returns one (country,
 * currency, locale, regulatory mode) it is shown beside the key that the store field holds. Nothing here writes.
 */
import React, { useMemo } from 'react';
import { Chip, SectionCard } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Code, Loading } from '@/pages/panels/erp/shared';
import type { IntlKey, IntlRegistry, OrgStore } from '@/lib/v2/org';
import type { Loaded } from '@/pages/panels/erp/shared';
import { ReadFailure } from './OrgParts';

/** "organisation+store" reads "Organisation and store"; any word the registry uses, never a list kept here. */
function layerWords(layer: string): string {
  const s = layer.split('+').map((w) => w.replace(/_/g, ' ')).join(' and ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Not stated';
}

/** A declared value in plain text: text as it is, anything else as compact JSON; nothing when there is none. */
function valueText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

/** The store row's own values, by the store field the registry names (only those the organisation read returns). */
function storeValues(store: OrgStore | null): Record<string, string> {
  if (!store) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(store)) if (typeof v === 'string' && v) out[k] = v;
  return out;
}

const KeyRow: React.FC<{ k: IntlKey; whoOf: (code: string) => string; mine: Record<string, string>; showStore: boolean }> = ({ k, whoOf, mine, showStore }) => {
  const held = k.store_field ? mine[k.store_field] : undefined;
  return (
    <tr className="align-top">
      <td className="px-4 py-2">
        <span className="inline-flex items-center gap-1 font-medium text-gray-900">{k.title}{k.note && <InfoTip text={k.note} />}</span>
        <div className="mt-0.5 text-xs text-gray-500"><Code>{k.key}</Code> {k.code}</div>
      </td>
      <td className="px-4 py-2 text-gray-600">{k.who.length ? k.who.map(whoOf).join(', ') : layerWords(k.layer)}</td>
      <td className="px-4 py-2 text-gray-600">{k.type}{k.options.length ? <div className="text-xs text-gray-500">{k.options.join(', ')}</div> : null}</td>
      <td className="max-w-[16rem] break-words px-4 py-2 font-mono text-xs text-gray-700">{valueText(k.default)}</td>
      {showStore && <td className="px-4 py-2 font-medium text-gray-900">{held ?? ''}</td>}
      <td className="space-x-1 whitespace-nowrap px-4 py-2">
        {k.locked && <Chip tone="amber">Locked</Chip>}
        {k.pushable && <Chip tone="blue">Pushed by the organisation</Chip>}
        {k.floor !== null && <Chip>Floor {valueText(k.floor)}</Chip>}
      </td>
    </tr>
  );
};

export const IntlSettingsGroups: React.FC<{ registry: Loaded<IntlRegistry>; store: OrgStore | null }> = ({ registry, store }) => {
  const data = registry.data;
  const whoOf = useMemo(() => {
    const by = new Map((data?.who ?? []).map((w) => [w.code, w.label || w.code]));
    return (code: string) => by.get(code) ?? code;
  }, [data]);
  const groups = useMemo(() => {
    const by = new Map<string, IntlKey[]>();
    for (const k of data?.keys ?? []) {
      const list = by.get(k.layer) ?? [];
      list.push(k);
      by.set(k.layer, list);
    }
    return [...by.entries()];
  }, [data]);
  const mine = useMemo(() => storeValues(store), [store]);
  const showStore = !!store;

  return (
    <SectionCard
      title={data?.group.label || 'International settings'}
      description={data?.group.description || 'Every international setting, who holds it and its starting value. Read only.'}
    >
      {registry.loading ? (
        <Loading label="Reading the international settings" />
      ) : registry.error ? (
        <ReadFailure error={registry.error} what="The international settings" onRetry={() => void registry.reload()} />
      ) : (
        <div className="space-y-3">
          {data?.locks && <p className="text-xs text-gray-500">{data.locks}</p>}
          {groups.length === 0 && <p className="text-sm text-gray-500">The registry declares no keys.</p>}
          {groups.map(([layer, keys]) => (
            <details key={layer} open={layer === 'store'} className="rounded-lg border border-gray-200">
              <summary className="cursor-pointer select-none px-4 py-2.5 text-sm font-semibold text-gray-900">
                Held by: {layerWords(layer)} <span className="font-normal text-gray-500">({keys.length})</span>
              </summary>
              <div className="overflow-x-auto border-t border-gray-100">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-left text-xs font-semibold text-gray-500">
                    <tr>
                      <th className="px-4 py-2">Setting</th>
                      <th className="px-4 py-2">Who sets it</th>
                      <th className="px-4 py-2">Type</th>
                      <th className="px-4 py-2">Starting value</th>
                      {showStore && <th className="px-4 py-2">This store</th>}
                      <th className="px-4 py-2"><span className="sr-only">Rules</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {keys.map((k) => <KeyRow key={k.key} k={k} whoOf={whoOf} mine={mine} showStore={showStore} />)}
                  </tbody>
                </table>
              </div>
            </details>
          ))}
        </div>
      )}
    </SectionCard>
  );
};

export default IntlSettingsGroups;
