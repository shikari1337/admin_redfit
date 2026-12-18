import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../services/api';
import { payload } from '@/lib/unwrap';
import { nextStep, posted, type Receipt } from './rtoReceipt';

export function OrderRtoReceipts({ orderId, returned }: { orderId: string; returned: boolean }) {
  const [rows, setRows] = useState<Receipt[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    api.get('/logistics/rto', { params: { order_id: orderId, limit: 200 } }).then(res => {
      if (!active) return;
      const data = payload<Receipt[]>(res);
      // Older API versions can ignore the filter. Never attach a different order's receipt.
      setRows(data.filter(r => r.order_id === orderId && r.status !== 'cancelled'));
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [orderId]);
  if (!rows.length && !(returned && failed)) return null;
  return <section className="space-y-2 rounded-xl border bg-white p-4 text-sm">
    <h3 className="font-semibold">Warehouse returns</h3>
    {failed && <Link className="underline" to="/panel/orders/rto">Could not load receipts. Check Returns in</Link>}
    {rows.map(r => <Link key={r.id} to={'/panel/orders/rto?receipt=' + encodeURIComponent(r.id)}
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3 hover:bg-slate-100">
      <span><strong>{posted(r) ? 'RTO received' : 'RTO pending'}</strong> {r.awb}
        {posted(r) && <> · {r.total_good} good · {r.total_damaged} damaged</>}</span>
      <span className="font-medium text-blue-700">{nextStep(r)} →</span>
    </Link>)}
  </section>;
}
