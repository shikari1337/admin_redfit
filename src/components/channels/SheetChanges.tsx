import { getStatusLabel } from '../order/StatusBadge';
import { changeCountWords, sheetChanges, type SheetChange } from '../../lib/marketFiles';

const SAID: Record<string, string> = {
  sale: 'New order', cancelled: 'Cancelled', returned: 'Returned', refunded: 'Refunded', delivered: 'Delivered',
  unknown: 'A word not in your lists',
};
const DONE: Record<string, string> = { cancel: 'Cancelled.', return: 'Return raised.', deliver: 'Marked delivered.' };
const happening = (c: SheetChange) => c.message
  ?? (c.outcome === 'done' ? DONE[c.action ?? ''] ?? 'Done.' : c.outcome === 'unchanged' ? 'No change needed.' : '');
const toWords = (c: SheetChange) => (c.to ? getStatusLabel('order', c.to)
  : c.action === 'return' ? 'Return' : 'No change');

/**
 * CHANNEL-STEPS-31DEC: what an order sheet changes on orders already held, before Apply and (`done`) after it: the
 * counts, then every change and problem, problems first, in its own scrolling box. Draws nothing when there is none.
 */
export default function SheetChanges({ value, orderNo, done = false }: { value: unknown; orderNo: string; done?: boolean }) {
  const c = sheetChanges(value);
  if (!c) return null;
  const quiet = c.items.filter((i) => i.outcome === 'unchanged' || i.outcome === 'not_held').length;
  const unlisted = c.unchanged + c.notHeld - quiet;
  return (
    <section aria-label="Changes to orders already here" className="mb-3 rounded-lg border p-3 text-sm">
      <h3 className="font-semibold">{done ? 'What the sheet changed on orders already here' : 'What this sheet will change on orders already here'}</h3>
      <dl className="my-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {changeCountWords(c, done).map(([label, n]) => (
          <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-semibold tabular-nums">{n}</dd></div>
        ))}
      </dl>
      {c.unknownWords.length > 0 && (
        <p className="mb-2 text-amber-800">
          Words not in your lists: <span className="font-medium break-words">{c.unknownWords.join(', ')}</span>. Add each one to
          the right list in Settings. The sheet is then checked again.
        </p>
      )}
      {c.items.length > 0 && (
        <div className="max-h-80 overflow-auto rounded border">
          <table className="w-full min-w-[640px] text-xs">
            <thead className="sticky top-0 bg-background text-muted-foreground">
              <tr>
                {['Sheet row', orderNo, 'Our order', 'Sheet says', 'From', 'To', done ? 'What happened' : 'What will happen'].map((h) =>
                  <th key={h} className="p-1.5 text-left">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y">
              {c.items.map((i, n) => (
                <tr key={`${i.row}-${i.orderRef}-${n}`} className="align-top">
                  <td className="p-1.5 tabular-nums">{i.row}</td>
                  <td className="p-1.5 font-mono">{i.orderRef || 'No order number'}</td>
                  <td className="p-1.5">{i.orderNumber ?? 'Not held'}</td>
                  <td className="p-1.5">{SAID[i.said] ?? i.said}</td>
                  <td className="p-1.5">{i.from ? getStatusLabel('order', i.from) : ''}</td>
                  <td className="p-1.5">{i.from ? toWords(i) : ''}</td>
                  <td className={i.outcome === 'problem' ? 'p-1.5 font-medium text-red-700' : 'p-1.5'}>{happening(i)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {unlisted > 0 && <p className="mt-1 text-xs text-muted-foreground">{unlisted} more lines that change nothing are not listed.</p>}
    </section>
  );
}
