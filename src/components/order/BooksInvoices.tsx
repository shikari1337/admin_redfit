import { useEffect, useState } from 'react';
import { documentsAPI } from '@/services/api';
import { productUrl } from '@/lib/menu';
import { fmtCurrencyMinor } from '@/lib/money';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Pagination } from '@/components/erp';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

interface Invoice {
  id: string;
  number: string | null;
  document_date: string;
  status: string;
  party?: { name?: string; company?: string };
  party_gstin?: string | null;
  currency: string;
  total_minor: string | number;
}

const pageSize = 10;

// Standalone documents have no order ID. Keep them out of order selection, exports and fulfilment.
export default function BooksInvoices({ search, from, to }: { search: string; from: string; to: string }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ rows: Invoice[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);

  // A bill may have just been saved in a different Books tab.
  useEffect(() => {
    const onReturn = () => { if (document.visibilityState === 'visible') setRevision(n => n + 1); };
    document.addEventListener('visibilitychange', onReturn);
    return () => document.removeEventListener('visibilitychange', onReturn);
  }, []);

  useEffect(() => {
    let current = true;
    setResult(null);
    setFailed(false);
    documentsAPI.list({
      kind: 'invoice', sort: 'date_desc', limit: pageSize, offset: (page - 1) * pageSize,
      search: search.trim() || undefined, from: from || undefined, to: to || undefined,
    }).then(data => {
      if (!current) return;
      if (page > 1 && !data.rows.length) setPage(1);
      else setResult(data);
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [search, from, to, page, revision]);

  return (
    <section aria-label="Books invoices" className="rounded-md border border-line bg-surface">
      <div className="flex items-center justify-between gap-3 p-3">
        <div>
          <h2 className="text-sm font-semibold">Books invoices{result && ` (${result.total})`}</h2>
          <p className="text-xs text-ink-mute">Search and dates apply here. Order filters and exports apply to the orders below.</p>
        </div>
        <Button size="sm" variant="outline" disabled={!result && !failed}
          onClick={() => setRevision(n => n + 1)}>{failed ? 'Retry' : 'Refresh'}</Button>
      </div>
      {failed ? <p role="alert" className="p-3 text-sm text-bad-ink">Could not load Books invoices.</p>
        : !result ? <p role="status" className="p-3 text-sm">Loading invoices…</p>
        : !result.rows.length ? <p className="p-3 text-sm text-ink-soft">No matching Books invoices.</p>
        : <>
          <Table>
            <TableHeader><TableRow>
              <TableHead>Invoice</TableHead><TableHead>Date</TableHead><TableHead>Customer</TableHead>
              <TableHead>Status</TableHead><TableHead className="text-right">Total</TableHead>
            </TableRow></TableHeader>
            <TableBody>{result.rows.map(row => (
              <TableRow key={row.id}>
                <TableCell className="whitespace-nowrap">
                  <a className="font-medium underline underline-offset-2"
                    href={productUrl('books', `${row.status === 'proposed' ? '/proposals' : '/invoices'}?id=${encodeURIComponent(row.id)}`)}>
                    {row.number || (row.status === 'draft' ? 'Draft' : 'Open invoice')}
                  </a>
                  <Badge variant="info" className="ml-2">Books</Badge>
                </TableCell>
                <TableCell className="whitespace-nowrap">{row.document_date}</TableCell>
                <TableCell>{row.party?.company || row.party?.name || '—'}
                  <span className="ml-2 text-xs text-ink-mute">{row.party_gstin?.trim() ? 'B2B' : 'B2C'}</span>
                </TableCell>
                <TableCell className="capitalize">{row.status}</TableCell>
                <TableCell className="text-right tabular-nums">{row.total_minor == null ? '—' : fmtCurrencyMinor(row.total_minor, row.currency)}</TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
          <Pagination page={page} pageSize={pageSize} total={result.total} onPage={setPage} />
        </>}
    </section>
  );
}
