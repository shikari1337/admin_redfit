import React, { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { SlidersHorizontal, Target } from 'lucide-react';
import { Page, PageHeader, Btn, TabBar, SelectInput } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { useAuth } from '@/contexts/AuthContext';
import { useInventoryLock } from '@/hooks/useInventoryLock';
import StockDetailDrawer from '@/components/inventory/StockDetailDrawer';
import FocusList from '@/components/inventory/focus/FocusList';
import SearchDemand from '@/components/inventory/focus/SearchDemand';
import FocusDrawer from '@/components/inventory/focus/FocusDrawer';
import KnobsDialog from '@/components/inventory/focus/KnobsDialog';
import { FOCUS_ROUTE, WINDOW_CHOICES, searchDemandLink, useFocusKnobs, type FocusRow } from '@/lib/inventoryFocus';

/**
 * Product focus (INV-FOCUS-1, owner 23 Dec 2026): which products matter now and what to do about each, from sales,
 * stock, visits and searches. Two tabs: the products in their focus groups, and search demand (`?tab=search`).
 * One product opens in a drawer; its stock opens the Stock levels drawer.
 */
const TABS = [
  { key: 'list', label: 'Products' },
  { key: 'search', label: 'Search demand' },
] as const;

const InventoryFocus: React.FC = () => {
  const { canAccess } = useAuth();
  const lotsOn = canAccess('batches');
  // One set of thresholds for both tabs and the drawer: reads send only what was changed on this visit.
  const knobState = useFocusKnobs();
  const { knobs, answered } = knobState;
  const navigate = useNavigate();
  const params = useParams();
  const [sp] = useSearchParams();
  const tab = (params.tab ?? sp.get('tab')) === 'search' ? 'search' : 'list';
  const [open, setOpen] = useState<{ sku: string; row: FocusRow | null } | null>(null);
  const [stockFor, setStockFor] = useState<string | null>(null);
  const [knobsOpen, setKnobsOpen] = useState(false);
  const lock = useInventoryLock();
  const fromErp = lock.locked && String(lock.state?.source ?? '').startsWith('erp:');
  const erpName = lock.label === 'the ERP' ? 'your ERP' : lock.label;

  // The days counted, once an answer has said them; any other saved number is offered too.
  const days = knobs.window_days;
  const windows = Array.from(new Set<number>(days === undefined ? WINDOW_CHOICES : [...WINDOW_CHOICES, days])).sort((a, b) => a - b);

  return (
    <Page>
      <PageHeader
        icon={Target}
        title="Product focus"
        description={<>
          Which products matter now, and what to do about each, from sales, stock, visits and searches.
          {fromErp ? ` Stock comes from ${erpName} every hour.` : ''}
        </>}
        actions={(
          <>
            <SelectInput aria-label="Days counted" value={days ?? ''} disabled={days === undefined}
              onChange={(e) => knobState.tryForVisit({ window_days: Number(e.target.value) })}>
              {days === undefined && <option value="">Days counted</option>}
              {windows.map((d) => <option key={d} value={d}>Last {d} days</option>)}
            </SelectInput>
            <Btn variant="outline" onClick={() => setKnobsOpen(true)} disabled={!answered}>
              <SlidersHorizontal /> Thresholds
            </Btn>
          </>
        )}
      />

      {knobState.local && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
          <span className="flex items-center gap-1">
            These numbers are tried on this visit and not saved.
            <InfoTip text="Open Thresholds and choose Save for the store to keep them for everyone." />
          </span>
          <Btn variant="ghost" size="sm" onClick={knobState.dropVisit}>Use the store&apos;s numbers</Btn>
        </div>
      )}

      <TabBar tabs={TABS} active={tab}
        onChange={(k) => navigate(k === 'search' ? searchDemandLink() : FOCUS_ROUTE)} />

      {tab === 'list'
        ? <FocusList state={knobState} lotsOn={lotsOn} onOpen={(row) => setOpen({ sku: row.sku, row })} />
        : <SearchDemand state={knobState} onOpenSku={(sku) => setOpen({ sku, row: null })} />}

      <FocusDrawer sku={open?.sku ?? null} row={open?.row ?? null} state={knobState} lotsOn={lotsOn}
        onClose={() => setOpen(null)}
        onStock={(id) => { setOpen(null); setStockFor(id); }} />
      <StockDetailDrawer variationId={stockFor} onClose={() => setStockFor(null)} lockedWhy={lock.why} />
      <KnobsDialog open={knobsOpen} onClose={() => setKnobsOpen(false)} state={knobState} />
    </Page>
  );
};

export default InventoryFocus;
