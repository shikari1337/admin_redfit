export interface Receipt {
  id: string;
  order_id: string | null;
  status: string;
  awb: string | null;
  total_good: number;
  total_damaged: number;
  refund_due: boolean;
  mismatch_count?: number | null;
  item_count?: number;
  items?: { qty_expected: number; qty_received: number }[];
}

export const posted = (r: Receipt) => r.status === 'received' || r.status === 'reconciled';

// Physical receipt, independent of the order's outbound, payment and accounting history.
export function nextStep(r: Receipt) {
  if (!posted(r)) return r.status === 'pending' ? 'Awaiting warehouse receipt' : 'Receipt cancelled';
  const actions: string[] = [];
  const mismatches = r.items?.length ? r.items.filter(i => i.qty_expected !== i.qty_received).length : r.mismatch_count;
  if (mismatches == null || r.item_count === 0 || !r.total_good && !r.total_damaged) actions.push('Verify counts');
  else if (mismatches) actions.push('Review quantity difference');
  if (r.total_damaged) actions.push('Check held stock');
  if (r.refund_due) actions.push('Check refund status');
  return actions.join(' · ') || 'Warehouse complete';
}
