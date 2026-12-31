import React from 'react';
import { Link } from 'react-router-dom';
import { Calendar, CalendarClock, ClipboardList, Download, FileText, Eye, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import StatusBadge, { getStatusLabel } from '@/components/order/StatusBadge';
import { deliveryRequestOf } from '@/lib/deliverySupport';
import { fmtRupees } from '@/lib/money';
import { formatDate, formatDateTime, formatPickupWhen } from '../../utils/date';
import {
  type NdrAction, canCancelShipment, chargeBasisText, chargeLine, collectsWithBooking, courierUpdate, customerAnswerLine, hasCarrierDocuments, isTerminal,
  isRto, latestFailedAtOf, ndrActionsFor, ndrCustomerAnswerOf, ndrDetailsOf, needsNdrAnswer, ndrPendingOf, NDR_PENDING_WORDS, nextStatuses, nextStep, pickupChangeable, providerLabel, providerOf,
  pickedUpAtOf, returnFactsOf, returnLine, shipmentAwb, shipmentCharge, shipmentCod, shipmentCourier, shipmentOrderTotals, shipmentTags, shipmentValue, trackStateOf,
} from './shipmentFacts';
import { NdrActionButtons } from './NdrActions';
import { BuyerPhone, ParcelFollowUp, parcelPhoneOf } from './ParcelFollowUp';

interface Shipment {
  _id: string;
  shipmentNumber: string;
  orders: any[];
  warehouseId: any;
  shippingProvider: string;
  status: string;
  pickup?: {
    scheduledDate?: Date | string;
    /** The carrier's own scheduled datetime string, verbatim ("2026-09-09 09:00:00"). */
    scheduledFor?: string | null;
    pickupTimeSlot?: string;
    pickupId?: string | null;
    pickupToken?: string | null;
    manifestId?: string | null;
    pickupException?: string | null;
    source?: 'app' | 'carrier';
  };
  providerData?: Record<string, any>;
  awb?: string;
  courierName?: string;
  expectedDelivery?: Date | string;
  ndrDetails?: {
    reason?: string | null;
    attempts?: number | null;
    raisedAt?: Date | string | null;
  } | null;
  trackingUrl?: string;
  createdAt: Date | string;
  [k: string]: any;
}

interface ShipmentTableProps {
  shipments: Shipment[];
  /** Ids that may be ticked for a bulk action on this tab (the page decides; the header box ticks exactly these). */
  selectableIds: string[];
  selectedShipments: string[];
  onSelectShipment: (id: string, checked: boolean) => void;
  onSelectAll: (checked: boolean) => void;
  onSchedulePickup: (shipment: Shipment) => void;
  onUpdateStatus: (shipmentId: string, status: string) => void;
  onDownloadLabel?: (shipmentId: string, size?: '4R' | 'A4') => void;
  /** Opens the Print labels window for one shipment (Growcord's label in any size, or the courier's). */
  onPrintLabels?: (shipmentId: string) => void;
  onDownloadManifest?: (shipmentId: string) => void;
  onDownloadPickupReceipt?: (shipmentId: string) => void;
  /**
   * A failed delivery's answer (re-attempt, another day, new phone, new address, return): the page opens the form
   * for it. Only the answers the carrier takes are offered (ndrActionsFor).
   */
  onNdrAction?: (shipment: Shipment, action: NdrAction) => void;
  onViewDetails?: (shipmentId: string) => void;
  /** GS-FEAT-1 F2: move or cancel the pickup booked for a parcel the courier has not picked up (pickupChangeable). */
  onChangePickup?: (shipment: Shipment, how: 'move' | 'cancel') => void;
  /** The store's carrier names by code (GET /shipping/providers); a code not in it is spelled out. */
  providerNames?: Record<string, string>;
  /**
   * Rows that are a booking no courier took (Growcord Ship refunded it at once), by shipment id, with the words to
   * show: they read as such, carry no charge and offer no parcel actions. The Growcord Ship board passes it.
   */
  notBooked?: Record<string, string>;
  /**
   * The person may change a parcel (shipments.manage, the permission POST /shipments/:id/status takes): the plain
   * Cancel button is offered only then. Unset reads true, as the page decides.
   */
  canManage?: boolean;
  /**
   * The Growcord Ship board passes it (GT-1086, TICKET-DESK-24 A4): each row then shows the buyer's phone, the
   * "Followed up" mark and the order notes, and this is called after one was saved so the board reads that parcel's
   * orders again. Absent: the rows are as before.
   */
  onFollowUpChanged?: (shipmentId: string) => Promise<void> | void;
}

const ShipmentTable: React.FC<ShipmentTableProps> = ({
  shipments,
  selectableIds,
  selectedShipments,
  onSelectShipment,
  onSelectAll,
  onSchedulePickup,
  onUpdateStatus,
  onDownloadLabel,
  onPrintLabels,
  onDownloadManifest,
  onDownloadPickupReceipt,
  onNdrAction,
  onViewDetails,
  onChangePickup,
  providerNames,
  notBooked,
  canManage = true,
  onFollowUpChanged,
}) => {
  const safeFormatDate = (date: any, fmt: string) => formatDate(date, fmt, '');
  const selectable = new Set(selectableIds);
  const allTicked = selectableIds.length > 0 && selectableIds.every((id) => selectedShipments.includes(id));

  // What this page of parcels costs to ship and carries in COD (the board's own total over the whole filter
  // is shown above the table).
  let pageCharge = 0; let pageUnpriced = 0; let pageCod = 0; let pageOrderValue = 0;
  // A split order's parcels each list the same order: every order's own total counts once on the page. A cancelled
  // parcel carries nothing, so it adds no order value and no COD.
  const countedOrders = new Set<string>();
  for (const s of shipments) {
    const c = shipmentCharge(s);
    if (notBooked?.[s._id]) continue;
    if (c && s.status !== 'cancelled') pageCharge += c.total; else if (s.status !== 'cancelled') pageUnpriced += 1;
    if (s.status === 'cancelled') continue;
    pageCod += shipmentCod(s) ?? 0;
    for (const o of shipmentOrderTotals(s)) {
      if (countedOrders.has(o.id)) continue;
      countedOrders.add(o.id);
      pageOrderValue += o.total ?? 0;
    }
  }

  return (
    <div className="bg-white rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-[150px]">
              <div className="flex items-center gap-2">
                {selectableIds.length > 0 && (
                  <Checkbox
                    checked={allTicked}
                    onCheckedChange={(checked: boolean | 'indeterminate') => onSelectAll(checked === true)}
                    aria-label="Select every shipment on this page that the bulk actions apply to"
                  />
                )}
                <span>Shipment</span>
              </div>
            </TableHead>
            <TableHead>Order</TableHead>
            <TableHead>Carrier</TableHead>
            <TableHead>AWB</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Order value</TableHead>
            <TableHead className="text-right">COD</TableHead>
            <TableHead className="text-right">Shipping charge</TableHead>
            <TableHead>Pickup</TableHead>
            <TableHead>Dates</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shipments.length === 0 ? (
            <TableRow>
              <TableCell colSpan={11} className="h-24 text-center">
                No shipments found.
              </TableCell>
            </TableRow>
          ) : (
            shipments.map((shipment) => {
              const provider = providerOf(shipment);
              const manual = provider === 'manual';
              const pickedUpAt = pickedUpAtOf(shipment);
              const awb = shipmentAwb(shipment);
              const courier = shipmentCourier(shipment);
              const cod = shipmentCod(shipment);
              const value = shipmentValue(shipment);
              const charge = shipmentCharge(shipment);
              const moves = nextStatuses(shipment.status);
              const step = nextStep(shipment);
              const warehouse = typeof shipment.warehouseId === 'object' ? shipment.warehouseId?.name : null;
              const docs = hasCarrierDocuments(shipment);
              const tags = shipmentTags(shipment);
              const said = courierUpdate(shipment);
              const ndr = ndrDetailsOf(shipment);
              const answer = ndrCustomerAnswerOf(shipment);
              const request = deliveryRequestOf(shipment);
              const failed = shipment.status === 'ndr_failed_delivery';
              // RTO-REASON-1: why it came back (or keeps failing), read by Ship from the parcel's own record and scans.
              const facts = returnFactsOf(shipment);
              const returned = isRto(shipment.status) ? facts : null;
              const failedReason = ndr?.reason || facts?.reason || null;
              const failedTries = Math.max(ndr?.attempts ?? 0, facts?.attempts ?? 0);
              // A failed delivery leads with its answers; a courier that takes none online says so.
              const ndrActs = failed && onNdrAction ? ndrActionsFor(shipment) : [];
              return (
                <TableRow key={shipment._id}>
                  <TableCell className="font-medium">
                    <div className="flex items-center gap-2">
                      {selectable.has(shipment._id) && (
                        <Checkbox
                          checked={selectedShipments.includes(shipment._id)}
                          onCheckedChange={(checked: boolean | 'indeterminate') => onSelectShipment(shipment._id, checked === true)}
                          aria-label={`Select ${shipment.shipmentNumber}`}
                        />
                      )}
                      <span>{shipment.shipmentNumber}</span>
                    </div>
                    {warehouse && <div className="text-xs text-muted-foreground mt-0.5">from {warehouse}</div>}
                    {tags.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {tags.map((t) => (
                          <Badge key={t.key} variant={t.tone} className="px-1.5 py-0 text-[10px] font-medium" title={t.title}>{t.label}</Badge>
                        ))}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    {Array.isArray(shipment.orders) && shipment.orders.length > 0 ? (
                      <div className="text-sm space-y-0.5">
                        {shipment.orders.slice(0, 2).map((order: any) => (
                          <Link
                            key={order._id || order}
                            to={`/orders/${typeof order === 'object' ? order._id : order}`}
                            className="block text-blue-600 hover:underline"
                          >
                            {typeof order === 'object' ? order.orderId : order}
                          </Link>
                        ))}
                        {shipment.orders.length > 2 && <span className="text-xs text-muted-foreground">and {shipment.orders.length - 2} more</span>}
                        {typeof shipment.orders[0] === 'object' && shipment.orders[0]?.customerName ? (
                          <span className="block text-xs text-muted-foreground">
                            {shipment.orders[0].customerName}
                            {onFollowUpChanged && <BuyerPhone phone={parcelPhoneOf(shipment)} className="ml-2" />}
                          </span>
                        ) : onFollowUpChanged && <BuyerPhone phone={parcelPhoneOf(shipment)} className="text-xs" />}
                        {onFollowUpChanged && !notBooked?.[shipment._id] && (
                          <ParcelFollowUp shipment={shipment} onChanged={onFollowUpChanged} waiting={failed}
                            failedAt={failed ? latestFailedAtOf(shipment) : null} className="pt-1" />
                        )}
                      </div>
                    ) : <span className="text-sm text-muted-foreground">No order linked</span>}
                  </TableCell>
                  <TableCell className="text-sm">
                    <div className="font-medium">{providerLabel(provider, providerNames)}</div>
                    {courier && courier.toLowerCase() !== provider.toLowerCase() && (
                      <div className="text-xs text-muted-foreground">{courier}</div>
                    )}
                    {manual && trackStateOf(shipment) && (
                      <div className="text-xs text-muted-foreground max-w-[200px]">{trackStateOf(shipment)}</div>
                    )}
                  </TableCell>
                  <TableCell>
                    {awb ? (
                      shipment.trackingUrl ? (
                        <a href={shipment.trackingUrl} target="_blank" rel="noopener noreferrer" className="font-mono text-sm text-blue-600 hover:underline">
                          {awb}
                        </a>
                      ) : <span className="font-mono text-sm">{awb}</span>
                    ) : <span className="text-sm text-muted-foreground">No AWB yet</span>}
                  </TableCell>
                  <TableCell>
                    {notBooked?.[shipment._id] ? (
                      <>
                        <Badge variant="outline" className="whitespace-normal text-left">{notBooked[shipment._id]}</Badge>
                        <div className="text-xs text-muted-foreground mt-1 max-w-[200px]">Nothing to pick up or deliver. Book the order again when ready.</div>
                      </>
                    ) : (<>
                    <StatusBadge status={shipment.status} type="shipment" />
                    {failed && (ndr || failedTries > 0) && (
                      <div className="text-xs text-muted-foreground mt-1 max-w-[200px]">
                        {failedReason || 'Reason not given'}
                        {failedTries > 0 && `, attempt ${failedTries}`}
                      </div>
                    )}
                    {returned && (
                      <div className="text-xs text-red-800 mt-1 max-w-[200px]" title={returned.reason ? `Courier's words: ${returned.reason}` : undefined}>
                        {returnLine(returned, shipment.status)}
                      </div>
                    )}
                    {request && (
                      <button type="button" className="mt-1 block max-w-[200px] text-left text-xs font-medium text-blue-800 hover:underline"
                        onClick={() => onViewDetails?.(shipment._id)}>
                        {request.title}, {safeFormatDate(request.at, 'dd MMM, HH:mm')}
                      </button>
                    )}
                    {failed && answer && (
                      <div className="text-xs text-blue-800 mt-1 max-w-[200px]" title={answer.at ? `Answered ${safeFormatDate(answer.at, 'dd MMM yyyy, HH:mm')}` : undefined}>
                        Customer: {customerAnswerLine(answer)}
                      </div>
                    )}
                    {/* The courier's own latest words, and when; the badge above is the board's reading of them. */}
                    {said && (
                      <div className="text-xs text-slate-600 mt-1 max-w-[200px] line-clamp-2" title={said.words}>
                        Courier: {said.words}
                        {said.at && safeFormatDate(said.at, 'dd MMM, HH:mm') && (
                          <span className="text-muted-foreground">, {safeFormatDate(said.at, 'dd MMM, HH:mm')}</span>
                        )}
                      </div>
                    )}
                    {failed && !needsNdrAnswer(shipment) && (ndrPendingOf(shipment)
                      ? <div className="text-xs text-amber-700 mt-1 max-w-[200px]">{NDR_PENDING_WORDS}</div>
                      : <div className="text-xs text-green-700 mt-1">Answered</div>)}
                    {step && <div className="text-xs text-amber-700 mt-1 max-w-[200px]">Next: {step}</div>}
                    </>)}
                  </TableCell>
                  <TableCell className="text-right text-sm tabular-nums">
                    {value.order !== null ? (
                      <>
                        <div>{fmtRupees(value.order)}</div>
                        {value.partial && value.parcel !== null && (
                          <div className="text-[11px] text-muted-foreground" title="This parcel carries only part of its order">
                            this parcel {fmtRupees(value.parcel)}
                          </div>
                        )}
                      </>
                    ) : value.parcel !== null ? (
                      <span title="The parcel's own value: no order total was read">{fmtRupees(value.parcel)}</span>
                    ) : <span className="text-muted-foreground">Not known</span>}
                  </TableCell>
                  <TableCell className="text-right text-sm tabular-nums">
                    {cod !== null ? fmtRupees(cod) : <span className="text-muted-foreground">Prepaid</span>}
                  </TableCell>
                  <TableCell className="text-right text-sm tabular-nums" title={charge ? chargeBasisText(charge.basis) : undefined}>
                    {notBooked?.[shipment._id] ? <span className="text-xs text-muted-foreground">Refunded</span> : charge ? (
                      <>
                        <div className="font-medium">{fmtRupees(charge.total)}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {charge.basis === 'gst_included' && charge.gst !== null ? `incl. ${fmtRupees(charge.gst)} GST`
                            : charge.basis === 'quoted' ? 'GST not stated'
                              : charge.basis === 'entered' ? 'entered' : ''}
                        </div>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onViewDetails?.(shipment._id)}
                        className={`text-xs ${manual ? 'text-red-600 font-medium' : 'text-muted-foreground'} hover:underline`}
                        title={manual ? 'Open the shipment to enter what was paid to the carrier' : chargeLine(null)}
                      >
                        {manual ? 'Enter charge' : 'Not recorded'}
                      </button>
                    )}
                  </TableCell>
                  <TableCell>
                    {/* FU-ADMIN-5DEC: never a raw pickup or manifest id here (a Growcord Ship visit id is a uuid);
                        both stay in the parcel's drawer. The picked up time once the courier has the parcel. */}
                    {shipment.pickup?.scheduledDate || shipment.pickup?.scheduledFor ? (
                      <div className="text-sm">
                        {/* The carrier's confirmed date and time when it gave one; our slot is only a preference. */}
                        {formatPickupWhen(shipment.pickup)}
                        {shipment.pickup.pickupTimeSlot && (
                          <div className="text-xs text-muted-foreground mt-0.5">preferred {shipment.pickup.pickupTimeSlot}</div>
                        )}
                        {pickedUpAt && (
                          <div className="text-xs text-green-700 mt-0.5">Picked up {formatDateTime(pickedUpAt, '')}</div>
                        )}
                        {shipment.pickup.pickupException && (
                          <div className="text-xs text-red-600 mt-0.5">{shipment.pickup.pickupException}</div>
                        )}
                      </div>
                    ) : pickedUpAt && !manual ? (
                      <span className="text-sm">Picked up {formatDateTime(pickedUpAt, '')}</span>
                    ) : (
                      <span className="text-sm text-muted-foreground">
                        {manual
                          ? 'Not needed (own carrier)'
                          : shipment.status !== 'cancelled' && collectsWithBooking(shipment)
                            ? 'Collected with booking'
                            : isTerminal(shipment.status) || shipment.status !== 'pending' ? 'None' : 'Not scheduled'}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                    <div>Booked {safeFormatDate(shipment.createdAt, 'dd MMM yyyy, HH:mm') || 'date unknown'}</div>
                    {shipment.expectedDelivery && !isTerminal(shipment.status) && (
                      <div>Expected {safeFormatDate(shipment.expectedDelivery, 'dd MMM yyyy')}</div>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {notBooked?.[shipment._id] ? (
                      onViewDetails ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onViewDetails(shipment._id)}
                          className="text-slate-600 hover:text-slate-700 hover:bg-slate-50"
                          title="Shipment details"
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                      ) : null
                    ) : (<>
                    {/* Failed delivery: the courier's NDR answers come first (a manual parcel has none; its carrier is called directly). */}
                    {ndrActs.length > 0 && (
                      <NdrActionButtons shipment={shipment} onPick={(a) => onNdrAction?.(shipment, a)} className="mb-1.5 justify-end max-w-[280px] ml-auto" />
                    )}
                    {failed && onNdrAction && !manual && ndrActs.length === 0 && (
                      <div className="mb-1.5 text-xs text-muted-foreground">This courier takes no answers online: call the courier.</div>
                    )}
                    <div className="flex items-center justify-end gap-2 flex-wrap">
                      {onViewDetails && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onViewDetails(shipment._id)}
                          className="text-slate-600 hover:text-slate-700 hover:bg-slate-50"
                          title="Shipment details, charge and timeline"
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                      )}
                      {!shipment.pickup?.scheduledDate && shipment.status === 'pending' && !manual && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onSchedulePickup(shipment)}
                          className="text-green-600 hover:text-green-700 hover:bg-green-50"
                          title="Schedule pickup"
                        >
                          <Calendar className="h-4 w-4" />
                        </Button>
                      )}
                      {onChangePickup && pickupChangeable(shipment) && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="text-green-700 hover:bg-green-50" title="Move or cancel the pickup">
                              <CalendarClock className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => onChangePickup(shipment, 'move')}>Move the pickup to another day</DropdownMenuItem>
                            <DropdownMenuItem onClick={() => onChangePickup(shipment, 'cancel')}>Cancel the pickup</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      {/* Label and manifest: a booked parcel with an AWB, still on its way (a manual parcel's label is its carrier's). */}
                      {docs && onDownloadLabel && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="text-blue-600 hover:text-blue-700 hover:bg-blue-50"
                              title="Download shipping label (PDF)"
                            >
                              <FileText className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {onPrintLabels && (
                              <DropdownMenuItem onClick={() => onPrintLabels(shipment._id)}>
                                Print labels (Growcord or courier)
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem onClick={() => onDownloadLabel(shipment._id, '4R')}>
                              Label, 4R (thermal)
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => onDownloadLabel(shipment._id, 'A4')}>
                              Label, A4
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      {docs && onDownloadManifest && ['pending', 'pickup_scheduled'].includes(shipment.status) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onDownloadManifest(shipment._id)}
                          className="text-green-600 hover:text-green-700 hover:bg-green-50"
                          title="Download manifest (PDF)"
                        >
                          <ClipboardList className="h-4 w-4" />
                        </Button>
                      )}
                      {shipment.pickup?.pickupId && !isTerminal(shipment.status) && !manual && onDownloadPickupReceipt && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => onDownloadPickupReceipt(shipment._id)}
                          className="text-purple-600 hover:text-purple-700 hover:bg-purple-50"
                          title="Download pickup receipt (PDF)"
                        >
                          <Download className="h-4 w-4" />
                        </Button>
                      )}
                      {/* Owner 29 Nov 2026: a plain Cancel, not only an entry under Set status. The courier is asked first. */}
                      {canManage && canCancelShipment(shipment) && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onUpdateStatus(shipment._id, 'cancelled')}
                          className="h-8 px-2 text-red-600 hover:text-red-700 hover:bg-red-50"
                          title="Cancel this shipment: the courier is asked to cancel it first"
                        >
                          <XCircle className="h-4 w-4 mr-1" />
                          Cancel
                        </Button>
                      )}
                      {moves.length > 0 && (
                        <div className="w-[150px]">
                          <Select onValueChange={(value) => value && onUpdateStatus(shipment._id, value)} value="">
                            <SelectTrigger className="h-8 text-xs" title={manual ? 'Your own carrier does not report back: move the parcel yourself' : 'Set by hand only when the courier has not reported it'}>
                              <SelectValue placeholder={manual ? 'Move to' : 'Set status'} />
                            </SelectTrigger>
                            <SelectContent>
                              {moves.map((m) => (
                                <SelectItem key={m} value={m}>{getStatusLabel('shipment', m)}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      )}
                    </div>
                    </>)}
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
        {shipments.length > 0 && (
          <TableFooter>
            <TableRow>
              <TableCell colSpan={5} className="text-xs text-muted-foreground">
                This page: {shipments.length} shipment{shipments.length === 1 ? '' : 's'}
                {pageUnpriced > 0 ? `, ${pageUnpriced} with no shipping charge recorded` : ''}
              </TableCell>
              <TableCell className="text-right text-sm font-semibold tabular-nums" title="Each order counted once, cancelled parcels left out">{fmtRupees(pageOrderValue)}</TableCell>
              <TableCell className="text-right text-sm font-semibold tabular-nums" title="Cancelled parcels left out">{fmtRupees(pageCod)}</TableCell>
              <TableCell className="text-right text-sm font-semibold tabular-nums">{fmtRupees(pageCharge)}</TableCell>
              <TableCell colSpan={3} />
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </div>
  );
};

export default ShipmentTable;
