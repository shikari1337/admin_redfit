import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { b2bAPI, productsAPI, customersAPI } from '../../services/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Users, ArrowLeft, ExternalLink, Loader2, Save, Ban, CheckCircle2, Plus, Search, User, Mail, Phone } from 'lucide-react';
import { localeDate } from '../../utils/date';
import { FilterChip, MenuChip, SearchBox } from '../sales/ListChrome';
import { ExportMenu, inr, type CsvColumn } from '@/components/erp';
import { CreditPosition, pushCreditTerms, type CreditStatus } from './CreditPosition';
import InfoTip from '../common/InfoTip';
import B2BTeamCard from './B2BTeamCard';
import { useAuth } from '../../contexts/AuthContext';
import { B2B_PERMS } from '@/lib/v2/business';
import { contactSearchText, mailtoHref, phoneText, telHref, type PersonContact } from '@/lib/contactLinks';

// The admin axios interceptor unwraps { success, data } → the array/object AND
// adds camelCase aliases for snake_case keys, so a row exposes both id/entity_id
// and entityId. We read the camel alias first, snake as fallback (same helpers
// as B2BPriceLists.tsx).
const asArray = (r: any): any[] => (Array.isArray(r) ? r : r?.data ?? []);
const rid = (x: any): string => String(x?.id ?? x?._id ?? '');

interface B2BCustomerRow {
  customer_id: string;
  company_name: string;
  b2b_tier?: string | null;
  gstin?: string | null;
  credit_limit?: number | string | null;
  credit_days?: number | string | null;
  total_spent?: number | string | null;
  order_count?: number | string | null;
  price_list_id?: string | null;
  /** False on a suspended account read by id (the roster lists only active ones). */
  is_b2b?: boolean;
  /** The customer's contact under the store's rule (USERS-1 contract 3); absent on a server without it. */
  contact?: PersonContact | null;
}

interface PriceListOption { id: string; name: string; }

/** The roster as a file: the columns the table already shows. */
const ROSTER_CSV: CsvColumn<any>[] = [
  { key: 'company_name', label: 'Company' },
  { key: 'b2b_tier', label: 'Tier' },
  { key: 'gstin', label: 'GSTIN' },
  { key: 'credit_limit', label: 'Credit limit' },
  { key: 'credit_days', label: 'Credit days' },
  { key: 'order_count', label: 'Orders' },
  { key: 'total_spent', label: 'Total spent' },
  { key: 'contact_name', label: 'Contact', format: (c) => c?.contact?.name ?? '' },
  { key: 'contact_email', label: 'Email', format: (c) => c?.contact?.email ?? '' },
  { key: 'contact_phone', label: 'Phone', format: (c) => phoneText(c?.contact?.dial_code, c?.contact?.phone) },
];

/** Who may change wholesale accounts, for the read-only note (the server checks b2b.manage). */
const READ_ONLY_TIP = 'Staff with the Manage B2B permission add and change wholesale accounts. A store admin gives it under Settings, Staff and access.';

interface Contract {
  id: string;
  product_id: string;
  variation_id?: string | null;
  unit_price: number | string;
  valid_from?: string | null;
  valid_until?: string | null;
  is_active?: boolean;
}

/**
 * The roster of a store's approved B2B customers, the piece the flat
 * "B2B active" row in B2BApplications.tsx never had: reassign a tier after
 * initial approval, pin a price list, edit credit terms, suspend/reactivate,
 * and see negotiated (P1) contracts. Full customer PII and order history live
 * on the separate /customers/:id page (UserDetail); this links out to it
 * rather than duplicating it, per the store and customer privacy boundary
 * (b2b.ts never reads public.customers directly; company_name/gstin/phone
 * here are only what the customer gave THIS store).
 *
 * Credit terms: Credit Control (Books) is the record the order desk enforces.
 * The account shows its position there, prefills the terms from it, and a save
 * hands new terms on through `pushCreditTerms`.
 *
 * USERS-1 S5: the roster shows each account's contact (name, e-mail, phone) once the server sends it;
 * `?customer=<id>` opens that account and `?add=<id>` opens Add with that customer picked (the customer page
 * links both). Add, Save changes, Suspend and Reactivate need b2b.manage; without it the page is read only.
 */
export default function B2BCustomers() {
  const { hasPerm } = useAuth();
  const canManage = hasPerm(B2B_PERMS.manage);
  const [params, setParams] = useSearchParams();
  const wantCustomer = params.get('customer');
  const wantAdd = params.get('add');
  /** Drops a one-time link key once it has been acted on, keeping `tab`. */
  const dropParam = (key: string) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    next.delete(key);
    return next;
  }, { replace: true });
  const [rosterSearch, setRosterSearch] = useState('');
  const [tierFilter, setTierFilter] = useState('all');
  const [creditOnly, setCreditOnly] = useState(false);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [customers, setCustomers] = useState<B2BCustomerRow[]>([]);
  const [priceLists, setPriceLists] = useState<PriceListOption[]>([]);
  const [tiers, setTiers] = useState<string[]>([]);
  const [products, setProducts] = useState<any[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [activeCustomer, setActiveCustomer] = useState<B2BCustomerRow | null>(null);
  const [isB2bActive, setIsB2bActive] = useState(true);
  const [form, setForm] = useState({ tier: '', creditLimit: '0', creditDays: '0', gstin: '', priceListId: '' });
  const [saving, setSaving] = useState(false);

  // The account's credit as Credit Control holds it; `creditKey` reads it again after a save.
  const [credit, setCredit] = useState<CreditStatus | null>(null);
  const [creditKey, setCreditKey] = useState(0);

  const [contracts, setContracts] = useState<Contract[]>([]);
  const [contractsLoading, setContractsLoading] = useState(false);

  // ── Add B2B customer (staff-initiated, no storefront application needed) ──
  const [showAdd, setShowAdd] = useState(false);
  const [addCustomerSearch, setAddCustomerSearch] = useState('');
  const [addCustomerResults, setAddCustomerResults] = useState<any[]>([]);
  const [addPickedCustomer, setAddPickedCustomer] = useState<any | null>(null);
  const [addForm, setAddForm] = useState({
    phone: '', email: '', name: '',
    companyName: '', gstin: '', tier: '', creditLimit: '0', creditDays: '0', priceListId: '',
  });
  const [addSaving, setAddSaving] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  useEffect(() => { load(); loadRefs(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  // Debounced existing-customer search, same idiom as ManualOrderCreate.tsx's
  // customer picker (350ms, min 3 chars, results dropdown).
  useEffect(() => {
    if (!showAdd || addPickedCustomer || addCustomerSearch.trim().length < 3) { setAddCustomerResults([]); return; }
    const t = setTimeout(async () => {
      try {
        const r = await customersAPI.getAll({ search: addCustomerSearch.trim(), limit: 8 });
        const list = Array.isArray(r) ? r : (Array.isArray(r?.data) ? r.data : []);
        setAddCustomerResults(list);
      } catch { setAddCustomerResults([]); }
    }, 350);
    return () => clearTimeout(t);
  }, [addCustomerSearch, showAdd, addPickedCustomer]);

  const flash = (msg: string) => { setSuccess(msg); setTimeout(() => setSuccess(null), 3000); };

  // `?customer=<id>`: tried ONCE, after the roster is in; an account not on this page of the roster is read by id.
  // The key leaves the URL after the try, opened or not, so a Refresh or a save never tries it again.
  const triedCustomer = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!wantCustomer || loading || triedCustomer.current === wantCustomer) return;
    triedCustomer.current = wantCustomer;
    const row = customers.find((c) => c.customer_id === wantCustomer);
    if (row) { openCustomer(row); dropParam('customer'); return; }
    b2bAPI.getCustomer(wantCustomer)
      .then((r: any) => {
        const a = r?.data ?? r;
        if (!mounted.current) return;
        // A suspended account reads `is_b2b: false` but keeps its terms. A pending applicant has a company name
        // from the application and no terms: it never opens here, so Reactivate cannot grant it wholesale pricing.
        const hasTerms = !!a && typeof a === 'object' && (!!a.b2b_tier || Number(a.credit_limit) > 0
          || Number(a.credit_days) > 0 || !!a.price_list_id);
        if (a && typeof a === 'object' && (a.is_b2b === true || hasTerms)) {
          openCustomer({ ...a, customer_id: String(a.customer_id ?? wantCustomer), company_name: a.company_name || 'Business account' });
        } else {
          setError('That customer has no wholesale account. If they applied, their request is on the Applications tab.');
        }
      })
      .catch((err: any) => { if (mounted.current) setError(err?.response?.data?.message || 'That wholesale account could not be opened.'); })
      .finally(() => { if (mounted.current) dropParam('customer'); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantCustomer, loading]);

  // `?add=<id>`: Add with that customer picked, prefilled from their customer record (b2b.manage only).
  useEffect(() => {
    if (!wantAdd || !canManage) return;
    let live = true;
    openAddModal();
    customersAPI.getById(wantAdd)
      .then((c: any) => {
        const row = c?.customer ?? c;
        if (live && row && typeof row === 'object') pickAddCustomer({ ...row, customerId: wantAdd, customer_id: wantAdd, id: wantAdd });
      })
      .catch(() => { if (live) setAddError('That customer could not be loaded. Search for them below.'); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantAdd, canManage]);

  /** Closes Add, and drops `?add=` so a reload does not open it again. */
  const closeAdd = () => {
    setShowAdd(false);
    if (wantAdd) dropParam('add');
  };

  /** Back to the roster, dropping `?customer=` so a reload shows the list. */
  const closeCustomer = () => {
    setActiveCustomer(null);
    if (wantCustomer) dropParam('customer');
  };

  const load = async () => {
    setLoading(true); setError(null);
    try {
      setCustomers(asArray(await b2bAPI.getB2BCustomers()));
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to load B2B customers');
    } finally { setLoading(false); }
  };

  // Tiers + price lists to populate the reassign dropdowns; products to
  // resolve contract product_id to a name. All optional: pickers degrade
  // gracefully if any of these calls fail.
  const loadRefs = async () => {
    try {
      const [lists, settings, prods] = await Promise.all([
        b2bAPI.getPriceLists().catch(() => []),
        b2bAPI.getSettings().catch(() => null),
        // Not a bulk product load: `/products` caps `limit` at 100 and the old
        // `limit: 1000` 400'd on every open. Contract names are resolved per id
        // in `loadContracts`, for exactly the products a contract names.
        Promise.resolve([]),
      ]);
      setPriceLists(asArray(lists));
      setTiers(Object.keys((settings as any)?.tiers ?? (settings as any)?.data?.tiers ?? {}));
      setProducts(asArray(prods));
    } catch { /* pickers optional */ }
  };

  const priceListName = (id?: string | null) => (id ? priceLists.find((l) => rid(l) === id)?.name ?? null : null);
  const productName = (id: string) => products.find((p) => rid(p) === id)?.name || id;

  const loadContracts = async (customerId: string) => {
    setContractsLoading(true);
    try {
      const list = asArray(await b2bAPI.getContracts(customerId));
      setContracts(list);
      const missing = [...new Set(list.map((c: any) => String(c.product_id)))]
        .filter((pid) => pid && !products.some((p) => rid(p) === pid)).slice(0, 30);
      if (missing.length) {
        const got = await Promise.all(missing.map((pid) => productsAPI.getById(pid).catch(() => null)));
        setProducts((cur) => [...cur, ...got.filter(Boolean)]);
      }
    } catch {
      setContracts([]);
    } finally { setContractsLoading(false); }
  };

  const openCustomer = (c: B2BCustomerRow) => {
    setActiveCustomer(c);
    // GET /b2b/customers only ever returns is_b2b = TRUE rows; an account read by id may be suspended.
    setIsB2bActive(c.is_b2b !== false);
    setForm({
      tier: c.b2b_tier ?? '',
      creditLimit: String(c.credit_limit ?? 0),
      creditDays: String(c.credit_days ?? 0),
      gstin: c.gstin ?? '',
      priceListId: c.price_list_id ?? '',
    });
    setError(null);
    setCredit(null);
    loadContracts(c.customer_id);
  };

  /** Credit Control holds the terms the order desk enforces: show those in the form when set. */
  const onCreditLoaded = (s: CreditStatus | null) => {
    setCredit(s);
    if (!s) return;
    setForm((f) => ({
      ...f,
      creditLimit: s.limit != null ? String(s.limit) : f.creditLimit,
      creditDays: s.terms_days != null ? String(s.terms_days) : f.creditDays,
    }));
  };

  const openAddModal = () => {
    setAddPickedCustomer(null);
    setAddCustomerSearch('');
    setAddCustomerResults([]);
    setAddForm({ phone: '', email: '', name: '', companyName: '', gstin: '', tier: '', creditLimit: '0', creditDays: '0', priceListId: '' });
    setAddError(null);
    setShowAdd(true);
  };

  /** Picking a result prefills name/phone/email as a read-only display and stops
   *  the "new customer" fields from being sent: the existing customer's own
   *  registered identity is what gets promoted, not whatever was half-typed. */
  const pickAddCustomer = (c: any) => {
    setAddPickedCustomer(c);
    setAddCustomerResults([]);
    setAddCustomerSearch('');
    setAddForm((f) => ({
      ...f,
      name: c.name || f.name,
      phone: c.phone || c.phoneNumber || c.phone_number || f.phone,
      email: c.email || f.email,
    }));
  };

  const canSubmitAdd = !!addPickedCustomer || addForm.phone.replace(/\D/g, '').length >= 10;

  const submitAddCustomer = async () => {
    if (!canSubmitAdd) { setAddError('Pick an existing customer, or enter a valid phone number (10+ digits) for a new one.'); return; }
    setAddSaving(true); setAddError(null);
    try {
      const globalId = addPickedCustomer
        ? String(addPickedCustomer.customerId ?? addPickedCustomer.customer_id ?? addPickedCustomer.id ?? '')
        : '';
      const res = await b2bAPI.createCustomer({
        customerId: globalId || undefined,
        phone: globalId ? undefined : addForm.phone.trim(),
        email: addForm.email.trim() || undefined,
        name: addForm.name.trim() || undefined,
        companyName: addForm.companyName.trim() || undefined,
        gstin: addForm.gstin.trim() || undefined,
        tier: addForm.tier || undefined,
        // Sent only when typed above 0: the server keeps an account's current terms when a field is absent, so
        // re-adding a suspended account never zeroes its credit (trade api/b2b.rs add_account).
        credit_limit: Number(addForm.creditLimit) > 0 ? Number(addForm.creditLimit) : undefined,
        credit_days: Number(addForm.creditDays) > 0 ? Number(addForm.creditDays) : undefined,
        price_list_id: addForm.priceListId || undefined,
      });
      // b2bAPI helpers return response.data, which the axios interceptor may
      // already have unwrapped to the inner `data` object; handle both shapes
      // (same defensive pattern as ManualOrderCreate.tsx's `r?.data ?? r`).
      const created = (res as any)?.data ?? res;
      const newId = String(created?.customerId ?? created?.customer_id ?? globalId ?? '');
      const creditWarning = newId
        ? await pushCreditTerms(newId, Number(addForm.creditLimit) || 0, Number(addForm.creditDays) || 0)
        : null;
      closeAdd();
      flash('B2B customer created.');
      load();
      // Nice-to-have: jump straight into the new account's detail view.
      if (created?.customerId) {
        openCustomer({
          customer_id: String(created.customerId),
          company_name: addForm.companyName.trim() || created.name || 'Business account',
          b2b_tier: created.profile?.b2b_tier ?? addForm.tier ?? null,
          gstin: created.profile?.gstin ?? addForm.gstin ?? null,
          credit_limit: created.profile?.credit_limit ?? (Number(addForm.creditLimit) || 0),
          credit_days: created.profile?.credit_days ?? (Number(addForm.creditDays) || 0),
          price_list_id: created.profile?.price_list_id ?? addForm.priceListId ?? null,
        });
      }
      if (creditWarning) setError(creditWarning);
    } catch (err: any) {
      setAddError(err?.response?.data?.message || 'Failed to create B2B customer');
    } finally { setAddSaving(false); }
  };

  const persist = async (isB2bOverride: boolean) => {
    if (!activeCustomer) return null;
    return b2bAPI.updateCustomer(activeCustomer.customer_id, {
      is_b2b: isB2bOverride,
      b2b_tier: form.tier || null,
      gstin: form.gstin || null,
      credit_limit: Number(form.creditLimit) || 0,
      credit_days: Number(form.creditDays) || 0,
      price_list_id: form.priceListId || null,
    });
  };

  const saveCustomer = async () => {
    if (!activeCustomer) return;
    setSaving(true); setError(null);
    try {
      await persist(isB2bActive);
      const creditWarning = await pushCreditTerms(
        activeCustomer.customer_id, Number(form.creditLimit) || 0, Number(form.creditDays) || 0, credit,
      );
      flash('B2B profile updated.');
      setCreditKey((k) => k + 1);
      load();
      if (creditWarning) setError(creditWarning); // after load(), which clears the error line
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to save');
    } finally { setSaving(false); }
  };

  // Suspend reverts the customer to retail pricing immediately (they also drop
  // out of the GET /b2b/customers roster, since that endpoint only lists
  // is_b2b = TRUE rows). Confirm before turning it off, same idiom as
  // B2BApplications.tsx's doReject (window.confirm before a destructive action).
  const toggleB2bStatus = async () => {
    if (!activeCustomer) return;
    if (isB2bActive) {
      const ok = window.confirm(
        `Suspend B2B status for ${activeCustomer.company_name}? They will immediately revert to retail pricing.`
      );
      if (!ok) return;
    }
    setSaving(true); setError(null);
    try {
      await persist(!isB2bActive);
      setIsB2bActive((v) => !v);
      flash(isB2bActive ? 'B2B status suspended. This customer now sees retail pricing.' : 'B2B status reactivated.');
      load();
    } catch (err: any) {
      setError(err?.response?.data?.message || 'Failed to update B2B status');
    } finally { setSaving(false); }
  };

  // ── Detail view ────────────────────────────────────────────────────────────
  if (activeCustomer) {
    const accountContact = activeCustomer.contact ?? null;
    const accountPhone = phoneText(accountContact?.dial_code, accountContact?.phone);
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="icon" aria-label="Back to the list" onClick={closeCustomer}><ArrowLeft className="h-4 w-4" /></Button>
          <div className="flex-1 min-w-0">
            <h2 className="text-xl font-bold flex flex-wrap items-center gap-2">
              {activeCustomer.company_name}
              {form.tier && <Badge variant="outline" className="capitalize">tier: {form.tier}</Badge>}
              {!isB2bActive && <Badge variant="destructive">Suspended</Badge>}
            </h2>
            <p className="text-sm text-muted-foreground">Customer ID: {activeCustomer.customer_id}</p>
            {(accountContact?.name || accountContact?.email || accountPhone) && (
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                {accountContact?.name && (
                  <span className="inline-flex items-center gap-1 text-ink"><User className="h-3.5 w-3.5 text-muted-foreground" />{accountContact.name}</span>
                )}
                {accountContact?.email && (
                  <a href={mailtoHref(accountContact.email)} className="inline-flex items-center gap-1 break-all text-primary hover:underline">
                    <Mail className="h-3.5 w-3.5 shrink-0" />{accountContact.email}
                  </a>
                )}
                {accountPhone && (
                  <a href={telHref(accountContact?.dial_code, accountContact?.phone)} className="inline-flex items-center gap-1 tabular-nums text-primary hover:underline">
                    <Phone className="h-3.5 w-3.5" />{accountPhone}
                  </a>
                )}
              </div>
            )}
          </div>
          <Link
            to={`/customers/${activeCustomer.customer_id}`}
            className="text-sm text-primary hover:underline inline-flex items-center gap-1 shrink-0"
          >
            Customer profile and orders <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>

        {error && <div className="bg-destructive/15 text-destructive p-3 rounded-md text-sm">{error}</div>}
        {success && <div className="bg-green-50 text-green-700 border border-green-200 p-3 rounded-md text-sm">{success}</div>}

        <div className="border rounded-md p-4 space-y-4">
          {/* Without b2b.manage every field is shown but cannot be changed (the server refuses the save). */}
          <fieldset disabled={!canManage} className="m-0 min-w-0 border-0 p-0">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Pricing tier</Label>
              <select value={form.tier} onChange={(e) => setForm((f) => ({ ...f, tier: e.target.value }))}
                className="w-full h-9 px-2 border rounded-md text-sm bg-background">
                <option value="">No tier (store default discount)</option>
                {tiers.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              {tiers.length === 0 && (
                <p className="text-xs text-amber-600">No tiers defined yet. Add them in the Plans &amp; Tiers tab.</p>
              )}
            </div>
            <div className="space-y-2">
              <Label>Pinned price list</Label>
              <select value={form.priceListId} onChange={(e) => setForm((f) => ({ ...f, priceListId: e.target.value }))}
                className="w-full h-9 px-2 border rounded-md text-sm bg-background">
                <option value="">None (resolve by tier)</option>
                {priceLists.map((l) => <option key={rid(l)} value={rid(l)}>{l.name}</option>)}
              </select>
            </div>
            <div className="space-y-2">
              <Label>GSTIN</Label>
              <Input value={form.gstin} onChange={(e) => setForm((f) => ({ ...f, gstin: e.target.value }))} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Credit limit (₹)</Label>
                <Input type="number" min="0" inputMode="decimal" value={form.creditLimit}
                  onChange={(e) => setForm((f) => ({ ...f, creditLimit: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Credit days</Label>
                <Input type="number" min="0" inputMode="numeric" value={form.creditDays}
                  onChange={(e) => setForm((f) => ({ ...f, creditDays: e.target.value }))} />
              </div>
              <p className="col-span-2 text-xs text-muted-foreground">
                Saved to Credit Control, which the order desk enforces. 0 leaves a term as it is; remove a limit or hold the account in Credit Control.
              </p>
            </div>
          </div>
          </fieldset>

          {!canManage ? (
            <div className="flex items-center gap-1 border-t pt-4 text-sm text-muted-foreground">
              Read only <InfoTip text={READ_ONLY_TIP} />
            </div>
          ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
            <Button onClick={saveCustomer} disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              Save changes
            </Button>
            {isB2bActive ? (
              <Button variant="outline" className="text-destructive border-destructive hover:bg-destructive/10"
                onClick={toggleB2bStatus} disabled={saving}>
                <Ban className="mr-2 h-4 w-4" />Suspend B2B status
              </Button>
            ) : (
              <Button onClick={toggleB2bStatus} disabled={saving}>
                <CheckCircle2 className="mr-2 h-4 w-4" />Reactivate B2B status
              </Button>
            )}
          </div>
          )}
        </div>

        <CreditPosition customerId={activeCustomer.customer_id} name={activeCustomer.company_name}
          refreshKey={creditKey} onLoaded={onCreditLoaded} />

        <div className="space-y-2">
          <div>
            <h3 className="text-sm font-medium">Negotiated contracts (highest priority)</h3>
            <p className="text-xs text-muted-foreground">Per-product prices agreed for this customer only; they win over every tier, slab, or price list.</p>
          </div>
          {contractsLoading ? (
            <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : contracts.length === 0 ? (
            <p className="text-sm text-muted-foreground">No negotiated contracts.</p>
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Product</TableHead><TableHead>Unit price</TableHead>
                  <TableHead>Valid from</TableHead><TableHead>Valid until</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {contracts.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium">{productName(c.product_id)}</TableCell>
                      <TableCell className="tabular-nums">{inr(c.unit_price)}</TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {c.valid_from ? localeDate(c.valid_from) : 'Any time'}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {c.valid_until ? localeDate(c.valid_until) : 'No end'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>

        {/* HMAPP-T6: other logins that buy for this business. */}
        <B2BTeamCard customerId={activeCustomer.customer_id} />
      </div>
    );
  }

  // ── List overview ──────────────────────────────────────────────────────────
  const tierOptions = [...new Set(customers.map((c) => String(c.b2b_tier ?? '')).filter(Boolean))].sort();
  const rq = rosterSearch.trim().toLowerCase();
  const rosterShown = customers.filter((c) => {
    if (tierFilter !== 'all' && c.b2b_tier !== tierFilter) return false;
    if (creditOnly && !(Number(c.credit_limit) > 0)) return false;
    if (pinnedOnly && !c.price_list_id) return false;
    if (!rq) return true;
    return [c.company_name, c.gstin, c.b2b_tier, contactSearchText(c.contact)].filter(Boolean).join(' ').toLowerCase().includes(rq);
  });
  // The Contact column shows once the server sends contacts (USERS-1 contract 3); an older server sends none.
  const hasContacts = customers.some((c) => c.contact !== undefined);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={rosterSearch} onChange={setRosterSearch}
          placeholder={hasContacts ? 'Company, GSTIN, tier or contact' : 'Company, GSTIN or tier'} label="Search B2B customers" />
        <span className="text-sm tabular-nums text-ink-soft">
          {rosterShown.length} of {customers.length} account{customers.length === 1 ? '' : 's'}
        </span>
        <InfoTip text={canManage
          ? 'Open a row to change its tier, pin a price list, set credit terms or suspend wholesale pricing.'
          : `Open a row to see its tier, price list, credit terms and contracts. ${READ_ONLY_TIP}`} />
        {!canManage && <span className="text-xs text-ink-soft">Read only</span>}
        <div className="ml-auto flex items-center gap-2">
          <ExportMenu filename="b2b-customers" columns={hasContacts ? ROSTER_CSV : ROSTER_CSV.filter((c) => !String(c.key).startsWith('contact_'))} rows={rosterShown} canExport />
          <Button size="sm" variant="outline" onClick={load}>Refresh</Button>
          {canManage && <Button size="sm" onClick={openAddModal}><Plus className="mr-1.5 h-3.5 w-3.5" />Add B2B customer</Button>}
        </div>
      </div>
      {tierOptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <MenuChip name="Tier" value={tierFilter !== 'all' ? tierFilter : undefined}
            options={tierOptions.map((t) => [t, t] as const)} current={tierFilter}
            onPick={(v) => setTierFilter(v ?? 'all')} />
          <FilterChip on={creditOnly} onClick={() => setCreditOnly(!creditOnly)}>On credit</FilterChip>
          <FilterChip on={pinnedOnly} onClick={() => setPinnedOnly(!pinnedOnly)}>Price list pinned</FilterChip>
        </div>
      )}

      {error && <div className="bg-destructive/15 text-destructive p-3 rounded-md text-sm">{error}</div>}
      {success && <div className="bg-green-50 text-green-700 border border-green-200 p-3 rounded-md text-sm">{success}</div>}

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : rosterShown.length === 0 && customers.length > 0 ? (
        <div className="rounded-md border border-dashed border-line p-10 text-center">
          <p className="text-sm font-medium text-ink">Nothing matches those filters</p>
          <p className="mt-1 text-xs text-ink-soft">Clear the search or a chip.</p>
        </div>
      ) : customers.length === 0 ? (
        <div className="flex flex-col items-center justify-center p-12 text-center">
          <Users className="h-12 w-12 text-muted-foreground mb-3" />
          <p className="text-muted-foreground">No approved B2B customers yet.</p>
          <p className="text-xs text-muted-foreground mt-1">
            Approve an application in the Applications tab to grant B2B pricing.
          </p>
        </div>
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Company</TableHead>
                {hasContacts && <TableHead>Contact</TableHead>}
                <TableHead>Tier</TableHead>
                <TableHead>GSTIN</TableHead>
                <TableHead>Credit</TableHead>
                <TableHead>Price list</TableHead>
                <TableHead className="text-right">Orders</TableHead>
                <TableHead className="text-right">Total spent</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rosterShown.map((c) => (
                <TableRow key={c.customer_id} className="cursor-pointer" onClick={() => openCustomer(c)}>
                  <TableCell className="font-medium">{c.company_name}</TableCell>
                  {hasContacts && (
                    <TableCell className="max-w-[16rem] text-sm">
                      {c.contact && (c.contact.name || c.contact.email || c.contact.phone) ? (
                        <div className="min-w-0">
                          {c.contact.name && <div className="truncate">{c.contact.name}</div>}
                          {c.contact.email && (
                            <a href={mailtoHref(c.contact.email)} onClick={(e) => e.stopPropagation()}
                              className="block break-all text-xs text-muted-foreground hover:text-primary hover:underline">{c.contact.email}</a>
                          )}
                          {c.contact.phone && (
                            <a href={telHref(c.contact.dial_code, c.contact.phone)} onClick={(e) => e.stopPropagation()}
                              className="block text-xs tabular-nums text-muted-foreground hover:text-primary hover:underline">{phoneText(c.contact.dial_code, c.contact.phone)}</a>
                          )}
                        </div>
                      ) : <span className="text-xs text-muted-foreground">-</span>}
                    </TableCell>
                  )}
                  <TableCell>
                    {c.b2b_tier ? <Badge variant="outline" className="capitalize">{c.b2b_tier}</Badge>
                      : <span className="text-xs text-muted-foreground">None</span>}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{c.gstin || '-'}</TableCell>
                  <TableCell className="text-sm">
                    {Number(c.credit_limit) > 0 ? `${inr(c.credit_limit)}, ${c.credit_days ?? 0} days` : 'None'}
                  </TableCell>
                  <TableCell className="text-sm">
                    {priceListName(c.price_list_id) ?? <span className="text-xs text-muted-foreground">resolve by tier</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{c.order_count ?? 0}</TableCell>
                  <TableCell className="text-right tabular-nums">{inr(c.total_spent ?? 0)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={showAdd && canManage} onOpenChange={(o) => !o && closeAdd()}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Add B2B customer</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">
              Search for an existing customer to convert them to a B2B account, or fill in the
              details below for a brand-new one, such as a phone-order lead with no account yet.
            </p>

            {addPickedCustomer ? (
              <div className="border rounded-md px-3 py-2 bg-muted/40 flex items-center justify-between gap-2">
                <div className="text-sm min-w-0">
                  <span className="font-semibold">{addPickedCustomer.name || 'Customer'}</span>
                  <span className="text-muted-foreground ml-2">
                    {addPickedCustomer.phone || addPickedCustomer.phoneNumber || addPickedCustomer.phone_number}
                    {addPickedCustomer.email ? `, ${addPickedCustomer.email}` : ''}
                  </span>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setAddPickedCustomer(null)}>Change</Button>
              </div>
            ) : (
              <div className="relative">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground h-3.5 w-3.5" />
                  <Input
                    className="pl-9"
                    placeholder="Search existing customer by name, phone or email"
                    value={addCustomerSearch}
                    onChange={(e) => setAddCustomerSearch(e.target.value)}
                  />
                </div>
                {addCustomerResults.length > 0 && (
                  <div className="absolute z-20 mt-1 w-full border rounded-md bg-background shadow-lg max-h-56 overflow-y-auto">
                    {addCustomerResults.map((c: any) => (
                      <button key={c._id ?? c.id} type="button" onClick={() => pickAddCustomer(c)}
                        className="w-full text-left px-3 py-2 hover:bg-muted text-sm flex items-center gap-2">
                        <User className="h-3 w-3 text-muted-foreground" />
                        <span className="font-medium">{c.name || 'Unnamed'}</span>
                        <span className="text-muted-foreground text-xs">{c.phone || c.phoneNumber || c.phone_number}{c.email ? `, ${c.email}` : ''}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {!addPickedCustomer && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Phone *</Label>
                  <Input value={addForm.phone} placeholder="10-digit mobile number"
                    onChange={(e) => setAddForm((f) => ({ ...f, phone: e.target.value }))} />
                </div>
                <div className="space-y-2">
                  <Label>Name</Label>
                  <Input value={addForm.name} onChange={(e) => setAddForm((f) => ({ ...f, name: e.target.value }))} />
                </div>
                <div className="space-y-2 sm:col-span-2">
                  <Label>Email</Label>
                  <Input value={addForm.email} onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))} />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t pt-3">
              <div className="space-y-2 sm:col-span-2">
                <Label>Company / practice name</Label>
                <Input value={addForm.companyName} placeholder="Defaults to the customer's name"
                  onChange={(e) => setAddForm((f) => ({ ...f, companyName: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Pricing tier</Label>
                <select value={addForm.tier} onChange={(e) => setAddForm((f) => ({ ...f, tier: e.target.value }))}
                  className="w-full h-9 px-2 border rounded-md text-sm bg-background">
                  <option value="">No tier (store default discount)</option>
                  {tiers.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="space-y-2">
                <Label>Pinned price list</Label>
                <select value={addForm.priceListId} onChange={(e) => setAddForm((f) => ({ ...f, priceListId: e.target.value }))}
                  className="w-full h-9 px-2 border rounded-md text-sm bg-background">
                  <option value="">None (resolve by tier)</option>
                  {priceLists.map((l) => <option key={rid(l)} value={rid(l)}>{l.name}</option>)}
                </select>
              </div>
              <div className="space-y-2">
                <Label>GSTIN</Label>
                <Input value={addForm.gstin} onChange={(e) => setAddForm((f) => ({ ...f, gstin: e.target.value.toUpperCase() }))} />
              </div>
              <div className="space-y-2">
                <Label>Credit limit (₹)</Label>
                <Input type="number" min="0" value={addForm.creditLimit}
                  onChange={(e) => setAddForm((f) => ({ ...f, creditLimit: e.target.value }))} />
              </div>
              <div className="space-y-2">
                <Label>Credit days</Label>
                <Input type="number" min="0" value={addForm.creditDays}
                  onChange={(e) => setAddForm((f) => ({ ...f, creditDays: e.target.value }))} />
              </div>
            </div>

            {addError && <div className="bg-destructive/15 text-destructive p-3 rounded-md text-sm">{addError}</div>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeAdd}>Cancel</Button>
            <Button onClick={submitAddCustomer} disabled={addSaving || !canSubmitAdd}>
              {addSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
              Create B2B customer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
