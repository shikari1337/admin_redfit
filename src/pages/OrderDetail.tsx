/**
 * OrderDetail Page
 * Comprehensive order detail view with notes, status history, discounts, and payment gateway data
 */

import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { loadOrderNav } from '../lib/orderNav';
import { useAuth } from '../contexts/AuthContext';
import { ordersAPI, shippingAPI, paymentsAPI, shipmentsAPI, invoicesAPI } from '../services/api';
import { isOnFloor, ON_FLOOR_WORDS, remainingByLineKey } from '../lib/bulkShip';
import { formatDate } from '../utils/date';
import { fmtRupees, fmtCurrencyMinor } from '../lib/money';
import { providerLabel, shipmentCharge } from '../components/shipments/shipmentFacts';
import { FaCheckCircle, FaEnvelope, FaFileInvoice, FaCreditCard, FaTruck, FaArrowLeft, FaDownload, FaWhatsapp, FaSms, FaChevronDown, FaMoneyCheckAlt, FaTag, FaPaperPlane, FaLink } from 'react-icons/fa';
import { reviewsV2, reviewsError } from '../lib/v2/areas/reviews';
import { useStoreSiteUrl, sitePageLink } from '../lib/storefront';
import {
  StatusBadge,
  OrderItems,
  OrderStatusHistory,
  PaymentInformation,
  OrderNotes,
  ShipmentCreationModal,
  PaymentVerificationModal,
  UpdateEmailModal,
  OrderFulfillmentCard,
  OrderJourneyCard,
  OrderLinksCard,
  OrderItemsEditModal,
  OrderBillingCard,
  OrderAddressEditor,
  RecordCodPaymentModal,
  DeliveryStatusModal,
  MarkAsPaidModal,
  OrderProgressStepper,
  OrderTeamCard,
  CancelOrderModal,
  CancelItemsModal,
  OrderRefunds,
  OrderCommunicationLog,
  OrderErpInvoiceCard,
  ApplyOrderDiscountModal,
  OrderNavigator,
  OrderCustomerCard,
  OrderAddressPanel,
  RaiseRefundModal,
  // The WAREHOUSE card — pick/pack/parcel/label/where-to-find-it. NOT
  // `OrderFulfillmentCard` above (double "l"), which is the SHIPMENT picture.
  WarehouseFulfilmentCard,
} from '../components/order';
import type { RazorpayAuditResult, RefundOutcome } from '../components/order';
import { OrderProfitCard } from '../components/analytics/ProfitFunnel';
import { OrderFactsStrip } from '../components/order/OrderFactsStrip';
import PlatformPacking from '../components/order/PlatformPacking';
import OrderFlagPanel from '../components/order/OrderFlagPanel';
import { PickupModal } from '../components/shipments';
import CodSentPanel from '../components/order/CodSentPanel';
import type { ShipProviderId } from '../components/order/ShipmentCreationModal';
import { OrderReturnTermsCard } from '../components/returns/ReturnTerms';
import { OrderRtoReceipts } from '../components/returns/OrderRtoReceipts';
import { OrderReturnsCard, returnParcelsOf, useOrderReturns } from '../components/returns/OrderReturns';
import { AttachmentPanel } from '../components/erp/AttachmentPanel';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import InfoTip from '../components/common/InfoTip';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { COD_FEE_LABEL } from "@/lib/orderMoney";
import { confirmWaitsForPayment, isOnApprovedCredit } from "@/lib/orderPayment";
import { channelWords } from "../lib/marketFiles";

/**
 * Staff ids this order already names, to their names (ORDER-FLAG-1): the timeline shows a person
 * where an entry was written with a bare staff id (a shipment booked from the board).
 */
function staffNamesOf(order: any): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (staffId: unknown, name: unknown) => {
    if (typeof staffId === 'string' && staffId && typeof name === 'string' && name) out[staffId] = name;
  };
  add(order?.assignedTo ?? order?.assigned_to, order?.assignedToName ?? order?.assigned_to_name);
  add(order?.createdBy ?? order?.created_by, order?.createdByName ?? order?.created_by_name);
  add(order?.salesAgentId ?? order?.sales_agent_id, order?.salesAgentName ?? order?.sales_agent_name);
  return out;
}

/**
 * A cash-on-delivery order the buyer paid online afterwards through its pay link (ORDER-FLAG-1;
 * SM-13983, 1 Dec 2026). The server turns it prepaid and paid; it keeps the COD charge it was
 * placed with (only a COD order carries one: the same label test as lib/orderMoney), and newer
 * ones also say "Placed as cash on delivery" in their history.
 */
function paidOnlineAfterCod(order: any): boolean {
  if ((order?.paymentMethod ?? order?.payment_method) !== 'prepaid') return false;
  return historySays(order, 'Placed as cash on delivery') || carriesCodCharge(order);
}

/** The words the server's history entry starts with when it re-priced such an order to its online
 *  price (growcord-rs service/orders/pay_now.rs `apply`, COD-PAYLATER-1). */
const REPRICED_ONLINE_NOTE = 'Online price for paying online';

/** Some entry of the order's status history carries these words. */
function historySays(order: any, words: string): boolean {
  const history = order?.statusHistory ?? order?.status_history;
  return Array.isArray(history)
    && history.some((h: any) => typeof h?.notes === 'string' && h.notes.includes(words));
}

/** The order's GST snapshot still lists a COD charge (the label test of lib/orderMoney). */
function carriesCodCharge(order: any): boolean {
  const charges = order?.gst?.charges;
  return Array.isArray(charges)
    && charges.some((c: any) => /cod/i.test(String(c?.label ?? '')) && Number(c?.amount) > 0);
}

/**
 * Legal order-status moves, mirroring ALLOWED_TRANSITIONS in
 * `backend/src/routes/orders.ts`. The API is the authority (it 409s on an
 * illegal move); this is here so the dropdown only offers moves that will work.
 *
 * `on_hold` parks an order that needs attention — stock, address, a payment
 * query — without cancelling it, and is reachable from every pre-shipping state.
 * Terminal states (cancelled, completed) have no exits.
 */
const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  pending: ['confirmed', 'processing', 'on_hold', 'cancelled'],
  confirmed: ['processing', 'shipped', 'on_hold', 'cancelled'],
  processing: ['shipped', 'on_hold', 'cancelled'],
  on_hold: ['pending', 'confirmed', 'processing', 'cancelled'],
  shipped: ['out_for_delivery', 'delivered', 'returned', 'cancelled'],
  out_for_delivery: ['delivered', 'shipped', 'returned'],
  delivered: ['return_requested', 'completed'],
  // System-derived only (shipment rollup, migration 133) — not a manual
  // dropdown target, but needs its own exits once an order lands here.
  partially_delivered: ['return_requested', 'completed'],
  return_requested: ['returned', 'delivered'],
  returned: ['completed'],
  cancelled: [],
  completed: [],
};

const STATUS_LABEL: Record<string, string> = {
  on_hold: 'On hold',
  out_for_delivery: 'Out for delivery',
  return_requested: 'Return requested',
  partially_delivered: 'Partially delivered',
};

/** One fact in the side rail: a fixed-width label with its value beside it. */
const TrackRow: React.FC<{ k: string; v: React.ReactNode }> = ({ k, v }) => (
  <div className="flex items-baseline gap-2 text-sm">
    <span className="w-[86px] shrink-0 text-[11px] font-semibold text-slate-400">{k}</span>
    <span className="min-w-0 flex-1 text-slate-700">{v}</span>
  </div>
);

/** Order states past which dispatch-time documents (label/manifest) no longer apply. */
const ORDER_TERMINAL_STATUSES = ['delivered', 'cancelled', 'returned', 'return_requested'];

const OrderDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  
  if (!id) {
    navigate('/orders');
    return null;
  }
  const { canAccess, hasPerm } = useAuth();
  const siteUrl = useStoreSiteUrl();
  // RET-PICKUP-2 §3: the returns raised on this order (the Returns card and the return parcels), read by the route id.
  const orderReturns = useOrderReturns(id, canAccess('returns') && hasPerm('returns.read'));
  const returnParcels = returnParcelsOf(orderReturns.items);
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [sendingToShiprocket, setSendingToShiprocket] = useState(false);
  const [statusNotes, setStatusNotes] = useState('');
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [shippingProviders, setShippingProviders] = useState<any[]>([]);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>('');
  // The booking window opens on Growcord Ship when the store has it, as the Shipments board does (pages/Shipments.tsx
  // fetchProviders). Before 30 Nov 2026 it started on 'shiprocket' and never moved, so a parcel booked from an order
  // page went to the store's own Shiprocket even when Growcord Ship was cheaper (owner: "why we are not getting order").
  const [selectedShippingProvider, setSelectedShippingProvider] = useState<ShipProviderId>('manual');
  const [showShipmentModal, setShowShipmentModal] = useState(false);
  const [confirmingOrder, setConfirmingOrder] = useState(false);
  const [manualTrackingId, setManualTrackingId] = useState('');
  const [manualCarrierName, setManualCarrierName] = useState('');
  const [courierRefusal, setCourierRefusal] = useState<{ code: string; words: string } | null>(null);
  const [manualTrackingUrl, setManualTrackingUrl] = useState('');
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [showPaymentVerifyModal, setShowPaymentVerifyModal] = useState(false);
  const [showRecordCodPayment, setShowRecordCodPayment] = useState(false);
  const [razorpayPaymentId, setRazorpayPaymentId] = useState('');
  const [upiPaymentId, setUpiPaymentId] = useState('');
  const [paymentVerificationNotes, setPaymentVerificationNotes] = useState('');
  const [sendingEmail, setSendingEmail] = useState<string | null>(null);
  // Which invoice action is running: 'download' | 'email' | 'whatsapp' | 'sms' | null.
  const [invoiceBusy, setInvoiceBusy] = useState<string | null>(null);
  const [showEditItems, setShowEditItems] = useState(false);
  const [removingCharge, setRemovingCharge] = useState<'shipping' | 'cod' | null>(null);
  const [payLink, setPayLink] = useState<string | null>(null);
  const [showUpdateEmailModal, setShowUpdateEmailModal] = useState(false);
  const [updateEmailSubject, setUpdateEmailSubject] = useState('');
  const [updateEmailContent, setUpdateEmailContent] = useState('');
  // 'delivered' | 'rto' picks which action opened the modal; null = closed.
  const [deliveryModalMode, setDeliveryModalMode] = useState<'delivered' | 'rto' | null>(null);
  // Manual "Mark as Paid" — for a payment that settled outside any gateway
  // this system can verify (bank transfer, cash, cheque), distinct from the
  // gateway-specific "Verify Payment" flow above.
  const [showMarkAsPaidModal, setShowMarkAsPaidModal] = useState(false);
  const [showRaiseRefund, setShowRaiseRefund] = useState(false);
  // A retention lever on an order that has not been paid or shipped yet —
  // same editability gate the server enforces, so the button is never offered
  // for an order the route would refuse.
  const [showApplyDiscount, setShowApplyDiscount] = useState(false);
  // Cancelling a PAID order decides where the customer's money goes — the
  // dialog asks, rather than the bare confirm() the other transitions use.
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showCancelItems, setShowCancelItems] = useState(false);
  // Read-only re-check of an already-recorded Razorpay payment against
  // Razorpay itself (status + amount) — independent of order/payment status,
  // unlike "Verify Payment" above which only works while still pending.
  const [auditingRazorpay, setAuditingRazorpay] = useState(false);
  const [razorpayAuditResult, setRazorpayAuditResult] = useState<RazorpayAuditResult | null>(null);

  // Shipment actions state
  const [showPickupModal, setShowPickupModal] = useState(false);
  const [pickupDate, setPickupDate] = useState('');
  const [pickupTimeSlot, setPickupTimeSlot] = useState('');
  const [pickupNotes, setPickupNotes] = useState('');
  const [schedulingPickup, setSchedulingPickup] = useState(false);
  const [assigningAwb, setAssigningAwb] = useState(false);
  const [attachingAwb, setAttachingAwb] = useState(false);

  let toast: any;
  try {
    const hook = useToast();
    toast = hook.toast;
  } catch (e) {
    toast = ({ title, description }: any) => window.alert(`${title ? title + ': ' : ''}${description}`);
  }

  useEffect(() => {
    fetchOrder();
  }, [id]);

  // Warehouses and couriers serve only the Create Shipment dialog. They are asked for once the
  // Ship button is on screen (shipping access, and an order that can still ship), not for every
  // order opened (owner, 21 Nov 2026: only what is on screen asks the backend). Same test as the button.
  const platformManaged = !!(order?.platformManaged || order?.platform_managed);
  const shipButtonShown = !platformManaged && !!order && canAccess('shipping') && hasPerm('shipments.manage')
    && ['confirmed', 'processing', 'shipped'].includes(order.orderStatus);
  const shipListsAsked = useRef(false);
  useEffect(() => {
    if (!shipButtonShown || shipListsAsked.current) return;
    shipListsAsked.current = true;
    fetchWarehouses();
    fetchShippingProviders();
  }, [shipButtonShown]);

  // The order's parcels as Ship reads them (shipping charge, COD to collect, courier), asked only when the
  // order has parcels on screen and the person may read shipments.
  const [parcelViews, setParcelViews] = useState<any[]>([]);
  const orderKey = order ? String(order._id || order.id || '') : '';
  const parcelCount = order?.shipments?.length ?? 0;
  const parcelsReadable = canAccess('shipping') && hasPerm('shipments.read');
  const loadParcels = () => {
    if (!orderKey || !parcelCount || !parcelsReadable) { setParcelViews([]); return; }
    shipmentsAPI.byOrder(orderKey)
      .then((r: any) => setParcelViews(Array.isArray(r) ? r : Array.isArray(r?.data) ? r.data : []))
      .catch(() => setParcelViews([]));
  };
  useEffect(() => { loadParcels(); }, [orderKey, parcelCount, parcelsReadable]);

  // The route has no key, so this page stays mounted from one order to the next: a re-read begun for the
  // order left behind (after a save on it) must not put that order back under the new address.
  const idNow = useRef(id);
  idNow.current = id;

  const fetchOrder = async () => {
    try {
      const response = await ordersAPI.getById(id);
      if (idNow.current !== id) return;
      const orderData = response?.data || response;
      setOrder(orderData);
      // Shareable review-and-pay link — useful while unpaid, or for COD orders
      // that want to pay online before dispatch.
      if (orderData && (orderData.paymentStatus !== 'completed')) {
        ordersAPI.getPayLink(orderData.orderId || id)
          .then((r: any) => { if (idNow.current === id) setPayLink(r?.url ?? r?.data?.url ?? null); })
          .catch(() => { if (idNow.current === id) setPayLink(null); });
      } else {
        setPayLink(null);
      }
    } catch (error) {
      if (idNow.current !== id) return;
      console.error('Failed to load order:', error);
      toast({ variant: "destructive", title: "Error", description: 'Failed to load order' });
      navigate('/orders');
    } finally {
      if (idNow.current === id) setLoading(false);
    }
  };

  /**
   * Finish a booking that stalled after the carrier order was created (empty
   * Shiprocket wallet, courier outage). Re-running "Create Shipment" would book
   * a SECOND order at the carrier, so this reuses the stored shipment id.
   */
  const handleAssignAwb = async () => {
    const shipmentId = order?.shiprocketShipmentId ?? order?.shiprocket_shipment_id;
    if (!shipmentId) return;
    setAssigningAwb(true);
    try {
      const r = await shippingAPI.assignAwb(String(shipmentId));
      toast({ title: 'AWB assigned', description: `${r.awbCode ?? ''} ${r.courierName ? `via ${r.courierName}` : ''}`.trim() });
      await fetchOrder();
    } catch (e: any) {
      toast({
        variant: 'destructive',
        title: 'AWB not assigned',
        description: e?.response?.data?.message || e?.message || 'Assignment failed',
      });
    } finally {
      setAssigningAwb(false);
    }
  };

  /**
   * Link a shipment that was booked straight in the carrier's own dashboard
   * (Shiprocket panel) instead of through this app — those never get an AWB
   * here, so nothing about them was ever visible on the order or the board.
   */
  const handleAttachAwb = async () => {
    const awb = window.prompt('Paste the AWB / waybill number from the carrier:');
    if (!awb || !awb.trim()) return;
    const provider = order?.shippingProvider === 'delhivery' ? 'delhivery' : 'shiprocket';
    setAttachingAwb(true);
    try {
      await shipmentsAPI.attachAwb(String(order._id || order.id), awb.trim(), provider);
      toast({ title: 'Shipment attached', description: `AWB ${awb.trim()} linked to this order.` });
      await fetchOrder();
    } catch (e: any) {
      toast({
        variant: 'destructive',
        title: 'Could not attach AWB',
        description: e?.response?.data?.message || e?.message || 'Attach failed',
      });
    } finally {
      setAttachingAwb(false);
    }
  };

  /**
   * Cancelling is not just a status change — it decides what happens to money
   * the customer has already paid. It gets a real dialog (CancelOrderModal)
   * that reads the order's paid position and asks which refund rail to use,
   * instead of the bare confirm() every other transition uses.
   */
  const handleStatusUpdate = async (newStatus: string) => {
    if (newStatus === 'cancelled') { setShowCancelModal(true); return; }
    const label = STATUS_LABEL[newStatus] ?? newStatus;
    if (!confirm(`Update order status to ${label}?`)) return;

    setUpdating(true);
    try {
      await ordersAPI.updateStatus(id!, newStatus, statusNotes || undefined);
      setStatusNotes('');
      fetchOrder();
      toast({ title: "Success", description: `Order status updated to ${label}.` });
    } catch (error: any) {
      const errorMessage = error.response?.data?.message || error.message || 'Failed to update order status';
      toast({ variant: "destructive", title: "Update Failed", description: errorMessage });
    } finally {
      setUpdating(false);
    }
  };

  const handleAddNote = async (text: string) => {
    setSavingNotes(true);
    try {
      await ordersAPI.addNote(id!, text);
      fetchOrder();
    } catch (error) {
      toast({ variant: "destructive", title: "Error", description: 'Failed to save note' });
    } finally {
      setSavingNotes(false);
    }
  };

  const fetchWarehouses = async () => {
    try {
      const response = await shippingAPI.getWarehouses();
      let warehousesData: any[] = [];
      if (Array.isArray(response)) warehousesData = response;
      else if (response?.success && Array.isArray(response?.data)) warehousesData = response.data;
      else if (Array.isArray(response?.data)) warehousesData = response.data;
      else if (Array.isArray(response?.data?.data)) warehousesData = response.data.data;
      
      setWarehouses(Array.isArray(warehousesData) ? warehousesData : []);
      
      if (warehousesData.length > 0 && !selectedWarehouseId) {
        const firstWarehouse = warehousesData[0];
        if (firstWarehouse && firstWarehouse._id) {
          let warehouseIdStr = String(firstWarehouse._id);
          if (typeof firstWarehouse._id === 'object' && firstWarehouse._id !== null) {
            if ((firstWarehouse._id as any).buffer) {
               const buffer = (firstWarehouse._id as any).buffer;
               if (buffer && typeof buffer === 'object') {
                 warehouseIdStr = Array.from(new Uint8Array(Object.values(buffer) as number[]))
                   .map(b => b.toString(16).padStart(2, '0')).join('');
               }
            } else if ((firstWarehouse._id as any).toString) {
              warehouseIdStr = (firstWarehouse._id as any).toString();
            }
          }
          if (!/^[0-9a-fA-F]{24}$/.test(warehouseIdStr)) warehouseIdStr = String(firstWarehouse._id);
          setSelectedWarehouseId(warehouseIdStr);
        }
      }
    } catch (error) {
      setWarehouses([]);
    }
  };

  const fetchShippingProviders = async () => {
    try {
      const response = await shippingAPI.getProviders();
      let providersData: any[] = [];
      if (Array.isArray(response)) providersData = response;
      else if (response?.success && Array.isArray(response?.data)) providersData = response.data;
      else if (Array.isArray(response?.data)) providersData = response.data;
      else if (Array.isArray(response?.data?.data)) providersData = response.data.data;
      
      if (providersData.length > 0) {
        setShippingProviders(providersData);
        // Growcord Ship first (the one aggregator), else the first own account, else a manual entry: the board's rule.
        const enabled = providersData.filter((p: any) => p && p.id && p.enabled !== false);
        const first = enabled.find((p: any) => p.id === 'growcord_ship')
          ?? enabled.find((p: any) => p.id === 'shiprocket' || p.id === 'delhivery');
        setSelectedShippingProvider((first?.id as ShipProviderId) ?? 'manual');
      } else {
        setShippingProviders([]);
        setSelectedShippingProvider('manual');
      }
    } catch (error) {
      setShippingProviders([]);
      setSelectedShippingProvider('manual');
    }
  };

  const handleVerifyPayment = async () => {
    setVerifyingPayment(true);
    try {
      if (order.paymentGateway === 'razorpay') {
        if (!razorpayPaymentId) {
          toast({ variant: "destructive", title: "Missing ID", description: 'Please enter Razorpay Payment ID' });
          setVerifyingPayment(false); return;
        }
        await paymentsAPI.verifyRazorpay(id!, razorpayPaymentId);
        toast({ title: "Verified", description: 'Razorpay payment verified successfully!' });
      } else if (order.paymentGateway === 'upi') {
        if (!upiPaymentId) {
          toast({ variant: "destructive", title: "Missing ID", description: 'Please enter UPI Payment ID' });
          setVerifyingPayment(false); return;
        }
        await paymentsAPI.verifyUPI(id!, upiPaymentId, paymentVerificationNotes || undefined);
        toast({ title: "Verified", description: 'UPI payment verified successfully!' });
      } else if (order.paymentGateway === 'manual') {
        await paymentsAPI.verifyManual(id!, paymentVerificationNotes || undefined);
        toast({ title: "Verified", description: 'Manual payment verified successfully!' });
      }
      setShowPaymentVerifyModal(false);
      setRazorpayPaymentId('');
      setUpiPaymentId('');
      setPaymentVerificationNotes('');
      fetchOrder();
    } catch (error: any) {
      toast({ variant: "destructive", title: "Verification Failed", description: error.response?.data?.message || 'Failed to verify payment.' });
    } finally {
      setVerifyingPayment(false);
    }
  };

  const handleAuditRazorpayPayment = async () => {
    setAuditingRazorpay(true);
    try {
      const res: any = await paymentsAPI.auditRazorpay(id!);
      const result: RazorpayAuditResult = res?.data ?? res;
      setRazorpayAuditResult(result);
      toast(
        result.verified
          ? { title: 'Confirmed', description: 'Razorpay confirms this payment: captured, amount matches.' }
          : { variant: 'destructive', title: 'Mismatch found', description: 'This payment does not match what Razorpay has on record. See the details below.' }
      );
    } catch (error: any) {
      toast({ variant: "destructive", title: "Check Failed", description: error.response?.data?.message || 'Failed to verify against Razorpay.' });
    } finally {
      setAuditingRazorpay(false);
    }
  };

  const handleConfirmOrder = async () => {
    if (!confirm(platformManaged
      ? 'Is this order still open on the marketplace? Confirm to check stock, then get the label from the marketplace.'
      : 'Confirm this order? After confirmation, you can create a shipment.')) return;
    
    setConfirmingOrder(true);
    try {
      // POST /:id/confirm never existed on the backend — this always 404'd.
      // "Confirmed" is just a normal status transition, already handled by /status.
      await ordersAPI.updateStatus(id!, 'confirmed');
      toast({ title: "Confirmed", description: 'Order confirmed successfully!' });
      fetchOrder();
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.response?.data?.message || 'Failed to confirm order.' });
    } finally {
      setConfirmingOrder(false);
    }
  };

  const handleMarkCompleted = async () => {
    if (!confirm('Mark this order as completed? This action cannot be undone.')) return;
    
    setUpdating(true);
    try {
      // Same story as confirm — POST /:id/complete never existed.
      await ordersAPI.updateStatus(id!, 'completed');
      toast({ title: "Completed", description: 'Order marked as completed successfully!' });
      fetchOrder();
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.response?.data?.message || 'Failed to finish order.' });
    } finally {
      setUpdating(false);
    }
  };

  const handleRemoveCharge = async (charge: 'shipping' | 'cod') => {
    const label = charge === 'shipping' ? 'shipping' : COD_FEE_LABEL;
    if (!confirm(`Remove the ${label} charge from this order? This reduces the order total and cannot be undone from here.`)) return;

    setRemovingCharge(charge);
    try {
      const res = await ordersAPI.waiveCharge(id!, charge);
      toast({ title: 'Removed', description: res?.message || `${label} charge removed.` });
      fetchOrder();
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.response?.data?.message || `Failed to remove the ${label} charge.` });
    } finally {
      setRemovingCharge(null);
    }
  };

  /**
   * GT-1066: copy the order's personal review link (the one its delivered message carries) for staff to
   * share by hand. Reviews makes the order's one request now when it has none, with the store's own rules,
   * so the automatic review message stays scheduled as it would be. On a refusal (409) the server's
   * sentence says why.
   */
  const [copyingReviewLink, setCopyingReviewLink] = useState(false);
  const handleCopyReviewLink = async () => {
    setCopyingReviewLink(true);
    try {
      const url = sitePageLink(siteUrl, await reviewsV2.orderReviewLink(orderKey));
      if (!url) {
        toast({ variant: 'destructive', title: 'No review link', description: 'This store has no website address set, so the review link cannot be made.' });
        return;
      }
      try {
        await navigator.clipboard.writeText(url);
        toast({ title: 'Review link copied' });
      } catch {
        // The browser refused the clipboard: show the link so staff can copy it themselves.
        toast({ title: 'Copy this review link', description: url });
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'No review link', description: reviewsError(e, 'Could not get the review link.') });
    } finally {
      setCopyingReviewLink(false);
    }
  };

  /** On-demand order message on a chosen channel. */
  const [sendingNotify, setSendingNotify] = useState<string | null>(null);
  /** Bumped after a manual send so the Communication Log refetches. */
  const [commLogKey, setCommLogKey] = useState(0);
  const handleNotify = async (event: string, channel: 'whatsapp' | 'sms' | 'email', label: string) => {
    setSendingNotify(`${event}:${channel}`);
    try {
      const res: any = await ordersAPI.notify(id!, event, channel);
      toast({ title: `${label} sent`, description: res?.message || `Delivered on ${channel}.` });
    } catch (e: any) {
      toast({
        variant: 'destructive',
        title: `${label} not sent`,
        description: e?.response?.data?.message || `Could not send on ${channel}.`,
      });
    } finally {
      setSendingNotify(null);
    }
  };

  /**
   * Send on WhatsApp, SMS and email together.
   *
   * The per-channel items below use the priority chain, which stops at the
   * first channel that works — right for a status nudge, wrong for a payment
   * link the store wants in front of the customer everywhere. The response
   * carries one result PER CHANNEL, so a partial send says which one failed
   * and what the provider said, instead of a flat "sent".
   */
  const handleNotifyAll = async (event: string, label: string) => {
    const channels: Array<'whatsapp' | 'sms' | 'email'> = [];
    if (order.shippingAddress?.mobileNumber) channels.push('whatsapp', 'sms');
    if (order.shippingAddress?.email) channels.push('email');
    if (!channels.length) {
      toast({ variant: 'destructive', title: `${label} not sent`, description: 'This order has no phone number or email address.' });
      return;
    }
    setSendingNotify(`${event}:all`);
    try {
      const res: any = await ordersAPI.notifyAll(id!, event, channels);
      const failed = (res?.data?.failed ?? []) as Array<{ channel: string; error: string }>;
      toast({
        variant: failed.length ? 'default' : undefined,
        title: failed.length ? `${label} partly sent` : `${label} sent`,
        description: res?.message || `Sent on ${channels.join(', ')}.`,
      });
      // A send that went out belongs in the log the operator is looking at.
      setCommLogKey((k) => k + 1);
    } catch (e: any) {
      toast({
        variant: 'destructive',
        title: `${label} not sent`,
        description: e?.response?.data?.message || 'No channel could deliver this message.',
      });
    } finally {
      setSendingNotify(null);
    }
  };

  const handleSendEmail = async (type: 'confirmation' | 'update' | 'invoice', subject?: string, content?: string) => {
    if (!order.shippingAddress?.email) {
      toast({ variant: "destructive", title: "No Email", description: 'Customer email address is not available' });
      return;
    }

    if (type === 'update' && (!subject || !content)) {
      setShowUpdateEmailModal(true); return;
    }

    setSendingEmail(type);
    try {
      if (type === 'update' && subject && content) {
        await ordersAPI.sendEmail(id!, type, { subject, content });
      } else {
        await ordersAPI.sendEmail(id!, type);
      }
      toast({ title: "Email Sent", description: `Sent successfully to ${order.shippingAddress.email}` });
      setShowUpdateEmailModal(false);
      setUpdateEmailSubject('');
      setUpdateEmailContent('');
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.response?.data?.message || `Failed to send ${type} email` });
    } finally {
      setSendingEmail(null);
    }
  };

  /** Has a tax invoice genuinely been issued? The number IS the issue. */
  const uploadedInvoice = !!(order?.manualInvoiceUrl ?? order?.manual_invoice_url);
  const invoiceIssued = uploadedInvoice || !!(order?.invoiceNumber ?? order?.invoice_number);

  /**
   * ISSUE the tax invoice. Separate from downloading on purpose: this consumes a
   * number from the gapless statutory series and freezes the document, so it is
   * an ACT a person takes, not a side effect of looking.
   */
  const handleIssueInvoice = async () => {
    setInvoiceBusy('issue');
    try {
      const res: any = await ordersAPI.issueInvoice(order._id || order.id);
      toast({
        title: res?.already_issued ? 'Already issued' : 'Tax invoice issued',
        description: res?.already_issued
          ? `This order already carries ${res?.invoice_number}.`
          : `${res?.invoice_number} is issued. The document is now fixed; corrections go on a credit note.`,
      });
      fetchOrder();
    } catch (e: any) {
      toast({
        variant: 'destructive', title: 'Could not issue the invoice',
        description: e?.response?.data?.message
          || (e?.response?.data?.missing?.length
            ? `Complete your invoice details first: ${e.response.data.missing.join(', ')}`
            : 'Please try again'),
      });
    } finally {
      setInvoiceBusy(null);
    }
  };

  const handleDownloadInvoice = async () => {
    setInvoiceBusy('download');
    try {
      const blob = await invoicesAPI.downloadPdf(order.orderId || id!);
      const url = window.URL.createObjectURL(blob instanceof Blob ? blob : new Blob([blob], { type: 'application/pdf' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `invoice-${order.orderId || id}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (error: any) {
      // Blob error bodies hide the JSON message — surface something useful anyway.
      toast({ variant: "destructive", title: "Download failed", description: error.response?.status === 422 ? 'Complete the invoice settings (seller details) first' : (error.message || 'Could not generate the invoice PDF') });
    } finally {
      setInvoiceBusy(null);
    }
  };

  const handleSendInvoice = async (channel: 'email' | 'whatsapp' | 'sms') => {
    setInvoiceBusy(channel);
    // Sending never issues: an unissued order goes out as its proforma.
    const doc = invoiceIssued ? 'Invoice' : 'Proforma';
    try {
      const r = await invoicesAPI.send(order.orderId || id!, { channels: [channel], expected_issued: invoiceIssued });
      const result = r?.results?.[channel] ?? r?.data?.results?.[channel];
      if (result?.status === 'deferred') {
        toast({ title: `${doc} deferred`, description: 'Check the delivery log before trying again.' });
      } else if (!result?.ok || (result.status && result.status !== 'sent')) {
        toast({ variant: "destructive", title: `${doc} ${channel} failed`, description: result?.reason || 'Sending was not confirmed' });
      } else {
        toast({ title: `${doc} sent`, description: `${doc} sent via ${channel}` });
      }
    } catch (error: any) {
      const missing = error.response?.data?.missing;
      toast({
        variant: "destructive",
        title: `${doc} ${channel} failed`,
        description: Array.isArray(missing) && missing.length
          ? `Complete invoice settings first. Missing: ${missing.join(', ')}`
          : (error.response?.data?.details?.results?.[channel]?.reason || error.response?.data?.message || 'Send failed'),
      });
    } finally {
      setInvoiceBusy(null);
    }
  };

  const handleSendUpdateEmail = async () => {
    if (!updateEmailSubject.trim() || !updateEmailContent.trim()) {
      toast({ variant: "destructive", title: "Incomplete", description: 'Please enter both subject and content' });
      return;
    }
    await handleSendEmail('update', updateEmailSubject, updateEmailContent);
  };

  const handleCreateShipment = async (modalData?: any) => {
    if (!selectedWarehouseId) {
      toast({ variant: "destructive", title: "Error", description: 'Please select a warehouse' }); return;
    }

    // Native confirm() popups that return SILENTLY on cancel — no toast, no
    // network request, nothing visible — are exactly why "click Create
    // Shipment, nothing happens" was reported: the modal's own "Create
    // Shipment" button IS already an explicit confirmation, so stacking a
    // redundant native confirm() after it just adds a step that's easy to
    // miss/dismiss with zero feedback either way. The two warnings below
    // convey real information the user should consciously acknowledge, so
    // they stay — but cancelling them now always shows a toast, so the flow
    // never just goes quiet.
    // Growcord Ship sets the warehouse up on each of its couriers by itself, so it is never "not enabled"
    // for a warehouse (owner 26 Nov 2026: the warning named DELHIVERY for a Growcord Ship booking).
    if (selectedShippingProvider !== 'manual' && (selectedShippingProvider as string) !== 'growcord_ship') {
      const selectedWarehouse = warehouses.find(w => w._id === selectedWarehouseId);
      if (selectedWarehouse) {
        let hasProviderEnabled = false;
        if (selectedShippingProvider === 'shiprocket') hasProviderEnabled = selectedWarehouse.shippingProviders?.shiprocket?.enabled || false;
        else if (selectedShippingProvider === 'delhivery') hasProviderEnabled = selectedWarehouse.shippingProviders?.delhivery?.enabled || false;

        if (!hasProviderEnabled) {
          const providerName = selectedShippingProvider === 'shiprocket' ? 'Shiprocket' : 'DELHIVERY';
          if (!confirm(`Warning: ${providerName} is not enabled for the selected warehouse "${selectedWarehouse.name}".\n\nProceed anyway?`)) {
            toast({ title: "Cancelled", description: `Shipment not created: ${providerName} isn't enabled for this warehouse.` });
            return;
          }
        }
      }
    }

    // Only a booked parcel is a reship: an attempt no courier took leaves the provider on the order with no
    // shipment, and booking again is the normal next step.
    if (order?.shippingProvider && order?.shipmentId) {
      if (!confirm(`Warning: This order was previously shipped via ${order.shippingProvider.toUpperCase()}. Are you sure you want to reship it and create a NEW shipment record?`)) {
        toast({ title: "Cancelled", description: 'Reship cancelled. No new shipment was created.' });
        return;
      }
    }

    if (selectedShippingProvider === 'manual') {
      if (!manualTrackingId || !manualCarrierName) {
        toast({ variant: "destructive", title: "Error", description: 'Enter the tracking ID (AWB) and the carrier name' }); return;
      }
      if (modalData?.manualShippingCharge === undefined || !Number.isFinite(Number(modalData.manualShippingCharge))) {
        toast({ variant: "destructive", title: "Error", description: 'Enter the shipping charge paid to the carrier (0 if it was free)' }); return;
      }
    }

    setSendingToShiprocket(true);
    try {
      let orderItemSkus: string[] = [];
      if (modalData?.selectedItemIndices && modalData.selectedItemIndices.length > 0) {
        orderItemSkus = modalData.selectedItemIndices.map((idx: number) => order.items[idx]?.sku).filter(Boolean);
      } else if (order?.items && order.items.length > 0) {
        orderItemSkus = order.items.map((item: any) => item.sku).filter(Boolean);
      }

      // Map warehouseId to name or code for readable backend processing
      // Send the warehouse's real id. This used to send `code` ("human-readable
      // ids"), which the backend looks up with `WHERE id = $1` — a uuid column —
      // so it failed with `invalid input syntax for type uuid: "HWH001"`.
      const selectedW = warehouses.find(w => w._id === selectedWarehouseId);
      const warehouseIdToSend = selectedW?._id || selectedWarehouseId;

      const shipmentData: any = {
        orderIds: [order.orderId || id!], // order_id is resolvable by the backend
        warehouseId: warehouseIdToSend,
        shippingProvider: selectedShippingProvider,
        weight: modalData?.weight || 0.5,
        length: modalData?.length || 10,
        breadth: modalData?.breadth || 10,
        height: modalData?.height || 5,
        // `item_skus` is the booking's field (the old `orderItemIndices` name was dropped by the v2 body shaper).
        itemSkus: orderItemSkus.length > 0 ? orderItemSkus : undefined,
        // PART-QUANTITY selections win over the plain SKU list when present.
        itemSelections: modalData?.itemSelections?.length ? modalData.itemSelections : undefined,
        // The box picked, kept on the shipment (the booking's `package_box_id`), as the shipments board sends it.
        packageBoxId: modalData?.packageBoxId || undefined,
      };

      if (selectedShippingProvider === 'manual') {
        shipmentData.manualTrackingId = manualTrackingId;
        shipmentData.manualCarrierName = manualCarrierName;
        shipmentData.manualTrackingUrl = manualTrackingUrl || undefined;
        shipmentData.manualShippingCharge = modalData?.manualShippingCharge;
        if (modalData?.manualCarrierCode) shipmentData.manualCarrierCode = modalData.manualCarrierCode;
      } else {
        if ((selectedShippingProvider === 'shiprocket' || (selectedShippingProvider as string) === 'growcord_ship') && modalData?.selectedCourierId) shipmentData.courierCompanyId = modalData.selectedCourierId;
        if ((selectedShippingProvider as string) === 'growcord_ship' && modalData?.existingAwb) shipmentData.existingAwb = modalData.existingAwb;
        // GS-FEAT-1 F3: the e-way bill number typed for this parcel (none = the order's own).
        if (modalData?.ewaybillNumber) shipmentData.ewaybillNumber = modalData.ewaybillNumber;
        // GS-FEAT-1 F1, GS-BOXES-1: two or more boxes travel as one parcel on a provider whose API books them (the
        // window sends them only then; the server refuses any other in words). The single weight and sides are then not used.
        if ((modalData?.boxes?.length ?? 0) > 1) shipmentData.boxes = modalData!.boxes;
        if (selectedShippingProvider === 'delhivery' && modalData?.selectedDelhiveryType) shipmentData.delhiveryServiceType = modalData.selectedDelhiveryType;
      }
      
      setCourierRefusal(null);
      const response = await shipmentsAPI.create(shipmentData);

      // The shared axios interceptor (services/api.ts normalizeResponse) already
      // unwraps a successful `{success, data}` envelope down to just the inner
      // `data` object BEFORE it reaches here — `success` is gone by design, and
      // a real failure (4xx/5xx, including the route's own 422 "no shipments
      // created") would have already thrown and landed in the catch block below.
      // Checking `response.success` here could never be true, so this threw its
      // own "Failed to create shipment" on EVERY successful booking — the
      // backend had already created a real shipment while the admin reported
      // failure. `Shipments.tsx`'s own create handler already guards against
      // this shape (`response?.data || response`); this one never did.
      const shipmentObj = response?.data || response;
      const awb = shipmentObj?.awbCode || shipmentObj?.waybill || shipmentObj?.shipment?.awb;
      toast({
        title: "Shipment Created",
        description: awb ? `AWB ${awb} assigned via ${shipmentObj?.courierName || shipmentObj?.provider || 'the carrier'}.` : 'Shipment created successfully.',
      });

      setShowShipmentModal(false);
      setSelectedWarehouseId('');
      setManualTrackingId('');
      setManualCarrierName('');
      setManualTrackingUrl('');
      fetchOrder();
    } catch (error: any) {
      const refused = error.response?.data;
      if (refused?.code === 'ship.courier_not_tracked' && modalData?.manualCarrierCode) {
        setCourierRefusal({ code: modalData.manualCarrierCode, words: refused.message });
      }
      toast({ variant: "destructive", title: "Shipment Failed", description: error.response?.data?.message || 'Failed to create shipment.' });
    } finally {
      setSendingToShiprocket(false);
    }
  };

  const handleSubmitPickup = async () => {
    if (!pickupDate) {
      toast({ variant: "destructive", title: "Missing Date", description: 'Please select a pickup date' });
      return;
    }
    setSchedulingPickup(true);
    try {
      const shipmentId = typeof order.shipmentId === 'object' ? order.shipmentId._id : order.shipmentId;
      await shipmentsAPI.schedulePickup(shipmentId, {
        scheduledDate: pickupDate,
        pickupTimeSlot: pickupTimeSlot || undefined,
        notes: pickupNotes || undefined,
      });
      toast({ title: "Scheduled", description: 'Pickup scheduled successfully! AWB generated.' });
      setShowPickupModal(false);
      setPickupDate('');
      setPickupTimeSlot('');
      setPickupNotes('');
      fetchOrder();
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.response?.data?.message || 'Failed to schedule pickup' });
    } finally {
      setSchedulingPickup(false);
    }
  };

  const handleDownloadLabel = async () => {
    const shipmentId = typeof order.shipmentId === 'object' ? order.shipmentId._id : order.shipmentId;
    if (!shipmentId) return;
    try {
      await shipmentsAPI.downloadLabel(shipmentId);
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.response?.data?.message || 'Failed to download label' });
    }
  };

  const handleDownloadManifest = async () => {
    const shipmentId = typeof order.shipmentId === 'object' ? order.shipmentId._id : order.shipmentId;
    if (!shipmentId) return;
    try {
      await shipmentsAPI.downloadManifest(shipmentId);
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.response?.data?.message || 'Failed to download manifest' });
    }
  };

  const handleWhatsAppClick = (phoneNumber: string) => {
    const cleanPhone = phoneNumber.replace(/\D/g, '');
    const whatsappUrl = `https://wa.me/${cleanPhone}`;
    window.open(whatsappUrl, '_blank');
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-24">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  if (!order) return null;

  // The API aliases snake_case to camelCase mechanically, so `shiprocket_awb`
  // arrives as `shiprocketAwb` — `shiprocketAWB` was never populated and the AWB
  // silently never rendered. Accept every spelling.
  const shiprocketAwb = order.shiprocketAwb ?? order.shiprocket_awb ?? order.shiprocketAWB ?? null;

  // Only the moves the API will actually accept. The flat list this replaced
  // offered every status from every state, so most picks came back 409 ("Cannot
  // move an order from X to Y") with no hint of what WAS allowed. Mirrors
  // ALLOWED_TRANSITIONS in backend/src/routes/orders.ts — keep the two in step.
  const statusOptions = [order.orderStatus, ...(ALLOWED_TRANSITIONS[order.orderStatus] ?? [])]
    .filter((s, i, a) => s && a.indexOf(s) === i)
    .filter(s => !platformManaged || s === order.orderStatus || (
      s !== 'shipped' && ((order.platformConfirmed || order.platform_confirmed) || ['confirmed', 'on_hold', 'cancelled'].includes(s))
    ));
  // Same gate as "Edit items" — charges can only be waived while the order is
  // still unpaid, unshipped, and in an editable status.
  /**
   * Registered business name the invoice is raised to — written onto the
   * order's billing address at checkout when the buyer asks for a GST invoice.
   * Read from the order's OWN snapshot, never from the customer's global
   * address book (that book spans every store on the platform).
   */
  const customerCompany: string | null =
    (order?.billingAddress ?? order?.billing_address)?.company
    ?? (order?.billingAddress ?? order?.billing_address)?.company_name
    ?? null;

  /**
   * ⚠️ THE SERVER DECIDES, and it now says so.
   *
   * `order.abilities` is resolved by `assertOrderMoneyEditable` /
   * `assertCancelItemsAllowed` — the exact functions `PUT /:id/items` and
   * `POST /:id/cancel-items` enforce. The hand-copied condition kept below is
   * the FALLBACK for a backend that predates that block, so an older API never
   * leaves the page with no buttons at all; when `abilities` is present it wins,
   * which means the client can never be stricter or laxer than the route.
   */
  const legacyEditable = order.paymentStatus !== 'completed'
    && ['pending', 'confirmed', 'on_hold', 'processing'].includes(order.orderStatus)
    && !(order.shipments?.length);
  const abilities = order.abilities ?? null;
  const canEditItems = abilities ? abilities.edit_items?.allowed === true : legacyEditable;
  const editItemsReason: string | null = abilities ? (abilities.edit_items?.reason ?? null) : null;
  const canCancelItems = abilities
    ? abilities.cancel_items?.allowed === true
    : !['cancelled', 'returned', 'completed'].includes(order.orderStatus);
  const cancelItemsReason: string | null = abilities ? (abilities.cancel_items?.reason ?? null) : null;
  /** Charge waivers ride the items gate — same money, same rule. */
  const isOrderEditable = canEditItems;
  // Any shipment not already in a final state (delivered/cancelled/returned/
  // RTO-settled) — the "Mark Delivered"/"Mark RTO" buttons only make sense
  // when there's something left to act on.
  const TERMINAL_SHIPMENT = new Set(['delivered', 'cancelled', 'returned', 'rto_delivered', 'rto_failed']);
  const actionableShipments = (order.shipments || []).filter((s: any) => !TERMINAL_SHIPMENT.has(s.status));

  const poRef = String(order.notes ?? '').match(/PO Ref:\s*([^\n]+)/i)?.[1]?.trim();
  const viaBulkPortal = /Source:\s*Bulk Order Platform/i.test(String(order.notes ?? ''));

  // Why the order is parked: its own `hold_reason`, else the note typed on the hold
  // itself, because the Hold button writes only to the status history.
  const holdReason: string | null = order.orderStatus === 'on_hold'
    ? (order.holdReason ?? order.hold_reason)
      || [...(order.statusHistory ?? [])].reverse().find((h: any) => h.status === 'on_hold')?.notes
      || null
    : null;
  // No code rides with the reason, so the words decide. If the wording ever moves the
  // reason still shows; only the next-step line below it goes.
  const stockHold = /out of stock/i.test(holdReason ?? '');
  const paidInFull = order.paymentStatus === 'completed';
  const courierReturned = order.shipments?.some((s: any) => s.status === 'rto_delivered');
  const cancelledCodReturn = courierReturned && order.orderStatus === 'cancelled'
    && order.paymentMethod === 'cod' && order.paymentStatus === 'pending';

  return (
    /* Full-bleed: cancels Layout's own page padding (var(--content-pad-phone)/
       var(--content-pad)) so the command bar spans the whole width and the
       items table gets the room its columns need. The wrapper is exactly the
       parent's padding-box width, so nothing overflows horizontally. */
    /* The page's own ground shows through (owner 27 Nov 2026: "background color more dark in container",
       which replaces the earlier white canvas call): white cards with their borders sit on the darker
       admin ground (index.css [data-admin-main]). */
    <div className="-m-[var(--content-pad-phone)] min-h-full md:-m-[var(--content-pad)]">
      {/* ONE command row (owner call): identity, state, every write, and the
          Prev/Next walk, on a single dark band. The figures that used to sit on
          a second row (total, lines/units, payment, placed) are all in the items
          table's own totals and order-details footer, so repeating them here
          only cost a row. No backdrop-blur -- it softened the text of everything
          scrolling under it. */}
      {/* The app header is 56px of tabs PLUS a 30px breadcrumb row from md up —
          park below the whole thing, not behind its lower half. Light surface
          (owner call): white ground, a bottom border to separate it from the
          page instead of the dark band this used to be. */}
      <div className="sticky top-14 z-20 border-b border-slate-200 bg-white shadow-sm md:top-[86px]">
        {/* nowrap + its own scroller: the owner wants ONE line, so a narrow
            window scrolls the bar sideways rather than stacking it. */}
        <div className="flex flex-nowrap items-center gap-x-1.5 overflow-x-auto px-4 py-1.5 md:px-6">
          <Button variant="ghost" size="sm" className="h-7 shrink-0 px-2 font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            onClick={() => {
              // Back to the list as it was left: its last question, kept in this tab (lib/orderNav). The search text
              // goes in the history state, never in the address.
              const left = loadOrderNav();
              const { search, ...words } = left?.params ?? {};
              const query = new URLSearchParams(Object.entries(words).map(([k, v]) => [k, String(v)]));
              const page = left?.limit ? Math.floor(left.offset / left.limit) + 1 : 1;
              if (page > 1) query.set('page', String(page));
              navigate({ pathname: '/orders', search: query.toString() }, { state: search ? { orderSearch: search } : null });
            }}>
            <FaArrowLeft className="mr-1.5 h-3.5 w-3.5" /> Orders
          </Button>
          <h1 className="shrink-0 text-base font-bold text-slate-900">#{order.orderId}</h1>
          {/* MKT-FILES-22DEC: a marketplace order keeps our number; the channel's own sits beside it. */}
          {(order.channelOrderNo ?? order.channel_order_no) && (
            <Badge variant="outline" className="shrink-0 border-slate-300 bg-white font-medium tabular-nums text-slate-700"
              title="The marketplace's own order number">
              {channelWords(order.salesChannel ?? order.sales_channel, order.channelLabel ?? order.channel_label).orderNo} {order.channelOrderNo ?? order.channel_order_no}
            </Badge>
          )}
          <span className="flex shrink-0 items-center gap-1">
            <span className="text-[11px] font-semibold text-slate-500">Status</span>
            <StatusBadge status={order.orderStatus} type="order" className="font-semibold uppercase" />
          </span>
          <span className="flex shrink-0 items-center gap-1">
            <span className="text-[11px] font-semibold text-slate-500">Payment</span>
            {cancelledCodReturn
              ? <Badge title="Payment record remains pending. The order was cancelled and the parcel returned.">COD · returned</Badge>
              : <StatusBadge status={order.paymentStatus} type="payment" className="font-semibold uppercase" />}
          </span>
          {(order.orderType ?? order.order_type) === 'b2b' ? (
            <Badge className="border-purple-200 bg-purple-100 font-semibold uppercase text-purple-800 hover:bg-purple-100">
              B2B{(order.b2bTier ?? order.b2b_tier) ? `, ${order.b2bTier ?? order.b2b_tier}` : ''}
            </Badge>
          ) : (
            <Badge variant="outline" className="border-slate-300 bg-slate-50 font-medium text-slate-600">Retail</Badge>
          )}
          {/* Placed via the storefront's Bulk Order Platform + the buyer's own
              PO reference — both live in the order notes (portal checkout
              hand-off convention), surfaced here so staff never dig for them. */}
          {viaBulkPortal && (
            <Badge variant="outline" className="border-amber-400 bg-amber-50 font-medium text-amber-800">
              Bulk Order Platform
            </Badge>
          )}
          {poRef && (
            <Badge variant="outline" className="border-blue-300 bg-blue-50 font-medium text-blue-700"
              title="Buyer's purchase-order reference">
              PO: {poRef}
            </Badge>
          )}
          {(order.isFlagged ?? order.is_flagged) && (
            <Badge variant="outline" className="border-red-300 bg-red-50 font-medium text-red-700"
              title={order.flagReason ?? order.flag_reason ?? undefined}>Flagged</Badge>
          )}
          {/* Market + presentment (mig 172) and the export tax treatment (the
              order's own GST snapshot, never re-derived from the address). */}
          {(() => {
            const mkt = String(order.marketCode ?? order.market_code ?? '').toLowerCase();
            const cur = String(order.currency ?? '').toUpperCase();
            const pm = order.presentmentTotalMinor ?? order.presentment_total_minor;
            const gw = String(order.paymentGateway ?? order.payment_gateway ?? '').toLowerCase();
            const isExport = String(order.gst?.taxType ?? '').toUpperCase() === 'EXPORT';
            return (
              <>
                {mkt && mkt !== 'in' && (
                  <Badge variant="outline" className="border-sky-300 bg-sky-50 font-medium uppercase text-sky-700"
                    title={`Placed on the ${mkt} market${cur && cur !== 'INR' && pm != null ? `, paid ${fmtCurrencyMinor(pm, cur)} (booked ${fmtRupees(order.total)})` : ''}`}>
                    {mkt}{cur && cur !== 'INR' && pm != null ? `, ${fmtCurrencyMinor(pm, cur)}` : ''}
                  </Badge>
                )}
                {isExport && (
                  <Badge variant="outline" className="border-emerald-300 bg-emerald-50 font-medium text-emerald-800"
                    title={`Zero-rated export${order.gst?.lutNumber ? ` under LUT ${order.gst.lutNumber}` : ''}${order.gst?.destinationCountry ? ` to ${order.gst.destinationCountry}` : ''}`}>
                    Export{order.gst?.supplyType === 'EXPWP' ? ', IGST paid' : ', LUT'}{order.gst?.destinationCountry ? `, ${order.gst.destinationCountry}` : ''}
                  </Badge>
                )}
                {gw && !['razorpay', 'upi', 'manual', 'wallet', 'cod'].includes(gw) && (
                  <Badge variant="outline" className="border-indigo-300 bg-indigo-50 font-medium capitalize text-indigo-700">{gw}</Badge>
                )}
              </>
            );
          })()}
          {/* Return window and money already returned — neither appears in the
              items table, so both stay on the bar. */}
          {(order.returnDeadline ?? order.return_deadline) && (
            <span className="shrink-0 whitespace-nowrap text-xs text-slate-500">
              Return window {new Date(order.returnDeadline ?? order.return_deadline) > new Date() ? 'closes' : 'closed'}{' '}
              <span className="font-medium tabular-nums text-slate-800">
                {formatDate(order.returnDeadline ?? order.return_deadline, 'dd MMM yyyy', '')}
              </span>
            </span>
          )}
          {Number(order.refundedAmount ?? order.refunded_amount ?? 0) > 0 && (
            <Badge variant="outline" className="border-orange-300 bg-orange-50 font-semibold tabular-nums text-orange-700">
              Refunded {fmtRupees(order.refundedAmount ?? order.refunded_amount)}
            </Badge>
          )}
          <div className="mx-0.5 h-5 w-px shrink-0 bg-slate-200" />

          <div className="flex shrink-0 items-center gap-1 rounded-md border border-slate-200 p-0.5">
            <Input
              type="text"
              placeholder="Status note..."
              value={statusNotes}
              onChange={(e) => setStatusNotes(e.target.value)}
              className="h-7 w-28 border-none bg-transparent text-xs text-slate-900 shadow-none placeholder:text-slate-400"
            />
            <Select value={order.orderStatus} onValueChange={handleStatusUpdate} disabled={updating || !hasPerm('orders.manage')}>
              <SelectTrigger className="h-7 w-[112px] border-none bg-transparent text-xs font-medium capitalize text-slate-900 shadow-none">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                {statusOptions.map(status => (
                  <SelectItem key={status} value={status} className="capitalize">
                    {STATUS_LABEL[status] ?? status}
                  </SelectItem>
                ))}
                {statusOptions.length === 1 && (
                  <div className="px-2 py-1.5 text-xs text-slate-500">
                    No further changes: this order is closed.
                  </div>
                )}
              </SelectContent>
            </Select>
          </div>

          <div className="isolate flex flex-nowrap items-center gap-1.5">
            {/* One menu for every customer message on every channel. WhatsApp/SMS
                go through notifyCustomer (store credentials + real errors);
                email keeps the existing templated sender. A COD order that can
                still be paid online carries its pay-link in the message. */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 hover:text-emerald-800"
                  disabled={sendingNotify !== null || sendingEmail !== null}>
                  <FaEnvelope className="mr-1.5 h-3.5 w-3.5" />
                  {sendingNotify || sendingEmail ? 'Sending…' : 'Send'}
                  <FaChevronDown className="ml-1 h-3 w-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                {([
                  { event: 'order_confirmation', label: 'Order confirmation' },
                  ...(order.paymentMethod === 'cod'
                    ? [{ event: 'cod_confirm', label: 'COD confirmation + pay link' }] : []),
                  ...(payLink ? [{ event: 'payment_link', label: 'Payment link' }] : []),
                  { event: 'order_status', label: 'Status update' },
                  ...(order.orderStatus === 'shipped' || order.shipments?.length
                    ? [{ event: 'order_shipped', label: 'Shipped + tracking' }] : []),
                  ...(order.orderStatus === 'delivered'
                    ? [{ event: 'order_delivered', label: 'Delivered' }] : []),
                ] as Array<{ event: string; label: string }>).map((m) => (
                  <DropdownMenuSub key={m.event}>
                    <DropdownMenuSubTrigger>{m.label}</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      {/* All three at once — what a payment link actually wants.
                          The single-channel items below stop at the first channel
                          that works. */}
                      <DropdownMenuItem
                        disabled={!order.shippingAddress?.mobileNumber && !order.shippingAddress?.email}
                        onClick={() => handleNotifyAll(m.event, m.label)}>
                        <FaPaperPlane className="mr-2 h-3.5 w-3.5 text-emerald-600" />
                        <span className="font-medium">WhatsApp + SMS + Email</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem disabled={!order.shippingAddress?.mobileNumber}
                        onClick={() => handleNotify(m.event, 'whatsapp', m.label)}>
                        <FaWhatsapp className="mr-2 h-3.5 w-3.5 text-green-600" /> WhatsApp
                      </DropdownMenuItem>
                      <DropdownMenuItem disabled={!order.shippingAddress?.mobileNumber}
                        onClick={() => handleNotify(m.event, 'sms', m.label)}>
                        <FaSms className="mr-1.5 h-3.5 w-3.5" /> SMS
                      </DropdownMenuItem>
                      <DropdownMenuItem disabled={!order.shippingAddress?.email}
                        onClick={() => (m.event === 'order_confirmation'
                          ? handleSendEmail('confirmation')
                          : handleNotify(m.event, 'email', m.label))}>
                        <FaEnvelope className="mr-1.5 h-3.5 w-3.5" /> Email
                      </DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                ))}
                <DropdownMenuItem disabled={!order.shippingAddress?.email}
                  onClick={() => setShowUpdateEmailModal(true)}>
                  <FaEnvelope className="mr-1.5 h-3.5 w-3.5" /> Custom email…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {/* GT-1066: the order's personal review link, to share with the customer by hand. */}
            {order.orderStatus === 'delivered' && canAccess('reviews') && hasPerm('content.manage') && (
              <Button type="button" variant="outline" size="sm" className="h-7 shrink-0"
                disabled={copyingReviewLink || !orderKey} onClick={handleCopyReviewLink}>
                <FaLink className="mr-1.5 h-3.5 w-3.5" />
                {copyingReviewLink ? 'Copying…' : 'Copy review link'}
              </Button>
            )}

            {/* Invoice: download the PDF or send it on a specific channel. */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100 hover:text-violet-800"
                  disabled={invoiceBusy !== null}>
                  <FaFileInvoice className="mr-1.5 h-3.5 w-3.5" />
                  {invoiceBusy ? `Invoice (${invoiceBusy})…` : 'Invoice'}
                  <FaChevronDown className="ml-1 h-3 w-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72">
                {/* ── ISSUE ─────────────────────────────────────────────────
                    The deliberate act that draws a number from the store's
                    gapless statutory series and FREEZES the document. Viewing
                    and downloading used to do this by themselves — including a
                    customer opening their own unpaid order's PDF — which is why
                    live homeomead carries 30 invoice numbers on orders that were
                    later cancelled. Now nothing on this page issues an invoice
                    except this. Sending an unissued order sends the proforma
                    and uses no number (owner, 23 Nov 2026, SM-13103). */}
                {uploadedInvoice ? (
                  <div className="px-2 py-1.5 text-xs text-muted-foreground">
                    Downloads and email use the uploaded invoice.
                    {!(order.invoiceNumber ?? order.invoice_number) && (
                      <div className="mt-0.5">Record its number in Billing to enable warehouse printing.</div>
                    )}
                  </div>
                ) : invoiceIssued ? (
                  <div className="px-2 py-1.5 text-xs text-muted-foreground">
                    Issued as <span className="font-mono font-medium text-foreground">{order.invoiceNumber ?? order.invoice_number}</span>
                    <div className="mt-0.5">This document is fixed. Corrections go on a credit note.</div>
                  </div>
                ) : (
                  <>
                    <DropdownMenuItem onClick={handleIssueInvoice} disabled={!hasPerm('orders.manage')}>
                      <FaFileInvoice className="mr-1.5 h-3.5 w-3.5" /> Issue tax invoice
                    </DropdownMenuItem>
                    <div className="px-2 pb-1.5 text-[11px] leading-snug text-muted-foreground">
                      Not issued yet. The PDF prints as a <strong>proforma</strong> and no
                      invoice number is used up until you issue it.
                    </div>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={handleDownloadInvoice}>
                  <FaDownload className="mr-1.5 h-3.5 w-3.5" />
                  {uploadedInvoice ? 'Download uploaded invoice' : invoiceIssued ? 'Download PDF' : 'Download proforma PDF'}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleSendInvoice('email')} disabled={!order.shippingAddress?.email && !order.billingAddress?.email}>
                  <FaEnvelope className="mr-1.5 h-3.5 w-3.5" /> {invoiceIssued ? 'Send via Email' : 'Send proforma via Email'}
                </DropdownMenuItem>
                {invoiceIssued && !!(order.invoiceNumber ?? order.invoice_number) && (
                  <>
                    <DropdownMenuItem onClick={() => handleSendInvoice('whatsapp')}>
                      <FaWhatsapp className="mr-1.5 h-3.5 w-3.5" /> Send via WhatsApp
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleSendInvoice('sms')}>
                      <FaSms className="mr-1.5 h-3.5 w-3.5" /> Send via SMS
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>

            {hasPerm('orders.manage') && order.orderStatus === 'pending' && order.paymentMethod === 'prepaid' && order.paymentStatus !== 'completed' && (
              <Button variant="secondary" size="sm" className="h-7 shrink-0 border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
                onClick={() => setShowPaymentVerifyModal(true)}>
                <FaCreditCard className="mr-1.5 h-3.5 w-3.5" /> Verify
              </Button>
            )}

            {/* Payment settled OUTSIDE any gateway this system can check
                against (bank transfer, cash, cheque) — no transaction id to
                verify, staff assertion IS the record. Prepaid only: COD's
                equivalent is "Record Payment" below (COD's own money-in-hand
                flow — offering both here would just be confusing). Not
                limited to order_status='pending' like "Verify Payment" above,
                since an order can end up confirmed/on_hold while still
                genuinely unpaid. */}
            {hasPerm('orders.manage') && order.paymentMethod === 'prepaid' && order.paymentStatus !== 'completed'
              && !['cancelled', 'returned'].includes(order.orderStatus) && (
              <Button variant="secondary" size="sm" className="h-7 shrink-0 border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                onClick={() => setShowMarkAsPaidModal(true)}>
                <FaMoneyCheckAlt className="mr-1.5 h-3.5 w-3.5" /> Mark paid
              </Button>
            )}

            {/* COD settled directly with the customer (UPI/bank transfer/cash) before
                delivery — full or partial. Available any time it isn't already fully
                paid or in a terminal state, not just while order_status is pending. */}
            {hasPerm('orders.manage') && order.paymentMethod === 'cod' && order.paymentStatus !== 'completed'
              && !['cancelled', 'returned'].includes(order.orderStatus) && (
              <Button variant="secondary" size="sm" className="h-7 shrink-0 border border-green-200 bg-green-50 text-green-700 hover:bg-green-100"
                onClick={() => setShowRecordCodPayment(true)}>
                <FaCreditCard className="mr-1.5 h-3.5 w-3.5" /> Record payment
              </Button>
            )}

            {hasPerm('orders.manage') && order.orderStatus === 'pending' && (
              <Button variant="default" size="sm" className="h-7 shrink-0 bg-emerald-600 text-white hover:bg-emerald-500"
                onClick={handleConfirmOrder} disabled={confirmingOrder || confirmWaitsForPayment(order)}
                title={isOnApprovedCredit(order) && order.paymentStatus !== 'completed' ? 'On the buyer\'s approved credit: confirm now, it is due by their terms' : undefined}>
                <FaCheckCircle className="mr-1.5 h-3.5 w-3.5" /> {confirmingOrder ? 'Confirming…' : 'Confirm'}
              </Button>
            )}

            {/* Hold / release — parks an order (stock query, address doubt) without cancelling. */}
            {hasPerm('orders.manage') && ['pending', 'confirmed', 'processing'].includes(order.orderStatus) && (
              <Button variant="secondary" size="sm" className="h-7 shrink-0 border border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100"
                onClick={() => handleStatusUpdate('on_hold')} disabled={updating}>
                Hold
              </Button>
            )}
            {hasPerm('orders.manage') && order.orderStatus === 'on_hold' && (
              <Button variant="secondary" size="sm" className="h-7 shrink-0 border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                onClick={() => handleStatusUpdate('confirmed')} disabled={updating}>
                Release Hold
              </Button>
            )}

            {shipButtonShown && (
              <Button variant="default" size="sm" className="h-7 shrink-0 bg-blue-600 text-white hover:bg-blue-500"
                // Already on the warehouse floor (B2B-SHIP-1, owner D-D): its packing bench books the waybill, so ask first.
                onClick={() => { if (!isOnFloor(order) || window.confirm(`This order is on the warehouse floor. ${ON_FLOOR_WORDS} Book it here anyway?`)) setShowShipmentModal(true); }}
                title={isOnFloor(order) ? `On the floor. ${ON_FLOOR_WORDS}` : undefined}
                disabled={sendingToShiprocket}>
                <FaTruck className="mr-1.5 h-3.5 w-3.5" /> {sendingToShiprocket ? 'Creating…' : order.shippingProvider ? 'Reship' : 'Ship'}
              </Button>
            )}

            {hasPerm('orders.manage') && isOrderEditable && (
              <Button variant="outline" size="sm" className="h-7 shrink-0 border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                onClick={() => setShowApplyDiscount(true)}>
                <FaTag className="mr-1.5 h-3.5 w-3.5" /> Add discount
              </Button>
            )}

            {/* Refund whenever money is owed back: a cancelled or returned order not yet refunded
                in full, a part-refunded payment, or an order paid for more than it now charges
                (lines cancelled after payment, SM-11717). The form reads what is owed. */}
            {hasPerm('orders.manage') && (() => {
              const refunded = Number(order.refundedAmount ?? order.refunded_amount ?? 0) || 0;
              const received = Number(order.amountReceived ?? order.amount_received ?? 0) || 0;
              const total = Number(order.total ?? 0) || 0;
              const took = Math.max(total, received);
              const status = order.orderStatus ?? order.order_status;
              const payment = order.paymentStatus ?? order.payment_status;
              return (['cancelled', 'returned'].includes(status) && refunded < took - 0.005)
                || payment === 'partially_refunded'
                || received - total - refunded > 0.005;
            })() && (
              <Button variant="outline" size="sm" className="h-7 shrink-0 border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100"
                onClick={() => setShowRaiseRefund(true)}>
                <FaMoneyCheckAlt className="mr-1.5 h-3.5 w-3.5" /> Refund
              </Button>
            )}

            {hasPerm('orders.manage') && order.orderStatus === 'delivered' && (
              <Button variant="default" size="sm" className="h-7 shrink-0 bg-indigo-500 text-white hover:bg-indigo-400"
                onClick={handleMarkCompleted} disabled={updating}>
                <FaCheckCircle className="mr-1.5 h-3.5 w-3.5" /> {updating ? 'Updating…' : 'Complete'}
              </Button>
            )}

            {/* Manual override — automatic Shiprocket/Delhivery sync and
                webhooks don't always catch every delivery/failed-delivery,
                and manual-carrier shipments never get one at all. Acts at
                the SHIPMENT grain so a multi-shipment order rolls up
                correctly instead of being wrongly marked fully delivered
                the instant one parcel arrives. */}
            {canAccess('shipping') && hasPerm('shipments.manage') && actionableShipments.length > 0 && (
              <>
                <Button variant="outline" size="sm" className="h-7 shrink-0 border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                  onClick={() => setDeliveryModalMode('delivered')}>
                  <FaCheckCircle className="mr-1.5 h-3.5 w-3.5" /> Delivered
                </Button>
                <Button variant="outline" size="sm" className="h-7 shrink-0 border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100"
                  onClick={() => setDeliveryModalMode('rto')}>
                  <FaTruck className="mr-1.5 h-3.5 w-3.5" /> RTO
                </Button>
              </>
            )}

            {/* Carrier + gateway actions — previously buried inside the sidebar's
                Order Information / Payment cards. */}
            {canAccess('shipping') && hasPerm('shipments.manage') && !shiprocketAwb
              && (order.shiprocketShipmentId ?? order.shiprocket_shipment_id) && (
              <Button variant="outline" size="sm" className="h-7 shrink-0 border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-slate-900" onClick={handleAssignAwb} disabled={assigningAwb}>
                {assigningAwb ? 'Assigning…' : 'Assign AWB'}
              </Button>
            )}
            {!platformManaged && canAccess('shipping') && hasPerm('shipments.manage')
              && !order.shipmentId && !(order.shiprocketShipmentId ?? order.shiprocket_shipment_id) && (
              <Button variant="outline" size="sm" className="h-7 shrink-0 border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-slate-900" onClick={handleAttachAwb} disabled={attachingAwb}>
                {attachingAwb ? 'Attaching…' : 'AWB'}
              </Button>
            )}
            {hasPerm('orders.manage') && order.razorpayPaymentId && (
              <Button variant="outline" size="sm" className="ml-1 h-7 shrink-0 border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 hover:text-indigo-800"
                onClick={handleAuditRazorpayPayment} disabled={auditingRazorpay}>
                <FaCreditCard className="mr-1.5 h-3.5 w-3.5" />
                {auditingRazorpay ? 'Checking…' : 'Verify'}
              </Button>
            )}
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-2 pl-2">
            {/* Walks the same sequence the Orders list last rendered — same
                filters, same search — and across its page boundaries. */}
            <OrderNavigator currentId={order._id || order.id} currentOrderNumber={order.orderId} />
          </div>
        </div>

      </div>

      <div className="space-y-4 p-4 md:p-6">
      {/* 80 / 20 for the whole page (owner call): the status timeline and the
          items table lead the wide column, the rail runs beside them from the
          very top. `4fr / 1fr` rather than a fixed rail width so the split stays
          80/20 at every size instead of drifting with the viewport. */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,4fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          {/* The facts the page did not show (channel, who created it, invoice issue, B2B due date, the
              customer's cancel request, phone verification), as one row of chips (ADMIN-BRAND-1). */}
          {/* Why the order is flagged, in full, and the way out (ORDER-FLAG-1). */}
          {platformManaged && <PlatformPacking key={order.id} order={order} refresh={fetchOrder}
            manage={canAccess('shipping') && hasPerm('shipments.manage')} />}
          <OrderFlagPanel order={order} orderKey={id!} onChanged={fetchOrder} notify={toast} />
          <OrderFactsStrip order={order} />
          <OrderProgressStepper
            orderStatus={order.orderStatus}
            paymentStatus={order.paymentStatus}
            paymentMethod={order.paymentMethod}
            statusHistory={order.statusHistory}
            createdAt={order.createdAt ?? order.created_at}
            deliveredAt={order.deliveredAt ?? order.delivered_at}
            holdReason={holdReason}
            holdNext={stockHold ? (
              <div className="mt-2 border-t border-warn/30 pt-2">
                <p>
                  <span className="font-bold">What to do next:</span> buy in the units, then release the hold so
                  the order can ship. If you cannot get them, cancel the order{paidInFull ? ' and refund the customer' : ''}.
                </p>
                {/* The command bar scrolls sideways on a phone, so its Release Hold can be
                    off screen. Same handlers: release asks first, cancel opens the refund dialog. */}
                {hasPerm('orders.manage') && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" className="h-8 bg-surface text-xs font-semibold"
                      onClick={() => handleStatusUpdate('confirmed')} disabled={updating}>
                      Release Hold
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 border-rose-200 bg-surface text-xs font-semibold text-rose-700 hover:bg-rose-50"
                      onClick={() => handleStatusUpdate('cancelled')} disabled={updating}>
                      {paidInFull ? 'Cancel and refund' : 'Cancel order'}
                    </Button>
                  </div>
                )}
              </div>
            ) : undefined}
          />

          {/* The whole money story of the order — line columns, a total for every
              one of them, and the order calculation itself as footer steps. */}
          <OrderItems
              items={order.items || []}
              b2bTier={order.b2bTier ?? order.b2b_tier}
              orderDiscount={Number(order.discount) || 0}
              subtotal={Number(order.subtotal) || 0}
              shipping={Number(order.shippingCost ?? order.shipping_cost ?? order.shipping ?? 0)}
              remoteFee={Number(order.remoteFee ?? order.remote_fee ?? 0) || 0}
              remoteFeeLabel={order.remoteFeeLabel ?? order.remote_fee_label}
              total={Number(order.total) || 0}
              gst={order.gst}
              amountReceived={order.amountReceived}
              codDue={order.codDue ?? order.cod_due ?? null}
              paymentStatus={order.paymentStatus ?? order.payment_status ?? null}
              refundedAmount={Number(order.refundedAmount ?? order.refunded_amount ?? 0) || 0}
              couponCode={order.couponCode ?? order.coupon_code}
              discountReason={order.discountReason ?? order.discount_reason}
              discountItems={order.discountItems ?? order.discount_items}
              orderNotes={order.notes}
              paymentMethod={order.paymentMethod}
              paymentGateway={order.paymentGateway}
              placedAt={order.createdAt ?? order.created_at}
              orderType={order.orderType ?? order.order_type}
              customerGstin={order.customerGstin ?? order.customer_gstin}
              salesperson={order.salesperson}
              importedFrom={order.importedFrom ?? order.imported_from}
              onRemoveShipping={isOrderEditable ? () => handleRemoveCharge('shipping') : undefined}
              onRemoveCod={isOrderEditable ? () => handleRemoveCharge('cod') : undefined}
              removingCharge={removingCharge}
              /* Per-line Shipped / To ship, from the order's own fulfilment
                 record — the part-shipment question, answerable in the table. */
              fulfilmentLines={order.fulfillment?.lines ?? null}
              /**
               * ── THE TWO ACTIONS, AND WHY ONE IS UNAVAILABLE ────────────────
               * `abilities` comes from the SERVER, resolved by the very gates the
               * write routes enforce. "Edit items" used to simply VANISH when the
               * gate failed, so staff saw a button disappear and could not learn
               * that a completed payment, an existing shipment or an issued
               * invoice was the reason. It is now always rendered and, when
               * refused, is disabled with the server's own sentence on hover.
               *
               * "Cancel items" is a SEPARATE action with a wider gate: a paid,
               * shipped, invoiced order can still have an unshipped line dropped,
               * which is exactly when a customer rings up asking for it.
               */
              headerAction={hasPerm('orders.manage') ? (
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" className="h-7 text-xs font-semibold"
                    disabled={!canEditItems}
                    title={editItemsReason ?? 'Change quantities, add or remove lines (repriced on save)'}
                    onClick={() => setShowEditItems(true)}>
                    Edit items
                  </Button>
                  <Button size="sm" variant="outline"
                    className="h-7 border-rose-200 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:text-slate-400"
                    disabled={!canCancelItems}
                    title={cancelItemsReason ?? 'Cancel some units of some lines (restocks and refunds exactly those)'}
                    onClick={() => setShowCancelItems(true)}>
                    Cancel items
                  </Button>
                </div>
              ) : undefined}
          />

          {/* WHY AN ACTION IS OFF, in the open rather than on hover only. Shown
              once, under the table, when the desk cannot edit — because "the
              button is greyed out and I do not know why" is the single most
              common thing staff ask about this page. */}
          {hasPerm('orders.manage') && !canEditItems && editItemsReason && (
            <p className="rounded-md border border-slate-200 px-3 py-2 text-xs text-slate-600">
              <span className="font-semibold text-slate-700">Items cannot be re-priced:</span>{' '}
              {editItemsReason}
              {canCancelItems && ' You can still cancel individual lines.'}
            </p>
          )}

          {/* WHAT IS IN WHICH PARCEL — directly under the lines it splits.
              This used to be a cramped `inline` strip in the ADDRESS footer,
              several screens below the table, so "which items shipped and which
              are still to go" could not be read beside the items at all. The
              table now carries Shipped / To ship per line; this carries the
              other half — the parcels themselves, what each one holds, its AWB
              and where it has got to. */}
          {canAccess('shipping') && hasPerm('returns.read') && (order._id || order.id) &&
            <OrderRtoReceipts key={order._id || order.id} orderId={order._id || order.id}
              returned={!!courierReturned} />}
          {(order.shipments?.length || order.fulfillment?.partially_shipped || returnParcels.length) ? (
            <OrderFulfillmentCard
              fulfillment={order.fulfillment}
              shipments={order.shipments}
              sla={order.sla}
              returnParcels={returnParcels}
              parcelViews={parcelViews}
              onParcelsChanged={loadParcels}
              shippingPaid={order.shippingCost != null || order.shipping_cost != null ? Number(order.shippingCost ?? order.shipping_cost) : null}
            />
          ) : null}

          {/* WHERE IT IS, PHYSICALLY (W0.8.3 / plan §9). Directly under the
              items table because it answers a question about those exact lines:
              has the floor picked them, what box are they in, what does it
              weigh, which bin and which batch. Reading it reserves nothing. */}
          <WarehouseFulfilmentCard orderId={order._id || order.id} />

          {/* WHAT EACH ITEM MAY STILL COME BACK FOR (DEC-086): the server enforces each
              item's return policy, so the desk sees the same windows and refusals the shopper
              does. Shown once the order is delivered; the windows count from that day. */}
          {/* THE RETURNS RAISED ON THIS ORDER (RET-PICKUP-2 §3): lines, reason, photos, collection, charges,
              settlement; the return number opens it on the returns desk. Nothing is drawn without a return. */}
          {canAccess('returns') && hasPerm('returns.read') && (
            <OrderReturnsCard
              items={orderReturns.items}
              meta={orderReturns.meta}
              loading={orderReturns.loading}
              error={orderReturns.error}
            />
          )}

          {canAccess('returns') && hasPerm('returns.read') && (
            <OrderReturnTermsCard
              orderRef={order._id || order.id || order.orderId}
              deliveredAt={order.deliveredAt ?? order.delivered_at}
            />
          )}

          {/* Ship-to and bill-to read together, with ships-from / invoiced-by /
              fulfilment as one footer strip — the three facts an invoice or a
              packing query needs, side by side. */}
          <OrderAddressPanel
            shippingAddress={order.shippingAddress || order.shipping_address}
            billingAddress={order.billingAddress || order.billing_address}
            warehouseId={order.warehouseId}
            gst={order.gst}
            customerGstin={order.customerGstin ?? order.customer_gstin}
            customerCompany={customerCompany}
            onWhatsAppClick={handleWhatsAppClick}
            /* The parcels themselves now live under the items table, where the
               lines they split are. This keeps only the one-line progress +
               dispatch-SLA summary, so the same fact is not rendered twice. */
            fulfillmentSlot={
              <OrderFulfillmentCard
                variant="inline"
                outboundOnly={!!courierReturned}
                fulfillment={order.fulfillment}
                sla={order.sla}
              />
            }
            shippingAction={
              <OrderAddressEditor
                orderId={order._id || order.id}
                orderStatus={order.orderStatus || order.order_status}
                kind="shipping"
                address={order.shippingAddress || order.shipping_address}
                onSaved={(next: any) => setOrder((o: any) => ({ ...o, shippingAddress: next, shipping_address: next }))}
              />
            }
            billingAction={
              <OrderAddressEditor
                orderId={order._id || order.id}
                orderStatus={order.orderStatus || order.order_status}
                kind="billing"
                address={order.billingAddress || order.billing_address || order.shippingAddress || order.shipping_address}
                onSaved={(next: any) => setOrder((o: any) => ({ ...o, billingAddress: next, billing_address: next }))}
              />
            }
          />

          {/* Who invoices it · how it is numbered · how it ships — the three
              document facts, read together in one row (owner spec). */}
          {/* The invoice paperwork and the money that settled it, read side by
              side. This row used to be Invoiced by | Billing | Shipping, three
              cards of wildly different heights whose two short ones left a
              ragged shelf of white; both of those are single-fact panels and now
              live in the rail, which had nothing below the fold. */}
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            <OrderBillingCard
              orderId={id!}
              invoiceNumber={order.invoiceNumber ?? order.invoice_number}
              invoiceDate={order.invoiceDate ?? order.invoice_date}
              invoiceNumberSource={order.invoiceNumberSource ?? order.invoice_number_source}
              creditNotes={order.creditNotes ?? order.credit_notes}
              manualInvoiceUrl={order.manualInvoiceUrl ?? order.manual_invoice_url}
              manualInvoiceFilename={order.manualInvoiceFilename ?? order.manual_invoice_filename}
              manualInvoiceUploadedBy={order.manualInvoiceUploadedBy ?? order.manual_invoice_uploaded_by}
              gstin={order.gst?.storeGstin}
              taxType={order.gst?.taxType}
              customerGstin={order.customerGstin ?? order.customer_gstin}
              customerCompany={customerCompany}
              canManage={hasPerm('orders.manage') && !(order.booksDocumentId || order.books_document_id)}
              onSaved={fetchOrder}
            />
            <Card className="shadow-sm">
              <CardContent className="p-0">
                <PaymentInformation
                  orderId={order._id || order.id}
                  paymentMethod={order.paymentMethod}
                  paymentStatus={order.paymentStatus}
                  orderStatus={order.orderStatus || order.order_status}
                  amountReceived={Number(order.amountReceived ?? order.amount_received) || 0}
                  paymentGateway={order.paymentGateway}
                  gatewayRef={order.gatewayRef ?? order.gateway_ref}
                  presentmentCurrency={order.currency}
                  presentmentTotalMinor={order.presentmentTotalMinor ?? order.presentment_total_minor}
                  razorpayOrderId={order.razorpayOrderId}
                  razorpayPaymentId={order.razorpayPaymentId}
                  razorpaySignature={order.razorpaySignature}
                  upiPaymentId={order.upiPaymentId}
                  upiPaymentLink={order.upiPaymentLink}
                  upiVerificationStatus={order.upiVerifyStatus ?? order.upi_verify_status ?? order.upiVerificationStatus}
                  upiPaymentScreenshot={order.upiScreenshot ?? order.upi_screenshot ?? order.upiPaymentScreenshot}
                  upiVerificationNotes={order.upiVerifyNotes ?? order.upi_verify_notes ?? order.upiVerificationNotes}
                  manualPaymentMethod={order.manualPaymentMethod ?? order.manual_payment_method}
                  manualPaymentReference={order.manualPaymentReference ?? order.manual_payment_reference}
                  manualPaymentNotes={order.manualPaymentNotes ?? order.manual_payment_notes}
                  manualPaymentMarkedBy={order.manualPaymentMarkedBy ?? order.manual_payment_marked_by}
                  manualPaymentMarkedAt={order.manualPaymentMarkedAt ?? order.manual_payment_marked_at}
                  paidOnlineAfterCod={paidOnlineAfterCod(order)}
                  repricedOnline={historySays(order, REPRICED_ONLINE_NOTE)}
                  codChargeKept={carriesCodCharge(order)}
                  legacyNotes={order.notes}
                  onAuditRazorpay={hasPerm('orders.manage') ? handleAuditRazorpayPayment : undefined}
                  auditingRazorpay={auditingRazorpay}
                  razorpayAuditResult={razorpayAuditResult}
                />
              </CardContent>
            </Card>
          </div>

          {/* What this order earned after shipping, gateway and COD charges, and its GST to pay and to
              claim (owner 24 Nov 2026: the order page's missing figures). The same funnel as Analytics. */}
          <OrderProfitCard orderId={order._id || order.id} allowed={hasPerm('accounting.read')} />

          {/* Review-and-pay link — Shopify-style page the customer can open to
              check the order and pay online (works for COD before dispatch too). */}
          {payLink && (
            <Card className="border-emerald-200 bg-emerald-50/40 shadow-sm">
              <CardContent className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-800">Customer payment / confirmation link</p>
                  <p className="break-all font-mono text-xs text-slate-500">{payLink}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" variant="outline"
                    onClick={() => { navigator.clipboard.writeText(payLink); toast({ title: 'Link copied' }); }}>
                    Copy
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <a href={payLink} target="_blank" rel="noopener noreferrer">Open</a>
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}


          {/* Money that went BACK — refund id, rail, gateway reference and when.
              Renders nothing when the order has no refunds. */}
          <OrderRefunds
            refunds={order.refunds}
            gatewayPaymentId={order.razorpayPaymentId ?? order.razorpay_payment_id ?? null}
          />

          {/* Files kept with the order (GT-1076, TICKET-DESK-24 A2): the shared attachments panel on entity
              `order`, read on orders.read and uploaded or deleted on orders.manage (the panel hides those buttons). */}
          {hasPerm('orders.read') && orderKey && (
            <AttachmentPanel
              entityType="order"
              entityId={orderKey}
              description="Files kept with this order, such as the buyer's purchase order or a signed delivery note."
            />
          )}

          {/* ── The read-mostly tail ──
              Four short panels that each used to take the full width of this
              column and stack, so the page ended in a long ladder of mostly
              empty cards with a screen of dead space beside them. They tile
              two-up from `xl` instead — the log and the links are both lists of
              a few lines, and Journey/Team were already paired.

              `items-start` throughout (C4): the grid's default stretch made the
              shorter card match the taller one's height, which is what produced
              the half-empty boxes. */}
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            {/* Every message this order has sent — staff-triggered and
                automated, with the status the provider actually reported, what
                the message said, and who sent it. */}
            <OrderCommunicationLog key={commLogKey} orderId={order._id || order.id} />

            {/* The links staff actually send — ONE per destination. Loads on
                demand: minting them calls the shortener, and an order desk opens
                far more orders than it sends links from. */}
            <OrderLinksCard orderId={order.orderId ?? order.id ?? order._id} />
          </div>

          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            <OrderJourneyCard attribution={order.attribution} />
            <OrderTeamCard
              orderId={order.id ?? order._id}
              orderNumber={order.orderId}
              salesAgentId={order.salesAgentId ?? order.sales_agent_id ?? null}
              assignedTo={order.assignedTo ?? order.assigned_to ?? null}
              assignedAt={order.assignedAt ?? order.assigned_at ?? null}
              salesType={order.salesType ?? order.sales_type ?? null}
              createdByUserId={order.userId ?? order.user_id ?? null}
              createdByName_={order.createdByName ?? order.created_by_name ?? null}
              salesAgentName={order.salesAgentName ?? order.sales_agent_name ?? null}
              assignedToName={order.assignedToName ?? order.assigned_to_name ?? null}
              salesperson={order.salesperson ?? null}
              canManage={hasPerm('orders.manage')}
              onChanged={fetchOrder}
            />
          </div>
        </div>

        {/* ── Side rail ──
            STICKY, and that is the point. The wide column runs past 3,000px on a
            real order while the rail held ~1,100px of content, so two thirds of
            the page was a 256px strip of nothing. Two single-fact cards moved in
            here to close the gap, and the rest is handled by letting the rail
            travel: who the customer is, how risky the order looks and what has
            happened to it stay on screen while the desk reads the items, the
            paperwork and the message log.

            `self-start` is load-bearing — a grid item stretches by default, and a
            full-height rail has nothing left to stick to. The offset clears the
            page's own sticky command bar. */}
        <div className="space-y-4 xl:sticky xl:top-[150px] xl:self-start xl:max-h-[calc(100vh-170px)] xl:overflow-y-auto xl:pr-1">
          <OrderCustomerCard
            customerId={order.customerId ?? order.customer_id}
            shippingAddress={order.shippingAddress || order.shipping_address}
            orderTotal={Number(order.total) || 0}
            customerGstin={order.customerGstin ?? order.customer_gstin}
            customerOrderSeq={order.customerOrderSeq ?? order.customer_order_seq}
            onWhatsAppClick={handleWhatsAppClick}
          />

          {order.risk && (() => {
            // Authenticity reads HIGHER = BETTER (100 = fully trustworthy).
            const authenticity: number = order.risk.authenticity ?? Math.max(0, 100 - (order.risk.score ?? 0));
            const tone = authenticity >= 80
              ? { label: 'Authentic', text: 'text-emerald-700', chip: 'bg-emerald-100 text-emerald-700', bar: 'bg-emerald-500' }
              : authenticity >= 50
                ? { label: 'Review advised', text: 'text-amber-700', chip: 'bg-amber-100 text-amber-700', bar: 'bg-amber-500' }
                : { label: 'High risk', text: 'text-red-700', chip: 'bg-red-100 text-red-700', bar: 'bg-red-500' };
            // Across stores a store sees ONLY a trust band + a reason type —
            // never counts (owner decision 2026-10-04). null = guest / unknown.
            const network: { band?: string; reasons?: string[] } | null = order.risk.network ?? null;
            const NETWORK_BAND_LABEL: Record<string, string> = {
              high_trust: 'High trust', medium: 'Medium', low_trust: 'Low trust', new: 'New to network',
            };
            const NETWORK_REASON_LABEL: Record<string, string> = {
              reliable_order_history: 'Reliable order history',
              some_cancellations_or_returns: 'Some cancellations or returns',
              frequent_cancellations_or_returns: 'Frequent cancellations or returns',
              new_to_network: 'No orders on the network yet',
            };
            const networkBand = network?.band ? NETWORK_BAND_LABEL[network.band] : undefined;
            const networkReasons = (network?.reasons ?? []).map((r) => NETWORK_REASON_LABEL[r]).filter(Boolean);
            return (
              <Card className="shadow-sm">
                <CardHeader className="border-b border-line px-4 py-2.5">
                  <CardTitle className="flex items-center justify-between text-sm font-semibold text-slate-700">
                    <span className="flex items-center gap-1.5">
                      Order authenticity
                      <InfoTip text="A score out of 100 from signals on the order itself: the address, the payment, where it was placed, the buyer's other orders at this store (returned, failed deliveries, cancellations, failed payments) and their trust band on the Growcord network. The score advises; the COD rules in Payment settings decide who may pay on delivery." />
                    </span>
                    <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${tone.chip}`}>
                      {tone.label}
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4">
                  <div className="mb-1 flex items-end justify-between">
                    <span className={`text-3xl font-bold tabular-nums ${tone.text}`}>{authenticity}</span>
                    <span className="mb-1 text-xs text-slate-400">/ 100</span>
                  </div>
                  <div className="mb-1 h-2 overflow-hidden rounded-full bg-slate-100">
                    <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${Math.max(2, authenticity)}%` }} />
                  </div>
                  <div className="mb-3 flex justify-between text-[10px] text-slate-400">
                    <span>Risky</span><span>Review</span><span>Authentic</span>
                  </div>

                  {order.risk.flags?.length > 0 ? (
                    <ul className="space-y-1.5">
                      {order.risk.flags.map((f: any, i: number) => (
                        <li key={i} className="flex items-start gap-2 text-sm">
                          <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                            f.severity === 'high' ? 'bg-red-500' : f.severity === 'medium' ? 'bg-amber-500' : 'bg-slate-400'
                          }`} />
                          <span className="text-slate-700">{f.message}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-emerald-700">No risk signals detected.</p>
                  )}
                  {networkBand && (
                    <p className="mt-3 border-t pt-3 text-xs text-slate-500">
                      Growcord network: {networkBand}
                      {networkReasons.length > 0 && <>, {networkReasons.join(', ')}</>}
                    </p>
                  )}
                  {(() => {
                    // The store's own record of the buyer (every OTHER order of theirs here, by account or phone).
                    const h = order.risk.storeHistory;
                    if (!h || typeof h !== 'object') return null;
                    const parts = [
                      [h.delivered, 'delivered'],
                      [h.rto, 'returned undelivered (RTO)'],
                      [h.returned, 'returned after delivery'],
                      [h.failed_delivery, 'waiting after a failed delivery'],
                      [h.open_cod, 'COD not delivered yet'],
                      [h.cancelled, 'cancelled by the buyer'],
                      [h.payment_failed, 'payment failed'],
                    ].filter(([n]) => typeof n === 'number' && n > 0).map(([n, label]) => `${n} ${label}`);
                    return (
                      <p className="mt-3 border-t pt-3 text-xs text-slate-500">
                        {h.orders > 0
                          ? <>This buyer's other orders here: {h.orders}{parts.length > 0 && <> ({parts.join(', ')})</>}</>
                          : <>No other orders from this buyer here.</>}
                      </p>
                    );
                  })()}
                  {order.risk.ipGeo && (
                    <p className="mt-2 text-xs text-slate-500">
                      Order IP geolocates to {[order.risk.ipGeo.city, order.risk.ipGeo.region, order.risk.ipGeo.country].filter(Boolean).join(', ') || 'an unknown location'}.
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          })()}

            <Card className="shadow-sm">
              <CardHeader className="border-b border-line px-4 py-2.5">
                <CardTitle className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                  Invoiced by
                  <InfoTip text="The GSTIN and the place of supply frozen onto this order when it was placed. Changing the store's details later never rewrites what an issued invoice said." />
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 p-4 text-sm">
                {order.gst?.storeId || order.gst?.storeName || order.gst?.taxType ? (
                  <>
                    <p className="text-base font-medium leading-tight text-slate-900">
                      {order.gst.storeName || 'The store'}
                    </p>
                    {order.gst.storeGstin && (
                      <TrackRow k="GSTIN" v={<span className="font-mono font-medium text-slate-900">{order.gst.storeGstin}</span>} />
                    )}
                    {(order.gst.storeState || order.gst.orderState) && (
                      <TrackRow k="Place of supply" v={
                        <span className="font-medium text-slate-900">
                          {order.gst.storeState ?? '?'} to {order.gst.orderState ?? '?'}
                        </span>
                      } />
                    )}
                    {order.gst.taxType && (
                      <TrackRow k="Tax" v={<span className="font-medium text-slate-900">{order.gst.taxType}</span>} />
                    )}
                  </>
                ) : (
                  <p className="font-medium text-slate-500">
                    No GST snapshot on this order. It was placed before GST was configured.
                  </p>
                )}
                {(order.warehouseId as any)?.name && (
                  <TrackRow k="Ships from" v={<span className="font-medium text-slate-900">{(order.warehouseId as any).name}</span>} />
                )}
              </CardContent>
            </Card>

          {/* The order on its way to the ERP and the ERP's invoice number
              (ERP-ORDER-1); a B2B order's buyer code is typed here. */}
          <OrderErpInvoiceCard orderId={String(order.id ?? order._id)} />

          <Card className="shadow-sm">
            <CardHeader className="border-b border-line px-4 py-2.5">
              <CardTitle className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                Shipping &amp; tracking
                <InfoTip text="The carrier, the waybill and where the parcel is. A parcel booked outside this system can be linked here by pasting its AWB." />
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 p-4">
              {order.paymentMethod === 'cod' && (() => {
                // growcord-rs lane PAY-ADV-1: the COD convenience fee paid online at checkout is money received
                // against the order (amount_received) with its Razorpay payment; the courier collects the rest.
                const received = Number(order.amountReceived ?? order.amount_received) || 0;
                const payId = order.razorpayPaymentId ?? order.razorpay_payment_id;
                const advance = received > 0 && !!payId && order.paymentStatus !== 'completed';
                // THE COD amount due is the server's (`cod_due`: the total less what was received, 0 once
                // paid); the page used to subtract here and kept showing a balance on an order marked paid.
                const serverDue = order.codDue ?? order.cod_due;
                const collect = serverDue !== undefined && serverDue !== null
                  ? Number(serverDue) || 0
                  : Math.max(0, (Number(order.total) || 0) - received);
                // Only the COD fee itself is labelled as the fee; any other receipt is a part payment.
                const codCharge = (order.gst?.charges ?? []).find((c: any) => /^COD handling$/i.test(c?.label ?? ''));
                const feeTotal = codCharge ? (Number(codCharge.amount) || 0) + (Number(codCharge.taxToAdd) || 0) : null;
                const isFee = feeTotal !== null && Math.abs(feeTotal - received) < 0.01;
                return (
                  <>
                    {advance && (
                      <>
                        <TrackRow k="Paid online" v={
                          <span className="block">
                            <span className="block font-semibold text-slate-900 tabular-nums">{fmtRupees(received)}</span>
                            <span className="block text-[12px] text-slate-600">{isFee ? COD_FEE_LABEL : 'Received before delivery'}</span>
                            <span className="block break-all font-mono text-[11px] text-slate-400" title="Razorpay payment">{payId}</span>
                          </span>
                        } />
                        <TrackRow k="Collect" v={
                          <span><span className="font-semibold text-slate-900 tabular-nums">{fmtRupees(collect)}</span> on delivery</span>
                        } />
                      </>
                    )}
                    <TrackRow k="COD check" v={
                      <Badge className={(order.isOtpVerified ?? order.is_otp_verified) || advance
                        ? 'border-emerald-200 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20'
                        : 'border-amber-200 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20'}>
                        {(order.isOtpVerified ?? order.is_otp_verified) ? 'OTP verified' : advance ? 'Fee paid online' : 'Not verified'}
                      </Badge>
                    } />
                  </>
                );
              })()}
              <CodSentPanel order={order} canManage={canAccess('shipping') && hasPerm('shipments.manage')} onChanged={fetchOrder} />
              {order.shippingProvider && (() => {
                // A parcel sent with the store's own carrier names it in manual_carrier_name, not courier_name.
                const courier = order.courierName || order.manualCarrierName || order.manual_carrier_name;
                return (
                  <TrackRow k="Carrier" v={
                    <span>{providerLabel(order.shippingProvider)}{courier ? `, ${courier}` : ''}</span>
                  } />
                );
              })()}
              {shiprocketAwb && (
                <TrackRow k="AWB" v={<span className="font-mono text-slate-800">{shiprocketAwb}</span>} />
              )}
              {order.delhiveryWaybill && (
                <TrackRow k="Waybill" v={<span className="font-mono text-slate-800">{order.delhiveryWaybill}</span>} />
              )}
              {!shiprocketAwb && !order.delhiveryWaybill && (order.manualTrackingId || order.manual_tracking_id) && (
                <TrackRow k="AWB" v={<span className="font-mono text-slate-800">{order.manualTrackingId || order.manual_tracking_id}</span>} />
              )}
              {/* What shipping cost the store against what the customer paid for it (the parcels' charges, from Ship). */}
              {parcelViews.length > 0 && (() => {
                const live = parcelViews.filter((v: any) => v?.status !== 'cancelled');
                const known = live.map((v: any) => shipmentCharge(v)).filter(Boolean) as Array<{ total: number }>;
                const unknown = live.length - known.length;
                const cost = known.reduce((a, c) => a + c.total, 0);
                const paid = order.shippingCost ?? order.shipping_cost;
                return (
                  <TrackRow k="Shipping charge" v={
                    <span className="block">
                      <span className="font-semibold text-slate-900 tabular-nums">{known.length ? fmtRupees(cost) : 'Not recorded'}</span>
                      {unknown > 0 && known.length > 0 && <span className="block text-[12px] text-amber-700">{unknown} parcel{unknown === 1 ? '' : 's'} not priced yet</span>}
                      {paid != null && <span className="block text-[12px] text-slate-600">Customer was charged {fmtRupees(paid)} for shipping{Number(order.remoteFee ?? order.remote_fee) > 0 ? `, ${fmtRupees(Number(order.remoteFee ?? order.remote_fee))} of it the ${String(order.remoteFeeLabel ?? order.remote_fee_label ?? 'remote location fee').toLowerCase()}` : ''}</span>}
                    </span>
                  } />
                );
              })()}
              {order.expectedDelivery && (
                <TrackRow k="Est. delivery" v={formatDate(order.expectedDelivery, 'dd MMM yyyy', 'N/A')} />
              )}
              {order.warehouseId && (
                <TrackRow k="Warehouse" v={(order.warehouseId as any)?.name || 'N/A'} />
              )}
              {order.trackingUrl && (
                <TrackRow k="Tracking" v={
                  <a href={order.trackingUrl} target="_blank" rel="noopener noreferrer"
                    className="font-semibold text-blue-700 hover:underline">Track shipment</a>
                } />
              )}

              {/* Booked at the carrier but never dispatched — without this the
                  order looks shipped in Shiprocket while no AWB exists, and the
                  only visible action (Create Shipment) would duplicate it. */}
              {!shiprocketAwb && (order.shiprocketShipmentId ?? order.shiprocket_shipment_id) && (
                <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-2.5">
                  <p className="text-xs font-semibold text-amber-800">Order created, not dispatched</p>
                  <p className="text-xs text-amber-700">
                    Shiprocket order #{order.shiprocketOrderId ?? order.shiprocket_order_id} exists but has no AWB.
                    Usually the Shiprocket wallet is below its ₹100 minimum. Top up, then assign the AWB here;
                    don&apos;t create the shipment again or a duplicate is booked.
                  </p>
                  <Button size="sm" variant="outline" className="h-8" onClick={handleAssignAwb} disabled={assigningAwb}>
                    {assigningAwb ? 'Assigning…' : 'Assign AWB'}
                  </Button>
                </div>
              )}

              {/* Dispatch-time documents only — once the order is delivered,
                  cancelled or returned there is nothing left to print one for. */}
              {order.shipmentId && (order.shippingProvider === 'shiprocket' || order.shippingProvider === 'delhivery') && (
                <div className="flex flex-wrap gap-2 border-t pt-2.5">
                  {order.orderStatus === 'shipped' && order.shippingProvider === 'shiprocket' && !order.shiprocketPickupScheduledDate && (
                    <Button variant="outline" size="sm" className="h-8" onClick={() => setShowPickupModal(true)}>
                      Schedule pickup
                    </Button>
                  )}
                  {(shiprocketAwb || order.delhiveryWaybill) && !ORDER_TERMINAL_STATUSES.includes(order.orderStatus) && (
                    <Button variant="outline" size="sm" className="h-8" onClick={handleDownloadLabel}>Label</Button>
                  )}
                  {((order.shippingProvider === 'shiprocket' && shiprocketAwb) || (order.shippingProvider === 'delhivery' && order.delhiveryWaybill)) && !ORDER_TERMINAL_STATUSES.includes(order.orderStatus) && (
                    <Button variant="outline" size="sm" className="h-8" onClick={handleDownloadManifest}>Manifest</Button>
                  )}
                </div>
              )}

              {/* Nothing booked here at all — the case where a carrier dashboard
                  was used directly, so this app never learned an AWB exists. */}
              {platformManaged && (
                <TrackRow k="Marketplace AWB" v={order.platformAwb || order.platform_awb || 'Awaiting label'} />
              )}
              {!platformManaged && !order.shipmentId && !(order.shiprocketShipmentId ?? order.shiprocket_shipment_id) && (
                <div className="border-t pt-2.5">
                  <p className="mb-2 text-xs text-slate-500">
                    Booked outside this system? Paste the AWB.
                  </p>
                  <Button variant="outline" size="sm" className="h-8" onClick={handleAttachAwb} disabled={attachingAwb}>
                    {attachingAwb ? 'Attaching…' : 'AWB'}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* What HAPPENED, then what was SAID about it (owner order): the
              timeline is the record, the notes are the commentary on it. */}
          <Card className="shadow-sm">
            <CardContent className="p-0">
              <OrderStatusHistory
                statusHistory={order.statusHistory}
                timeline={order.timeline}
                staffNames={staffNamesOf(order)}
              />
            </CardContent>
          </Card>

          <Card className="shadow-sm">
            <CardContent className="p-0">
              <OrderNotes
                notes={order.orderNotes || order.order_notes || []}
                onAdd={handleAddNote}
                saving={savingNotes}
              />
            </CardContent>
          </Card>
        </div>
      </div>

      {canAccess('shipping') && (
        <ShipmentCreationModal
          isOpen={showShipmentModal}
          onClose={() => {
            setShowShipmentModal(false);
            // The courier's code is cleared by the window; a name left behind would read as "Other courier".
            setManualCarrierName('');
            setManualTrackingId('');
            setManualTrackingUrl('');
            setCourierRefusal(null);
          }}
          onSubmit={handleCreateShipment}
          loading={sendingToShiprocket}
          selectedShippingProvider={selectedShippingProvider}
          onShippingProviderChange={setSelectedShippingProvider}
          selectedWarehouseId={selectedWarehouseId}
          onWarehouseChange={setSelectedWarehouseId}
          warehouses={warehouses}
          shippingProviders={shippingProviders}
          manualTrackingId={manualTrackingId}
          manualCarrierName={manualCarrierName}
          courierRefusal={courierRefusal}
          manualTrackingUrl={manualTrackingUrl}
          onManualTrackingIdChange={setManualTrackingId}
          onManualCarrierNameChange={setManualCarrierName}
          onManualTrackingUrlChange={setManualTrackingUrl}
          orderId={id!}
          orderItems={order?.items || []}
          remainingByKey={remainingByLineKey(order)}
        />
      )}

      <PaymentVerificationModal
        isOpen={showPaymentVerifyModal}
        onClose={() => setShowPaymentVerifyModal(false)}
        onSubmit={handleVerifyPayment}
        loading={verifyingPayment}
        paymentGateway={order.paymentGateway}
        razorpayPaymentId={razorpayPaymentId}
        upiPaymentId={upiPaymentId}
        paymentVerificationNotes={paymentVerificationNotes}
        upiPaymentScreenshot={order.upiScreenshot ?? order.upi_screenshot ?? order.upiPaymentScreenshot}
        onRazorpayPaymentIdChange={setRazorpayPaymentId}
        onUpiPaymentIdChange={setUpiPaymentId}
        onPaymentVerificationNotesChange={setPaymentVerificationNotes}
      />

      <RecordCodPaymentModal
        isOpen={showRecordCodPayment}
        onClose={() => setShowRecordCodPayment(false)}
        orderId={id!}
        total={Number(order.total) || 0}
        amountReceived={Number(order.amountReceived) || 0}
        onRecorded={() => { toast({ title: 'Payment recorded', description: 'The order has been updated.' }); fetchOrder(); }}
      />

      <MarkAsPaidModal
        isOpen={showMarkAsPaidModal}
        onClose={() => setShowMarkAsPaidModal(false)}
        orderId={id!}
        total={Number(order.total) || 0}
        onMarked={() => { toast({ title: 'Payment recorded', description: 'Order marked as paid.' }); fetchOrder(); }}
      />

      <CancelItemsModal
        isOpen={showCancelItems}
        onClose={() => setShowCancelItems(false)}
        orderId={order._id || order.id}
        orderNumber={order.orderId}
        items={order.items ?? []}
        /* Units a parcel already covers cannot be cancelled — the stepper caps
           at the unshipped remainder so the server's refusal is rarely reached. */
        shippedByKey={Array.isArray(order?.fulfillment?.lines)
          ? Object.fromEntries(order.fulfillment.lines.map((l: any) =>
              [String(l.sku || l.name || '').trim(), Number(l.shipped) || 0]))
          : undefined}
        invoiceNumber={order.invoiceNumber ?? order.invoice_number ?? null}
        onCancelled={(r: any) => {
          const cn = r?.credit_note_outcome;
          /**
           * ⚠️ NEVER SAY "REFUNDED" UNLESS IT WENT. `cn.message` already carries
           * the exact outcome — issued and sent, issued and waiting for a
           * manager, or opened on a manual rail — so it is shown verbatim rather
           * than summarised into something cheerier than the truth.
           */
          toast({
            title: r?.fully_cancelled ? 'Order cancelled' : 'Items cancelled',
            description: cn?.creditNote?.number
              ? cn.message
              : r?.refund_outcome?.message
                ? r.refund_outcome.message
                : r?.refund_delta > 0
                  ? `The order total dropped by ₹${Number(r.refund_delta).toFixed(2)}.`
                  : 'The order has been updated.',
          });
          fetchOrder();
        }}
      />

      <ApplyOrderDiscountModal
        isOpen={showApplyDiscount}
        onClose={() => setShowApplyDiscount(false)}
        orderId={order._id || order.id}
        orderNumber={order.orderId}
        currentTotal={Number(order.total) || 0}
        onApplied={(r: any) => {
          toast({ title: 'Discount applied', description: r?.message || 'The order total has been recalculated.' });
          fetchOrder();
        }}
      />

      <RaiseRefundModal
        isOpen={showRaiseRefund}
        onClose={() => setShowRaiseRefund(false)}
        orderId={order._id || order.id}
        orderNumber={order.orderId}
        onRaised={() => { toast({ title: 'Refund raised', description: 'It is queued for approval.' }); fetchOrder(); }}
      />

      <CancelOrderModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        orderId={id!}
        orderNumber={order.orderId ?? order.order_id ?? id!}
        paymentMethod={order.paymentMethod}
        onCancelled={(refund: RefundOutcome | null) => {
          fetchOrder();
          // Report what happened to the MONEY, not just to the order — a refund
          // that needs approval or that the gateway refused must not be reported
          // as a clean success.
          if (!refund || !refund.attempted) {
            toast({ title: 'Order cancelled', description: refund?.message || 'The order has been cancelled.' });
          } else if (refund.ok) {
            toast({ title: 'Order cancelled and refunded', description: refund.message });
          } else {
            toast({
              variant: 'destructive',
              title: refund.outcome === 'failed' ? 'Cancelled, refund did not go through' : 'Cancelled, refund not finished',
              description: refund.message,
            });
          }
        }}
      />

      <UpdateEmailModal
        isOpen={showUpdateEmailModal}
        onClose={() => { setShowUpdateEmailModal(false); setUpdateEmailSubject(''); setUpdateEmailContent(''); }}
        onSubmit={handleSendUpdateEmail}
        loading={sendingEmail === 'update'}
        subject={updateEmailSubject}
        content={updateEmailContent}
        onSubjectChange={setUpdateEmailSubject}
        onContentChange={setUpdateEmailContent}
      />

      <DeliveryStatusModal
        isOpen={deliveryModalMode !== null}
        onClose={() => setDeliveryModalMode(null)}
        shipments={order.shipments || []}
        mode={deliveryModalMode ?? 'delivered'}
        onUpdated={() => { toast({ title: 'Shipment updated', description: 'The order has been refreshed.' }); fetchOrder(); }}
      />

      <OrderItemsEditModal
        isOpen={showEditItems}
        onClose={() => setShowEditItems(false)}
        orderId={order.orderId || id!}
        items={order.items || []}
        currentDiscount={Number(order.discount) || 0}
        onSaved={() => { toast({ title: 'Order updated', description: 'Items repriced and totals recomputed' }); fetchOrder(); }}
      />

      <PickupModal
        isOpen={showPickupModal}
        isBulk={false}
        onClose={() => {
          setShowPickupModal(false);
          setPickupDate('');
          setPickupTimeSlot('');
          setPickupNotes('');
        }}
        onSubmit={handleSubmitPickup}
        pickupDate={pickupDate}
        pickupTimeSlot={pickupTimeSlot}
        pickupNotes={pickupNotes}
        onDateChange={setPickupDate}
        onTimeSlotChange={setPickupTimeSlot}
        onNotesChange={setPickupNotes}
        isSubmitting={schedulingPickup}
      />
      </div>
    </div>
  );
};

export default OrderDetail;
