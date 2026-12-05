import React, { useCallback, useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Boxes, MapPin, PackageCheck, Printer, RefreshCw, Loader2, AlertTriangle } from 'lucide-react';
import { ordersAPI } from '../../services/api';
import type { FulfilmentGuidance, FulfilmentGuidanceLine, FulfilmentGuidanceParcel } from '../../services/api';
import { localeDateTime } from '../../utils/date';
import { ConfirmDialog } from '@/pages/panels/erp/shared';
import { fmtRupees } from '@/lib/money';

/**
 * THE WAREHOUSE CARD — "where is this order, physically?"
 *
 * ⚠️ NOT to be confused with `OrderFulfillmentCard.tsx` (double "l", American
 * spelling), which is the SHIPMENT picture: how many units are on their way,
 * which parcel carries what, and the dispatch SLA. Both are real and both
 * belong on this page; they answer different questions. This one is the FLOOR:
 * has it been picked, has it been packed, what is it in, how much does it
 * weigh, where on the shelves are its goods, and can I print the label again.
 * The two names differing by one letter is a genuine hazard — the component
 * exported here is called `WarehouseFulfilmentCard` so no import can be
 * ambiguous (see WS-D.md §5).
 *
 * ── IT ASKS, IT DOES NOT CLAIM ──────────────────────────────────────────────
 * `GET /orders/:id/fulfilment-guidance` takes no lock and writes nothing, so
 * opening an order never reserves its stock. Only raising a pick list does.
 *
 * ── IT SAYS "NOT BINNED" OUT LOUD ───────────────────────────────────────────
 * This store has no bin data (0 rows of `bin_stock`, live), so the honest answer
 * for nearly every line today is *"not binned; stock is in the general pool"*.
 * That sentence is printed, with the pooled figure beside it — never an empty
 * row and never a bin that was guessed at.
 */

interface Props {
  orderId: string;
  /** The floor's own home, for a "work on this" link. Absent = no link shown. */
  wmsUrl?: string | null;
}

const kg = (g?: number | null) => (g == null ? null : `${(Number(g) / 1000).toFixed(3)} kg`);

/*
 * ── ONE BOX PER ORDER (BENCH-ONE-BOX-1, owner 5 Dec 2026, order SM-14399) ──
 * A box sealed with no courier booking (`booking_state` `none`) gets no label by itself: it reads "Not booked" in the
 * warning colour, never "self delivery" (an order sent by hand reads `manual`). A box with fewer units than the order
 * is a part box: its label collects only its part, so printing it asks one confirm that names what is not in it, and a
 * booked part box beside a box that is not booked shows one red line with the fix. An order sent by hand or booked
 * in admin Ship (review 1 S5: `sent_by_hand`, `admin_booked`) never reads "Not booked". An older server sends none of
 * these fields and the card reads as before, without the self delivery words. Amounts: `fmtRupees` (lib/money).
 */
const rupeesOf = (v?: string | null): string | null =>
  v && Number.isFinite(Number(v)) ? fmtRupees(v) : null;
const hasCourier = (p: FulfilmentGuidanceParcel) => !!(p.awb || p.shipment_number);
/** Sealed, NOT booked: no shipment, the floor's booking state `none`, not sent by hand and not booked in admin. */
const notBooked = (p: FulfilmentGuidanceParcel) =>
  !hasCourier(p) && p.booking_state === 'none' && !p.sent_by_hand && !p.admin_booked;
/** Fewer units than the order asks (Ship's part rule): the label is a part label. */
const isPart = (p: FulfilmentGuidanceParcel) =>
  p.units != null && p.order_units != null && p.units > 0 && p.units < p.order_units;
/** "This label collects ₹160.00 of ₹560.00." for a cash on delivery box with a booking; null otherwise. */
const collects = (p: FulfilmentGuidanceParcel): string | null => {
  const got = rupeesOf(p.cod_amount);
  const due = rupeesOf(p.order_due);
  return p.payment === 'cod' && got && due ? `This label collects ${got} of ${due}.` : null;
};
/** Where a box with no booking is booked: the floor's Needs a person for an order on the floor, else Ship here. */
const bookWhere = (p: FulfilmentGuidanceParcel) =>
  p.on_floor ? 'on the floor: Needs a person, Sealed, not booked' : 'by creating the shipment on this order';

/** The warning of a part label, one sentence per line. */
function partLines(p: FulfilmentGuidanceParcel, all: FulfilmentGuidanceParcel[]): string[] {
  const lines = [`Box ${p.parcel_code} holds ${p.units} of the ${p.order_units} items of this order: its label is a part label.`];
  const missing = p.missing ?? [];
  if (missing.length) {
    lines.push(`Not in this box: ${missing.map((m) => `${m.sku}${m.name && m.name !== m.sku ? ` ${m.name}` : ''} (${m.qty})`).join(', ')}.`);
  }
  const cod = collects(p);
  if (cod) lines.push(cod);
  const unbooked = all.filter((o) => o.id !== p.id && notBooked(o));
  if (unbooked.length) {
    const codes = unbooked.map((o) => o.parcel_code).join(', ');
    lines.push(`Box ${codes} of this order is sealed and not booked, so its items are on no label.`);
    lines.push(`Fix: book box ${codes} too, ${bookWhere(unbooked[0])}.`);
  }
  lines.push('Print this part label only if the order goes in more than one box on purpose, or a person decided to send it without the missing items.');
  return lines;
}

function BookingBadge({ p }: { p: FulfilmentGuidanceParcel }) {
  if (p.awb) return <Badge variant="secondary" className="text-[10px]">{p.awb}</Badge>;
  if (p.shipment_number) return <Badge variant="secondary" className="text-[10px]">{p.shipment_number}</Badge>;
  switch (p.booking_state) {
    case 'none':
      // Review 1 S5: sent by hand, or booked in admin Ship with a shipment no box carries yet, is never "Not booked".
      if (p.sent_by_hand) return <Badge variant="neutral" className="text-[10px]">Sent by hand</Badge>;
      if (p.admin_booked) return <Badge variant="info" className="text-[10px]">Booked in admin Ship</Badge>;
      return <Badge variant="warn" className="text-[10px]">Not booked</Badge>;
    case 'waiting':
    case 'booking': return <Badge variant="info" className="text-[10px]">Booking the courier</Badge>;
    case 'failed': return <Badge variant="bad" className="text-[10px]">Courier booking failed</Badge>;
    case 'held': return <Badge variant="bad" className="text-[10px]">Courier booked it, not attached</Badge>;
    case 'manual': return <Badge variant="neutral" className="text-[10px]">Sent by hand</Badge>;
    default: return <Badge variant="outline" className="text-[10px]">no courier booked</Badge>;
  }
}

const WarehouseFulfilmentCard: React.FC<Props> = ({ orderId, wmsUrl }) => {
  const [data, setData] = useState<FulfilmentGuidance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [printing, setPrinting] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  /** BENCH-ONE-BOX-1: the part box whose label waits for one confirm. */
  const [partAsk, setPartAsk] = useState<FulfilmentGuidanceParcel | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await ordersAPI.fulfilmentGuidance(orderId));
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || "Could not read where this order's goods are.");
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => { if (orderId) void load(); }, [orderId, load]);

  // Pick state and parcels ride the SAME response as the guidance — one call,
  // one picture, no second endpoint to fall out of step with it.
  const pick = data?.pick ?? null;
  const sealed = (data?.parcels ?? []).filter((p) => p.status !== 'packing');

  const print = async (parcelId: string) => {
    setPartAsk(null);
    setPrinting(parcelId);
    setPrintError(null);
    const problem = await ordersAPI.openParcelLabel(parcelId);
    if (problem) setPrintError(problem);
    setPrinting(null);
  };

  return (
    <Card className="shadow-sm">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <Boxes className="h-4 w-4 text-muted-foreground" />
          Fulfilment
        </CardTitle>
        <div className="flex items-center gap-1">
          {wmsUrl && (
            <a
              href={wmsUrl}
              target="_blank"
              rel="noreferrer"
              className="text-xs font-medium text-primary underline-offset-2 hover:underline"
            >
              Open the floor
            </a>
          )}
          <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 text-sm">
        {/* ── the three states of an order on the floor ───────────────────── */}
        <div className="grid grid-cols-3 gap-2">
          <Stage
            label="Picked"
            done={pick?.status === 'completed'}
            detail={
              pick?.status === 'completed'
                ? (pick.reference || (pick.completed_at ? localeDateTime(pick.completed_at) : 'done'))
                : pick?.status
                  ? `pick list ${pick.status}`
                  : 'no pick list'
            }
          />
          <Stage
            label="Packed"
            done={sealed.length > 0}
            detail={sealed.length ? `${sealed.length} parcel${sealed.length === 1 ? '' : 's'}` : 'not boxed yet'}
          />
          <Stage
            label="Labelled"
            done={sealed.some((p) => (p.label_print_count ?? 0) > 0)}
            detail={
              sealed.some((p) => (p.label_print_count ?? 0) > 0)
                ? 'printed'
                : sealed.length ? 'not printed' : '—'
            }
          />
        </div>

        {/* ── the parcels ─────────────────────────────────────────────────── */}
        {sealed.length > 0 && (
          <div className="space-y-2">
            {sealed.map((p) => {
              const net = p.weight_g != null && p.tare_g != null ? p.weight_g - p.tare_g : null;
              const unbookedBeside = sealed.filter((o) => o.id !== p.id && notBooked(o));
              return (
                <div key={p.id} className="rounded-md border p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold">{p.parcel_code}</span>
                    <BookingBadge p={p} />
                    {isPart(p) && <Badge variant="warn" className="text-[10px]">Part: {p.units} of {p.order_units} items</Badge>}
                    <span className="ml-auto">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1 text-xs"
                        disabled={printing === p.id}
                        onClick={() => (isPart(p) ? setPartAsk(p) : void print(p.id))}
                      >
                        {printing === p.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Printer className="h-3 w-3" />}
                        {(p.label_print_count ?? 0) > 0 ? 'Reprint label' : 'Print label'}
                      </Button>
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground tabular-nums">
                    {p.box_name || p.box_code || 'no box recorded'}
                    {p.length_cm && p.breadth_cm && p.height_cm ? `, ${p.length_cm}×${p.breadth_cm}×${p.height_cm} cm` : ''}
                    {p.weight_g ? `, ${kg(p.weight_g)} gross` : ', not weighed'}
                    {net != null ? `, ${kg(net)} net` : ''}
                  </div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    {p.packed_by_name ? `Packed by ${p.packed_by_name}` : 'Packed'}
                    {p.packed_at ? `, ${localeDateTime(p.packed_at)}` : ''}
                    {(p.label_print_count ?? 0) > 1
                      ? `, label printed ${p.label_print_count} times${p.label_printed_at ? `, last ${localeDateTime(p.label_printed_at)}` : ''}`
                      : ''}
                  </div>
                  {notBooked(p) && (
                    <p className="mt-1 flex items-start gap-1.5 text-xs text-warn-ink">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      Sealed and not booked: no courier label comes by itself. Book it {bookWhere(p)}.
                    </p>
                  )}
                  {isPart(p) && hasCourier(p) && unbookedBeside.length > 0 && (
                    <p className="mt-1 flex items-start gap-1.5 text-xs font-semibold text-destructive">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      {[
                        `Part label: this box holds ${p.units} of ${p.order_units} items.`,
                        collects(p),
                        `Box ${unbookedBeside.map((o) => o.parcel_code).join(', ')} is sealed and not booked, so its items are on no label.`,
                        `Fix: book ${unbookedBeside.map((o) => o.parcel_code).join(', ')} ${bookWhere(unbookedBeside[0])}.`,
                      ].filter(Boolean).join(' ')}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <ConfirmDialog
          open={partAsk !== null}
          title={`Part label: box ${partAsk?.parcel_code ?? ''} does not hold the whole order`}
          confirmLabel="Print the part label"
          danger
          busy={printing !== null}
          onClose={() => setPartAsk(null)}
          onConfirm={() => { if (partAsk) void print(partAsk.id); }}
        >
          {partAsk && partLines(partAsk, sealed).map((l) => <p key={l}>{l}</p>)}
        </ConfirmDialog>
        {printError && (
          <p className="flex items-start gap-1.5 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {printError}
          </p>
        )}

        {/* ── where the goods are ─────────────────────────────────────────── */}
        <div>
          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
            <MapPin className="h-3.5 w-3.5" />
            Where to find it
          </div>

          {loading && <p className="text-xs text-muted-foreground">Reading the shelves…</p>}
          {error && <p className="text-xs text-destructive">{error}</p>}

          {data && (
            <>
              <p className="text-xs text-muted-foreground">
                {data.summary}
                {data.warehouse_name ? `, ${data.warehouse_name}` : ''}
              </p>
              {data.withheld.map((w) => (
                <p key={w} className="mt-1 flex items-start gap-1.5 text-xs text-amber-700">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {w}
                </p>
              ))}
              <div className="mt-2 space-y-2">
                {data.lines.map((l) => <GuidanceLine key={l.order_item_id ?? l.sku} line={l} />)}
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                Reading this page does not reserve anything; only raising a pick list does.
              </p>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
};

function Stage({ label, done, detail }: { label: string; done: boolean; detail: string }) {
  return (
    <div className={`rounded-md border p-2 ${done ? 'border-emerald-200 bg-emerald-50' : 'bg-muted/30'}`}>
      <div className="flex items-center gap-1 text-xs font-semibold">
        <PackageCheck className={`h-3.5 w-3.5 ${done ? 'text-emerald-600' : 'text-muted-foreground'}`} />
        {label}
      </div>
      <div className="mt-0.5 text-[11px] text-muted-foreground">{detail}</div>
    </div>
  );
}

function GuidanceLine({ line }: { line: FulfilmentGuidanceLine }) {
  return (
    <div className="rounded-md border p-2">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-mono text-xs font-semibold">{line.sku}</span>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{line.name}</span>
        <span className="text-xs">× {line.ordered}</span>
      </div>

      {line.state === 'binned' ? (
        <ul className="mt-1 space-y-0.5">
          {line.locations.map((loc) => (
            <li key={`${loc.location_id}-${loc.batch_id ?? 'nobatch'}`} className="text-xs">
              <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-muted text-[10px] font-semibold">
                {loc.walk_order}
              </span>{' '}
              <span className="font-mono font-semibold">{loc.bin_code}</span>
              {loc.aisle_code ? <span className="text-muted-foreground">, aisle {loc.aisle_code}</span> : null}
              <span className="text-muted-foreground tabular-nums">
                , take {loc.take} of {loc.qty_here}
                {loc.batch_number ? `, batch ${loc.batch_number}` : ', no batch'}
                {loc.expiry_date ? `, expires ${loc.expiry_date}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">
          {line.note}
          {line.pool_available != null && line.state === 'pool' ? (
            <> ({line.pool_available} available{line.pool_source === 'legacy_column' ? ', not ledgered yet' : ''})</>
          ) : null}
        </p>
      )}

      {line.note && line.state === 'binned' && (
        <p className="mt-1 text-xs text-amber-700">{line.note}</p>
      )}
      {line.short > 0 && (
        <p className="mt-1 text-xs text-destructive">
          {line.short} unit{line.short === 1 ? '' : 's'} cannot be covered from stock anywhere.
        </p>
      )}
    </div>
  );
}

export default WarehouseFulfilmentCard;
export { WarehouseFulfilmentCard };
