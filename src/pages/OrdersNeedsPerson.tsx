import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, HandHelping, RefreshCw, XCircle } from 'lucide-react';
import { Page, PageHeader, SectionCard, Btn, Chip, EmptyState } from '@/components/erp';
import { ErrorNote, Loading, Notice } from '@/pages/panels/erp/shared';
import CancelOrderModal from '../components/order/CancelOrderModal';
import { StepActionDialog, StepButtons } from '../components/order/FulfilmentTimelineCard';
import { useAuth } from '../contexts/AuthContext';
import { ordersAPI } from '../services/api';
import { errorText } from '../lib/v2/erp';
import { formatDateTime } from '../utils/date';
import { fmtRupees } from '../lib/money';
import { PAYMENT_WORDS, STEP_WORDS, getNeedsPerson, getSteps, type FulfilmentStep, type NeedsPersonOrder } from '../lib/v2/flow';

/**
 * ORDERS THAT NEED A PERSON (program FLOW, plan 35 section 3.1): the orders the confirm rule held, each with every
 * reason in words, and one tap to Confirm or Cancel through the existing order calls (`PUT /orders/{id}/status`,
 * `POST /orders/{id}/cancel`). Filter by reason. Below it, the steps of the run that are held for a person, with
 * Retry, Mark done by hand and Restart.
 *
 * Reads `GET /commerce/orders/needs-person` (`orders.read`) and `GET /commerce/fulfilment/steps` (held, failed).
 */

const OrdersNeedsPerson: React.FC = () => {
  const { hasPerm } = useAuth();
  const canAct = hasPerm('orders.manage');
  const [orders, setOrders] = useState<NeedsPersonOrder[]>([]);
  const [steps, setSteps] = useState<FulfilmentStep[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [stepsError, setStepsError] = useState<unknown>(null);
  const [reason, setReason] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'good' | 'bad'; text: string } | null>(null);
  const [cancelling, setCancelling] = useState<NeedsPersonOrder | null>(null);
  const [act, setAct] = useState<React.ComponentProps<typeof StepActionDialog>['act']>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null); setStepsError(null);
    try { setOrders((await getNeedsPerson()).rows); } catch (e) { setError(e); setOrders([]); }
    try { setSteps((await getSteps()).rows); } catch (e) { setStepsError(e); setSteps([]); }
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  /** The reasons seen across the queue, each with how many orders carry it. */
  const reasons = useMemo(() => {
    const m = new Map<string, { code: string; words: string; n: number }>();
    for (const o of orders) for (const r of o.reasons) {
      const cur = m.get(r.code); m.set(r.code, { code: r.code, words: r.words, n: (cur?.n ?? 0) + 1 });
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }, [orders]);
  const shown = reason ? orders.filter((o) => o.reasons.some((r) => r.code === reason)) : orders;

  const confirm = async (o: NeedsPersonOrder) => {
    if (!o.id) return;
    setBusyId(o.id); setMessage(null);
    try {
      await ordersAPI.confirmOrder(o.id, 'Confirmed from the Needs a person queue');
      setOrders((l) => l.filter((x) => x.id !== o.id));
      setMessage({ tone: 'good', text: `Order ${o.number ?? ''} is confirmed.` });
    } catch (e) { setMessage({ tone: 'bad', text: `Order ${o.number ?? ''} was not confirmed. ${errorText(e)}` }); } finally { setBusyId(null); }
  };

  return (
    <Page>
      <PageHeader
        icon={HandHelping}
        title="Needs a person"
        description="Orders the automatic rule held, and steps that stopped. Each says why, in words. Confirm an order if you are happy with it, or cancel it."
        actions={
          <>
            <Btn variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh</Btn>
            <Btn variant="outline" asChild><Link to="/settings/order-automation">Change the rule</Link></Btn>
          </>
        }
      />

      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      <SectionCard
        title={<span>Held orders{!loading && !error ? <span className="ml-2 text-xs font-normal text-gray-500">{orders.length} waiting</span> : null}</span>}
        description="The reasons are the checks of your automatic confirm rule that this order did not pass."
      >
        {loading && orders.length === 0 ? <Loading label="Reading the held orders" /> : error ? (
          <ErrorNote error={error} what="The list of held orders" onRetry={() => void load()} />
        ) : orders.length === 0 ? (
          <EmptyState
            icon={CheckCircle2}
            title="No order is waiting for you"
            description="Orders the rule is not happy with appear here. If you have not switched automatic confirm on yet, every order is confirmed by a person from Orders."
            action={<Btn variant="outline" asChild><Link to="/orders">Open Orders</Link></Btn>}
          />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by reason">
              <button type="button" onClick={() => setReason('')} aria-pressed={reason === ''}
                className={`rounded-full border px-3 py-1 text-xs ${reason === '' ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}>
                All reasons ({orders.length})
              </button>
              {reasons.map((r) => (
                <button key={r.code} type="button" onClick={() => setReason(reason === r.code ? '' : r.code)} aria-pressed={reason === r.code}
                  className={`rounded-full border px-3 py-1 text-left text-xs ${reason === r.code ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}>
                  {r.words} ({r.n})
                </button>
              ))}
            </div>
            <ul className="divide-y divide-gray-100" aria-label="Held orders">
              {shown.map((o) => (
                <li key={o.id ?? o.number} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      {o.id ? <Link to={`/orders/${o.id}`} className="font-semibold text-gray-900 underline-offset-2 hover:underline">Order {o.number ?? o.id}</Link> : <span className="font-semibold">Order {o.number}</span>}
                      <span className="tabular-nums">{fmtRupees(o.total)}</span>
                      {o.payment_method && <Chip>{PAYMENT_WORDS[o.payment_method.toLowerCase()] ?? o.payment_method}</Chip>}
                      <span className="text-xs text-gray-500">placed {formatDateTime(o.placed_at, 'time not recorded')}</span>
                    </div>
                    <ul className="list-disc space-y-0.5 pl-5 text-sm text-amber-800">
                      {o.reasons.length ? o.reasons.map((r) => <li key={r.code}>{r.words}</li>) : <li>No reason was recorded.</li>}
                    </ul>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Btn variant="success" size="sm" disabled={!canAct || !o.id || busyId === o.id} onClick={() => void confirm(o)}
                      title={canAct ? undefined : 'You need the Manage orders permission.'}>
                      <CheckCircle2 className="h-4 w-4" />Confirm
                    </Btn>
                    <Btn variant="dangerOutline" size="sm" disabled={!canAct || !o.id || busyId === o.id} onClick={() => setCancelling(o)}
                      title={canAct ? undefined : 'You need the Manage orders permission.'}>
                      <XCircle className="h-4 w-4" />Cancel
                    </Btn>
                  </div>
                </li>
              ))}
              {shown.length === 0 && <li className="py-6 text-center text-sm text-gray-500">No held order has that reason.</li>}
            </ul>
          </div>
        )}
      </SectionCard>

      <SectionCard
        title={<span>Stopped steps{!loading && !stepsError ? <span className="ml-2 text-xs font-normal text-gray-500">{steps.length} waiting</span> : null}</span>}
        description="A step that failed all its tries waits here for the team that owns it."
      >
        {loading && steps.length === 0 ? <Loading label="Reading the stopped steps" /> : stepsError ? (
          <ErrorNote error={stepsError} what="The list of stopped steps" onRetry={() => void load()} />
        ) : steps.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="No step is stopped" description="When a courier booking, an invoice or a message cannot go through, it waits here with the reason and a retry." />
        ) : (
          <ul className="divide-y divide-gray-100" aria-label="Stopped steps">
            {steps.map((s) => (
              <li key={s.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <Link to={`/orders/${s.order_id}`} className="font-semibold text-gray-900 underline-offset-2 hover:underline">Order {s.order_number ?? s.order_id}</Link>
                  <span>{STEP_WORDS[s.step] ?? s.step_words}</span>
                  <Chip tone={s.status === 'held' ? 'red' : 'amber'}>{s.status === 'held' ? 'Held' : 'Failed'}</Chip>
                  <span className="text-xs text-gray-500">{s.attempts} {s.attempts === 1 ? 'try' : 'tries'}, {formatDateTime(s.held_at ?? s.updated_at, 'time not recorded')}</span>
                </div>
                {s.last_error_words && <p className="text-sm text-red-700">{s.last_error_words}</p>}
                <StepButtons step={s} canAct={canAct} onAct={setAct} />
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {cancelling && cancelling.id && (
        <CancelOrderModal
          isOpen
          onClose={() => setCancelling(null)}
          orderId={cancelling.id}
          orderNumber={cancelling.number ?? cancelling.id}
          paymentMethod={cancelling.payment_method}
          onCancelled={() => {
            const done = cancelling; setCancelling(null);
            setOrders((l) => l.filter((x) => x.id !== done.id));
            setMessage({ tone: 'good', text: `Order ${done.number ?? ''} is cancelled.` });
          }}
        />
      )}
      <StepActionDialog act={act} onClose={() => setAct(null)} onDone={() => void load()} />
    </Page>
  );
};

export default OrdersNeedsPerson;
