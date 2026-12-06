/**
 * The sidebar's "Organisation" entry (INTL-ADMIN-1). Not a row of `lib/menu.ts`: that table gates by this store's
 * staff permissions and modules, while the organisation dashboard is gated by the person's organisation membership
 * and by the server's international switch. So it shows only when the organisation routes answer for this session
 * (`useOrgScope` is `on`); otherwise the sidebar is exactly as before.
 */
import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Building2 } from 'lucide-react';
import { SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';
import { useOrgScope } from '@/hooks/useOrgScope';
import { ORG_PATH } from './ScopeSwitcher';

export const OrgNavItem: React.FC<{ onNavigate: () => void }> = ({ onNavigate }) => {
  const scope = useOrgScope();
  const { pathname } = useLocation();
  // As the header's switcher: nothing unless the routes answer with at least one store (review 1 N8).
  if (scope.kind !== 'on' || scope.data.stores.length === 0) return null;
  const active = pathname === ORG_PATH || pathname.startsWith(`${ORG_PATH}/`);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip="Every store of the organisation: figures, orders and warehouses">
        <Link to={ORG_PATH} onClick={onNavigate} data-sidebar-organisation>
          <Building2 />
          <span>Organisation</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
};

export default OrgNavItem;
