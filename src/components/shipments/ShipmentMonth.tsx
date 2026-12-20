import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addMonths, endOfMonth } from '@/components/dashboard/periods';
import { todayIso } from '@/utils/date';

export const validMonth = (month: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month <= todayIso().slice(0, 7);
export function rangeForMonth(month: string) {
  const from = month + '-01';
  const last = endOfMonth(from);
  return { from, to: last > todayIso() ? todayIso() : last };
}
export function wholeMonthOf(from: string, to: string) {
  const month = from.slice(0, 7);
  if (!validMonth(month) || from !== month + '-01') return '';
  return (to === rangeForMonth(month).to || to === endOfMonth(from)) ? month : '';
}

/** Jump directly to a store-calendar month without changing the board's other filters. */
export function ShipmentMonth({ month, onChange, label, disabled = false }: {
  month: string; onChange: (m: string) => void; label: string; disabled?: boolean;
}) {
  const latest = todayIso().slice(0, 7);
  const move = (by: number) => onChange(addMonths((month || latest) + '-01', by).slice(0, 7));
  return (
    <fieldset disabled={disabled} className="min-w-0 max-w-full">
      <legend className="mb-1.5 text-xs font-medium text-gray-600">{label}</legend>
      <div className="inline-flex max-w-full items-stretch rounded-md border border-input bg-white text-sm">
        <button type="button" aria-label={'Previous ' + label.toLowerCase()} className="px-2 hover:bg-slate-50 disabled:opacity-40" onClick={() => move(-1)}>
          <ChevronLeft size={16} />
        </button>
        <input type="month" aria-label={label} value={month} max={latest}
          className="h-9 min-w-0 w-36 border-x bg-transparent px-1 text-sm"
          onChange={e => { const m = e.target.value; if (!m || validMonth(m)) onChange(m); }} />
        <button type="button" aria-label={'Next ' + label.toLowerCase()} className="px-2 hover:bg-slate-50 disabled:opacity-40" disabled={!month || month >= latest} onClick={() => move(1)}>
          <ChevronRight size={16} />
        </button>
      </div>
    </fieldset>
  );
}
