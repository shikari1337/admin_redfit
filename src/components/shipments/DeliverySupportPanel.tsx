import { useEffect, useState } from 'react';
import { RefreshCw, MessagesSquare } from 'lucide-react';
import { v2call } from '@/lib/v2/http';
import { complaintChip } from '@/lib/fakeAttempt';
import { deliverySupportOf, type DeliverySupport } from '@/lib/deliverySupport';
import { formatDateTime } from '../../utils/date';

const when = (at: string | null) => at ? formatDateTime(at, '') : '';

/** A single read per open drawer. History remains visible after the parcel leaves the failed-delivery queue. */
export function DeliverySupportPanel({ shipmentId, growship, knownAction }: { shipmentId: string; growship: boolean; knownAction?: string | null }) {
  const [result, setResult] = useState<DeliverySupport | null>(null);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    setResult(null); setError(false);
    v2call<unknown>('GET', '/api/v2/ship/shipments/' + encodeURIComponent(shipmentId) + '/delivery-support')
      .then(deliverySupportOf)
      .then(value => { if (active) setResult(value); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [shipmentId, refresh]);
  return (
    <section className="space-y-3 rounded-lg border bg-white p-4 text-sm" aria-label="Delivery support">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold"><MessagesSquare size={16} />Delivery support</h3>
        <button type="button" onClick={() => setRefresh(n => n + 1)} disabled={!result && !error}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline disabled:opacity-50">
          <RefreshCw size={13} className={!result && !error ? 'animate-spin' : ''} /> Refresh tickets
        </button>
      </div>
      {error ? <p role="alert" className="text-amber-800">Ticket history is unavailable. Refresh before reporting another attempt.</p>
        : !result ? <p role="status" className="text-muted-foreground">Checking courier tickets...</p>
        : <>
          {result.action && result.actionCode !== knownAction && <div className="rounded-md bg-blue-50 p-3 text-blue-950">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs"><strong>Customer request</strong><span>{when(result.actionAt)}</span></div>
            <p className="mt-1">{result.action}</p>
          </div>}
          {result.cases.length === 0
            ? <p className="text-muted-foreground">No courier ticket recorded for this shipment.</p>
            : <ol className="space-y-3 border-l-2 border-slate-200 pl-4">
              {result.cases.map(ticket => {
                const state = complaintChip({ ...ticket, via: growship ? 'growcord_ship' : 'own' });
                const label = ticket.status === 'queued' ? 'Waiting to be sent'
                  : ticket.status === 'raised' && ticket.email ? (ticket.courierRef ? 'Courier reference received' : 'Report emailed, waiting for the courier reference')
                  : ticket.status === 'raised' ? 'Raised with the courier'
                  : ticket.status === 'unknown' ? 'Check with support' : state.label;
                return (
                  <li key={ticket.id} className="relative space-y-1">
                    <span aria-hidden className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-slate-500" />
                    <div className="flex flex-wrap justify-between gap-1 text-xs text-slate-600">
                      <span>Attempt {ticket.attempt}{ticket.email ? ', sent by email' : ''}</span>
                      {ticket.raisedAt && <span>Raised {when(ticket.raisedAt)}</span>}
                    </div>
                    <p className={'font-medium ' + (state.tone === 'bad' || state.tone === 'warn' ? 'text-amber-800' : 'text-slate-900')}>{label}</p>
                    {ticket.courierRef && <p className="break-words text-xs">Courier reference <strong>{ticket.courierRef}</strong></p>}
                    {ticket.update && <p className="break-words text-slate-700">{ticket.update}</p>}
                    {ticket.updatedAt && <div className="text-xs text-slate-500">Last update {when(ticket.updatedAt)}</div>}
                  </li>
                );
              })}
            </ol>}
          {result.enabled && growship && (result.contact || result.whatsapp || result.pickup || result.emailEscalation) && <div className="border-t pt-2 text-xs text-slate-600">
            {result.whatsapp && <p>WhatsApp updates are enabled for eligible customers.</p>}
            {result.emailEscalation && <p>Approved tickets are emailed to the courier when they cannot be filed with the courier directly.</p>}
            {result.contact && <p>Only a courier-approved delivery number can be shared.</p>}
            {result.pickup && <p>Self pickup needs confirmation from the courier before the customer travels.</p>}
          </div>}
        </>}
    </section>
  );
}
