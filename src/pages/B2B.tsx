import { useSearchParams } from 'react-router-dom';
import { ListHeader } from '../components/sales/ListChrome';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Inbox, Users, Layers, Tags, Settings, Briefcase, FileQuestion } from 'lucide-react';
import B2BPriceLists from '../components/b2b/B2BPriceLists';
import B2BSettings from '../components/b2b/B2BSettings';
import B2BApplications from '../components/b2b/B2BApplications';
import B2BCustomers from '../components/b2b/B2BCustomers';
import B2BTiers from '../components/b2b/B2BTiers';
import B2BBusinessTypes from '../components/b2b/B2BBusinessTypes';
import B2BQuotes from '../components/b2b/B2BQuotes';

type Tab = 'applications' | 'customers' | 'quotes' | 'business-types' | 'tiers' | 'price-lists' | 'settings';
const TABS: readonly Tab[] = ['applications', 'customers', 'quotes', 'business-types', 'tiers', 'price-lists', 'settings'];

/**
 * B2B management.
 *
 * A store's B2B "accounts" are simply its APPROVED CUSTOMERS: the grant lives on
 * public.customer_store_profiles (is_b2b + b2b_tier), which is what the pricing
 * waterfall reads. The old standalone Accounts/Quotes tabs modelled a parallel,
 * unused set of tables and drove no pricing, so they were removed.
 *
 * Per-product and per-account prices are set on the PRODUCT form
 * (components/product/ProductB2BPricing.tsx).
 *
 * The tab follows `?tab=` (USERS-1 S7), so a link can open one: the customer page sends
 * `?tab=customers&customer=<id>` (open that account) or `&add=<id>` (Add with them picked).
 */
export default function B2B() {
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab') as Tab | null;
  const activeTab: Tab = asked && TABS.includes(asked) ? asked : 'applications';
  // A tab change keeps the page's other query keys, except the customer tab's one-time `customer` and `add`.
  const setActiveTab = (tab: Tab) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    next.set('tab', tab);
    next.delete('customer');
    next.delete('add');
    return next;
  }, { replace: true });

  return (
    <div className="space-y-4">
      <ListHeader
        title="Wholesale (B2B)"
        purpose="Business applications, the wholesale accounts you approved, and the tiers and price lists they buy at."
      />

      <Tabs value={activeTab} onValueChange={(val) => setActiveTab(val as Tab)} className="w-full">
        <TabsList className="mb-4 max-w-full justify-start overflow-x-auto">
          <TabsTrigger value="applications" className="gap-2">
            <Inbox className="h-4 w-4" />
            Applications
          </TabsTrigger>
          <TabsTrigger value="customers" className="gap-2">
            <Users className="h-4 w-4" />
            Customers
          </TabsTrigger>
          <TabsTrigger value="quotes" className="gap-2">
            <FileQuestion className="h-4 w-4" />
            Quotes
          </TabsTrigger>
          <TabsTrigger value="business-types" className="gap-2">
            <Briefcase className="h-4 w-4" />
            Business types
          </TabsTrigger>
          <TabsTrigger value="tiers" className="gap-2">
            <Layers className="h-4 w-4" />
            Plans &amp; Tiers
          </TabsTrigger>
          <TabsTrigger value="price-lists" className="gap-2">
            <Tags className="h-4 w-4" />
            Price Lists
          </TabsTrigger>
          <TabsTrigger value="settings" className="gap-2">
            <Settings className="h-4 w-4" />
            Settings
          </TabsTrigger>
        </TabsList>

        <Card>
          <CardContent className="p-3 sm:p-6">
            <TabsContent value="applications" className="m-0 border-0 p-0">
              <B2BApplications />
            </TabsContent>

            <TabsContent value="customers" className="m-0 border-0 p-0">
              <B2BCustomers />
            </TabsContent>

            {/* HMAPP-T6 (B11): quote requests from the app, and the apply form's business types. */}
            <TabsContent value="quotes" className="m-0 border-0 p-0">
              <B2BQuotes />
            </TabsContent>

            <TabsContent value="business-types" className="m-0 border-0 p-0">
              <B2BBusinessTypes />
            </TabsContent>

            <TabsContent value="tiers" className="m-0 border-0 p-0">
              <B2BTiers />
            </TabsContent>

            <TabsContent value="price-lists" className="m-0 border-0 p-0">
              <B2BPriceLists />
            </TabsContent>

            <TabsContent value="settings" className="m-0 border-0 p-0 pt-4">
              <B2BSettings />
            </TabsContent>
          </CardContent>
        </Card>
      </Tabs>
    </div>
  );
}
