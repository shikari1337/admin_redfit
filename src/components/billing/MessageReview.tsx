import { useEffect, useState } from 'react';
import { billingAPI } from '@/services/api';
import { fmtRupees } from '@/lib/money';
import { isoDaysFromToday, todayIso } from '@/utils/date';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const labels = {
  invoiced: 'Linked to invoice',
  eligible: 'Eligible for platform billing',
  excluded: 'Excluded from billing',
  wallet_review: 'Check wallet and invoice',
  marketing_review: 'Marketing · Check plan and payment',
  currency_review: 'Check billing currency',
  wallet_unlinked: 'Charge recorded · Wallet link missing',
  reference_review: 'Check invoice reference',
};
const channels: Record<string, string> = {
  whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', push: 'Push notifications', rcs: 'RCS',
};
type Service = {
  channel: string; cost_type: string; treatment: keyof typeof labels; amount?: number; units: number | string;
  currency?: string; source_amount?: number | string;
};

// Older servers ignore review_month and send the ordinary invoice list.
function isService(value: unknown): value is Service {
  const s = value as Partial<Service> | null;
  const units = s?.units;
  const original = s?.source_amount;
  return typeof s?.channel === 'string' && typeof s.cost_type === 'string'
    && typeof s.treatment === 'string' && Object.prototype.hasOwnProperty.call(labels, s.treatment)
    && (Number.isFinite(units) || (typeof units === 'string' && /^\d+$/.test(units)))
    && (s.treatment === 'currency_review'
      ? typeof s.currency === 'string' && s.currency.length > 0
        && (Number.isFinite(original) || (typeof original === 'string' && /^-?\d+(?:\.\d+)?$/.test(original)))
      : Number.isFinite(s.amount));
}

function MonthRows({ month }: { month: string }) {
  const [rows, setRows] = useState<Service[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    billingAPI.getInvoices({ review_month: month }).then((data) => {
      if (!live) return;
      if (data?.month !== month || !Array.isArray(data.services) || !data.services.every(isService)) {
        setError(true);
        return;
      }
      setRows(data.services);
    }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [month, attempt]);

  if (error) return <div role="alert" className="flex items-center gap-3 text-sm">
    Message usage is unavailable for this month.
    <Button size="sm" variant="outline" onClick={() => { setError(false); retry(n => n + 1); }}>Retry</Button>
  </div>;
  if (!rows) return <p role="status">Loading message usage…</p>;
  if (!rows.length) return <p role="status">No message usage recorded for this month.</p>;
  return <>
    {rows.some(s => !['invoiced', 'eligible', 'excluded'].includes(s.treatment)) &&
      <p className="rounded-md bg-amber-50 p-3 text-amber-900" role="status">
        Some records need review. Ask Growcord to verify the plan, payment and invoice references. This review creates no new balance due.
      </p>}
    <Table>
      <TableHeader><TableRow>
        <TableHead>Channel</TableHead><TableHead>Usage</TableHead><TableHead>Billing status</TableHead>
        <TableHead className="text-right">Units</TableHead><TableHead className="text-right">Recorded amount</TableHead>
      </TableRow></TableHeader>
      <TableBody>{rows.map(s => <TableRow key={[s.channel, s.cost_type, s.treatment, s.currency].join('/')}>
        <TableCell>{channels[s.channel] ?? s.channel}</TableCell>
        <TableCell className="capitalize">{s.cost_type.replace(/_/g, ' ')}</TableCell>
        <TableCell>{labels[s.treatment]}</TableCell>
        <TableCell className="text-right tabular-nums">{Number(s.units).toLocaleString('en-IN')}</TableCell>
        <TableCell className="text-right tabular-nums">{s.treatment === 'currency_review' ? [s.currency, s.source_amount].join(' ') : fmtRupees(s.amount)}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
  </>;
}

export default function MessageReview() {
  const [month, setMonth] = useState(() => isoDaysFromToday(-Number(todayIso().slice(8))).slice(0, 7));
  const max = todayIso().slice(0, 7);
  return <section className="space-y-3 rounded-lg border bg-white p-4 text-sm shadow-sm" aria-label="Message billing review">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-semibold">Message billing review</h2>
      <label className="flex items-center gap-2">Usage month
        <Input className="w-auto" type="month" max={max} value={month} onChange={e => setMonth(e.target.value)} />
      </label>
    </div>
    <p className="text-gray-600">Check WhatsApp, SMS, email, push and RCS usage against platform invoices and wallet charges. Use the invoices below to check what you owe.</p>
    {/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month) && month <= max
      ? <MonthRows key={month} month={month} /> : <p>Choose this month or an earlier month.</p>}
  </section>;
}
