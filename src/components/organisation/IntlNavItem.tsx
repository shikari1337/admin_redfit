/**
 * The sidebar's "International" entry (INTL-ADMIN-CHK-1). Not a row of `lib/menu.ts`, for the reason `OrgNavItem`
 * gives: it shows by a fact about the organisation (this store is a home store with a country store under it) as well
 * as by permission, so every other store's sidebar is exactly as before.
 */
import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Globe2 } from 'lucide-react';
import { SidebarMenuButton, SidebarMenuItem } from '@/components/ui/sidebar';
import { useIntlAccess } from '@/hooks/useIntlAccess';

export const INTL_PATH = '/international';

export const IntlNavItem: React.FC<{ onNavigate: () => void }> = ({ onNavigate }) => {
  const access = useIntlAccess();
  const { pathname } = useLocation();
  if (!access.show) return null;
  const active = pathname === INTL_PATH || pathname.startsWith(`${INTL_PATH}/`);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} tooltip="Country stores: orders to check, export stock, prices, payments, returns policy and legal basis">
        <Link to={INTL_PATH} onClick={onNavigate} data-sidebar-international>
          <Globe2 />
          <span>International</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
};

export default IntlNavItem;
