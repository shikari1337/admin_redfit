/**
 * INTERNATIONAL: the screens a company needs to run a country store's checkout (INTL-ADMIN-CHK-1, lane A-CHK-1; owner
 * 7 Dec 2026: "use singlar growcord checkout like we planned so it support multi currency multi country multi national
 * chcekout system"). One entry, tabs in the lead's order: Orders to check, Export stock, Prices, Payments, Returns
 * policy, Legal basis (INTL-ADMIN-BASIS-1). Each tab is shown by the permission of the routes that fill it (`useIntlAccess`), and only the tab that is
 * shown is mounted, so nothing is read, written or polled for a tab nobody has open.
 *
 * Every list is empty until a country store sells; the server refuses live money for country stores until a person records
 * the decision (Payments, Live payments) and, on a live home store, a 3-D Secure record exists.
 */
import React, { useState } from 'react';
import { Globe2 } from 'lucide-react';
import { Page, PageHeader, TabBar } from '@/components/erp';
import { Loading } from '@/pages/panels/erp/shared';
import { useIntlAccess, type IntlTabKey } from '@/hooks/useIntlAccess';
import { useOrgScope } from '@/hooks/useOrgScope';
import { ReadFailure } from '@/components/organisation/OrgParts';
import { OrdersToCheck } from '@/components/international/OrdersToCheck';
import { ExportStock } from '@/components/international/ExportStock';
import { Prices } from '@/components/international/Prices';
import { Payments } from '@/components/international/Payments';
import { ReturnsPolicy } from '@/components/international/ReturnsPolicy';
import { LegalBasis } from '@/components/international/LegalBasis';
import { ProductFacts } from '@/components/international/facts/ProductFacts';
import type { OrgStore } from '@/lib/v2/org';

const ABOUT = 'The steps a person of the company takes before a country store can sell: check a first order, mark stock fit for export, set prices and payments, state the returns policy, hold the signed risk papers, and key the product facts.';

/** The tabs that have a screen, by key (a tab without one is not offered). */
const VIEWS: Partial<Record<IntlTabKey, React.FC<{ stores: readonly OrgStore[] }>>> = {
  orders: OrdersToCheck,
  stock: ExportStock,
  prices: Prices,
  payments: Payments,
  returns: ReturnsPolicy,
  legal: LegalBasis,
  facts: ProductFacts,
};

const International: React.FC = () => {
  const scope = useOrgScope();
  const access = useIntlAccess();
  const tabs = access.tabs.filter((t) => VIEWS[t.key]);
  const [picked, setPicked] = useState<IntlTabKey | null>(null);
  const active = tabs.find((t) => t.key === picked)?.key ?? tabs[0]?.key ?? null;
  const View = active ? VIEWS[active] : undefined;
  return (
    <Page>
      <PageHeader icon={Globe2} title="International" description={ABOUT} />
      {scope.kind === 'loading' && <Loading label="Reading the organisation's stores" />}
      {scope.kind === 'failed' && <ReadFailure error={scope.error} what="International" onRetry={scope.retry} />}
      {scope.kind === 'on' && !access.show && (
        <p className="text-sm text-gray-700">
          {!access.home
            ? 'This page belongs to a home store that has country stores under it. Open it from the home store\'s admin.'
            : access.countryStores.length === 0
              ? 'This store has no country store yet. This page fills in once one is opened.'
              : 'Your role holds none of the permissions these tabs need.'}
        </p>
      )}
      {access.show && View && (
        <>
          <TabBar tabs={tabs} active={active as string} onChange={(k) => setPicked(k as IntlTabKey)} />
          <View stores={access.countryStores} />
        </>
      )}
    </Page>
  );
};

export default International;
