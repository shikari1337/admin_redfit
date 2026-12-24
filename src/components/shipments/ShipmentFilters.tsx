import React from 'react';
import { Info, Search } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/**
 * Every value the Status picker offers. The board (pages/Shipments.tsx) opens a value that has its own tab on that
 * tab, and filters by any other value exactly on All booked, so the picker and the board read this one list.
 */
export const STATUS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'picked_up,in_transit,out_for_delivery', label: 'On the way' },
  { value: 'pending', label: 'Pending' },
  { value: 'pickup_scheduled', label: 'Pickup Scheduled' },
  { value: 'picked_up', label: 'Picked Up' },
  { value: 'in_transit', label: 'In Transit' },
  { value: 'out_for_delivery', label: 'Out for Delivery' },
  { value: 'ndr_failed_delivery', label: 'Failed Delivery (NDR)' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'rto_in_transit', label: 'RTO In Transit' },
  { value: 'rto_delivered', label: 'RTO Delivered' },
  { value: 'rto_failed', label: 'RTO Failed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'returned', label: 'Returned' },
];

/**
 * The board's filters: status (a tab sets it too; picking one here narrows the list the same way, as staff
 * used it until 23 Nov 2026 to pull every Pickup Scheduled parcel for a bulk manifest), warehouse, carrier
 * and the day the parcel was booked.
 */
interface ShipmentFiltersProps {
  statusFilter: string;
  onStatusChange: (status: string) => void;
  warehouseFilter: string;
  providerFilter: string;
  startDate: string;
  endDate: string;
  warehouses: any[];
  /** The carriers to filter by: the store's own list (GET /shipping/providers) plus parcels entered by hand. */
  providers: Array<{ id: string; name: string }>;
  onWarehouseChange: (warehouseId: string) => void;
  onProviderChange: (provider: string) => void;
  onStartDateChange: (date: string) => void;
  onEndDateChange: (date: string) => void;
  /** The search box over the board (AWB, order number, customer name or phone); the page sends it as `q`. */
  search?: string;
  onSearchChange?: (text: string) => void;
  /** One line under the search box: how the search was applied (for example, to this page only). */
  searchNote?: string | null;
  /**
   * True on Pending Orders: the list there is orders still to book, which the board's filters do not narrow. Status,
   * Warehouse and Carrier are hidden there; the date control stays (a carrier's period sets the other tabs' numbers),
   * and a line says where the other filters are.
   */
  notApplied?: boolean;
  /** One carrier's board (the Growcord Ship menu): the carrier filter shows it and cannot be changed here. */
  providerLocked?: boolean;
  /**
   * A date control shown in place of the Booked from and Booked to fields (GS-DATES-1: the Growcord Ship board's period
   * and sort). Absent: the two fields, as before.
   */
  dateControl?: React.ReactNode;
  courier: string;
  couriers: string[];
  onCourierChange: (next: string) => void;
  onReset: () => void;
  /**
   * The Growcord Ship board's follow up filter (GT-1086, TICKET-DESK-24 A4): only the failed deliveries nobody has
   * followed up since the courier's last try. It narrows the list with the other filters; the tab numbers do not follow
   * it, and the line under it says so. Absent: not shown.
   */
  followUpDue?: boolean;
  onFollowUpDueChange?: (on: boolean) => void;
}

const ShipmentFilters: React.FC<ShipmentFiltersProps> = ({
  statusFilter,
  onStatusChange,
  warehouseFilter,
  providerFilter,
  startDate,
  endDate,
  warehouses,
  providers,
  onWarehouseChange,
  onProviderChange,
  onStartDateChange,
  onEndDateChange,
  search,
  onSearchChange,
  searchNote,
  notApplied = false,
  providerLocked = false,
  dateControl,
  courier, couriers, onCourierChange, onReset,
  followUpDue = false, onFollowUpDueChange,
}) => {
  return (
    <Card className="mb-6 border-none shadow-sm bg-white">
      <CardContent className="p-4 space-y-3">
        {onSearchChange && (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[180px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input type="search" value={search ?? ''} onChange={e => onSearchChange(e.target.value)}
                  placeholder={notApplied ? 'Search this page by order number or customer' : 'Waybill, order, customer or phone'}
                  aria-label="Search shipments" className="pl-9" />
              </div>
              {!notApplied && (
                <div className="min-w-[150px] flex-1">
                  <Input type="search" list="known-couriers" aria-label="Courier name" placeholder="Exact courier name"
                    title="Use the full courier name. Suggestions come from loaded shipments." maxLength={100}
                    value={courier} onChange={e => onCourierChange(e.target.value)} />
                  <datalist id="known-couriers">{couriers.map(c => <option key={c} value={c} />)}</datalist>
                </div>
              )}
              <button className="px-1 text-xs font-medium text-blue-700 hover:underline" type="button" onClick={onReset}>Reset filters</button>
            </div>
            {searchNote && <p className="text-xs text-muted-foreground">{searchNote}</p>}
          </div>
        )}
        {notApplied && (
          <p className="flex items-start gap-1.5 text-xs text-amber-800">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            Search checks the orders on this page. Choose All booked to filter booked shipments by status, warehouse or courier.
          </p>
        )}
        {/* On Pending Orders only Status, Warehouse and Carrier are hidden (they narrow booked shipments); the dates stay. */}
        <div className={providerLocked ? 'grid grid-cols-2 gap-3 xl:grid-cols-6' : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4'}>
          {!notApplied && <>
          <div className="min-w-0 space-y-1.5">
            <Label>Status</Label>
            <Select value={statusFilter || 'all'} onValueChange={(value) => onStatusChange(value === 'all' ? '' : value)}>
              <SelectTrigger>
                <SelectValue placeholder="All Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                {STATUS_OPTIONS.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="min-w-0 space-y-1.5">
            <Label>Warehouse</Label>
            <Select value={warehouseFilter || 'all'} onValueChange={(value) => onWarehouseChange(value === 'all' ? '' : value)}>
              <SelectTrigger>
                <SelectValue placeholder="All warehouses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All warehouses</SelectItem>
                {Array.isArray(warehouses) && warehouses.map(wh => (
                  <SelectItem key={wh._id} value={wh._id}>{wh.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {!providerLocked && <div className="min-w-0 space-y-1.5">
            <Label>Carrier</Label>
            <Select value={providerFilter || 'all'} onValueChange={(value) => onProviderChange(value === 'all' ? '' : value)} >
              <SelectTrigger>
                <SelectValue placeholder="All carriers" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All carriers</SelectItem>
                {providers.map((p) => (
                  <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>}
          </>}

          {dateControl ?? (
            <>
              <div className={'min-w-0 space-y-1.5' + (notApplied ? ' opacity-60' : '')}>
                <Label>Booked from</Label>
                <Input
                  type="date"
                  value={startDate}
                  onChange={(e) => onStartDateChange(e.target.value)}
                  max={endDate || undefined}
                />
              </div>

              <div className={'min-w-0 space-y-1.5' + (notApplied ? ' opacity-60' : '')}>
                <Label>Booked to</Label>
                <Input
                  type="date"
                  value={endDate}
                  onChange={(e) => onEndDateChange(e.target.value)}
                  min={startDate || undefined}
                />
              </div>
            </>
          )}
        </div>
        {onFollowUpDueChange && !notApplied && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox checked={followUpDue} onCheckedChange={(v: boolean | 'indeterminate') => onFollowUpDueChange(v === true)}
                aria-label="Failed delivery, not followed up yet" />
              Failed delivery, not followed up yet
            </label>
            {followUpDue && (
              <span className="text-xs text-muted-foreground">The numbers on the tabs still count every parcel, not only these.</span>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default ShipmentFilters;
