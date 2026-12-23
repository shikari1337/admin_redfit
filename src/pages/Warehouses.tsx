import React, { useEffect, useState } from 'react';
import { FaPlus, FaEdit, FaTrash, FaWarehouse, FaStore, FaTruck, FaSave, FaTimes, FaSync } from 'react-icons/fa';
import { api, warehousesAPI } from '../services/api';
import { loadCountries } from '../lib/v2/reference';
import type { CountryRef } from '../lib/countries';
import { countryName, loadStoreConfig } from '../lib/storeConfig';
import { payload } from '@/lib/unwrap';
import PhoneInput, { DEFAULT_DIAL } from '../components/PhoneInput';
import CarrierLocationMap from '../components/shipments/CarrierLocationMap';
import { useAuth } from '../contexts/AuthContext';
import {
  Page, PageHeader, EmptyState, FilterChips, BlockSkeleton, downloadCsv, type ChipGroup,
  StatCard, StatGrid, Chip, num,
} from '@/components/erp';
import { usePincodeLookup } from '../hooks/usePincodeLookup';
import ErpWarehouseLine, { useErpFacilityBranches } from '../components/inventory/ErpWarehouseLine';

interface Warehouse {
  _id: string;
  name: string;
  code: string;
  address: {
    line1: string;
    line2?: string;
    city: string;
    state: string;
    pincode: string;
    country: string;
  };
  contact: {
    name: string;
    phone: string;
    email?: string;
  };
  shippingProviders: {
    shiprocket?: {
      pickupLocation?: string;
      warehouseId?: string;
      enabled: boolean;
    };
    delhivery?: {
      warehouseCode?: string; // DELHIVERY warehouse name (string) as per API
      enabled: boolean;
    };
  };
  storeIds?: string[];
  isActive: boolean;
  priority?: number;
  linkedStores?: Array<{ name: string; storeIndex: number }>;
  gstin?: string;
  /** `warehouse` or `outlet` (a shop counter, DEC-035); the old API had no kind, so absent means warehouse. */
  kind?: string;
  id?: string;
}

/** A facility's stock in numbers (wms api/facilities.rs `stock-summary`). */
interface StockSummary {
  sku_count?: number; on_hand?: number; available?: number; reserved?: number;
  quarantine?: number; damaged?: number; expired?: number; grain?: string;
  /** Stock in no building (the store-wide pool); counted into a store's only building, apart once there are several. */
  unassigned_pool_on_hand?: number;
}

type Notice = { tone: 'good' | 'bad'; text: string } | null;

const KIND_LABEL: Record<string, string> = { warehouse: 'Warehouse', outlet: 'Shop outlet' };
/**
 * The store's phone as Settings, Store details keeps it (free text such as "+91 98765 43210") in the form's two parts,
 * by the reference registry's rules for the store's country (lib/countries.ts CountryRef; lead 13:13 IST 23 Dec 2026):
 * - a plus, or the country's international prefix ("0091 98765 43210"), starts a country code, matched against the
 *   dial codes of the country list, the longest that fits;
 * - the country's trunk prefix ("09876543210") is dropped when what follows is a mobile number length of the country;
 * - the country's own code written without a plus ("91 98765 43210") is dropped only when the whole is not a mobile
 *   number length and what follows is (a 10 digit Indian number starting 91 stays whole).
 * Without the registry's rules (the read failed, or the record has none) no prefix rule applies. Anything else lands
 * whole in the number box, with the store country's dial code, for the person to check. Null when there are no digits.
 */
function phoneParts(text: string, countryCode: string, list: CountryRef[]): { dialCode: string; number: string } | null {
  const t = text.trim();
  const all = t.replace(/\D/g, '');
  if (!all) return null;
  const dialDigits = (d: string) => d.replace(/\D/g, '');
  const own = list.find((c) => c.code === countryCode) ?? null;
  const ownDial = own?.dial || DEFAULT_DIAL;
  const whole = { dialCode: ownDial, number: all };
  const ip = own?.internationalPrefix;
  const viaPrefix = !t.startsWith('+') && !!ip && all.startsWith(ip);
  if (t.startsWith('+') || viaPrefix) {
    const rest = viaPrefix && ip ? all.slice(ip.length) : all;
    const hit = list.map((c) => c.dial)
      .filter((d) => !!dialDigits(d) && rest.startsWith(dialDigits(d)))
      .sort((x, y) => dialDigits(y).length - dialDigits(x).length)[0];
    return hit ? { dialCode: hit, number: rest.slice(dialDigits(hit).length) } : whole;
  }
  const lengths = own?.mobileLengths ?? [];
  if (!lengths.length) return whole;
  const np = own?.nationalPrefix;
  if (np && all.startsWith(np) && lengths.includes(all.length - np.length)) {
    return { dialCode: ownDial, number: all.slice(np.length) };
  }
  const cc = dialDigits(ownDial);
  if (cc && all.startsWith(cc) && !lengths.includes(all.length) && lengths.includes(all.length - cc.length)) {
    return { dialCode: ownDial, number: all.slice(cc.length) };
  }
  return whole;
}
const kindOf = (w: Warehouse) => (w.kind === 'outlet' ? 'outlet' : 'warehouse');
const errText = (e: any, fallback: string) => e?.response?.data?.message || e?.message || fallback;

/** Safely extract string ID from MongoDB _id (handles ObjectId, object, or string) */
const toIdString = (id: any): string => {
  if (id == null) return '';
  if (typeof id === 'string') return id;
  if (typeof id === 'object' && id?.toString) return id.toString();
  if (typeof id === 'object' && id?._id) return toIdString(id._id);
  return String(id);
};

const Warehouses: React.FC = () => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  // Results are said on the page, not in a browser pop-up; a delete asks on the card itself.
  const [notice, setNotice] = useState<Notice>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  // Stock per facility, by id: what each building holds (read on its own, so one refusal leaves the rest).
  const [stockBy, setStockBy] = useState<Record<string, StockSummary | null>>({});
  const { hasPerm } = useAuth();
  // Backend (routes/warehouses.ts): create/update/sync-with-store -> inventory.manage,
  // delete -> inventory.delete. This page has no stock-adjust actions (those live on
  // Inventory.tsx, gated separately -> inventory.adjust). This page had ZERO client-side
  // gating before.
  const canManageWarehouses = hasPerm('inventory.manage');
  const canDeleteWarehouses = hasPerm('inventory.delete');
  // "Sync with store" reads the store's own details (GET /settings/admin, settings.read) into the form.
  const canFillFromStore = canManageWarehouses && hasPerm('settings.read');
  const [filling, setFilling] = useState(false);
  // What the last "Sync with store" did, said in the form beside its button (the page notice sits far above the form).
  const [fillNote, setFillNote] = useState<Notice>(null);
  const formRef = React.useRef<HTMLDivElement>(null);
  /** Brings the add and edit form into view (it opens above the cards, so a card far down would not show it). */
  const scrollToForm = () => window.requestAnimationFrame(() => formRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  // ERP-WH-1: ERP branches mapped to a warehouse show what the ERP holds there (read-only).
  const erpByFacility = useErpFacilityBranches();
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingWarehouse, setEditingWarehouse] = useState<Warehouse | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    code: '',
    address: {
      line1: '',
      line2: '',
      city: '',
      state: '',
      pincode: '',
      country: 'India',
    },
    contact: {
      name: '',
      phone: '',
      email: '',
    },
    shippingProviders: {
      shiprocket: {
        pickupLocation: '',
        warehouseId: '',
        enabled: false,
      },
      delhivery: {
        warehouseCode: '', // DELHIVERY warehouse name (string)
        enabled: false,
      },
    },
    gstin: '',
    isActive: true,
    priority: 0,
    kind: 'warehouse',
  });

  useEffect(() => {
    fetchWarehouses();
  }, []);

  /** Each facility's stock in numbers. A store with many buildings reads the first 50 shown. */
  const fetchStock = async (list: Warehouse[]) => {
    const ids = list.map((w) => toIdString(w._id) || toIdString(w.id)).filter(Boolean).slice(0, 50);
    const answers = await Promise.allSettled(ids.map((id) => api.get(`/warehouses/${id}/stock-summary`)));
    const next: Record<string, StockSummary | null> = {};
    answers.forEach((a, i) => { next[ids[i]] = a.status === 'fulfilled' ? payload<StockSummary>(a.value) ?? null : null; });
    setStockBy(next);
  };

  const fetchWarehouses = async () => {
    try {
      setLoading(true);
      const response = await warehousesAPI.getAll();
      // Backend returns: { success: true, data: warehouses[] }
      // API interceptor normalizes to: warehouses[] or { data: warehouses[] }
      let warehousesData: any[] = [];
      if (Array.isArray(response)) {
        warehousesData = response;
      } else if (response?.success && Array.isArray(response?.data)) {
        warehousesData = response.data;
      } else if (Array.isArray(response?.data)) {
        warehousesData = response.data;
      } else if (Array.isArray(response?.warehouses)) {
        warehousesData = response.warehouses;
      } else if (Array.isArray(response?.data?.warehouses)) {
        warehousesData = response.data.warehouses;
      } else if (Array.isArray(response?.data?.data)) {
        warehousesData = response.data.data;
      }
      setWarehouses(warehousesData);
      setLoadError('');
      fetchStock(warehousesData);
    } catch (error: any) {
      console.error('Failed to fetch warehouses:', error);
      setLoadError(errText(error, 'Could not load the warehouses.'));
    } finally {
      setLoading(false);
    }
  };


  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setNotice(null);
    try {
      if (editingWarehouse) {
        await warehousesAPI.update(toIdString(editingWarehouse._id) || toIdString(editingWarehouse.id), formData);
        setNotice({ tone: 'good', text: `${formData.name} saved.` });
      } else {
        await warehousesAPI.create(formData);
        setNotice({ tone: 'good', text: `${formData.name} added.` });
      }
      setShowForm(false);
      setEditingWarehouse(null);
      resetForm();
      fetchWarehouses();
    } catch (error: any) {
      console.error('Failed to save warehouse:', error);
      setNotice({ tone: 'bad', text: errText(error, 'Could not save the warehouse.') });
    } finally {
      setSaving(false);
    }
  };

  /**
   * Edit opens from the record, not from the list row: a list row may leave out a field the record has (on v2 the
   * courier pickup setup was list-hidden until MENU-1), and a save from a row missing it wrote it back empty.
   */
  const handleEdit = async (row: Warehouse): Promise<boolean> => {
    setNotice(null);
    setFillNote(null);
    let warehouse = row;
    const id = toIdString(row._id) || toIdString(row.id);
    if (id) {
      try {
        const res: any = await warehousesAPI.getById(id);
        const full = res && typeof res === 'object' && !Array.isArray(res) && res.address ? res : res?.data;
        if (full && typeof full === 'object' && full.address) warehouse = { ...row, ...full };
      } catch (error: any) {
        setNotice({ tone: 'bad', text: errText(error, 'Could not open this warehouse.') });
        return false;
      }
    }
    setEditingWarehouse(warehouse);
    setFormData({
      name: warehouse.name,
      code: warehouse.code,
      address: {
        ...warehouse.address,
        line2: warehouse.address.line2 || '',
      },
      contact: {
        ...warehouse.contact,
        email: warehouse.contact.email || '',
      },
      shippingProviders: {
        shiprocket: {
          pickupLocation: warehouse.shippingProviders?.shiprocket?.pickupLocation || '',
          warehouseId: warehouse.shippingProviders?.shiprocket?.warehouseId || '',
          enabled: warehouse.shippingProviders?.shiprocket?.enabled || false,
        },
        delhivery: {
          warehouseCode: warehouse.shippingProviders?.delhivery?.warehouseCode || '',
          enabled: warehouse.shippingProviders?.delhivery?.enabled || false,
        },
      },
      gstin: warehouse.gstin || '',
      isActive: warehouse.isActive,
      priority: warehouse.priority || 0,
      kind: kindOf(warehouse),
    });
    setShowForm(true);
    return true;
  };

  /** The delete runs after the card's own "Delete it" button (the first press only asks). */
  const handleDelete = async (warehouse: Warehouse) => {
    const id = toIdString(warehouse._id) || toIdString(warehouse.id);
    setConfirmDelete(null);
    if (!id) { setNotice({ tone: 'bad', text: 'This warehouse has no id, so it cannot be deleted from here.' }); return; }
    try {
      await warehousesAPI.delete(id);
      setNotice({ tone: 'good', text: `${warehouse.name} deleted.` });
      fetchWarehouses();
    } catch (error: any) {
      console.error('Failed to delete warehouse:', error);
      setNotice({ tone: 'bad', text: errText(error, 'Could not delete the warehouse.') });
    }
  };

  /**
   * "Sync with store" (ADMIN-BUILD-1 L7 C5, the lead's choice: the old route synchronised nothing and v2 dropped it):
   * fills the open form's address and contact from the store's own details (Settings, Store details, read through
   * loadStoreConfig), for the person to check and save. It saves nothing. A detail the store has not filled leaves the
   * field as it was; the contact name fills only an empty field, with the store's name (the store keeps no person's name).
   * Every other field of the open form, typed or not, stays as it is (review 1 S1).
   */
  const fillFromStore = async () => {
    if (filling) return;
    setFilling(true);
    try {
      const r: any = await api.get('/settings/admin');
      const cfg = loadStoreConfig((r?.data ?? {}) as Record<string, any>);
      const a = cfg.address;
      const c = cfg.contact;
      if (![a.line1, a.city, a.postalCode, c.phone, c.email].some((v) => v.trim())) {
        setFillNote({ tone: 'bad', text: "The store's details have no address or contact yet. Fill them in Settings, Store details, then try again." });
        return;
      }
      // The registry's country list with its phone rules (one shared read for the page's life; the fallback without).
      const phone = phoneParts(c.phone, a.country, await loadCountries());
      setFormData((prev) => ({
        ...prev,
        address: {
          ...prev.address,
          line1: a.line1 || prev.address.line1,
          line2: a.line1 ? a.line2 : prev.address.line2,
          city: a.city || prev.address.city,
          state: a.state || prev.address.state,
          pincode: a.postalCode || prev.address.pincode,
          country: a.country ? countryName(a.country) : prev.address.country,
        },
        contact: {
          ...prev.contact,
          name: prev.contact.name || cfg.business.name,
          email: c.email || prev.contact.email,
          ...(phone ? { phone: phone.number, dialCode: phone.dialCode } : {}),
        } as typeof prev.contact,
      }));
      setFillNote({ tone: 'good', text: "The store's address and contact are filled in. Check them and save." });
    } catch (error: any) {
      setFillNote({ tone: 'bad', text: errText(error, "The store's details could not be read.") });
    } finally {
      setFilling(false);
    }
  };

  const resetForm = () => {
    setFillNote(null);
    setFormData({
      name: '',
      code: '',
      address: {
        line1: '',
        line2: '',
        city: '',
        state: '',
        pincode: '',
        country: 'India',
      },
      contact: {
        name: '',
        phone: '',
        email: '',
      },
      shippingProviders: {
        shiprocket: {
          pickupLocation: '',
          warehouseId: '',
          enabled: false,
        },
        delhivery: {
          warehouseCode: '',
          enabled: false,
        },
      },
      gstin: '',
      isActive: true,
      priority: 0,
      kind: 'warehouse',
    });
  };

  /** What the search box and the chips leave on screen. */
  const visibleWarehouses = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return warehouses.filter((w) => {
      if (q && !`${w.name} ${w.code} ${w.address?.city ?? ''} ${w.address?.pincode ?? ''}`.toLowerCase().includes(q)) return false;
      if (kindFilter && kindOf(w) !== kindFilter) return false;
      if (statusFilter === 'active' && !w.isActive) return false;
      if (statusFilter === 'inactive' && w.isActive) return false;
      const sr = !!w.shippingProviders?.shiprocket?.enabled;
      const dl = !!w.shippingProviders?.delhivery?.enabled;
      if (providerFilter === 'shiprocket' && !sr) return false;
      if (providerFilter === 'delhivery' && !dl) return false;
      if (providerFilter === 'none' && (sr || dl)) return false;
      return true;
    });
  }, [warehouses, search, statusFilter, providerFilter, kindFilter]);

  /** What to act on first: an active warehouse no courier can collect from cannot ship an order. */
  const noPickup = React.useMemo(() => warehouses.filter((w) => w.isActive && kindOf(w) === 'warehouse'
    && !w.shippingProviders?.shiprocket?.enabled && !w.shippingProviders?.delhivery?.enabled), [warehouses]);
  const outletCount = warehouses.filter((w) => kindOf(w) === 'outlet').length;
  const stockTotals = React.useMemo(() => {
    let onHand = 0; let held = 0; let known = 0;
    for (const s of Object.values(stockBy)) {
      if (!s) continue;
      known += 1;
      onHand += Number(s.on_hand) || 0;
      held += (Number(s.quarantine) || 0) + (Number(s.damaged) || 0) + (Number(s.expired) || 0);
    }
    const split = Object.values(stockBy).find((s) => s && s.grain === 'warehouse');
    return { onHand, held, known, pool: Number(split?.unassigned_pool_on_hand) || 0 };
  }, [stockBy]);

  /**
   * Pincode -> city + state, the same India Post lookup the checkout and the
   * manual-order form already use. It only fills a field that is empty or
   * still holds what the lookup itself last put there, so a correction typed
   * by hand is never overwritten (the ManualOrderCreate rule).
   */
  const pin = usePincodeLookup(formData.address.pincode, showForm);
  const autofilled = React.useRef<{ city: string; state: string }>({ city: '', state: '' });
  React.useEffect(() => {
    if (!pin.result) return;
    setFormData((prev) => {
      const next = { ...prev, address: { ...prev.address } };
      if (!next.address.city || next.address.city === autofilled.current.city) next.address.city = pin.result!.district;
      if (!next.address.state || next.address.state === autofilled.current.state) next.address.state = pin.result!.state;
      return next;
    });
    autofilled.current = { city: pin.result.district, state: pin.result.state };
  }, [pin.result]);

  const handleChange = (field: string, value: any) => {
    if (field.includes('.')) {
      const [section, key, subKey] = field.split('.');
      setFormData(prev => {
        const sectionValue = prev[section as keyof typeof prev] as any;
        if (!sectionValue || typeof sectionValue !== 'object') {
          return prev;
        }
        return {
          ...prev,
          [section]: {
            ...sectionValue,
            [key]: subKey
              ? {
                  ...(sectionValue[key] || {}),
                  [subKey]: value,
                }
              : value,
          },
        };
      });
    } else {
      setFormData(prev => ({
        ...prev,
        [field]: value,
      }));
    }
  };

  const chipGroups: ChipGroup[] = [
    ...(outletCount > 0 ? [{
      key: 'kind', label: 'Kind', value: kindFilter, onChange: setKindFilter,
      options: [{ value: 'warehouse', label: KIND_LABEL.warehouse }, { value: 'outlet', label: KIND_LABEL.outlet }],
    }] : []),
    {
      key: 'status', label: 'Status', value: statusFilter, onChange: setStatusFilter,
      options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }],
    },
    {
      key: 'provider', label: 'Courier', value: providerFilter, onChange: setProviderFilter,
      help: 'Which courier can collect from this address.',
      options: [
        { value: 'shiprocket', label: 'Shiprocket set up' },
        { value: 'delhivery', label: 'Delhivery set up' },
        { value: 'none', label: 'No courier yet' },
      ],
    },
  ];

  const exportWarehouses = () => downloadCsv(
    `warehouses-${new Date().toISOString().slice(0, 10)}.csv`,
    [
      { key: 'name', label: 'Name' },
      { key: 'code', label: 'Code' },
      { key: 'kind', label: 'Kind', format: (w: Warehouse) => KIND_LABEL[kindOf(w)] },
      { key: 'city', label: 'City', format: (w: Warehouse) => w.address?.city ?? '' },
      { key: 'state', label: 'State', format: (w: Warehouse) => w.address?.state ?? '' },
      { key: 'pincode', label: 'Pincode', format: (w: Warehouse) => w.address?.pincode ?? '' },
      { key: 'contact', label: 'Contact', format: (w: Warehouse) => w.contact?.name ?? '' },
      { key: 'phone', label: 'Phone', format: (w: Warehouse) => w.contact?.phone ?? '' },
      { key: 'gstin', label: 'GSTIN' },
      { key: 'active', label: 'Active', format: (w: Warehouse) => (w.isActive ? 'Yes' : 'No') },
    ],
    visibleWarehouses,
  );

  return (
    <Page width="full">
      <PageHeader
        title="Warehouses"
        description="The buildings you keep stock in and ship from, and your shop outlets. Each one can have its own courier pickup set up."
        actions={
          <>
            <button
              onClick={exportWarehouses}
              disabled={!visibleWarehouses.length}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-sm text-ink-soft hover:text-ink disabled:opacity-50"
            >
              Export
            </button>
            {canManageWarehouses && (
              <button
                onClick={() => { resetForm(); setEditingWarehouse(null); setShowForm(true); }}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                <FaPlus className="h-3.5 w-3.5" /> Add warehouse
              </button>
            )}
          </>
        }
      />

      {notice && (
        <div
          role={notice.tone === 'bad' ? 'alert' : 'status'}
          className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-sm ${notice.tone === 'bad' ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Close" className="shrink-0 opacity-70 hover:opacity-100"><FaTimes className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {/* What to act on first, then the numbers. */}
      {!loading && noPickup.length > 0 && (
        <button
          type="button"
          onClick={() => { setProviderFilter('none'); setStatusFilter('active'); setKindFilter(''); }}
          className="flex w-full items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-left text-sm text-amber-800 hover:bg-amber-100"
        >
          <FaTruck className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {noPickup.length === 1 ? `${noPickup[0].name} has` : `${noPickup.length} warehouses have`} no courier pickup set up, so no courier can collect from {noPickup.length === 1 ? 'it' : 'them'}. Show {noPickup.length === 1 ? 'it' : 'them'}.
          </span>
        </button>
      )}

      {!loading && warehouses.length > 0 && (
        <StatGrid cols={4}>
          <StatCard label="Buildings" value={num(warehouses.length - outletCount)} sub={outletCount ? `and ${num(outletCount)} shop outlet${outletCount === 1 ? '' : 's'}` : 'No shop outlets'} />
          <StatCard label="Units held" value={stockTotals.known ? num(stockTotals.onHand) : '-'} sub={stockTotals.known ? `Across ${num(stockTotals.known)} of them` : 'Stock not readable here'} />
          <StatCard label="Held back" value={stockTotals.known ? num(stockTotals.held) : '-'} tone={stockTotals.held > 0 ? 'warn' : 'default'} sub="In quarantine, damaged or expired" />
          <StatCard label="In no building" value={num(stockTotals.pool)} sub={stockTotals.pool ? 'Stock not yet placed in a building' : 'Every unit has a building'} />
        </StatGrid>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name, code or city"
          aria-label="Search warehouses"
          data-testid="warehouses-search"
          className="h-9 w-72 max-w-full rounded-lg border border-line bg-surface px-3 text-sm shadow-sm focus:border-line-strong focus:outline-none focus:ring-2 focus:ring-focus/30"
        />
        <FilterChips groups={chipGroups} onClearAll={() => { setStatusFilter(''); setProviderFilter(''); setKindFilter(''); }} />
        <span className="ml-auto text-sm text-ink-soft">
          {visibleWarehouses.length} of {warehouses.length}
        </span>
      </div>

      {showForm && (
        <div ref={formRef} className="bg-white rounded-lg shadow-sm border border-gray-200 p-4 sm:p-6 mb-6 scroll-mt-4">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-xl font-semibold text-gray-900">
              {editingWarehouse ? `Edit ${KIND_LABEL[formData.kind] ?? 'warehouse'}` : 'Add a warehouse or shop'}
            </h2>
            <button
              onClick={() => {
                setShowForm(false);
                setEditingWarehouse(null);
                resetForm();
              }}
              className="text-gray-500 hover:text-gray-700"
            >
              <FaTimes className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {!editingWarehouse && (
                <div className="md:col-span-2">
                  <span className="block text-sm font-medium text-gray-700 mb-2">What is it?</span>
                  <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Kind">
                    {(['warehouse', 'outlet'] as const).map((k) => (
                      <label key={k} className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm ${formData.kind === k ? 'border-gray-900 bg-gray-50' : 'border-gray-300'}`}>
                        <input type="radio" name="facility-kind" checked={formData.kind === k} onChange={() => handleChange('kind', k)} />
                        {k === 'outlet' ? <FaStore className="h-3.5 w-3.5" /> : <FaWarehouse className="h-3.5 w-3.5" />}
                        {KIND_LABEL[k]}
                      </label>
                    ))}
                  </div>
                  <p className="text-xs text-gray-500 mt-1">A shop outlet keeps its own shelf stock and sells at its counter; stock is sent to it from Outlets & Transfers.</p>
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Name *</label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => handleChange('name', e.target.value)}
                  placeholder="Mumbai Warehouse"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-focus"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Code *</label>
                <input
                  type="text"
                  required
                  value={formData.code}
                  onChange={(e) => handleChange('code', e.target.value.toUpperCase())}
                  placeholder="WH001"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-focus"
                />
              </div>
              {canFillFromStore && (
                <div className="md:col-span-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { void fillFromStore(); }}
                    disabled={filling}
                    className="inline-flex items-center gap-2 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:border-gray-500 disabled:opacity-50"
                  >
                    <FaSync className={`h-3.5 w-3.5 ${filling ? 'animate-spin' : ''}`} />
                    {filling ? 'Reading the store...' : "Use the store's address and contact"}
                  </button>
                  {fillNote ? (
                    <span role={fillNote.tone === 'bad' ? 'alert' : 'status'} className={`text-xs ${fillNote.tone === 'bad' ? 'text-red-700' : 'text-emerald-700'}`}>
                      {fillNote.text}
                    </span>
                  ) : (
                    <span className="text-xs text-gray-500">From Settings, Store details. Nothing is saved until you save.</span>
                  )}
                </div>
              )}
              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-gray-700 mb-2">Address Line 1 *</label>
                <input
                  type="text"
                  required
                  value={formData.address.line1}
                  onChange={(e) => handleChange('address.line1', e.target.value)}
                  placeholder="Street address"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-focus"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-gray-700 mb-2">Address Line 2</label>
                <input
                  type="text"
                  value={formData.address.line2}
                  onChange={(e) => handleChange('address.line2', e.target.value)}
                  placeholder="Apartment, suite, etc."
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-focus"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">City *</label>
                <input
                  type="text"
                  required
                  value={formData.address.city}
                  onChange={(e) => handleChange('address.city', e.target.value)}
                  placeholder="Mumbai"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-focus"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">State *</label>
                <input
                  type="text"
                  required
                  value={formData.address.state}
                  onChange={(e) => handleChange('address.state', e.target.value)}
                  placeholder="Maharashtra"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-focus"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Pincode *
                  {pin.loading && <span className="ml-2 text-xs font-normal text-ink-mute">looking up…</span>}
                  {!pin.loading && pin.result && (
                    <span className="ml-2 text-xs font-normal text-good-ink">city and state filled in</span>
                  )}
                </label>
                <input
                  type="text"
                  required
                  pattern="[0-9]{6}"
                  value={formData.address.pincode}
                  onChange={(e) => handleChange('address.pincode', e.target.value)}
                  placeholder="400001"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-focus"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Contact Name *</label>
                <input
                  type="text"
                  required
                  value={formData.contact.name}
                  onChange={(e) => handleChange('contact.name', e.target.value)}
                  placeholder="Warehouse Manager"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-focus"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Contact Phone *</label>
                <PhoneInput
                  value={formData.contact.phone}
                  dialCode={(formData.contact as any).dialCode}
                  required
                  placeholder="9876543210"
                  onChange={({ number, dialCode }) => {
                    handleChange('contact.phone', number);
                    handleChange('contact.dialCode', dialCode);
                  }}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Contact Email</label>
                <input
                  type="email"
                  value={formData.contact.email}
                  onChange={(e) => handleChange('contact.email', e.target.value)}
                  placeholder="warehouse@example.com"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-focus"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">GSTIN</label>
                <input
                  type="text"
                  value={formData.gstin}
                  onChange={(e) => handleChange('gstin', e.target.value.toUpperCase())}
                  placeholder="e.g. 27AABCU9603R1ZM"
                  maxLength={15}
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-focus"
                />
                <p className="text-xs text-gray-500 mt-1">GST Identification Number for this warehouse (used in GST Settings for billing)</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Priority</label>
                <input
                  type="number"
                  min="0"
                  value={formData.priority}
                  onChange={(e) => handleChange('priority', parseInt(e.target.value) || 0)}
                  placeholder="0 (lower = higher priority)"
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-focus"
                />
                <p className="text-xs text-gray-500 mt-1">Lower number = higher priority for auto-selection</p>
              </div>
            </div>

            {/* Shipping Providers Configuration */}
            <div className="border-t pt-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-4">Shipping Providers Configuration</h3>
              
              {/* Shiprocket */}
              <div className="bg-gray-50 rounded-lg p-4 mb-4">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <FaTruck className="w-5 h-5 text-green-600" />
                    <h4 className="font-semibold text-gray-900">Shiprocket</h4>
                  </div>
                  <label className="flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.shippingProviders.shiprocket.enabled}
                      onChange={(e) => handleChange('shippingProviders.shiprocket.enabled', e.target.checked)}
                      className="mr-2"
                    />
                    <span className="text-sm text-gray-700">Enable</span>
                  </label>
                </div>
                {formData.shippingProviders.shiprocket.enabled && (
                  <div className="space-y-4">
                    {/* Picked from the locations that actually exist on the connected
                        account — a typed code that doesn't match breaks every booking. */}
                    <CarrierLocationMap
                      provider="shiprocket"
                      active={formData.shippingProviders.shiprocket.enabled}
                      value={formData.shippingProviders.shiprocket.pickupLocation}
                      onChange={(code) => handleChange('shippingProviders.shiprocket.pickupLocation', code)}
                    />
                    <p className="text-xs text-gray-500">
                      Shipments booked from <strong>this</strong> warehouse are picked up from the location selected above.
                    </p>
                  </div>
                )}
              </div>

              {/* DELHIVERY */}
              <div className="bg-gray-50 rounded-lg p-4">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <FaTruck className="w-5 h-5 text-orange-600" />
                    <h4 className="font-semibold text-gray-900">DELHIVERY</h4>
                  </div>
                  <label className="flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.shippingProviders.delhivery.enabled}
                      onChange={(e) => handleChange('shippingProviders.delhivery.enabled', e.target.checked)}
                      className="mr-2"
                    />
                    <span className="text-sm text-gray-700">Enable</span>
                  </label>
                </div>
                {formData.shippingProviders.delhivery.enabled && (
                  <div className="space-y-2">
                    <CarrierLocationMap
                      provider="delhivery"
                      label="Delhivery warehouse"
                      active={formData.shippingProviders.delhivery.enabled}
                      value={formData.shippingProviders.delhivery.warehouseCode}
                      onChange={(code) => handleChange('shippingProviders.delhivery.warehouseCode', code)}
                    />
                    <p className="text-xs text-gray-500">
                      Delhivery identifies pickups by warehouse name, so this must match their record exactly.
                      Selecting from the list above guarantees that.
                    </p>
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-4">
              <label className="flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.isActive}
                  onChange={(e) => handleChange('isActive', e.target.checked)}
                  className="mr-2"
                />
                <span className="text-sm text-gray-700">Active</span>
              </label>
            </div>

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  setEditingWarehouse(null);
                  resetForm();
                }}
                className="px-4 py-2 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              {canManageWarehouses && (
                <button
                  type="submit"
                  disabled={saving}
                  className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-md hover:bg-primary/90 disabled:opacity-50"
                >
                  <FaSave className="w-4 h-4" />
                  {saving ? 'Saving...' : editingWarehouse ? 'Save changes' : 'Create'}
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4">
        {loading && <BlockSkeleton lines={6} />}
        {!loading && visibleWarehouses.map((warehouse) => (
          <div
            key={toIdString(warehouse._id) || warehouse.name}
            className={`bg-white rounded-lg shadow-sm border ${
              warehouse.isActive ? 'border-gray-200' : 'border-gray-300 opacity-60'
            } p-4 sm:p-6`}
          >
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-3 mb-3">
                  {kindOf(warehouse) === 'outlet'
                    ? <FaStore className={`w-6 h-6 shrink-0 ${warehouse.isActive ? 'text-blue-600' : 'text-gray-400'}`} />
                    : <FaWarehouse className={`w-6 h-6 shrink-0 ${warehouse.isActive ? 'text-red-600' : 'text-gray-400'}`} />}
                  <div className="min-w-0">
                    <h3 className="flex flex-wrap items-center gap-2 text-lg font-semibold text-gray-900">
                      {warehouse.name}
                      {kindOf(warehouse) === 'outlet' && <Chip tone="blue">{KIND_LABEL.outlet}</Chip>}
                    </h3>
                    <p className="text-sm text-gray-500">Code: {warehouse.code}</p>
                    <ErpWarehouseLine entries={erpByFacility.get(toIdString(warehouse._id)) ?? erpByFacility.get(toIdString((warehouse as { id?: string }).id))} />
                    {warehouse.linkedStores && warehouse.linkedStores.length > 0 && (
                      <div className="flex items-center gap-2 mt-1">
                        <FaStore className="w-3 h-3 text-blue-600" />
                        <span className="text-xs text-blue-600">
                          Linked to GST Store: {warehouse.linkedStores.map((s: any) => s.name).join(', ')}
                        </span>
                      </div>
                    )}
                  </div>
                  {!warehouse.isActive && (
                    <span className="px-2 py-1 bg-gray-200 text-gray-600 text-xs rounded">Inactive</span>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                  <div>
                    <p className="text-sm text-gray-600 mb-1">Address</p>
                    <p className="text-sm text-gray-900">
                      {warehouse.address.line1}
                      {warehouse.address.line2 && `, ${warehouse.address.line2}`}
                      <br />
                      {warehouse.address.city}, {warehouse.address.state} {warehouse.address.pincode}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-gray-600 mb-1">Contact</p>
                    <p className="text-sm text-gray-900">
                      {warehouse.contact.name}
                      <br />
                      {warehouse.contact.phone}
                      {warehouse.contact.email && (
                        <>
                          <br />
                          {warehouse.contact.email}
                        </>
                      )}
                    </p>
                  </div>
                  {warehouse.gstin && (
                    <div>
                      <p className="text-sm text-gray-600 mb-1">GSTIN</p>
                      <p className="text-sm text-gray-900 font-medium">{warehouse.gstin}</p>
                    </div>
                  )}
                </div>

                {/* Shipping Providers */}
                <div className="flex flex-wrap gap-2 mb-4">
                  {warehouse.shippingProviders?.shiprocket?.enabled && (
                    <span className="flex items-center gap-1 px-2 py-1 bg-green-100 text-green-800 text-xs rounded">
                      <FaTruck className="w-3 h-3" />
                      Shiprocket
                      {(warehouse.shippingProviders.shiprocket.warehouseId || warehouse.shippingProviders.shiprocket.pickupLocation) && (
                        <span className="ml-1">
                          ({warehouse.shippingProviders.shiprocket.warehouseId || warehouse.shippingProviders.shiprocket.pickupLocation})
                        </span>
                      )}
                    </span>
                  )}
                  {warehouse.shippingProviders?.delhivery?.enabled && (
                    <span className="flex items-center gap-1 px-2 py-1 bg-orange-100 text-orange-800 text-xs rounded">
                      <FaTruck className="w-3 h-3" />
                      DELHIVERY
                      {warehouse.shippingProviders.delhivery.warehouseCode && (
                        <span className="ml-1">({warehouse.shippingProviders.delhivery.warehouseCode})</span>
                      )}
                    </span>
                  )}
                  {(!warehouse.shippingProviders?.shiprocket?.enabled &&
                    !warehouse.shippingProviders?.delhivery?.enabled) && (
                    <span className="px-2 py-1 bg-gray-100 text-gray-600 text-xs rounded">No courier pickup</span>
                  )}
                </div>

                {/* What this building holds (wms stock-summary); absent when the read was refused. */}
                {(() => {
                  const st = stockBy[toIdString(warehouse._id) || toIdString(warehouse.id)];
                  if (!st) return null;
                  const held = (Number(st.quarantine) || 0) + (Number(st.damaged) || 0) + (Number(st.expired) || 0);
                  return (
                    <p className="mb-3 text-sm text-gray-700">
                      <span className="font-semibold tabular-nums">{num(st.on_hand)}</span> units of {num(st.sku_count)} SKUs,{' '}
                      <span className="tabular-nums">{num(st.available)}</span> free to sell
                      {held > 0 && <span className="text-amber-700">, {num(held)} held back</span>}
                      {st.grain === 'warehouse+pool' && <span className="text-xs text-gray-500"> (your only building, so all store stock)</span>}
                    </p>
                  );
                })()}

                {/* Linked Stores */}
                {warehouse.linkedStores && warehouse.linkedStores.length > 0 && (
                  <div className="mb-4">
                    <p className="text-sm text-gray-600 mb-1">Linked Stores</p>
                    <div className="flex flex-wrap gap-2">
                      {warehouse.linkedStores.map((store, idx) => (
                        <span
                          key={idx}
                          className="flex items-center gap-1 px-2 py-1 bg-blue-100 text-blue-800 text-xs rounded"
                        >
                          <FaStore className="w-3 h-3" />
                          {store.name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {warehouse.priority !== undefined && (
                  <p className="text-xs text-gray-500">Priority: {warehouse.priority}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:ml-4 sm:justify-end">
                {canFillFromStore && (() => {
                  // Review 1 S1: never replace a form the person is typing in. This location's open form is filled in
                  // place; while another form is open (Add, or another location) the button waits; with none open it
                  // opens this location's form, filled. Nothing is saved by it.
                  const id = toIdString(warehouse._id) || toIdString(warehouse.id);
                  const openId = editingWarehouse ? toIdString(editingWarehouse._id) || toIdString(editingWarehouse.id) : '';
                  const sameOpen = showForm && !!editingWarehouse && !!id && openId === id;
                  const otherOpen = showForm && !sameOpen;
                  const why = otherOpen
                    ? 'Save or close the open form first'
                    : sameOpen
                      ? "Sync with store: fills this location's open form with the store's address and contact, to check and save"
                      : "Sync with store: opens this location with the store's address and contact filled in, to check and save";
                  return (
                    <span title={why} className="inline-flex">
                      <button
                        type="button"
                        onClick={async () => {
                          if (sameOpen) { scrollToForm(); await fillFromStore(); return; }
                          if (await handleEdit(warehouse)) { scrollToForm(); await fillFromStore(); }
                        }}
                        disabled={filling || otherOpen}
                        className="p-2 text-green-600 hover:bg-green-50 rounded disabled:opacity-50 disabled:hover:bg-transparent"
                        aria-label={otherOpen ? `Sync ${warehouse.name} with the store: ${why}` : `Sync ${warehouse.name} with the store's address and contact`}
                      >
                        <FaSync className="w-5 h-5" />
                      </button>
                    </span>
                  );
                })()}
                {canManageWarehouses && (
                  <button
                    onClick={() => handleEdit(warehouse)}
                    className="p-2 text-blue-600 hover:bg-blue-50 rounded"
                    title="Edit"
                    aria-label={`Edit ${warehouse.name}`}
                  >
                    <FaEdit className="w-5 h-5" />
                  </button>
                )}
                {canDeleteWarehouses && confirmDelete !== (toIdString(warehouse._id) || toIdString(warehouse.id)) && (
                  <button
                    onClick={() => setConfirmDelete(toIdString(warehouse._id) || toIdString(warehouse.id))}
                    className="p-2 text-red-600 hover:bg-red-50 rounded"
                    title="Delete"
                    aria-label={`Delete ${warehouse.name}`}
                  >
                    <FaTrash className="w-5 h-5" />
                  </button>
                )}
                {canDeleteWarehouses && confirmDelete === (toIdString(warehouse._id) || toIdString(warehouse.id)) && (
                  <span className="flex flex-wrap items-center gap-2 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-800">
                    Delete {warehouse.name} for good?
                    <button type="button" onClick={() => handleDelete(warehouse)} className="rounded bg-red-600 px-2 py-1 font-medium text-white hover:bg-red-700">Delete it</button>
                    <button type="button" onClick={() => setConfirmDelete(null)} className="rounded border border-red-200 bg-white px-2 py-1 hover:bg-red-50">Keep</button>
                  </span>
                )}
              </div>
            </div>
          </div>
        ))}

        {!loading && loadError && warehouses.length === 0 && (
          <div className="rounded-lg border border-line bg-surface">
            <EmptyState
              icon={FaWarehouse as any}
              title="Could not load the warehouses"
              description={loadError}
              action={(
                <button onClick={fetchWarehouses} className="inline-flex h-8 items-center rounded-lg border border-line px-3 text-sm">
                  Try again
                </button>
              )}
            />
          </div>
        )}

        {!loading && !(loadError && warehouses.length === 0) && visibleWarehouses.length === 0 && (
          <div className="rounded-lg border border-line bg-surface">
            <EmptyState
              icon={FaWarehouse as any}
              title={warehouses.length ? 'Nothing matches' : 'No warehouses yet'}
              description={warehouses.length
                ? 'No warehouse matches this search and these filters.'
                : 'A warehouse is an address you ship from. Add the first one to book a courier pickup.'}
              action={warehouses.length
                ? (
                  <button
                    onClick={() => { setSearch(''); setStatusFilter(''); setProviderFilter(''); setKindFilter(''); }}
                    className="inline-flex h-8 items-center rounded-lg border border-line px-3 text-sm"
                  >
                    Clear search and filters
                  </button>
                )
                : canManageWarehouses ? (
                  <button
                    onClick={() => { resetForm(); setEditingWarehouse(null); setShowForm(true); }}
                    className="inline-flex h-8 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground"
                  >
                    <FaPlus className="h-3 w-3" /> Add warehouse
                  </button>
                ) : undefined}
            />
          </div>
        )}
      </div>
    </Page>
  );
};

export default Warehouses;

