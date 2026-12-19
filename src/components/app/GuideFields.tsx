import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { Field, SelectInput, TextInput } from '@/components/erp';
import { parseMatch } from './guideRules';

/** "72 of 80", red past the limit. */
export const Count: React.FC<{ n: number; max: number }> = ({ n, max }) => (
  <span className={`text-xs ${n > max ? 'font-medium text-red-700' : 'text-gray-500'}`}>{n} of {max}</span>
);

/** A text field (or a text area) that shows its count and lets the person go past the limit so the count can turn red. */
export const Counted: React.FC<{
  label: string; value: string; max: number; onChange: (v: string) => void; disabled?: boolean; hint?: string;
  rows?: number; placeholder?: string; className?: string;
}> = ({ label, value, max, onChange, disabled, hint, rows, placeholder, className }) => (
  <Field label={label} className={className}>
    {rows ? (
      <textarea rows={rows} value={value} disabled={disabled} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
        className={`w-full rounded-lg border bg-white p-2 text-sm ${value.length > max ? 'border-red-400' : 'border-gray-200'}`} />
    ) : (
      <TextInput value={value} disabled={disabled} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    )}
    <span className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-gray-500">{hint}</span>
      <Count n={value.length} max={max} />
    </span>
  </Field>
);

/** Words typed with commas; kept trimmed and lower case when the person leaves the field. */
export const MatchField: React.FC<{ label: string; value: string[]; onChange: (v: string[]) => void; disabled?: boolean; hint?: string }> = ({
  label, value, onChange, disabled, hint,
}) => {
  const [text, setText] = useState(value.join(', '));
  useEffect(() => { setText(value.join(', ')); }, [value]);
  return (
    <Field label={label}>
      <TextInput value={text} disabled={disabled} onChange={(e) => setText(e.target.value)} onBlur={() => onChange(parseMatch(text))} />
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-gray-500">{hint}</span>
        <Count n={parseMatch(text).length} max={12} />
      </span>
    </Field>
  );
};

/** After a move, the focus follows the item: its own arrow at the new place, or the other one at an end of the list. */
function focusArrow(itemKey: string | undefined, dir: 1 | -1) {
  if (!itemKey) return;
  window.setTimeout(() => {
    const find = (d: number) => document.querySelector<HTMLButtonElement>(`[data-arrow="${itemKey}:${d}"]:not(:disabled)`);
    (find(dir) ?? find(-dir))?.focus();
  }, 0);
}

/** Up, down and remove for one row of a list. */
export const RowTools: React.FC<{ i: number; n: number; disabled: boolean; what: string; itemKey?: string; onMove: (by: number) => void; onRemove: () => void }> = ({
  i, n, disabled, what, itemKey, onMove, onRemove,
}) => (
  <span className="flex gap-1">
    <button type="button" data-arrow={`${itemKey}:-1`} disabled={disabled || i === 0} onClick={() => { onMove(-1); focusArrow(itemKey, -1); }} aria-label={`Move ${what} up`} className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
    <button type="button" data-arrow={`${itemKey}:1`} disabled={disabled || i === n - 1} onClick={() => { onMove(1); focusArrow(itemKey, 1); }} aria-label={`Move ${what} down`} className="rounded p-1 text-gray-500 hover:bg-gray-100 disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
    <button type="button" disabled={disabled} onClick={onRemove} aria-label={`Remove ${what}`} className="rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-red-700 disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
  </span>
);

/** The guide page a word or line opens: one of the pages above, or nothing. */
export const TopicSelect: React.FC<{ value: string | null; topics: Array<{ id: string; title: string }>; disabled: boolean; onChange: (v: string | null) => void }> = ({
  value, topics, disabled, onChange,
}) => (
  <Field label="Read more opens">
    <SelectInput value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">Nothing</option>
      {topics.map((t, i) => <option key={i} value={t.id}>{t.title || t.id}</option>)}
      {value && !topics.some((t) => t.id === value) && <option value={value}>{value} (not in the list)</option>}
    </SelectInput>
  </Field>
);

export function moveIn<T>(list: T[], i: number, by: number): T[] {
  const to = i + by;
  if (to < 0 || to >= list.length) return list;
  const next = list.slice();
  [next[i], next[to]] = [next[to], next[i]];
  return next;
}
