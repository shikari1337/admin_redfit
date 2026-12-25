import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FaWhatsapp, FaEnvelope, FaPhone } from 'react-icons/fa';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { customersAPI } from '../../services/api';
import { formatDate } from '../../utils/date';
import { fmtRupees } from '../../lib/money';

/**
 * Who this order is for, and what they are worth to the store.
 *
 * Identity comes from the order's own `shipping_address` snapshot (the sanctioned
 * store-owner view — customers are GLOBAL, in a different database post-ADR-001)
 * and renders immediately. The standing — how many orders they have placed here
 * and what they have spent — comes from ONE extra call to `GET /customers/:id`,
 * which already returns `order_count`, `total_spent` and the B2B profile. No
 * backend change, no per-row fan-out.
 *
 * STATS ONLY, deliberately (owner call, 2026-09-06): this card is glanced at
 * while working an order, not browsed. The order list it used to render is one
 * click away on the customer profile, and leaving it out keeps the card cheap.
 *
 * A guest checkout has no `customer_id`; the card then shows the order's own
 * contact details and says so, rather than rendering an empty history.
 *
 * ⚠️ `order_count`/`total_spent` are computed by the route over the customer's
 * 100 most recent orders in this store. At exactly 100 the true figure may be
 * higher, so it is labelled "100+" rather than quietly under-reporting.
 */
interface OrderCustomerCardProps {
  customerId?: string | null;
  /** Checkout-time snapshot from this order — always available, always shown. */
  shippingAddress?: Record<string, any> | null;
  /** This order's value, to frame it against the customer's lifetime spend. */
  orderTotal?: number;
  /** GSTIN entered for THIS order at checkout — a B2B buyer can supply a
   *  different one per order (a branch office, a different registered
   *  entity), so it is not always the same as the customer's own profile
   *  GSTIN below. Shown wherever the customer is identified, not only in
   *  Billing details (owner call — C3). */
  customerGstin?: string | null;
  /** This order's place among its buyer's orders, 1 for their first: the order list's own
   *  column `customer_order_seq` (lane BUYER-SPLIT-1), so the mark here says what the list says
   *  for this order. Absent on an older server. */
  customerOrderSeq?: number | null;
  onWhatsAppClick?: (phone: string) => void;
}

interface CustomerProfile {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
  order_count?: number;
  total_spent?: number;
  b2b?: { is_b2b?: boolean; b2b_tier?: string | null; company_name?: string | null; credit_limit?: number; credit_days?: number };
  orders?: Array<{ id: string; order_id: string; order_status: string; payment_status: string; total: number | string; created_at: string }>;
  /** Real orders on this record (lane BUYER-SPLIT-1); absent on an older server. */
  real_order_count?: number | null;
  /** The same buyer's real orders by the order list's rule (the order phone, last ten digits)
   *  on OTHER customer records of this store, and as guest checkouts. Counts only. */
  same_phone_elsewhere?: { orders?: number; records?: number; guest_orders?: number } | null;
}

const Stat: React.FC<{ label: string; value: React.ReactNode; hint?: string; tone?: 'default' | 'accent' }> = ({
  label, value, hint, tone = 'default',
}) => (
  /* A row, not a tile: three tiles side by side are ~65px wide in the 20% rail
     and clipped every figure. */
  <div className="flex items-baseline justify-between gap-2 border-b border-slate-100 py-1.5 last:border-0">
    <span className="text-[11px] font-semibold text-slate-500">{label}</span>
    <span className="flex items-baseline gap-1.5 text-right">
      {hint && <span className="text-[10px] font-medium text-slate-400">{hint}</span>}
      <span className={`text-base font-bold tabular-nums leading-tight ${tone === 'accent' ? 'text-emerald-700' : 'text-slate-900'}`}>
        {value}
      </span>
    </span>
  </div>
);

const OrderCustomerCard: React.FC<OrderCustomerCardProps> = ({
  customerId, shippingAddress, orderTotal, customerGstin, customerOrderSeq, onWhatsAppClick,
}) => {
  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!customerId) { setProfile(null); return; }
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    customersAPI.getById(customerId)
      .then((d: CustomerProfile) => { if (!cancelled) setProfile(d ?? null); })
      // A missing/failed profile must never blank the card — the order's own
      // contact snapshot below is still perfectly usable on its own.
      .catch(() => { if (!cancelled) setFailed(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [customerId]);

  const addr = shippingAddress ?? {};
  const name = addr.fullName || addr.full_name || profile?.name || 'Guest customer';
  const phone = addr.mobileNumber || addr.mobile_number || profile?.phone || '';
  const email = addr.email || profile?.email || '';

  const rawCount = Number(profile?.order_count ?? 0);
  // The route aggregates over its own LIMIT 100 — say "100+" rather than quote a
  // number we know is a floor. Same for the spend it was derived from.
  const capped = rawCount >= 100;
  const spent = Number(profile?.total_spent ?? 0);
  const aov = rawCount > 0 ? spent / rawCount : 0;
  // `orders[]` still arrives (it is that route's fixed shape, shared with the
  // Customers detail page); it is read ONLY to date the customer's first order.
  const history = profile?.orders ?? [];
  const firstOrderAt = history.length ? history[history.length - 1]?.created_at : null;
  // The stats count the buyer (lane BUYER-SPLIT-1): the record's real orders, and the orders under
  // the same order phone on other records and as guest checkouts.
  const elsewhere = profile?.same_phone_elsewhere ?? null;
  const elsewhereOrders = Number(elsewhere?.orders ?? 0);
  const elsewhereRecords = Number(elsewhere?.records ?? 0);
  const recordOrders = Number(profile?.real_order_count ?? rawCount);
  const outside = elsewhere ? elsewhereOrders + Number(elsewhere.guest_orders ?? 0) : 0;
  const buyerOrders = elsewhere ? recordOrders + outside : rawCount;
  // The mark says what the order list says for THIS order: its `customer_order_seq`. An older
  // server without it keeps the record's count.
  const seq = Number(customerOrderSeq);
  const hasSeq = customerOrderSeq != null && Number.isFinite(seq) && seq >= 1;
  const isRepeat = hasSeq ? seq > 1 : rawCount > 1;
  const showMark = hasSeq || (!loading && !!customerId && !failed);

  return (
    <Card className="shadow-sm">
      <CardHeader className="border-b border-line px-4 py-2.5">
        <CardTitle className="flex items-center justify-between gap-2 text-sm font-semibold text-slate-700">
          <span>Customer</span>
          <div className="flex items-center gap-1.5">
            {profile?.b2b?.is_b2b && (
              <Badge className="border-purple-200 bg-purple-100 text-[10px] font-semibold uppercase text-purple-800 hover:bg-purple-100">
                B2B{profile.b2b.b2b_tier ? `, ${profile.b2b.b2b_tier}` : ''}
              </Badge>
            )}
            {showMark && (
              <Badge
                variant="outline"
                className={`text-[10px] font-semibold ${
                  isRepeat ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-blue-300 bg-blue-50 text-blue-700'
                }`}
              >
                {isRepeat ? 'Repeat' : 'First order'}
              </Badge>
            )}
          </div>
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-3 p-4">
        {/* ── Identity — from this order, always present ── */}
        <div>
          <p className="text-base font-bold leading-tight text-slate-900">{name}</p>
          {profile?.b2b?.company_name && (
            <p className="text-xs font-bold text-purple-700">{profile.b2b.company_name}</p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {phone && (
              <>
                <a href={`tel:${phone}`} className="flex items-center gap-1.5 font-bold text-slate-700 hover:text-slate-900">
                  <FaPhone className="h-3 w-3 text-slate-400" />{phone}
                </a>
                {onWhatsAppClick && (
                  <button type="button" onClick={() => onWhatsAppClick(phone)}
                    className="flex items-center gap-1.5 font-bold text-green-700 hover:underline" title="Open WhatsApp">
                    <FaWhatsapp className="h-3.5 w-3.5" />WhatsApp
                  </button>
                )}
              </>
            )}
            {/* `min-w-0` + `truncate`: a long address ("9039432683+lalbahadursingh
                @redfit.in") ran off the 256px rail and was cut mid-word with no
                ellipsis, so it read as a DIFFERENT address rather than a shortened
                one. The full value stays in the tooltip and in the mailto. */}
            {email && (
              <a href={`mailto:${email}`} title={email}
                className="flex min-w-0 max-w-full items-center gap-1.5 font-bold text-blue-700 hover:underline">
                <FaEnvelope className="h-3 w-3 shrink-0" />
                <span className="truncate">{email}</span>
              </a>
            )}
          </div>
          {/* This order's OWN GSTIN wins — a B2B buyer can supply a different
              registered entity per order — falling back to the customer's own
              profile GSTIN when this order carries none. */}
          {(customerGstin || profile?.gstin) && (
            <p className="mt-1 font-mono text-[11px] font-bold text-slate-600">
              GSTIN {customerGstin || profile?.gstin}
              {customerGstin && profile?.gstin && customerGstin !== profile.gstin && (
                <span className="ml-1 font-sans font-medium text-slate-400">(this order)</span>
              )}
            </p>
          )}
        </div>

        {/* ── Standing with this store ── */}
        {!customerId ? (
          <p className="rounded-md border border-amber-100 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
            Guest checkout: this order is not linked to a customer account, so there is no
            order history to show.
          </p>
        ) : loading ? (
          <div className="space-y-1.5">
            {[0, 1, 2].map((i) => <div key={i} className="h-6 animate-pulse rounded bg-slate-100" />)}
          </div>
        ) : failed ? (
          <p className="rounded-md border border-slate-100 px-3 py-2 text-xs font-semibold text-slate-500">
            Customer history could not be loaded.
          </p>
        ) : (
          <>
            <div className="rounded-lg border border-slate-100 px-3 py-1">
              <Stat
                label="Past orders"
                value={capped ? '100+' : buyerOrders.toLocaleString('en-IN')}
                hint={outside > 0
                  ? `${recordOrders.toLocaleString('en-IN')} on this record`
                  : firstOrderAt ? `since ${formatDate(firstOrderAt, 'MMM yyyy', '')}` : undefined}
              />
              <Stat
                label="Lifetime value"
                value={fmtRupees(spent)}
                hint={capped ? 'last 100 orders' : outside > 0 ? 'this record' : undefined}
                tone="accent"
              />
              <Stat
                label="Avg order"
                value={fmtRupees(aov)}
                hint={orderTotal != null && aov > 0
                  ? `this one ${orderTotal >= aov ? '+' : '-'}${Math.round(Math.abs(orderTotal - aov) / aov * 100)}%`
                  : undefined}
              />
            </div>

            {elsewhereOrders > 0 && (
              <Link
                to="/customers/duplicates"
                className="block rounded-md border border-amber-100 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:underline"
              >
                {elsewhereOrders.toLocaleString('en-IN')} more {elsewhereOrders === 1 ? 'order' : 'orders'} with this phone on{' '}
                {elsewhereRecords > 1 ? 'other customer records' : 'another customer record'}
              </Link>
            )}

            <Link
              to={`/customers/${customerId}`}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline"
            >
              Full customer profile
            </Link>
          </>
        )}
      </CardContent>
    </Card>
  );
};

export default OrderCustomerCard;
