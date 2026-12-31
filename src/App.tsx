import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { lazyRetry } from './lib/lazyRetry';
const Login = lazyRetry(() => import('./pages/Login'));
const Dashboard = lazyRetry(() => import('./pages/Dashboard'));

const Products = lazyRetry(() => import('./pages/Products'));
const Bundles = lazyRetry(() => import('./pages/Bundles'));
const AbandonedCarts = lazyRetry(() => import('./pages/AbandonedCarts'));
const AbandonedCartDetail = lazyRetry(() => import('./pages/AbandonedCartDetail'));
const Categories = lazyRetry(() => import('./pages/Categories'));
const Brands = lazyRetry(() => import('./pages/Brands'));
const Companies = lazyRetry(() => import('./pages/Companies'));
const Attributes = lazyRetry(() => import('./pages/Attributes'));
const SizeCharts = lazyRetry(() => import('./pages/SizeCharts'));
const Tags = lazyRetry(() => import('./pages/Tags'));
const TagForm = lazyRetry(() => import('./pages/TagForm'));
const Specifications = lazyRetry(() => import('./pages/Specifications'));
const SpecificationForm = lazyRetry(() => import('./pages/SpecificationForm'));
const Orders = lazyRetry(() => import('./pages/Orders'));
const NotFound = lazyRetry(() => import('./pages/NotFound'));
const ProductForm = lazyRetry(() => import('./pages/ProductForm'));
const ProductImportExport = lazyRetry(() => import('./pages/ProductImportExport'));
const ProductListingImport = lazyRetry(() => import('./pages/ProductListingImport'));
const LaunchChecklist = lazyRetry(() => import('./pages/LaunchChecklist'));
const BundleForm = lazyRetry(() => import('./pages/BundleForm'));
const OrderDetail = lazyRetry(() => import('./pages/OrderDetail'));
const ManualOrderCreate = lazyRetry(() => import('./pages/ManualOrderCreate'));
const FAQs = lazyRetry(() => import('./pages/FAQs'));
const Reviews = lazyRetry(() => import('./pages/Reviews'));
const ProductQA = lazyRetry(() => import('./pages/ProductQA'));
const Wishlist = lazyRetry(() => import('./pages/Wishlist'));
const Coupons = lazyRetry(() => import('./pages/Coupons'));
const CouponForm = lazyRetry(() => import('./pages/CouponForm'));
const ProductSectionsManager = lazyRetry(() => import('./pages/ProductSectionsManager'));
const ContactSettings = lazyRetry(() => import('./pages/ContactSettings'));
const PaymentDiscountSettings = lazyRetry(() => import('./pages/PaymentDiscountSettings'));
const SmsTemplates = lazyRetry(() => import('./pages/SmsTemplates'));
// Messaging (MSG-0, lane ADMIN-MSG-1): Notifications · WhatsApp · Email · SMS · Cart recovery.
const MessagingNotifications = lazyRetry(() => import('./pages/messaging/Notifications'));
const MessagingWhatsApp = lazyRetry(() => import('./pages/messaging/WhatsApp'));
const MessagingEmail = lazyRetry(() => import('./pages/messaging/Email'));
const MessagingSms = lazyRetry(() => import('./pages/messaging/Sms'));
const MessagingCartRecovery = lazyRetry(() => import('./pages/messaging/CartRecovery'));
const MessagingRetention = lazyRetry(() => import('./pages/messaging/Retention'));
const CartRecoveryAutomation = lazyRetry(() => import('./pages/CartRecoveryAutomation'));
const ApiIntegrationSettings = lazyRetry(() => import('./pages/ApiIntegrationSettings'));
const PaymentGatewaySettings = lazyRetry(() => import('./pages/PaymentGatewaySettings'));
const GstSettings = lazyRetry(() => import('./pages/GstSettings'));
const OrderNumbering = lazyRetry(() => import('./pages/OrderNumbering'));
const InvoiceSettings = lazyRetry(() => import('./pages/InvoiceSettings'));
const Settings = lazyRetry(() => import('./pages/Settings'));
const SettingsCenter = lazyRetry(() => import('./pages/SettingsCenter'));
const ShippingSettings = lazyRetry(() => import('./pages/ShippingSettings'));
const Markets = lazyRetry(() => import('./pages/Markets'));
const Warehouses = lazyRetry(() => import('./pages/Warehouses'));
const Shipments = lazyRetry(() => import('./pages/Shipments'));
const ShipFromFile = lazyRetry(() => import('./pages/shipments/ShipFromFile'));
const ManualParcels = lazyRetry(() => import('./pages/shipments/ManualParcels'));
// Growcord Ship's own sidebar group (owner 26 Nov 2026), its menu in lib/menu.ts.
const GrowshipLayout = lazyRetry(() => import('./pages/growship/GrowshipLayout'));
const GrowshipOverview = lazyRetry(() => import('./pages/growship/Overview'));
const GrowshipBulk = lazyRetry(() => import('./pages/growship/Bulk'));
const GrowshipWallet = lazyRetry(() => import('./pages/growship/Wallet'));
const GrowshipBilling = lazyRetry(() => import('./pages/growship/Billing'));
const GrowshipCodRemittance = lazyRetry(() => import('./pages/growship/CodRemittance'));
const GrowshipRates = lazyRetry(() => import('./pages/growship/Rates'));
const GrowshipPickups = lazyRetry(() => import('./pages/growship/Pickups'));
// USERS-1 S3: /users opens Staff and access; pages/Users.tsx stays in the tree, unused (it listed the staff again).
const UserDetail = lazyRetry(() => import('./pages/UserDetail'));
const Customers = lazyRetry(() => import('./pages/Customers'));
const CustomerDuplicates = lazyRetry(() => import('./pages/CustomerDuplicates'));
const Gallery = lazyRetry(() => import('./pages/Gallery'));
const Logs = lazyRetry(() => import('./pages/Logs'));
const Pages = lazyRetry(() => import('./pages/Pages'));
const PageForm = lazyRetry(() => import('./pages/PageForm'));
// Lazy: GrapesJS is ~1 MB gzip and only this route needs it.
const PageBuilder = lazyRetry(() => import('./pages/PageBuilder'));
const AppearanceMenus = lazyRetry(() => import('./pages/AppearanceMenus'));
const AppearanceStyle = lazyRetry(() => import('./pages/AppearanceStyle'));
const Themes = lazyRetry(() => import('./pages/Themes'));
const ThemeCustomizer = lazyRetry(() => import('./pages/ThemeCustomizer'));
const AppearanceProducts = lazyRetry(() => import('./pages/AppearanceProducts'));
const TrustBadges = lazyRetry(() => import('./pages/TrustBadges'));
const AppearanceBanners = lazyRetry(() => import('./pages/AppearanceBanners'));
const Leads = lazyRetry(() => import('./pages/Leads'));
const Staff = lazyRetry(() => import('./pages/Staff'));
const Channels = lazyRetry(() => import('./pages/Channels'));
const ChannelAllocation = lazyRetry(() => import('./pages/panels/ChannelAllocation'));
const ChannelMapping = lazyRetry(() => import('./pages/ChannelMapping'));
const ChannelImport = lazyRetry(() => import('./pages/ChannelImport'));
const ChannelDaily = lazyRetry(() => import('./pages/ChannelDaily'));
import Layout from './components/Layout';
import { ProtectedRoute } from './components/ProtectedRoute';

const AnalyticsDashboard = lazyRetry(() => import('./pages/analytics/AnalyticsDashboard'));
const StoreAnalytics = lazyRetry(() => import('./pages/analytics/StoreAnalytics'));
const UserAnalytics = lazyRetry(() => import('./pages/analytics/UserAnalytics'));
const RealtimeAnalytics = lazyRetry(() => import('./pages/analytics/RealtimeAnalytics'));
const CustomAnalytics = lazyRetry(() => import('./pages/analytics/CustomAnalytics'));
const SalesInsights = lazyRetry(() => import('./pages/analytics/SalesInsights'));
const DeliveryOutcomes = lazyRetry(() => import('./pages/analytics/DeliveryOutcomes'));
const MarketingAnalytics = lazyRetry(() => import('./pages/analytics/MarketingAnalytics'));
const Modules = lazyRetry(() => import('./pages/Modules'));
const PackageBoxes = lazyRetry(() => import('./pages/PackageBoxes'));
const B2B = lazyRetry(() => import('./pages/B2B'));
// PRICING-AUTO (DEC-089): competitive repricing and Google automated discounts.
const Pricing = lazyRetry(() => import('./pages/Pricing'));
const Marketing = lazyRetry(() => import('./pages/Marketing'));
const Billing = lazyRetry(() => import('./pages/Billing'));
// Billing, Product services: product work at the proposal's rates (PSVC-1)
const ProductServices = lazyRetry(() => import('./pages/ProductServices'));
const Inventory = lazyRetry(() => import('./pages/Inventory'));
const VariationEditPage = lazyRetry(() => import('./pages/VariationEditPage'));
const Blogs = lazyRetry(() => import('./pages/Blogs'));
const BlogForm = lazyRetry(() => import('./pages/BlogForm'));
const Returns = lazyRetry(() => import('./pages/Returns'));
const TaxRules = lazyRetry(() => import('./pages/TaxRules'));
const ReturnPolicies = lazyRetry(() => import('./pages/ReturnPolicies'));
const Manufacturers = lazyRetry(() => import('./pages/Manufacturers'));
const VariantLinkGroups = lazyRetry(() => import('./pages/VariantLinkGroups'));
const Vendors = lazyRetry(() => import('./pages/Vendors'));
const VendorForm = lazyRetry(() => import('./pages/VendorForm'));
const SetupWizard = lazyRetry(() => import('./pages/SetupWizard'));
const StoreConfiguration = lazyRetry(() => import('./pages/StoreConfiguration'));
const Wallet = lazyRetry(() => import('./pages/Wallet'));
const Seo = lazyRetry(() => import('./pages/Seo'));
// The organisation across its stores (INTL-ADMIN-1): its dashboard and each store's.
const OrganisationDashboard = lazyRetry(() => import('./pages/organisation/OrganisationDashboard'));
const OrgStoreDashboard = lazyRetry(() => import('./pages/organisation/OrgStoreDashboard'));
// The company's side of a country store's checkout (INTL-ADMIN-CHK-1).
const International = lazyRetry(() => import('./pages/organisation/International'));
// The store app (HMAPP design 60, lane D1): partners, the app's settings and lists, the feed queue, order words.
const Partners = lazyRetry(() => import('./pages/partners/Partners'));
const AppSettings = lazyRetry(() => import('./pages/app/AppSettings'));
const AppAudience = lazyRetry(() => import('./pages/app/AppAudience'));
const AppFeedReview = lazyRetry(() => import('./pages/app/AppFeedReview'));
const CustomerOrdersSettings = lazyRetry(() => import('./pages/app/CustomerOrdersSettings'));
// The store app, round two (HMAPP-3, lane DA): analytics, app offers, the assistant and scan, tracking.
const AppAnalytics = lazyRetry(() => import('./pages/app/AppAnalytics'));
const AppOffers = lazyRetry(() => import('./pages/app/AppOffers'));
const AppNotifications = lazyRetry(() => import('./pages/app/AppNotifications'));
const AppAssistant = lazyRetry(() => import('./pages/app/AppAssistant'));
const AppTracking = lazyRetry(() => import('./pages/app/AppTracking'));

// ERP panels (per-role workspaces)
const AccountingDashboard = lazyRetry(() => import('./pages/panels/AccountingDashboard'));
const Expenses = lazyRetry(() => import('./pages/panels/Expenses'));
const RecurringInvoices = lazyRetry(() => import('./pages/panels/RecurringInvoices'));
const FixedAssets = lazyRetry(() => import('./pages/panels/FixedAssets'));
const TrialBalance = lazyRetry(() => import('./pages/panels/TrialBalance'));
const Journals = lazyRetry(() => import('./pages/panels/Journals'));
const ChartOfAccounts = lazyRetry(() => import('./pages/panels/ChartOfAccounts'));
const OpeningBalances = lazyRetry(() => import('./pages/panels/OpeningBalances'));
const Gstr1 = lazyRetry(() => import('./pages/panels/Gstr1'));
const RateCheck = lazyRetry(() => import('./pages/panels/RateCheck'));
const VendorBills = lazyRetry(() => import('./pages/panels/VendorBills'));
const Payables = lazyRetry(() => import('./pages/panels/Payables'));
const Receivables = lazyRetry(() => import('./pages/panels/Receivables'));
const ProformaInvoices = lazyRetry(() => import('./pages/panels/ProformaInvoices'));
const PaymentsReceived = lazyRetry(() => import('./pages/panels/PaymentsReceived'));
const Dunning = lazyRetry(() => import('./pages/panels/Dunning'));
const CreditControl = lazyRetry(() => import('./pages/panels/CreditControl'));
const Tds = lazyRetry(() => import('./pages/panels/Tds'));
const TcsRegister = lazyRetry(() => import('./pages/panels/TcsRegister'));
const ScheduledJobs = lazyRetry(() => import('./pages/panels/ScheduledJobs'));
const ReportSchedules = lazyRetry(() => import('./pages/panels/ReportSchedules'));
const Reconciliation = lazyRetry(() => import('./pages/panels/Reconciliation'));
const BankRecon = lazyRetry(() => import('./pages/panels/BankRecon'));
const BankRules = lazyRetry(() => import('./pages/panels/BankRules'));
const BankAccounts = lazyRetry(() => import('./pages/panels/BankAccounts'));
const Einvoicing = lazyRetry(() => import('./pages/panels/Einvoicing'));
const AuditTrail = lazyRetry(() => import('./pages/panels/AuditTrail'));
const AccountingSettings = lazyRetry(() => import('./pages/panels/AccountingSettings'));
const InventoryPanelDashboard = lazyRetry(() => import('./pages/panels/InventoryPanelDashboard'));
const InventoryFocus = lazyRetry(() => import('./pages/panels/InventoryFocus'));
const Purchasing = lazyRetry(() => import('./pages/panels/Purchasing'));
const VendorScorecard = lazyRetry(() => import('./pages/panels/VendorScorecard'));
const OrdersPanelDashboard = lazyRetry(() => import('./pages/panels/OrdersPanelDashboard'));
const SalesTeam = lazyRetry(() => import('./pages/panels/SalesTeam'));
const Ewb = lazyRetry(() => import('./pages/panels/Ewb'));
const Quotations = lazyRetry(() => import('./pages/panels/Quotations'));
const SalesDocuments = lazyRetry(() => import('./pages/panels/SalesDocuments'));
const Itc2b = lazyRetry(() => import('./pages/panels/Itc2b'));
const Batches = lazyRetry(() => import('./pages/panels/Batches'));
const WarehouseLayout = lazyRetry(() => import('./pages/panels/WarehouseLayout'));
const PickLists = lazyRetry(() => import('./pages/panels/PickLists'));
const CycleCounts = lazyRetry(() => import('./pages/panels/CycleCounts'));
const LabelsBarcodes = lazyRetry(() => import('./pages/panels/LabelsBarcodes'));
const Reports = lazyRetry(() => import('./pages/panels/Reports'));
const Reorder = lazyRetry(() => import('./pages/panels/Reorder'));
const ErpSection = lazyRetry(() => import('./pages/panels/erp/ErpSection'));
const Gstr3b = lazyRetry(() => import('./pages/panels/Gstr3b'));
const Gstr9 = lazyRetry(() => import('./pages/panels/Gstr9'));
const DocumentLibrary = lazyRetry(() => import('./pages/panels/DocumentLibrary'));
const HsnSummary = lazyRetry(() => import('./pages/panels/HsnSummary'));
const SeriesGaps = lazyRetry(() => import('./pages/panels/SeriesGaps'));
const GstRateCodes = lazyRetry(() => import('./pages/panels/GstRateCodes'));
const FxRates = lazyRetry(() => import('./pages/panels/FxRates'));
const FinancialStatements = lazyRetry(() => import('./pages/panels/FinancialStatements'));
const GeneralLedger = lazyRetry(() => import('./pages/panels/GeneralLedger'));
const Outlets = lazyRetry(() => import('./pages/panels/Outlets'));
const StockTransfers = lazyRetry(() => import('./pages/panels/StockTransfers'));
const Consignment = lazyRetry(() => import('./pages/panels/Consignment'));
const DistributorNetwork = lazyRetry(() => import('./pages/panels/DistributorNetwork'));
const UomSettings = lazyRetry(() => import('./pages/panels/UomSettings'));
const GoodsInLabels = lazyRetry(() => import('./pages/panels/GoodsInLabels'));
const BillOfMaterials = lazyRetry(() => import('./pages/panels/BillOfMaterials'));
const WorkOrders = lazyRetry(() => import('./pages/panels/WorkOrders'));
const Approvals = lazyRetry(() => import('./pages/panels/Approvals'));
const ReturnsRto = lazyRetry(() => import('./pages/panels/ReturnsRto'));
const CodReconciliation = lazyRetry(() => import('./pages/panels/CodReconciliation'));
// The store's money in (PAY-0 §5, lane ADMIN-PAY-1): payment ledger, settlements, payment analytics.
const StorePayments = lazyRetry(() => import('./pages/payments/Payments'));
const StoreSettlements = lazyRetry(() => import('./pages/payments/Settlements'));
const PaymentAnalytics = lazyRetry(() => import('./pages/payments/PaymentAnalytics'));
const PaymentRequests = lazyRetry(() => import('./pages/payments/PaymentRequests'));
const WeightDisputes = lazyRetry(() => import('./pages/panels/WeightDisputes'));
const Refunds = lazyRetry(() => import('./pages/panels/Refunds'));
const WorkflowRules = lazyRetry(() => import('./pages/panels/WorkflowRules'));
const DocumentTemplates = lazyRetry(() => import('./pages/panels/DocumentTemplates'));
const CustomFields = lazyRetry(() => import('./pages/panels/CustomFields'));
const MarketplaceSettlements = lazyRetry(() => import('./pages/panels/MarketplaceSettlements'));
const ScannerShell = lazyRetry(() => import('./pages/scanner/ScannerShell'));
const ScanLookup = lazyRetry(() => import('./pages/scanner/ScanLookup'));
const ScanPutaway = lazyRetry(() => import('./pages/scanner/ScanPutaway'));
const ScanPick = lazyRetry(() => import('./pages/scanner/ScanPick'));
const ScanMove = lazyRetry(() => import('./pages/scanner/ScanMove'));
const ScanCount = lazyRetry(() => import('./pages/scanner/ScanCount'));
const PosSurface = lazyRetry(() => import('./pages/pos/PosSurface'));
const VendorPortal = lazyRetry(() => import('./pages/vendor/VendorPortal'));
const CustomerPortal = lazyRetry(() => import('./pages/customer/CustomerPortal'));
const PartnerPortal = lazyRetry(() => import('./pages/partner/PartnerPortal'));
const SetupGuide = lazyRetry(() => import('./pages/SetupGuide'));
// Help and support: the store's tickets to Growcord (TICKETS-1)
const SupportTickets = lazyRetry(() => import('./pages/support/SupportTickets'));
const SupportTicket = lazyRetry(() => import('./pages/support/SupportTicket'));
// Marketing panel (docs/MARKETING_PANEL.md)
const MarketingDashboard = lazyRetry(() => import('./pages/panels/marketing/MarketingDashboard'));
const MarketingCampaigns = lazyRetry(() => import('./pages/panels/marketing/MarketingCampaigns'));
const MarketingTemplates = lazyRetry(() => import('./pages/panels/marketing/MarketingTemplates'));
const MarketingAudiences = lazyRetry(() => import('./pages/panels/marketing/MarketingAudiences'));
const MarketingAutomation = lazyRetry(() => import('./pages/panels/marketing/MarketingAutomation'));
const AdsManager = lazyRetry(() => import('./pages/panels/marketing/AdsManager'));
const Connections = lazyRetry(() => import('./pages/panels/marketing/Connections'));
const ConnectorCallback = lazyRetry(() => import('./pages/panels/marketing/ConnectorCallback'));
const ConnectorInsights = lazyRetry(() => import('./pages/panels/marketing/ConnectorInsights'));
const GoogleReviews = lazyRetry(() => import('./pages/panels/marketing/GoogleReviews'));
const AdsAiStudio = lazyRetry(() => import('./pages/panels/marketing/AdsAiStudio'));
const MarketingAnalyticsHub = lazyRetry(() => import('./pages/panels/marketing/MarketingAnalyticsHub'));
const MarketingCompliance = lazyRetry(() => import('./pages/panels/marketing/MarketingCompliance'));
const MarketingSettings = lazyRetry(() => import('./pages/panels/marketing/MarketingSettings'));
const AdsOAuthCallback = lazyRetry(() => import('./pages/panels/marketing/AdsOAuthCallback'));
const MarketingPerformance = lazyRetry(() => import('./pages/panels/marketing/MarketingPerformance'));
const GrowthAnalytics = lazyRetry(() => import('./pages/panels/marketing/GrowthAnalytics'));
const MetaHub = lazyRetry(() => import('./pages/panels/marketing/meta/MetaHub'));
// Marketing menu redesign (META-15A): each former Facebook and Instagram tab is a page; the Meta ads screens.
const MetaCatalogPage = lazyRetry(() => import('./pages/panels/marketing/meta/CatalogTab').then((m) => ({ default: m.CatalogPage })));
const MetaInstagramPage = lazyRetry(() => import('./pages/panels/marketing/meta/InstagramTab').then((m) => ({ default: m.InstagramPage })));
const MetaEventsPage = lazyRetry(() => import('./pages/panels/marketing/meta/EventsTab').then((m) => ({ default: m.EventsPage })));
const MetaAdsManager = lazyRetry(() => import('./pages/panels/marketing/meta/ads/AdsManagerPage'));
const MetaCreateAd = lazyRetry(() => import('./pages/panels/marketing/meta/ads/CreateAdPage'));
const MetaAudiences = lazyRetry(() => import('./pages/panels/marketing/meta/ads/AudiencesPage'));
const MetaCreativeLibrary = lazyRetry(() => import('./pages/panels/marketing/meta/ads/CreativeLibraryPage'));
const MetaRulesTests = lazyRetry(() => import('./pages/panels/marketing/meta/ads/RulesTestsPage'));
const MetaAdsAnalytics = lazyRetry(() => import('./pages/panels/marketing/meta/ads/AdsAnalyticsPage'));
// META-15B: Publisher, comments, social insights, the inbox with Messenger and Instagram, its settings, lead forms.
const MetaPublisher = lazyRetry(() => import('./pages/panels/marketing/meta/social/PublisherPage'));
const MetaComments = lazyRetry(() => import('./pages/panels/marketing/meta/social/CommentsPage'));
const MetaSocialInsights = lazyRetry(() => import('./pages/panels/marketing/meta/social/SocialInsightsPage'));
const MarketingInbox = lazyRetry(() => import('./pages/panels/marketing/meta/inbox/InboxPage'));
const MessengerSettings = lazyRetry(() => import('./pages/panels/marketing/meta/inbox/MessengerSettingsPage'));
const MetaLeadForms = lazyRetry(() => import('./pages/panels/marketing/meta/leads/LeadFormsPage'));
// CHATGPT-3: ChatGPT pixels, conversion tracking and the ad account.
const ChatgptAdsPage = lazyRetry(() => import('./pages/panels/marketing/chatgpt/ChatgptAdsPage'));
import { useAuth } from './contexts/AuthContext';
import { ROLE_SURFACE, ErpRole } from './lib/rbac';
import { PRODUCT, IS_SUITE } from './lib/product';
import { GROWSHIP_FAILED_DELIVERY } from './lib/menu';
import RouteGuard from './components/RouteGuard';

/** A full-screen route's own loading frame (it has no Layout to provide one). */
const FullScreenFallback = (
  <div className="flex h-screen items-center justify-center">
    <div className="h-10 w-10 animate-spin rounded-full border-2 border-primary border-t-transparent" />
  </div>
);
const FullScreen: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <React.Suspense fallback={FullScreenFallback}>{children}</React.Suspense>
);

/**
 * Where `/` lands.
 *
 * Device-first roles keep their own surface: scanning and selling at a counter
 * are the whole job, and a dashboard detour is a tap they cannot afford.
 * EVERYONE ELSE now lands on `/dashboard`, which is role-aware in itself
 * (`components/home/RoleHome.tsx`) — it used to bounce through a "workspace"
 * table to one of six panel dashboards, which is how an accountant ended up on
 * a page of charts instead of the invoices waiting for them.
 */
function RoleHome() {
  const { user } = useAuth();
  const surface = ROLE_SURFACE[user?.role as ErpRole];
  if (surface) return <Navigate to={surface} replace />;
  // Single-product build (VITE_PRODUCT) lands on that product's home.
  if (!IS_SUITE) return <Navigate to={PRODUCT.home} replace />;
  return <Navigate to="/dashboard" replace />;
}

/**
 * ORDERS-CHECK-31DEC: staff notices already stored link to `/panel/orders/<id>` and `/panel/messaging/...`; both open
 * the page's real address, the query kept.
 */
const WithoutPanel: React.FC = () => {
  const { pathname, search, hash } = useLocation();
  return <Navigate to={{ pathname: pathname.replace(/^\/panel/, ''), search, hash }} replace />;
};

function App() {
  console.log('📱 Admin Panel: App component rendering...');

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<FullScreen><Login /></FullScreen>} />
        {/* Outside the layout, so the page they open applies its own permission, not the panel's. */}
        <Route path="/panel/orders/:id" element={<WithoutPanel />} />
        <Route path="/panel/messaging/*" element={<WithoutPanel />} />
        {/* Setup wizard — full-screen, no sidebar, still protected */}
        <Route
          path="/setup"
          element={
            <ProtectedRoute>
              <RouteGuard><FullScreen><SetupWizard /></FullScreen></RouteGuard>
            </ProtectedRoute>
          }
        />
        {/* Theme customizer — full-screen Shopify-style live editor */}
        <Route
          path="/themes/:id/customize"
          element={
            <ProtectedRoute>
              <RouteGuard><FullScreen><ThemeCustomizer /></FullScreen></RouteGuard>
            </ProtectedRoute>
          }
        />
        {/* Page visual builder — full-screen Elementor-style editor (GrapesJS) */}
        <Route
          path="/pages/:id/builder"
          element={
            <ProtectedRoute>
              <RouteGuard><FullScreen><PageBuilder /></FullScreen></RouteGuard>
            </ProtectedRoute>
          }
        />
        {/* Warehouse scanner — full-screen mobile workspace (WMS slice 4b) */}
        <Route
          path="/scan"
          element={
            <ProtectedRoute>
              <RouteGuard><FullScreen><ScannerShell /></FullScreen></RouteGuard>
            </ProtectedRoute>
          }
        >
          <Route index element={<FullScreen><ScanLookup /></FullScreen>} />
          <Route path="putaway" element={<FullScreen><ScanPutaway /></FullScreen>} />
          <Route path="pick" element={<FullScreen><ScanPick /></FullScreen>} />
          <Route path="move" element={<FullScreen><ScanMove /></FullScreen>} />
          <Route path="count" element={<FullScreen><ScanCount /></FullScreen>} />
        </Route>
        {/* POS — full-screen counter-sales surface */}
        <Route
          path="/pos"
          element={
            <ProtectedRoute>
              <RouteGuard><FullScreen><PosSurface /></FullScreen></RouteGuard>
            </ProtectedRoute>
          }
        />
        {/* Vendor portal — PUBLIC, no login: the URL token is the access (spec §12) */}
        <Route path="/vendor/:token" element={<FullScreen><VendorPortal /></FullScreen>} />
        {/* Customer portal (B2B statements) — PUBLIC, no login: the URL token is the access (spec §12) */}
        <Route path="/customer/:token" element={<FullScreen><CustomerPortal /></FullScreen>} />
        {/* Franchise/partner portal — PUBLIC, no login: shelf + self-reported sales + money (spec §5/§12) */}
        <Route path="/partner/:token" element={<FullScreen><PartnerPortal /></FullScreen>} />
        <Route
          path="/"
          element={
            <ProtectedRoute>
              <Layout />
            </ProtectedRoute>
          }
        >
          <Route index element={<RoleHome />} />
          <Route path="dashboard" element={<Dashboard />} />
          {/* The organisation's dashboard and each store's (INTL-ADMIN-1): gated by the organisation membership on the
              server, so no store permission here; with the server's switch off they say "Not switched on yet". */}
          <Route path="organisation" element={<OrganisationDashboard />} />
          <Route path="organisation/stores/:storeId" element={<OrgStoreDashboard />} />
          {/* International (INTL-ADMIN-CHK-1): each tab is gated by the permission of its own routes; the server decides. */}
          <Route path="international" element={<International />} />
          {/* ERP panels — separate workspaces per organisational role */}
          <Route path="panel/accounting" element={<AccountingDashboard />} />
          <Route path="panel/accounting/trial-balance" element={<TrialBalance />} />
          <Route path="panel/accounting/chart-of-accounts" element={<ChartOfAccounts />} />
          <Route path="panel/accounting/opening-balances" element={<OpeningBalances />} />
          <Route path="panel/accounting/journals" element={<Journals />} />
          <Route path="panel/accounting/statements" element={<FinancialStatements />} />
          <Route path="panel/accounting/general-ledger" element={<GeneralLedger />} />
          <Route path="panel/accounting/gstr1" element={<Gstr1 />} />
          <Route path="panel/accounting/gstr3b" element={<Gstr3b />} />
          <Route path="panel/accounting/gstr9" element={<Gstr9 />} />
          <Route path="panel/accounting/hsn-summary" element={<HsnSummary />} />
          <Route path="panel/accounting/series-gaps" element={<SeriesGaps />} />
          <Route path="panel/accounting/rate-check" element={<RateCheck />} />
          <Route path="panel/accounting/rate-codes" element={<GstRateCodes />} />
          <Route path="panel/accounting/fx" element={<FxRates />} />
          <Route path="panel/accounting/bills" element={<VendorBills />} />
          <Route path="panel/accounting/payables" element={<Payables />} />
          <Route path="panel/accounting/receivables" element={<Receivables />} />
          <Route path="panel/accounting/payments-received" element={<PaymentsReceived />} />
          <Route path="panel/accounting/proforma" element={<ProformaInvoices />} />
          <Route path="panel/accounting/recurring-invoices" element={<RecurringInvoices />} />
          <Route path="panel/accounting/dunning" element={<Dunning />} />
          <Route path="panel/customers/credit" element={<CreditControl />} />
          <Route path="panel/accounting/reconciliation" element={<Reconciliation />} />
          <Route path="panel/accounting/expenses" element={<Expenses />} />
          <Route path="panel/accounting/assets" element={<FixedAssets />} />
          <Route path="panel/accounting/tds" element={<Tds />} />
          <Route path="panel/accounting/tcs" element={<TcsRegister />} />
          <Route path="panel/accounting/scheduled-jobs" element={<ScheduledJobs />} />
          <Route path="panel/accounting/report-schedules" element={<ReportSchedules />} />
          <Route path="panel/accounting/bank-accounts" element={<BankAccounts />} />
          <Route path="panel/accounting/bank-recon" element={<BankRecon />} />
          <Route path="panel/accounting/bank-rules" element={<BankRules />} />
          <Route path="panel/accounting/einvoicing" element={<Einvoicing />} />
          <Route path="panel/accounting/audit" element={<AuditTrail />} />
          <Route path="panel/accounting/settings" element={<AccountingSettings />} />
          <Route path="panel/accounting/documents" element={<DocumentLibrary />} />
          <Route path="panel/accounting/itc" element={<Itc2b />} />
          <Route path="panel/inventory" element={<InventoryPanelDashboard />} />
          <Route path="panel/inventory/focus" element={<InventoryFocus />} />
          <Route path="panel/inventory/focus/:tab" element={<InventoryFocus />} />
          <Route path="panel/inventory/purchasing" element={<Purchasing />} />
          <Route path="panel/inventory/batches" element={<Batches />} />
          <Route path="panel/inventory/wms" element={<WarehouseLayout />} />
          <Route path="panel/inventory/pick-lists" element={<PickLists />} />
          <Route path="panel/inventory/counts" element={<CycleCounts />} />
          <Route path="panel/inventory/labels" element={<LabelsBarcodes />} />
          <Route path="panel/inventory/reports" element={<Reports />} />
          <Route path="panel/inventory/reorder" element={<Reorder />} />
          {/* The distributor ERP: connections, mapping, and store stock set from it hourly (DEC-068). */}
          <Route path="panel/inventory/erp/*" element={<ErpSection />} />
          <Route path="panel/inventory/outlets" element={<Outlets />} />
          <Route path="panel/inventory/transfers" element={<StockTransfers />} />
          <Route path="panel/inventory/consignment" element={<Consignment />} />
          <Route path="panel/inventory/network" element={<DistributorNetwork />} />
          <Route path="panel/inventory/uom" element={<UomSettings />} />
          <Route path="panel/inventory/goods-in" element={<GoodsInLabels />} />
          <Route path="panel/inventory/bom" element={<BillOfMaterials />} />
          <Route path="panel/inventory/work-orders" element={<WorkOrders />} />
          <Route path="panel/inventory/approvals" element={<Approvals />} />
          <Route path="panel/purchasing" element={<Purchasing />} />
          <Route path="panel/purchasing/scorecard" element={<VendorScorecard />} />
          <Route path="panel/orders" element={<OrdersPanelDashboard />} />
          {/* Sales attribution + staff activity (mig 151) — reports.read */}
          <Route path="panel/orders/sales-team" element={<SalesTeam />} />
          <Route path="panel/orders/ewb" element={<Ewb />} />
          <Route path="panel/orders/quotations" element={<Quotations />} />
          <Route path="panel/orders/documents" element={<SalesDocuments />} />
          <Route path="panel/orders/rto" element={<ReturnsRto />} />
          <Route path="panel/orders/cod-recon" element={<CodReconciliation />} />
          {/* money in: payments → settlements → analytics, linked both ways with orders and COD payouts (PAY-0 §5) */}
          <Route path="panel/orders/payments" element={<StorePayments />} />
          <Route path="panel/orders/payments/settlements" element={<StoreSettlements />} />
          <Route path="panel/orders/payments/settlements/:settlementId" element={<StoreSettlements />} />
          <Route path="panel/orders/payments/analytics" element={<PaymentAnalytics />} />
          <Route path="panel/orders/payments/requests" element={<PaymentRequests />} />
          <Route path="panel/orders/weight-disputes" element={<WeightDisputes />} />
          {/* managed refund pipeline (081): request → approve → send → confirmed */}
          <Route path="panel/orders/refunds" element={<Refunds />} />
          <Route path="panel/orders/automation-rules" element={<WorkflowRules />} />
          <Route path="panel/settings/templates" element={<DocumentTemplates />} />
          <Route path="panel/settings/custom-fields" element={<CustomFields />} />
          <Route path="panel/accounting/settlements" element={<MarketplaceSettlements />} />
          <Route path="setup-guide" element={<SetupGuide />} />
          <Route path="support" element={<SupportTickets />} />
          <Route path="support/:id" element={<SupportTicket />} />
          {/* Marketing panel — module-gated (marketing); ads pages also need ads_management */}
          <Route path="panel/marketing" element={<MarketingDashboard />} />
          <Route path="panel/marketing/performance" element={<MarketingPerformance />} />
          <Route path="panel/marketing/growth" element={<GrowthAnalytics />} />
          <Route path="panel/marketing/campaigns" element={<MarketingCampaigns />} />
          {/* One dedicated panel per channel (sms | whatsapp | email | push) —
              same component, which reads :channel and locks itself to it. */}
          <Route path="panel/marketing/campaigns/:channel" element={<MarketingCampaigns />} />
          <Route path="panel/marketing/templates" element={<MarketingTemplates />} />
          <Route path="panel/marketing/audiences" element={<MarketingAudiences />} />
          <Route path="panel/marketing/automation" element={<MarketingAutomation />} />
          <Route path="panel/marketing/ads" element={<AdsManager />} />
          {/* Audiences: Meta audiences, plus the consented customer lists (AdsAudiences) as its second tab. */}
          <Route path="panel/marketing/ads/audiences" element={<MetaAudiences />} />
          <Route path="panel/marketing/ads/manager" element={<MetaAdsManager />} />
          <Route path="panel/marketing/ads/create" element={<MetaCreateAd />} />
          <Route path="panel/marketing/ads/library" element={<MetaCreativeLibrary />} />
          <Route path="panel/marketing/ads/rules" element={<MetaRulesTests />} />
          <Route path="panel/marketing/ads/analytics" element={<MetaAdsAnalytics />} />
          <Route path="panel/marketing/ads/leads" element={<MetaLeadForms />} />
          <Route path="panel/marketing/social/publisher" element={<MetaPublisher />} />
          <Route path="panel/marketing/social/comments" element={<MetaComments />} />
          <Route path="panel/marketing/social/insights" element={<MetaSocialInsights />} />
          <Route path="panel/marketing/inbox" element={<MarketingInbox />} />
          <Route path="panel/marketing/inbox/settings" element={<MessengerSettings />} />
          <Route path="panel/marketing/ads/oauth/callback" element={<AdsOAuthCallback />} />
          {/* Connector platform (migration 114) — one identity per provider, many services. */}
          <Route path="panel/marketing/connections" element={<Connections />} />
          <Route path="panel/marketing/connections/callback" element={<ConnectorCallback />} />
          <Route path="panel/marketing/connections/insights" element={<ConnectorInsights />} />
          {/* Google Business Profile reviews — gated on the `connectors` module
              because the sync lives on the connector identity; the PUBLIC
              storefront read is gated on `reviews` instead (routes/reviews.ts). */}
          <Route path="panel/marketing/google-reviews" element={<GoogleReviews />} />
          <Route path="panel/marketing/ads/ai-studio" element={<AdsAiStudio />} />
          <Route path="panel/marketing/analytics" element={<MarketingAnalyticsHub />} />
          <Route path="panel/marketing/compliance" element={<MarketingCompliance />} />
          <Route path="panel/marketing/settings" element={<MarketingSettings />} />
          {/* Facebook and Instagram (META-0): setup here; an old `?tab=` link lands on the page that tab became. */}
          <Route path="panel/marketing/meta" element={<MetaHub />} />
          <Route path="panel/marketing/meta/catalog" element={<MetaCatalogPage />} />
          <Route path="panel/marketing/meta/instagram" element={<MetaInstagramPage />} />
          <Route path="panel/marketing/meta/events" element={<MetaEventsPage />} />
          <Route path="panel/marketing/chatgpt" element={<ChatgptAdsPage />} />
          <Route path="analytics" element={<Navigate to="/analytics/dashboard" replace />} />
          <Route path="analytics/dashboard" element={<AnalyticsDashboard />} />
          <Route path="analytics/store" element={<StoreAnalytics />} />
          <Route path="analytics/users" element={<UserAnalytics />} />
          <Route path="analytics/realtime" element={<RealtimeAnalytics />} />
          <Route path="analytics/insights" element={<SalesInsights />} />
          <Route path="analytics/outcomes" element={<DeliveryOutcomes />} />
          <Route path="analytics/custom" element={<CustomAnalytics />} />
          <Route path="analytics/marketing" element={<MarketingAnalytics />} />
          <Route path="analytics/app" element={<AppAnalytics />} />
          <Route path="products" element={<Products />} />
          <Route path="products/import-export" element={<ProductImportExport />} />
          <Route path="products/listing-import" element={<ProductListingImport />} />
          <Route path="launch" element={<LaunchChecklist />} />
          <Route path="products/new" element={<ProductForm />} />
          <Route path="products/:id/edit" element={<ProductForm />} />
          <Route path="products/:id/sections" element={<ProductSectionsManager />} />
          <Route path="products/:productSlug/variations/:variationKey/edit" element={<VariationEditPage />} />
          <Route path="products/bundles" element={<Bundles />} />
          <Route path="products/bundles/new" element={<BundleForm />} />
          <Route path="products/bundles/:id/edit" element={<BundleForm />} />
          <Route path="products/categories" element={<Categories />} />
          <Route path="products/brands" element={<Brands />} />
          <Route path="products/companies" element={<Companies />} />
          <Route path="products/attributes" element={<Attributes />} />
          <Route path="products/tags" element={<Tags />} />
          <Route path="products/size-charts" element={<SizeCharts />} />
          <Route path="products/specifications" element={<Specifications />} />
          <Route path="products/specifications/new" element={<SpecificationForm />} />
          <Route path="products/specifications/:id/edit" element={<SpecificationForm />} />
          <Route path="products/tags/:id/edit" element={<TagForm />} />
          <Route path="products/tags/new" element={<TagForm />} />
          <Route path="gallery" element={<Gallery />} />
          <Route path="orders" element={<Orders />} />
          <Route path="orders/new" element={<ManualOrderCreate />} />
          <Route path="orders/abandoned-carts" element={<AbandonedCarts />} />
          <Route path="orders/abandoned-carts/:id" element={<AbandonedCartDetail />} />
          <Route path="orders/:id" element={<OrderDetail />} />
          <Route path="shipments" element={<Shipments />} />
          <Route path="shipments/from-file" element={<ShipFromFile />} />
          <Route path="shipments/entered-by-hand" element={<ManualParcels />} />
          {/* Growcord Ship: one sidebar entry, its pages as tabs in GrowshipLayout (each address and ?tab= kept), and
              redirects to the pages that live elsewhere in the admin. Gates: lib/menu.ts EXTRA_ROUTES. */}
          <Route path="growship" element={<GrowshipLayout />}>
            <Route index element={<GrowshipOverview />} />
            <Route
              path="shipments"
              element={(
                // Its own key, so going between this board and Orders' Shipments starts each one afresh.
                <Shipments
                  key="growship"
                  fixedProvider="growcord_ship"
                  title="Growcord Ship shipments"
                  intro="Parcels booked through Growcord Ship. Open one to see its charges and its courier events."
                />
              )}
            />
            <Route path="bulk" element={<GrowshipBulk />} />
            <Route path="wallet" element={<GrowshipWallet />} />
            <Route path="billing" element={<GrowshipBilling />} />
            {/* COD-RTO-1: the COD remittance page (cycle, where COD goes, due days) with COD-PAY-1's statements. */}
            <Route path="cod" element={<GrowshipCodRemittance />} />
            <Route path="rates" element={<GrowshipRates />} />
            <Route path="pickups" element={<GrowshipPickups />} />
            <Route path="failed-delivery" element={<Navigate to={GROWSHIP_FAILED_DELIVERY.opens} replace />} />
            <Route path="rto" element={<Navigate to="/panel/orders/rto" replace />} />
            {/* GS-FEAT-1 F5: Growcord Ship's own weight charges, to fight or accept. */}
            <Route path="weight-disputes" element={<Navigate to="/panel/orders/weight-disputes?courier=growcord_ship" replace />} />
            {/* GS-FEAT-1 F4: Growcord Ship's own COD payouts to the store, and the cash it still holds. */}
            <Route path="cod-payouts" element={<Navigate to="/panel/orders/cod-recon?courier=growcord_ship" replace />} />
            <Route path="settings" element={<Navigate to="/settings/shipping" replace />} />
            <Route path="pickup-locations" element={<Navigate to="/warehouses" replace />} />
          </Route>
          <Route path="customers" element={<Customers />} />
          <Route path="customers/duplicates" element={<CustomerDuplicates />} />
          {/* The old Users page listed the staff a second time: the staff are managed at Settings, Staff and access. */}
          <Route path="users" element={<Navigate to="/settings/staff" replace />} />
          {/* UserDetail is a CUSTOMER profile (orders, addresses, lifetime
              value) — it reads /customers/:id. Served at both paths so old
              links keep working; /customers/:id is the one the UI links to. */}
          <Route path="customers/:id" element={<UserDetail />} />
          <Route path="users/:id" element={<UserDetail />} />
          <Route path="logs" element={<Logs />} />
          <Route path="faqs" element={<FAQs />} />
          <Route path="reviews" element={<Reviews />} />
          <Route path="questions" element={<ProductQA />} />
          <Route path="wishlists" element={<Wishlist />} />
          <Route path="coupons" element={<Coupons />} />
          <Route path="coupons/new" element={<CouponForm />} />
          <Route path="coupons/:id/edit" element={<CouponForm />} />
          <Route path="appearance" element={<Navigate to="/appearance/pages" replace />} />
          <Route path="appearance/menus" element={<AppearanceMenus />} />
          <Route path="appearance/banners" element={<AppearanceBanners />} />
          <Route path="appearance/pages" element={<Pages />} />
          <Route path="appearance/style" element={<AppearanceStyle />} />
          <Route path="appearance/themes" element={<Themes />} />
          <Route path="appearance/products" element={<AppearanceProducts />} />
          <Route path="appearance/trust-badges" element={<TrustBadges />} />
          <Route path="pages" element={<Navigate to="/appearance/pages" replace />} />
          <Route path="pages/new" element={<PageForm />} />
          <Route path="pages/:id/edit" element={<PageForm />} />
          <Route
            path="leads"
            element={
              
                <Leads />
              
            }
          />
          <Route path="settings" element={<SettingsCenter />} />
          <Route path="settings/directory" element={<Settings />} />
          <Route path="settings/store-config" element={<StoreConfiguration />} />
          <Route path="settings/staff" element={<Staff />} />
          <Route path="settings/general" element={<Navigate to="/appearance/style" replace />} />
          <Route path="settings/api-integrations" element={<ApiIntegrationSettings />} />
          <Route path="settings/contact" element={<ContactSettings />} />
          <Route path="settings/payment-discount" element={<PaymentDiscountSettings />} />
          <Route path="settings/payment-gateways" element={<PaymentGatewaySettings />} />
          <Route path="settings/sms-templates" element={<SmsTemplates />} />
          {/* Messaging — one place per channel (MSG-0); the old pages above stay until the owner approves. */}
          <Route path="messaging" element={<Navigate to="/messaging/notifications" replace />} />
          <Route path="messaging/notifications" element={<MessagingNotifications />} />
          <Route path="messaging/whatsapp" element={<MessagingWhatsApp />} />
          <Route path="messaging/email" element={<MessagingEmail />} />
          <Route path="messaging/sms" element={<MessagingSms />} />
          <Route path="messaging/cart-recovery" element={<MessagingCartRecovery />} />
          <Route path="messaging/retention" element={<MessagingRetention />} />
          <Route path="settings/cart-recovery-automation" element={<CartRecoveryAutomation />} />
          <Route path="settings/gst" element={<GstSettings />} />
          <Route path="settings/markets" element={<Markets />} />
          <Route path="settings/order-numbering" element={<OrderNumbering />} />
          <Route path="settings/invoice" element={<InvoiceSettings />} />
          <Route path="settings/shipping" element={<ShippingSettings />} />
          <Route path="settings/modules" element={<Modules />} />
          <Route path="settings/packages" element={<PackageBoxes />} />
          <Route path="settings/wallet" element={<Wallet />} />
          <Route path="seo" element={<Seo />} />
          <Route path="settings/billing" element={<Billing />} />
          <Route path="settings/billing/product-services" element={<ProductServices />} />
          <Route path="settings/app" element={<AppSettings />} />
          <Route path="settings/app/audience" element={<AppAudience />} />
          <Route path="settings/app/assistant" element={<AppAssistant />} />
          <Route path="settings/app/tracking" element={<AppTracking />} />
          <Route path="settings/customer-orders" element={<CustomerOrdersSettings />} />
          <Route path="warehouses" element={<Warehouses />} />
          <Route path="inventory" element={<Inventory />} />
          <Route path="b2b" element={<B2B />} />
          <Route path="partners" element={<Partners />} />
          <Route path="app/feed" element={<AppFeedReview />} />
          <Route path="app/offers" element={<AppOffers />} />
          <Route path="app/notifications" element={<AppNotifications />} />
          <Route path="channels" element={<Channels />} />
          <Route path="channels/allocation" element={<ChannelAllocation />} />
          <Route path="channels/mapping" element={<ChannelMapping />} />
          <Route path="channels/import" element={<ChannelImport />} />
          <Route path="channels/daily" element={<ChannelDaily />} />
          <Route path="marketing" element={<Marketing />} />
          <Route path="blogs" element={<Blogs />} />
          <Route path="blogs/new" element={<BlogForm />} />
          <Route path="blogs/:id/edit" element={<BlogForm />} />
          <Route path="returns" element={<Returns />} />
          <Route path="settings/tax-rules" element={<TaxRules />} />
          <Route path="settings/return-policies" element={<ReturnPolicies />} />
          <Route path="settings/manufacturers" element={<Manufacturers />} />
          <Route path="products/variant-link-groups" element={<VariantLinkGroups />} />
          {/* Pricing: /pricing/discovery is the settings registry's page for pricingDiscovery. */}
          <Route path="pricing" element={<Pricing />} />
          <Route path="pricing/:tab" element={<Pricing />} />
          <Route path="vendors" element={<Vendors />} />
          <Route path="vendors/new" element={<VendorForm />} />
          <Route path="vendors/:id/edit" element={<VendorForm />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;

