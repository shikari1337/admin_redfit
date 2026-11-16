import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Circle, Clock3, Loader2, RefreshCw, RotateCcw, Hand, XCircle } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '../../contexts/AuthContext';
import { formatDateTime } from '../../utils/date';
import { errorText, isNotServed } from '../../lib/v2/erp';
import {
  durationText, getFulfilmentBoard, getOrderTimeline, restartStep, retryStep, stepDoneByHand,
  SPAN_STAGES, spanKey, STAGE_WORDS, STEP_ORDER, STEP_STATUS_WORDS, STEP_WORDS,
  type BoardSpan, type FulfilmentAttempt, type FulfilmentStep, type OrderTimeline,
} from '../../lib/v2/flow';

/**
 * THE ORDER'S RUN, STEP BY STEP (program FLOW, plan 35 sections 3.2 and 3.7): every step of the run (send to the
 * warehouse, book the courier, issue the invoice, tell the customer) with its state, its tries, the error in
 * words, who or what acted and when, and the stage times against the store's targets. A held step carries
 * Retry, Mark done by hand and Restart for anyone with the Manage orders permission.
 *
 * Reads `GET /commerce/orders/{id}/timeline` and `GET /commerce/fulfilment/board` (for the targets); acts through
 * `POST /commerce/fulfilment/steps/{id}/retry | done-by-hand | restart`. Nothing here decides anything: the
 * server does, and this card says what it did.
 */

type Act = { kind: 'retry' | 'restart' | 'hand'; step: FulfilmentStep } | null;

const TONE: Record<string, string> = {
  done: 'text-emerald-700', held: 'text-red-700', failed: 'text-amber-700', claimed: 'text-blue-700',
  waiting: 'text-slate-500', skipped: 'text-slate-400', cancelled: 'text-slate-400',
};

const StepIcon: React.FC<{ status: string }> = ({ status }) => {
  const cls = `h-4 w-4 shrink-0 ${TONE[status] ?? 'text-slate-500'}`;
  if (status === 'done') return <CheckCircle2 className={cls} aria-hidden />;
  if (status === 'held') return <XCircle className={cls} aria-hidden />;
  if (status === 'failed') return <AlertTriangle className={cls} aria-hidden />;
  if (status === 'claimed') return <Loader2 className={`${cls} animate-spin`} aria-hidden />;
  if (status === 'waiting') return <Clock3 className={cls} aria-hidden />;
  return <Circle className={cls} aria-hidden />;
};

/** Who or what acted, in words: a person's name, or the system part that did it. */
const actorWords = (a?: FulfilmentAttempt, step?: FulfilmentStep): string => {
  if (a?.actor_name) return a.actor_name;
  if (a?.actor_kind === 'job' || a?.actor_kind === 'system') return 'The system';
  if (step?.updated_by) return step.updated_by.replace(/[_:]/g, ' ');
  return 'The system';
};

/** The step's own action dialogs; also used by the queue of held steps. */
export const StepActionDialog: React.FC<{ act: Act; onClose: () => void; onDone: () => void }> = ({ act, onClose, onDone }) => {
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => { setNote(''); setReference(''); setError(null); }, [act]);
  if (!act) return null;
  const words = STEP_WORDS[act.step.step] ?? act.step.step_words ?? act.step.step;
  const title = act.kind === 'retry' ? `Try "${words}" again` : act.kind === 'restart' ? `Restart "${words}"` : `Mark "${words}" done by hand`;
  const blurb = act.kind === 'retry'
    ? 'The step is tried again now. If the first try may have gone through, it is read back first, so nothing is done twice.'
    : act.kind === 'restart'
      ? 'Starts the step again from the beginning with a new key. Use it after the earlier result was reversed, for example a cancelled booking.'
      : 'You did this outside the system. Say what you did and give its reference (the AWB, the invoice number or the message id) so the record is complete.';
  const needsText = act.kind === 'hand';
  const bad = needsText && (!note.trim() || !reference.trim());
  const run = async () => {
    setBusy(true); setError(null);
    try {
      if (act.kind === 'retry') await retryStep(act.step.id);
      else if (act.kind === 'restart') await restartStep(act.step.id);
      else await stepDoneByHand(act.step.id, note.trim(), reference.trim());
      onDone(); onClose();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{blurb}</DialogDescription>
        </DialogHeader>
        {needsText && (
          <div className="space-y-3">
            <div>
              <Label htmlFor="by-hand-note">What you did</Label>
              <Textarea id="by-hand-note" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: booked on the courier's own site" />
            </div>
            <div>
              <Label htmlFor="by-hand-ref">Reference</Label>
              <Input id="by-hand-ref" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="AWB, invoice number or message id" />
            </div>
          </div>
        )}
        {error ? <p role="alert" className="text-sm text-red-700">{errorText(error)}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={() => void run()} disabled={busy || bad}>{busy ? 'Working' : act.kind === 'retry' ? 'Try again' : act.kind === 'restart' ? 'Restart' : 'Mark done'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/** The three moves a held step offers. */
export const StepButtons: React.FC<{ step: FulfilmentStep; canAct: boolean; onAct: (a: NonNullable<Act>) => void }> = ({ step, canAct, onAct }) => {
  if (!canAct || !['held', 'failed'].includes(step.status)) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      <Button size="sm" variant="outline" onClick={() => onAct({ kind: 'retry', step })}><RefreshCw className="mr-1 h-3.5 w-3.5" />Retry</Button>
      <Button size="sm" variant="outline" onClick={() => onAct({ kind: 'hand', step })}><Hand className="mr-1 h-3.5 w-3.5" />Mark done by hand</Button>
      <Button size="sm" variant="ghost" onClick={() => onAct({ kind: 'restart', step })}><RotateCcw className="mr-1 h-3.5 w-3.5" />Restart</Button>
    </div>
  );
};

const Shell: React.FC<{ onRefresh: () => void; busy: boolean; children: React.ReactNode }> = ({ onRefresh, busy, children }) => (
  <Card className="shadow-sm">
    <CardHeader className="flex flex-row items-center justify-between border-b border-line px-4 py-2.5">
      <CardTitle className="text-sm font-semibold uppercase tracking-wide text-slate-700">Order to dispatch</CardTitle>
      <Button size="sm" variant="ghost" onClick={onRefresh} disabled={busy} aria-label="Refresh the order's steps">
        <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
      </Button>
    </CardHeader>
    <CardContent className="space-y-4 p-4 text-sm">{children}</CardContent>
  </Card>
);

const FulfilmentTimelineCard: React.FC<{ orderId: string; onChanged?: () => void }> = ({ orderId, onChanged }) => {
  const { hasPerm } = useAuth();
  const canAct = hasPerm('orders.manage');
  const [data, setData] = useState<OrderTimeline | null>(null);
  const [board, setBoard] = useState<BoardSpan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [act, setAct] = useState<Act>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const t = await getOrderTimeline(orderId);
      setData(t);
      // The targets come from the board; without them the times still show.
      getFulfilmentBoard().then((b) => setBoard(b?.spans ?? [])).catch(() => setBoard([]));
    } catch (e) { setError(e); setData(null); } finally { setLoading(false); }
  }, [orderId]);
  useEffect(() => { void load(); }, [load]);

  const attemptsByStep = useMemo(() => {
    const m = new Map<string, FulfilmentAttempt[]>();
    for (const a of data?.attempts ?? []) { const k = a.step ?? ''; m.set(k, [...(m.get(k) ?? []), a]); }
    return m;
  }, [data]);
  const stageAt = useMemo(() => new Map((data?.stages ?? []).map((s) => [s.stage, s.at])), [data]);

  if (loading && !data) return <Shell onRefresh={() => void load()} busy={loading}><p className="text-slate-500" role="status">Reading the steps</p></Shell>;
  if (error) {
    // A server that does not have the run yet is not a fault: say so and stay small.
    return <Shell onRefresh={() => void load()} busy={loading}><p className="text-slate-500">{isNotServed(error) ? 'The step by step record is not available on this server yet.' : errorText(error)}</p></Shell>;
  }
  if (!data) return null;

  const steps = [...data.steps].sort((a, b) => STEP_ORDER.indexOf(a.step as any) - STEP_ORDER.indexOf(b.step as any));
  const placed = stageAt.get('placed');

  return (
    <>
      <Shell onRefresh={() => void load()} busy={loading}>
        {data.hold_reasons.length > 0 && (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900" role="status">
            <div className="font-medium">The rule held this order for a person</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">{data.hold_reasons.map((r) => <li key={r.code}>{r.words}</li>)}</ul>
          </div>
        )}

        {!data.run ? (
          <p className="text-slate-600">
            This order has no automatic run. It was confirmed before the steps were switched on, or the steps are off for this store, so each step is done by a person.
          </p>
        ) : (
          <>
            <p className="text-slate-600">
              {data.run.state === 'cancelled'
                ? `The run was cancelled${data.run.cancelled_by ? ` by ${data.run.cancelled_by}` : ''}${data.run.cancel_reason ? `: ${data.run.cancel_reason}` : ''}.`
                : `Confirmed by ${data.run.confirmed_by.replace(/[_:]/g, ' ')}${data.run.created_at ? `, ${formatDateTime(data.run.created_at, 'time not recorded')}` : ''}.`}
            </p>

            <ol className="space-y-3" aria-label="Steps of the run">
              {steps.map((s) => {
                const tries = attemptsByStep.get(s.step) ?? [];
                const last = tries[tries.length - 1];
                return (
                  <li key={s.id} className="rounded-md border border-line p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <StepIcon status={s.status} />
                      <span className="font-medium text-slate-900">{STEP_WORDS[s.step] ?? s.step_words}</span>
                      <span className={`text-xs ${TONE[s.status] ?? 'text-slate-500'}`}>{STEP_STATUS_WORDS[s.status] ?? s.status}</span>
                      <span className="ml-auto text-xs text-slate-500">{s.attempts} {s.attempts === 1 ? 'try' : 'tries'}</span>
                    </div>
                    <div className="mt-1 space-y-0.5 pl-6 text-xs text-slate-600">
                      {s.last_error_words && <p className="text-red-700">{s.last_error_words}</p>}
                      {s.status === 'done' && s.done_at && <p>Done {formatDateTime(s.done_at, 'time not recorded')} by {actorWords(last, s)}.</p>}
                      {s.status !== 'done' && last && <p>Last tried {formatDateTime(last.finished_at ?? last.started_at, 'time not recorded')} by {actorWords(last, s)}{last.outcome ? `, result: ${last.outcome.replace(/_/g, ' ')}` : ''}.</p>}
                      {s.status === 'held' && s.held_at && <p>Held since {formatDateTime(s.held_at, 'time not recorded')}. The {s.owner_role.replace(/_/g, ' ')} was told.</p>}
                      {s.next_try_at && ['waiting', 'failed'].includes(s.status) && <p>Next try {formatDateTime(s.next_try_at, 'soon')}.</p>}
                      {tries.length > 1 && (
                        <details className="pt-1">
                          <summary className="cursor-pointer text-slate-500">All {tries.length} tries</summary>
                          <ul className="mt-1 space-y-0.5">
                            {tries.map((a, i) => (
                              <li key={a.id ?? i}>
                                Try {a.attempt}: {formatDateTime(a.started_at, 'time not recorded')}, {a.outcome ? a.outcome.replace(/_/g, ' ') : 'no result'}{a.error_words ? `, ${a.error_words}` : ''} ({actorWords(a)})
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                    {canAct && ['held', 'failed'].includes(s.status) && (
                      <div className="mt-2 pl-6"><StepButtons step={s} canAct={canAct} onAct={setAct} /></div>
                    )}
                  </li>
                );
              })}
            </ol>
          </>
        )}

        <div>
          <h4 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Time against the targets</h4>
          {board.length === 0 && !stageAt.size ? <p className="text-slate-500">No times recorded yet.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[26rem] text-xs">
                <thead>
                  <tr className="border-b border-line text-left text-slate-500">
                    <th className="py-1.5 pr-2 font-medium">Stage</th><th className="px-2 font-medium">Took</th><th className="px-2 font-medium">Target</th><th className="pl-2 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {board.map((b) => {
                    const ends = SPAN_STAGES[spanKey(b.span)];
                    const from = ends && stageAt.get(ends.from); const to = ends && stageAt.get(ends.to);
                    const took = from && to ? Math.max(0, (new Date(to).getTime() - new Date(from).getTime()) / 1000) : null;
                    const over = took !== null && took > b.alert_secs; const late = took !== null && took > b.target_secs;
                    return (
                      <tr key={b.span} className="border-b border-line last:border-0">
                        <td className="py-1.5 pr-2 text-slate-800">{b.words}</td>
                        <td className="px-2 tabular-nums">{took === null ? (from && !to ? 'running' : 'not yet') : durationText(took)}</td>
                        <td className="px-2 tabular-nums text-slate-600">{durationText(b.target_secs)}</td>
                        <td className={`pl-2 ${over ? 'text-red-700' : late ? 'text-amber-700' : 'text-emerald-700'}`}>
                          {took === null ? '' : over ? 'Over the alert time' : late ? 'Over the target' : 'On target'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <details className="mt-2">
            <summary className="cursor-pointer text-xs text-slate-500">Every stamp{placed ? '' : ' (none yet)'}</summary>
            <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
              {(data.stages ?? []).filter((s) => s.at).map((s) => <li key={s.stage}>{STAGE_WORDS[s.stage] ?? s.stage.replace(/_/g, ' ')}: {formatDateTime(s.at, 'time not recorded')}</li>)}
            </ul>
          </details>
        </div>

        {(data.invoice_number || data.shipments.length > 0) && (
          <p className="text-xs text-slate-600">
            {data.invoice_number ? `Invoice ${data.invoice_number}${data.invoice_issued_at ? `, issued ${formatDateTime(data.invoice_issued_at, 'time not recorded')}` : ''}. ` : ''}
            {data.shipments.length > 0 ? `Parcels: ${data.shipments.map((p) => `${p.shipment_number ?? 'unnumbered'} (${p.provider ?? 'courier not named'}, ${(p.status ?? 'status unknown').replace(/_/g, ' ')})`).join(', ')}.` : ''}
          </p>
        )}
      </Shell>
      <StepActionDialog act={act} onClose={() => setAct(null)} onDone={() => { void load(); onChanged?.(); }} />
    </>
  );
};

export default FulfilmentTimelineCard;
