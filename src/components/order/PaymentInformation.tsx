import React from 'react';
import { FaCreditCard, FaImage, FaCheckCircle, FaClock, FaTimesCircle, FaMoneyCheckAlt, FaShieldAlt, FaExclamationTriangle } from 'react-icons/fa';
import StatusBadge from './StatusBadge';
import { formatDate } from '../../utils/date';
import { fmtCurrencyMinor } from '../../lib/money';
import { useParams } from 'react-router-dom';
import OrderPaymentLedger from '../../pages/payments/OrderPaymentLedger';
import { COD_FEE_LABEL } from '@/lib/orderMoney';

export interface RazorpayAuditResult {
  verified: boolean;
  orderIdMatch: boolean;
  statusOk: boolean;
  amountOk: boolean;
  gatewayStatus: string;
  gatewayAmount: number;
  orderAmount: number;
  /** What the payment was compared with: `order_total`, or `cod_fee` (a COD order's COD
   *  convenience fee paid online at checkout). Older servers omit it. */
  basis?: 'order_total' | 'cod_fee' | string;
  /** The amount the payment had to show on that basis. */
  expectedAmount?: number;
  checkedAt: string;
}

interface PaymentInformationProps {
  paymentMethod: 'cod' | 'prepaid';
  paymentStatus: string;
  /** The order's status: a delivered COD order offers to record the courier's payout when none names it yet. */
  orderStatus?: string;
  /** Money received against the order before it is paid in full (rupees): on a COD order with a
   *  Razorpay payment, its COD convenience fee paid online at checkout. */
  amountReceived?: number;
  paymentGateway?: 'razorpay' | 'upi' | 'manual' | 'paypal' | string;
  /** Adapter-backed gateways (PayPal, Stripe…): the settled payment id (mig 172 `orders.gateway_ref`). */
  gatewayRef?: string | null;
  /** Presentment memo (mig 172): what the shopper was charged, in their currency. */
  presentmentCurrency?: string | null;
  presentmentTotalMinor?: string | number | null;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  upiPaymentId?: string;
  upiPaymentLink?: string;
  upiVerificationStatus?: string;
  upiPaymentScreenshot?: string;
  upiVerificationNotes?: string;
  /** Set once staff use "Mark as Paid" for a payment settled outside any
   *  gateway (bank transfer, cash, cheque) — migration 137. Independent of
   *  `paymentGateway`: an order whose customer attempted Razorpay can still
   *  end up marked paid manually, so this renders whenever present rather
   *  than only when paymentGateway === 'manual'. */
  manualPaymentMethod?: string;
  manualPaymentReference?: string;
  manualPaymentNotes?: string;
  manualPaymentMarkedBy?: string;
  manualPaymentMarkedAt?: string;
  /** Flat legacy `orders.notes` — the free-text description "Mark as Paid"
   *  wrote BEFORE migration 137 split it into the structured manualPayment*
   *  fields above. Shown only as a fallback when none of those are set, so
   *  older orders aren't left with zero visibility into what was entered. */
  legacyNotes?: string;
  /** Re-check an already-recorded Razorpay payment against Razorpay itself
   *  (status + amount) — omit to hide the button entirely (e.g. no permission). */
  onAuditRazorpay?: () => void;
  auditingRazorpay?: boolean;
  razorpayAuditResult?: RazorpayAuditResult | null;
  /** The order's uuid, for the payment ledger lines (PAY-0 §5). Omitted → read from the `/orders/:id` URL
   *  when that is a uuid; without one the ledger lines are simply not shown. */
  orderId?: string | null;
  /** The order was placed as cash on delivery and the buyer paid it online afterwards (its pay
   *  link; ORDER-FLAG-1, SM-13983): said under the method, so "Prepaid" never hides that the
   *  order began as COD and still carries its COD charge. */
  paidOnlineAfterCod?: boolean;
  /** Such an order was re-priced to its online price when paid (its history says so, written by
   *  the server's COD-PAYLATER-1 step). */
  repricedOnline?: boolean;
  /** Such an order still lists the COD charge it was placed with in its total. Neither flag set
   *  (a COD order whose cash was already a whole step carries no COD charge): nothing more is said. */
  codChargeKept?: boolean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MANUAL_METHOD_LABELS: Record<string, string> = {
  bank_transfer: 'Bank transfer, NEFT or IMPS',
  upi: 'UPI (outside the store link)',
  cash: 'Cash',
  cheque: 'Cheque',
  other: 'Other',
};

const PaymentInformation: React.FC<PaymentInformationProps> = ({
  paymentMethod,
  paymentStatus,
  orderStatus,
  amountReceived = 0,
  paymentGateway,
  gatewayRef,
  presentmentCurrency,
  presentmentTotalMinor,
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
  upiPaymentId,
  upiPaymentLink,
  upiVerificationStatus,
  upiPaymentScreenshot,
  upiVerificationNotes,
  manualPaymentMethod,
  manualPaymentReference,
  manualPaymentNotes,
  manualPaymentMarkedBy,
  manualPaymentMarkedAt,
  legacyNotes,
  onAuditRazorpay,
  auditingRazorpay,
  razorpayAuditResult,
  orderId,
  paidOnlineAfterCod = false,
  repricedOnline = false,
  codChargeKept = false,
}) => {
  // The store payment ledger (fee, GST on fee, net, settlement, recon; COD payout line) for this order.
  const routeId = useParams<{ id?: string }>().id;
  const ledgerOrderId = orderId || (routeId && UUID_RE.test(routeId) ? routeId : null);
  const hasManualPaymentDetails = !!(manualPaymentMethod || manualPaymentReference || manualPaymentNotes || manualPaymentMarkedAt);
  // What the Razorpay payment is checked against: a COD order holding money received paid its COD
  // convenience fee online at checkout; any other order paid its total. The audit's answer names the
  // basis it used; before an audit the order's own facts decide.
  const feeBasisLikely = paymentMethod === 'cod' && Number(amountReceived) > 0;
  const auditOnFee = razorpayAuditResult
    ? (razorpayAuditResult.basis ?? (feeBasisLikely ? 'cod_fee' : 'order_total')) === 'cod_fee'
    : feeBasisLikely;
  const expectedLabel = auditOnFee ? COD_FEE_LABEL : 'order total';

  /**
   * What this order was ACTUALLY paid through, evidenced by the ids it carries.
   *
   * `orders.payment_gateway` is not reliably populated — live homeomead has
   * completed orders holding a real `razorpay_order_id` + `razorpay_payment_id`
   * with a NULL gateway. Gating the panel on that column hid every payment
   * reference, and the Verify-with-Razorpay action with them. The ids are the
   * proof; the column is only a label, so it is the fallback, not the gate.
   */
  const hasRazorpayRef = !!(razorpayOrderId || razorpayPaymentId);
  const hasUpiRef = !!(upiPaymentId || upiPaymentLink || upiVerificationStatus || upiPaymentScreenshot);
  const effectiveGateway = hasRazorpayRef ? 'razorpay'
    : hasUpiRef ? 'upi'
    : paymentGateway || null;
  const getVerificationStatusIcon = (status?: string) => {
    switch (status) {
      case 'verified':
        return <FaCheckCircle className="text-green-500" size={16} />;
      case 'pending':
        return <FaClock className="text-yellow-500" size={16} />;
      case 'rejected':
        return <FaTimesCircle className="text-red-500" size={16} />;
      default:
        return <FaClock className="text-gray-400" size={16} />;
    }
  };

  const getVerificationStatusText = (status?: string) => {
    switch (status) {
      case 'verified':
        return 'Verified';
      case 'pending':
        return 'Pending verification';
      case 'rejected':
        return 'Rejected';
      default:
        return 'Pending verification';
    }
  };

  return (
    <div className="p-4">
      <h2 className="mb-2.5 flex items-center gap-2 text-sm font-semibold text-slate-700">
        <FaCreditCard />
        Payment information
      </h2>
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <p className="text-sm text-gray-500">Payment method</p>
            <p className="font-medium">
              {paymentMethod === 'cod' ? 'Cash on delivery (COD)' : 'Prepaid'}
            </p>
            {paidOnlineAfterCod && (
              <p className="mt-0.5 text-xs text-amber-700">
                Placed as cash on delivery, then paid online. Nothing is due at the door.
                {repricedOnline
                  ? ' It was re-priced to its online price: COD charge removed, online payment discount added where the store gives one.'
                  : codChargeKept ? ' The COD charge it was placed with stays in its total.' : ''}
              </p>
            )}
          </div>
          <div>
            <p className="text-sm text-gray-500">Payment status</p>
            <StatusBadge status={paymentStatus} type="payment" />
          </div>
        </div>

        {effectiveGateway && (
          <div className="border-t pt-3">
            <p className="text-sm text-gray-500 mb-1.5">Payment gateway</p>
            <p className="font-semibold text-base mb-2.5">
              {effectiveGateway === 'razorpay' ? 'Razorpay' : effectiveGateway === 'upi' ? 'UPI' : effectiveGateway === 'manual' ? 'Manual' : effectiveGateway === 'paypal' ? 'PayPal' : String(effectiveGateway).replace(/^\w/, (c) => c.toUpperCase())}
              {!paymentGateway && (
                <span className="ml-2 text-xs font-medium text-slate-500">
                  (identified from the payment reference)
                </span>
              )}
            </p>

            {effectiveGateway !== 'razorpay' && effectiveGateway !== 'upi' && effectiveGateway !== 'manual' && (
              <div className="space-y-2 bg-indigo-50 p-3 rounded">
                <div>
                  <p className="text-sm text-gray-600">Payment reference</p>
                  <p className="font-mono text-sm">{gatewayRef || 'N/A'}</p>
                </div>
                {presentmentCurrency && String(presentmentCurrency).toUpperCase() !== 'INR' && presentmentTotalMinor != null && (
                  <div>
                    <p className="text-sm text-gray-600">Charged</p>
                    <p className="text-sm font-semibold">{fmtCurrencyMinor(presentmentTotalMinor, String(presentmentCurrency))}</p>
                  </div>
                )}
              </div>
            )}
            {effectiveGateway === 'razorpay' && (
              <div className="space-y-2 bg-blue-50 p-3 rounded">
                <div>
                  <p className="text-sm text-gray-600">Razorpay order ID</p>
                  <p className="font-mono text-sm">{razorpayOrderId || 'N/A'}</p>
                </div>
                <div>
                  <p className="text-sm text-gray-600">Razorpay payment ID</p>
                  <p className="font-mono text-sm">{razorpayPaymentId || 'N/A'}</p>
                </div>
                {razorpaySignature && (
                  <div>
                    <p className="text-sm text-gray-600">Payment signature</p>
                    <p className="font-mono text-xs break-all">{razorpaySignature}</p>
                  </div>
                )}
                {razorpayPaymentId && onAuditRazorpay && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={onAuditRazorpay}
                      disabled={auditingRazorpay}
                      className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-blue-300 rounded-md hover:bg-blue-100 disabled:opacity-50"
                    >
                      <FaShieldAlt size={12} />
                      {auditingRazorpay ? 'Checking with Razorpay…' : 'Verify with Razorpay'}
                    </button>
                    <p className="text-xs text-gray-500 mt-1">
                      Re-checks this payment id directly against Razorpay: confirms it&apos;s really captured and the
                      amount matches {auditOnFee ? `the ${COD_FEE_LABEL} paid online at checkout` : "this order's total"},
                      to catch a tampered or mismatched transaction id.
                    </p>
                  </div>
                )}
                {razorpayAuditResult && (
                  <div className={`p-3 rounded border text-sm ${
                    razorpayAuditResult.verified
                      ? 'bg-green-50 border-green-300 text-green-900'
                      : 'bg-red-50 border-red-300 text-red-900'
                  }`}>
                    <div className="flex items-center gap-2 font-semibold mb-1.5">
                      {razorpayAuditResult.verified
                        ? <><FaCheckCircle /> Confirmed with Razorpay</>
                        : <><FaExclamationTriangle /> Mismatch found: needs review</>}
                    </div>
                    <ul className="space-y-0.5 text-xs">
                      <li>
                        Status: <span className="font-mono">{razorpayAuditResult.gatewayStatus}</span>
                        {razorpayAuditResult.statusOk ? ' ✓' : ', expected "captured"'}
                      </li>
                      <li>
                        Amount: gateway ₹{razorpayAuditResult.gatewayAmount} vs {expectedLabel} ₹{razorpayAuditResult.expectedAmount ?? razorpayAuditResult.orderAmount}
                        {razorpayAuditResult.amountOk ? ' ✓' : ', MISMATCH'}
                      </li>
                      <li>
                        Order link: {razorpayAuditResult.orderIdMatch ? 'matches this order ✓' : 'does NOT match, possible tampering'}
                      </li>
                      <li className="text-gray-500">Checked {formatDate(razorpayAuditResult.checkedAt)}</li>
                    </ul>
                  </div>
                )}
              </div>
            )}

            {effectiveGateway === 'upi' && (
              <div className="space-y-2 bg-purple-50 p-3 rounded">
                <div>
                  <p className="text-sm text-gray-600">UPI transaction ID</p>
                  <p className="font-mono text-sm">{upiPaymentId || 'Not provided'}</p>
                </div>
                {upiPaymentLink && (
                  <div>
                    <p className="text-sm text-gray-600">UPI payment link</p>
                    <a
                      href={upiPaymentLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 hover:underline text-sm break-all"
                    >
                      {upiPaymentLink}
                    </a>
                  </div>
                )}
                <div>
                  <p className="text-sm text-gray-600 mb-2">Verification status</p>
                  <div className="flex items-center gap-2">
                    {getVerificationStatusIcon(upiVerificationStatus)}
                    <span className="font-medium">{getVerificationStatusText(upiVerificationStatus)}</span>
                  </div>
                </div>
                {upiPaymentScreenshot && (
                  <div>
                    <p className="text-sm text-gray-600 mb-2">Payment screenshot</p>
                    <a
                      href={upiPaymentScreenshot}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 text-blue-600 hover:underline"
                    >
                      <FaImage />
                      View screenshot
                    </a>
                    <div className="mt-2">
                      <img
                        src={upiPaymentScreenshot}
                        alt="Payment screenshot"
                        className="max-w-xs rounded border border-gray-300"
                      />
                    </div>
                  </div>
                )}
                {upiVerificationNotes && (
                  <div>
                    <p className="text-sm text-gray-600">Verification notes</p>
                    <p className="text-sm text-gray-700 bg-white p-2 rounded border">
                      {upiVerificationNotes}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Independent of paymentGateway — an order whose customer attempted
            Razorpay/UPI can still be marked paid manually afterward, so this
            shows whenever the record exists rather than only when
            paymentGateway === 'manual'. */}
        {hasManualPaymentDetails && (
          <div className="border-t pt-3">
            <p className="text-sm text-gray-500 mb-2 flex items-center gap-2">
              <FaMoneyCheckAlt className="text-emerald-600" />
              Marked paid manually
            </p>
            <div className="space-y-2 bg-emerald-50 p-3 rounded">
              <div>
                <p className="text-sm text-gray-600">How it was paid</p>
                <p className="font-medium text-sm">
                  {manualPaymentMethod ? (MANUAL_METHOD_LABELS[manualPaymentMethod] ?? manualPaymentMethod) : 'Not specified'}
                </p>
              </div>
              <div>
                <p className="text-sm text-gray-600">Transaction or reference ID</p>
                <p className="font-mono text-sm">{manualPaymentReference || 'Not provided'}</p>
              </div>
              {manualPaymentNotes && (
                <div>
                  <p className="text-sm text-gray-600">Description</p>
                  <p className="text-sm text-gray-700 bg-white p-2 rounded border">{manualPaymentNotes}</p>
                </div>
              )}
              {(manualPaymentMarkedBy || manualPaymentMarkedAt) && (
                <div>
                  <p className="text-sm text-gray-600">Marked paid by</p>
                  <p className="text-sm">
                    {manualPaymentMarkedBy || 'Staff'}
                    {manualPaymentMarkedAt && `, ${formatDate(manualPaymentMarkedAt)}`}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Fallback for orders marked paid BEFORE migration 137 (2026-08-28)
            introduced the structured manualPayment* columns above — the
            description/reference for those still exists, just in the flat
            legacy `notes` column, which was otherwise never shown anywhere. */}
        {!hasManualPaymentDetails && legacyNotes && (
          <div className="border-t pt-3">
            <p className="text-sm text-gray-500 mb-2 flex items-center gap-2">
              <FaMoneyCheckAlt className="text-gray-400" />
              Payment notes
            </p>
            <p className="text-sm text-gray-700 p-3 rounded border">{legacyNotes}</p>
          </div>
        )}

        {ledgerOrderId && <OrderPaymentLedger orderId={ledgerOrderId} isCod={paymentMethod === 'cod'} orderStatus={orderStatus} />}
      </div>
    </div>
  );
};

export default PaymentInformation;

