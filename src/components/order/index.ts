// Order-related components
export { default as StatusBadge } from './StatusBadge';
export { default as OrderItems } from './OrderItems';
export { default as OrderStatusHistory } from './OrderStatusHistory';
export { default as PaymentInformation } from './PaymentInformation';
export type { RazorpayAuditResult } from './PaymentInformation';
export { default as OrderNotes } from './OrderNotes';
export { default as OrderBillingCard } from './OrderBillingCard';
export { default as DiscountBreakdown } from './DiscountBreakdown';
export { default as Modal } from './Modal';
export { default as ShipmentCreationModal } from './ShipmentCreationModal';
export { default as OrderFulfillmentCard } from './OrderFulfillmentCard';
export { default as OrderItemsEditModal } from './OrderItemsEditModal';
export { default as OrderJourneyCard } from './OrderJourneyCard';
export { default as PaymentVerificationModal } from './PaymentVerificationModal';
export { default as RecordCodPaymentModal } from './RecordCodPaymentModal';
export { default as UpdateEmailModal } from './UpdateEmailModal';
 export { default as OrderAddressEditor } from './OrderAddressEditor';
export { default as DeliveryStatusModal } from './DeliveryStatusModal';
export { default as MarkAsPaidModal } from './MarkAsPaidModal';
export { default as CancelOrderModal } from './CancelOrderModal';
// Cancel PART of an order — some units of some lines, with the credit note and
// refund it will raise shown before the operator commits.
export { default as CancelItemsModal } from './CancelItemsModal';
export type { RefundOutcome } from './CancelOrderModal';
export { default as OrderRefunds } from './OrderRefunds';
export { default as OrderProgressStepper } from './OrderProgressStepper';
export { default as OrderTeamCard } from './OrderTeamCard';
export { default as OrderNavigator } from './OrderNavigator';
export { default as OrderCustomerCard } from './OrderCustomerCard';
export { default as OrderAddressPanel } from './OrderAddressPanel';

export { default as RaiseRefundModal } from './RaiseRefundModal';
export { OrderLinksCard } from './OrderLinksCard';
export { default as OrderCommunicationLog } from './OrderCommunicationLog';
// ERP-ORDER-1: the order on its way to the ERP and the invoice number that comes back.
export { default as OrderErpInvoiceCard } from './OrderErpInvoiceCard';
export { default as ApplyOrderDiscountModal } from './ApplyOrderDiscountModal';
// The WAREHOUSE card (pick/pack/parcel/label/where-to-find-it). Distinct from
// `OrderFulfillmentCard` above, which is the SHIPMENT picture — hence the
// unambiguous component name.
export { WarehouseFulfilmentCard } from './FulfilmentCard';
// Order to dispatch (program FLOW): the run's steps with their actions, and why this courier.
export { default as FulfilmentTimelineCard } from './FulfilmentTimelineCard';
export { default as CourierChoiceCard } from './CourierChoiceCard';
