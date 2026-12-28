import React, { useEffect, useMemo, useRef, useState } from 'react';
import CompanyPicker from '../components/brands/CompanyPicker';
import { useCountries } from '../lib/v2/reference';
import BrandLicenses from '../components/brands/BrandLicenses';
import BrandProducts from '../components/brands/BrandProducts';
import BrandRanges from '../components/brands/BrandRanges';
// PRICING-AUTO (DEC-089): the brand's pricing policy, the same form as the whole website's and one item's.
import PolicyForm from '../components/pricing/PolicyForm';
import { FaPlus, FaSave, FaUndo, FaTrash, FaSearch, FaGripVertical, FaArrowUp, FaArrowDown, FaTimes, FaPen } from 'react-icons/fa';
import {
  DndContext, closestCenter, KeyboardSensor, PointerSensor, useSensor, useSensors, DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove, SortableContext, verticalListSortingStrategy, sortableKeyboardCoordinates, useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { brandsAPI } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import ImageInputWithActions from '../components/common/ImageInputWithActions';
import { AiTextButton } from '../components/common/AiTextButton';
import { ListingContentField } from '../components/common/ListingContentField';
import InfoTip from '../components/common/InfoTip';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  Page, PageHeader, EmptyState, FilterChips, BlockSkeleton, downloadCsv, type ChipGroup,
} from '@/components/erp';

interface Brand {
  _id: string;
  name: string;
  slug: string;
  description?: string;
  /** Long-form brand story below the product listing. */
  content?: string;
  imageUrl?: string;
  logoUrl?: string;
  bannerUrl?: string;
  thumbnailUrl?: string;
  metaTitle?: string;
  metaDesc?: string;
  ogImageUrl?: string;
  displayOrder?: number;
  /** Listing preference (mig 110): 1 = this brand's products lead category pages. */
  preferenceRank?: number | null;
  isActive?: boolean;
  isFeatured?: boolean;
  /** migration 165 — the short name a long brand is known by */
  nickname?: string | null;
  /** migration 165 — the companies behind the brand (parties.id) */
  ownerPartyId?: string | null;
  manufacturerPartyId?: string | null;
  /** Resolved by the API's owner join, so the list needs no extra call. */
  owner_name?: string | null;
  owner_legal_name?: string | null;
  owner_cin?: string | null;
  manufacturer_name?: string | null;
  /** The brand's products (the staff list, MENU-1 taxonomy); absent on an older server. */
  productCount?: number | null;
  product_count?: number | null;
}

const emptyForm = {
  name: '',
  slug: '',
  description: '',
  content: '',
  imageUrl: '',
  logoUrl: '',
  bannerUrl: '',
  thumbnailUrl: '',
  metaTitle: '',
  metaDesc: '',
  ogImageUrl: '',
  displayOrder: '',
  isActive: true,
  isFeatured: false,
  // migration 165 — ownership. NULL stays NULL: "not recorded" is the honest
  // state for most brands and must never be filled with a placeholder.
  nickname: '',
  ownerPartyId: null as string | null,
  manufacturerPartyId: null as string | null,
  // CAT-11 (META-9C, tenant 411): what the Meta catalog sends as this brand's country of origin and importer.
  originCountry: '',
  importerPartyId: null as string | null,
  // PRODUCT-ID: does this maker print barcodes on its packs (identifiers_assigned true / false / null).
  identifiersAssigned: '' as BarcodeAnswer,
};

/** PRODUCT-ID: the brand's barcode answer as the form holds it ('' = not sure). */
type BarcodeAnswer = '' | 'yes' | 'no';
const barcodeAnswerOf = (v: unknown): BarcodeAnswer => (v === true ? 'yes' : v === false ? 'no' : '');
const BARCODE_ANSWERS: Array<{ value: BarcodeAnswer; label: string }> = [
  { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: '', label: 'Not sure' },
];

const rankOf = (b: Brand): number | null => {
  const r = b.preferenceRank ?? (b as any).preference_rank;
  return r === undefined || r === null || r === '' ? null : Number(r);
};
/** The brand's product count, or null when the server does not send one. */
const productsOf = (b: Brand): number | null => {
  const n = b.productCount ?? b.product_count;
  return n === undefined || n === null || !Number.isFinite(Number(n)) ? null : Number(n);
};
const thumbOf = (b: Brand): string =>
  b.thumbnailUrl || (b as any).thumbnail_url || b.logoUrl || (b as any).logo_url || b.imageUrl || (b as any).image_url || '';


/* ── Sortable row for the Preference order tab ─────────────────────────── */
function SortableRankRow({
  brand, index, total, onMove, onRemove,
}: {
  brand: Brand; index: number; total: number;
  onMove: (from: number, to: number) => void; onRemove: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: brand._id });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };
  const thumb = thumbOf(brand);
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`flex items-center gap-3 px-3 py-2 bg-background border rounded-md ${isDragging ? 'shadow-lg ring-2 ring-primary/40 z-10 relative' : ''}`}
    >
      <button
        type="button"
        className="cursor-grab active:cursor-grabbing text-muted-foreground hover:text-foreground touch-none"
        aria-label={`Drag to reorder ${brand.name}`}
        {...attributes}
        {...listeners}
      >
        <FaGripVertical className="h-4 w-4" />
      </button>
      <span className="w-8 h-8 flex items-center justify-center rounded-full bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 text-sm font-bold flex-shrink-0">
        {index + 1}
      </span>
      {thumb ? (
        <div className="h-8 w-8 flex-shrink-0 bg-white rounded border overflow-hidden">
          <img src={thumb} alt="" className="h-full w-full object-contain" />
        </div>
      ) : (
        <div className="h-8 w-8 flex-shrink-0 rounded border bg-muted flex items-center justify-center text-xs font-semibold text-muted-foreground">
          {brand.name.slice(0, 2).toUpperCase()}
        </div>
      )}
      <span className="flex-1 min-w-0 truncate font-medium text-sm">{brand.name}</span>
      {!brand.isActive && <Badge variant="secondary" className="text-xs flex-shrink-0">Inactive</Badge>}
      <div className="flex items-center gap-1 flex-shrink-0">
        <Button type="button" variant="ghost" size="sm" className="h-7 w-7 p-0" disabled={index === 0}
          onClick={() => onMove(index, index - 1)} aria-label="Move up">
          <FaArrowUp className="h-3 w-3" />
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-7 w-7 p-0" disabled={index === total - 1}
          onClick={() => onMove(index, index + 1)} aria-label="Move down">
          <FaArrowDown className="h-3 w-3" />
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
          onClick={() => onRemove(brand._id)} aria-label={`Remove ${brand.name} from ranking`}>
          <FaTimes className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

const Brands: React.FC = () => {
  const COUNTRIES = useCountries();
  const { toast } = useToast();
  const { hasPerm } = useAuth();
  // Backend requires products.manage for create/update (incl. quick Active/
  // Featured toggles and preference-order saves), products.delete for
  // removal (routes/brands.ts) — this page had NO client-side gating before.
  const canManageBrands = hasPerm('products.manage');
  const canDeleteBrands = hasPerm('products.delete');
  const [brands, setBrands] = useState<Brand[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [storyStatus, setStoryStatus] = useState<'loading' | 'ready' | 'error'>('ready');
  const [formState, setFormState] = useState({ ...emptyForm });
  // What the editor opened with. An edit saves only the fields that differ from
  // it, so a field the brand list does not carry (owner, manufacturer…) is
  // never overwritten with a blank (3 Nov 2026: every save from the list row
  // sent the brand story, SEO and ownership as null).
  const [openedForm, setOpenedForm] = useState<typeof emptyForm | null>(null);
  const editingId = useRef<string | null>(null);
  // The Products, Shop by range and Pricing tabs each load once that tab is first opened for this
  // brand, then stay mounted so typed values survive a tab switch. Opening a brand used to read the
  // products and ranges of tabs nobody was looking at (owner, 21 Nov 2026: only what is on screen asks).
  const [tabsSeen, setTabsSeen] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  // list controls
  const [query, setQuery] = useState('');
  // Three INDEPENDENT axes. The old single 6-way pill row conflated status,
  // featured and preference, so "inactive AND featured" could not be asked at all.
  const [status, setStatus] = useState('');
  const [featuredOnly, setFeaturedOnly] = useState('');
  const [rankFilter, setRankFilter] = useState('');
  const [productsFilter, setProductsFilter] = useState('');

  // preference order tab
  const [rankedIds, setRankedIds] = useState<string[]>([]);
  const [initialRankedIds, setInitialRankedIds] = useState<string[]>([]);
  const [poolQuery, setPoolQuery] = useState('');
  const [savingOrder, setSavingOrder] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    fetchBrands();
  }, []);

  const seedRanking = (data: Brand[]) => {
    const ranked = data
      .filter(b => rankOf(b) !== null)
      .sort((a, b) => (rankOf(a)! - rankOf(b)!) || a.name.localeCompare(b.name))
      .map(b => b._id);
    setRankedIds(ranked);
    setInitialRankedIds(ranked);
  };

  const fetchBrands = async () => {
    setLoading(true);
    try {
      const response = await brandsAPI.list();
      let data: any[] = [];
      if (Array.isArray(response)) {
        data = response;
      } else if (Array.isArray(response?.data)) {
        data = response.data;
      }
      data.sort((a, b) => String(a.name).localeCompare(String(b.name)));
      setBrands(data);
      seedRanking(data);
      setError(null);
    } catch (err: any) {
      console.error('Failed to fetch brands', err);
      setError(err?.message || 'Failed to fetch brands');
      setBrands([]);
    } finally {
      setLoading(false);
    }
  };

  const byId = useMemo(() => new Map(brands.map(b => [b._id, b])), [brands]);

  const filteredBrands = useMemo(() => {
    const q = query.trim().toLowerCase();
    return brands.filter(b => {
      if (q && !`${b.name} ${b.slug}`.toLowerCase().includes(q)) return false;
      if (status === 'active' && b.isActive === false) return false;
      if (status === 'inactive' && b.isActive !== false) return false;
      if (featuredOnly === 'yes' && b.isFeatured !== true) return false;
      if (featuredOnly === 'no' && b.isFeatured === true) return false;
      if (rankFilter === 'ranked' && rankOf(b) === null) return false;
      if (rankFilter === 'unranked' && rankOf(b) !== null) return false;
      if (productsFilter === 'empty' && productsOf(b) !== 0) return false;
      if (productsFilter === 'filled' && !((productsOf(b) ?? 0) > 0)) return false;
      return true;
    });
  }, [brands, query, status, featuredOnly, rankFilter, productsFilter]);

  const rankedBrands = useMemo(
    () => rankedIds.map(id => byId.get(id)).filter(Boolean) as Brand[],
    [rankedIds, byId]);
  const unrankedBrands = useMemo(() => {
    const inList = new Set(rankedIds);
    const q = poolQuery.trim().toLowerCase();
    return brands
      .filter(b => !inList.has(b._id))
      .filter(b => !q || `${b.name} ${b.slug}`.toLowerCase().includes(q));
  }, [brands, rankedIds, poolQuery]);
  const orderDirty = useMemo(
    () => rankedIds.join('|') !== initialRankedIds.join('|'),
    [rankedIds, initialRankedIds]);

  /* ── editor ── */

  const openCreate = () => {
    setSelectedId(null);
    setStoryStatus('ready');
    editingId.current = null;
    setTabsSeen(new Set());
    setOpenedForm(null);
    setFormState({ ...emptyForm });
    setError(null);
    setEditorOpen(true);
  };

  const openEdit = (brand: Brand) => {
    setSelectedId(brand._id);
    setStoryStatus('loading');
    editingId.current = brand._id;
    setTabsSeen(new Set());
    const b = brand as any;
    const form = {
      name: brand.name || '',
      slug: brand.slug || '',
      description: brand.description || '',
      content: b.content || '',
      imageUrl: brand.imageUrl || b.image_url || '',
      logoUrl: b.logoUrl || b.logo_url || '',
      bannerUrl: b.bannerUrl || b.banner_url || '',
      thumbnailUrl: b.thumbnailUrl || b.thumbnail_url || '',
      metaTitle: b.metaTitle || b.meta_title || '',
      metaDesc: b.metaDesc || b.meta_desc || '',
      ogImageUrl: b.ogImageUrl || b.og_image_url || '',
      displayOrder: brand.displayOrder !== undefined && brand.displayOrder !== null ? String(brand.displayOrder) : '',
      isActive: brand.isActive !== false,
      isFeatured: brand.isFeatured === true,
      // migration 165. Both spellings because the API layer adds camelCase
      // aliases beside the raw snake_case columns.
      nickname: b.nickname || '',
      ownerPartyId: b.ownerPartyId ?? b.owner_party_id ?? null,
      manufacturerPartyId: b.manufacturerPartyId ?? b.manufacturer_party_id ?? null,
      originCountry: b.originCountry ?? b.origin_country ?? '',
      importerPartyId: b.importerPartyId ?? b.importer_party_id ?? null,
      identifiersAssigned: barcodeAnswerOf(b.identifiers_assigned ?? b.identifiersAssigned),
    };
    setFormState(form);
    setOpenedForm(form);
    setError(null);
    setEditorOpen(true);
    // The list row lacks the brand story and SEO fields; the brand's own read
    // has them. Filled in only where the user has not typed yet.
    brandsAPI.getById(brand._id).then((res: any) => {
      const full = res?.data ?? res;
      if (editingId.current !== brand._id) return;
      if (String(full?._id ?? full?.id) !== brand._id ||
          (full.content !== null && typeof full.content !== 'string')) {
        setStoryStatus('error');
        return;
      }
      setStoryStatus('ready');
      const extra = {
        content: full.content || '',
        metaTitle: full.meta_title || full.metaTitle || '',
        metaDesc: full.meta_desc || full.metaDesc || '',
        ogImageUrl: full.og_image_url || full.ogImageUrl || '',
        originCountry: full.origin_country || full.originCountry || '',
        importerPartyId: full.importer_party_id ?? full.importerPartyId ?? null,
        identifiersAssigned: barcodeAnswerOf(full.identifiers_assigned ?? full.identifiersAssigned),
      };
      setOpenedForm((o) => (o ? { ...o, ...extra } : o));
      setFormState((f) => {
        const next: any = { ...f };
        for (const [k, v] of Object.entries(extra)) if ((f as any)[k] === (form as any)[k]) next[k] = v;
        return next;
      });
    }).catch(() => {
      if (editingId.current === brand._id) setStoryStatus('error');
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formState.name.trim()) {
      setError('Brand name is required');
      return;
    }

    setSaving(true);
    setError(null);

    // null (not undefined) for cleared strings so an emptied field actually clears
    // the column on update (undefined keys are dropped before the SQL builder).
    const orNull = (v?: string) => (v && v.trim() ? v.trim() : null);
    // preferenceRank is NOT part of this form — ranks live on the Preference
    // order tab where duplicates are structurally impossible.
    const toPayload = (formState: typeof emptyForm): Record<string, any> => {
      const payload: Record<string, any> = {
        name: formState.name.trim(),
        description: orNull(formState.description),
        content: orNull(formState.content),
        imageUrl: orNull(formState.imageUrl),
        logoUrl: orNull(formState.logoUrl),
        bannerUrl: orNull(formState.bannerUrl),
        thumbnailUrl: orNull(formState.thumbnailUrl),
        metaTitle: orNull(formState.metaTitle),
        metaDesc: orNull(formState.metaDesc),
        ogImageUrl: orNull(formState.ogImageUrl),
        displayOrder: formState.displayOrder ? Number(formState.displayOrder) : undefined,
        isActive: formState.isActive,
        isFeatured: formState.isFeatured,
        nickname: orNull(formState.nickname),
        // Sent even when null so CLEARING an owner actually clears the column —
        // `orNull` exists for exactly this, and `undefined` would be dropped.
        ownerPartyId: formState.ownerPartyId || null,
        manufacturerPartyId: formState.manufacturerPartyId || null,
        // CAT-11: sent as null to clear, like the companies above.
        originCountry: formState.originCountry || null,
        importerPartyId: formState.importerPartyId || null,
        // PRODUCT-ID: null = not sure (sent as null so "Not sure" clears an earlier answer).
        identifiersAssigned: formState.identifiersAssigned === 'yes' ? true : formState.identifiersAssigned === 'no' ? false : null,
      };

      if (formState.slug?.trim()) {
        payload.slug = formState.slug.trim();
      }
      return payload;
    };

    let payload = toPayload(formState);
    if (selectedId && openedForm) {
      const before = toPayload(openedForm);
      payload = Object.fromEntries(Object.entries(payload).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k])));
      if (!Object.keys(payload).length) {
        setSaving(false);
        setEditorOpen(false);
        toast({ title: 'No changes to save' });
        return;
      }
    } else if (payload.identifiersAssigned === null) {
      // A new brand starts as "not sure" anyway.
      delete payload.identifiersAssigned;
    }

    try {
      if (selectedId) {
        await brandsAPI.update(selectedId, payload);
      } else {
        await brandsAPI.create(payload);
      }
      await fetchBrands();
      setEditorOpen(false);
      toast({ title: selectedId ? 'Brand updated' : 'Brand created' });
    } catch (err: any) {
      console.error('Failed to save brand', err);
      setError(err?.message || 'Failed to save brand');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (brand: Brand) => {
    if (!confirm(`Delete brand "${brand.name}"?`)) return;
    setError(null);
    try {
      await brandsAPI.delete(brand._id);
      await fetchBrands();
      if (selectedId === brand._id) setEditorOpen(false);
    } catch (err: any) {
      console.error('Failed to delete brand', err);
      setError(err?.message || 'Failed to delete brand');
    }
  };

  /** Inline Active/Featured toggle straight from the table — no editor trip. */
  const quickToggle = async (brand: Brand, field: 'isActive' | 'isFeatured', value: boolean) => {
    const prev = brands;
    setBrands(bs => bs.map(b => (b._id === brand._id ? { ...b, [field]: value } : b)));
    try {
      await brandsAPI.update(brand._id, { [field]: value });
    } catch (err: any) {
      setBrands(prev);
      toast({ title: `Failed to update ${brand.name}`, description: err?.message || 'Unknown error', variant: 'destructive' as any });
    }
  };

  /* ── preference order handlers ── */

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setRankedIds(ids => {
      const from = ids.indexOf(String(active.id));
      const to = ids.indexOf(String(over.id));
      if (from < 0 || to < 0) return ids;
      return arrayMove(ids, from, to);
    });
  };

  const moveRank = (from: number, to: number) => {
    setRankedIds(ids => (to < 0 || to >= ids.length ? ids : arrayMove(ids, from, to)));
  };

  const removeFromRanking = (id: string) => setRankedIds(ids => ids.filter(x => x !== id));
  const addToRanking = (id: string) => setRankedIds(ids => (ids.includes(id) ? ids : [...ids, id]));

  const saveOrder = async () => {
    setSavingOrder(true);
    try {
      // Persist only what changed: position in the list IS the rank, so two
      // brands can never share a number.
      const updates: Array<{ id: string; rank: number | null }> = [];
      rankedIds.forEach((id, i) => {
        const b = byId.get(id);
        if (!b || rankOf(b) !== i + 1) updates.push({ id, rank: i + 1 });
      });
      for (const id of initialRankedIds) {
        if (!rankedIds.includes(id)) updates.push({ id, rank: null });
      }
      if (!updates.length) { setSavingOrder(false); return; }
      let failed = 0;
      const BATCH = 6;
      for (let i = 0; i < updates.length; i += BATCH) {
        const chunk = updates.slice(i, i + BATCH);
        const results = await Promise.allSettled(
          chunk.map(u => brandsAPI.update(u.id, { preferenceRank: u.rank })));
        failed += results.filter(r => r.status === 'rejected').length;
      }
      await fetchBrands();
      if (failed) {
        toast({ title: 'Preference order partially saved', description: `${failed} of ${updates.length} updates failed. Check and save again.`, variant: 'destructive' as any });
      } else {
        toast({ title: 'Preference order saved', description: `${updates.length} brand${updates.length === 1 ? '' : 's'} updated.` });
      }
    } catch (err: any) {
      console.error('Failed to save preference order', err);
      toast({ title: 'Failed to save order', description: err?.message || 'Unknown error', variant: 'destructive' as any });
    } finally {
      setSavingOrder(false);
    }
  };

  const discardOrder = () => setRankedIds(initialRankedIds);

  /* ── render ── */

  const chipGroups: ChipGroup[] = [
    {
      key: 'status', label: 'Status', value: status, onChange: setStatus,
      options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }],
    },
    {
      key: 'featured', label: 'Featured', value: featuredOnly, onChange: setFeaturedOnly,
      help: 'Featured brands are shown first wherever brands are listed.',
      options: [{ value: 'yes', label: 'Featured' }, { value: 'no', label: 'Not featured' }],
    },
    {
      key: 'rank', label: 'Preference', value: rankFilter, onChange: setRankFilter,
      help: 'A ranked brand\u2019s products lead the category pages.',
      options: [{ value: 'ranked', label: 'Ranked' }, { value: 'unranked', label: 'Unranked' }],
    },
    {
      key: 'products', label: 'Products', value: productsFilter, onChange: setProductsFilter,
      options: brands.some((b) => productsOf(b) !== null)
        ? [{ value: 'filled', label: 'Has products' }, { value: 'empty', label: 'Empty' }]
        : [],
    },
  ];
  const clearChips = () => { setStatus(''); setFeaturedOnly(''); setRankFilter(''); setProductsFilter(''); };

  /** What needs a look first: switched off, or live with nothing to sell. */
  const attentionItems = [
    {
      n: brands.filter((b) => b.isActive === false).length,
      label: 'switched off',
      apply: () => { clearChips(); setStatus('inactive'); },
    },
    {
      n: brands.filter((b) => b.isActive !== false && productsOf(b) === 0).length,
      label: 'live with no products',
      apply: () => { clearChips(); setStatus('active'); setProductsFilter('empty'); },
    },
  ].filter((a) => a.n > 0);

  const exportBrands = () => downloadCsv(
    `brands-${new Date().toISOString().slice(0, 10)}.csv`,
    [
      { key: 'name', label: 'Name' },
      { key: 'nickname', label: 'Short name' },
      { key: 'slug', label: 'Slug' },
      { key: 'isActive', label: 'Active', format: (b: Brand) => (b.isActive !== false ? 'Yes' : 'No') },
      { key: 'isFeatured', label: 'Featured', format: (b: Brand) => (b.isFeatured ? 'Yes' : 'No') },
      { key: 'rank', label: 'Preference rank', format: (b: Brand) => rankOf(b) ?? '' },
      { key: 'products', label: 'Products', format: (b: Brand) => productsOf(b) ?? '' },
      { key: 'metaTitle', label: 'Meta title' },
    ],
    filteredBrands,
  );

  const selectedRank = selectedId ? rankOf(byId.get(selectedId) || ({} as Brand)) : null;

  return (
    <Page width="full">
      <PageHeader
        title="Brands"
        description="The makers whose products you sell, and the order their products appear in."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={exportBrands} disabled={!filteredBrands.length}>
              Export
            </Button>
            {canManageBrands && (
              <Button onClick={openCreate} className="flex items-center gap-2">
                <FaPlus className="h-4 w-4" /> New brand
              </Button>
            )}
          </>
        }
      />

      <Tabs defaultValue="brands">
        <TabsList>
          <TabsTrigger value="brands">Brands</TabsTrigger>
          <TabsTrigger value="preference">
            Preference order
            {orderDirty && <span className="ml-2 h-2 w-2 rounded-full bg-amber-500 inline-block" aria-label="Unsaved changes" />}
          </TabsTrigger>
        </TabsList>

        {/* ═══ Tab 1: full-width management table; editing happens in a drawer ═══ */}
        <TabsContent value="brands" forceMount className="data-[state=inactive]:hidden mt-4">
          <Card className="shadow-sm">
            <CardHeader className="pb-4 border-b space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <CardDescription className="m-0">
                  {filteredBrands.length === brands.length
                    ? `${brands.length} brands`
                    : `${filteredBrands.length} of ${brands.length} brands`}
                </CardDescription>
                <FilterChips groups={chipGroups} onClearAll={clearChips} />
              </div>
              {!loading && attentionItems.length > 0 && (
                <div className="flex flex-wrap gap-1.5" aria-label="Brands to look at">
                  {attentionItems.map((a) => (
                    <button
                      key={a.label}
                      type="button"
                      onClick={a.apply}
                      className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs text-amber-800 tabular-nums hover:bg-amber-100"
                    >
                      {a.n} {a.label}
                    </button>
                  ))}
                </div>
              )}
              <div className="relative">
                <FaSearch className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  placeholder="Search brands by name or slug…"
                  aria-label="Search brands"
                  data-testid="brands-search"
                  className="pl-9 max-w-md"
                />
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {loading ? (
                <BlockSkeleton lines={10} className="p-4" />
              ) : filteredBrands.length === 0 ? (
                <EmptyState
                  icon={FaSearch as any}
                  title={brands.length === 0 ? 'No brands yet' : 'Nothing matches'}
                  description={brands.length === 0
                    ? 'A brand groups the products one maker supplies. Create the first one.'
                    : 'No brand matches this search and these filters.'}
                  action={brands.length === 0
                    ? (canManageBrands ? <Button size="sm" onClick={openCreate}>New brand</Button> : undefined)
                    : <Button variant="outline" size="sm" onClick={() => { setQuery(''); clearChips(); }}>Clear search and filters</Button>}
                />
              ) : (
                <div className="max-h-[640px] overflow-y-auto">
                  <Table>
                    <TableHeader className="sticky top-0 bg-background z-10">
                      <TableRow>
                        <TableHead>Brand</TableHead>
                        <TableHead className="w-28">Preference</TableHead>
                        <TableHead className="w-24 text-right hidden sm:table-cell">Products</TableHead>
                        <TableHead className="w-24 text-center">Active</TableHead>
                        <TableHead className="w-24 text-center">Featured</TableHead>
                        <TableHead className="w-28 text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredBrands.map(brand => {
                        const rank = rankOf(brand);
                        const thumb = thumbOf(brand);
                        return (
                          <TableRow key={brand._id} className="group">
                            <TableCell className="py-2">
                              <button type="button" onClick={() => openEdit(brand)}
                                className="flex items-center gap-3 text-left w-full">
                                {thumb ? (
                                  <div className="h-9 w-9 flex-shrink-0 bg-white rounded border overflow-hidden">
                                    <img src={thumb} alt="" className="h-full w-full object-contain" />
                                  </div>
                                ) : (
                                  <div className="h-9 w-9 flex-shrink-0 rounded border bg-muted flex items-center justify-center text-xs font-semibold text-muted-foreground">
                                    {brand.name.slice(0, 2).toUpperCase()}
                                  </div>
                                )}
                                <span className="min-w-0">
                                  <span className="block font-medium truncate group-hover:underline">{brand.name}</span>
                                  <span className="block text-xs text-muted-foreground font-mono truncate">{brand.slug}</span>
                                </span>
                              </button>
                            </TableCell>
                            <TableCell className="py-2">
                              {rank !== null ? (
                                <Badge variant="default" className="text-xs bg-emerald-600 hover:bg-emerald-700">#{rank}</Badge>
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              )}
                            </TableCell>
                            <TableCell className="py-2 text-right tabular-nums hidden sm:table-cell">
                              {productsOf(brand) === null ? (
                                <span className="text-xs text-muted-foreground">-</span>
                              ) : (
                                <span className={productsOf(brand) === 0 && brand.isActive !== false ? 'text-amber-600' : ''}>
                                  {productsOf(brand)}
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="py-2 text-center">
                              <Switch
                                checked={brand.isActive !== false}
                                onCheckedChange={(v) => quickToggle(brand, 'isActive', v)}
                                disabled={!canManageBrands}
                                aria-label={`${brand.name} active`}
                              />
                            </TableCell>
                            <TableCell className="py-2 text-center">
                              <Switch
                                checked={brand.isFeatured === true}
                                onCheckedChange={(v) => quickToggle(brand, 'isFeatured', v)}
                                disabled={!canManageBrands}
                                aria-label={`${brand.name} featured`}
                              />
                            </TableCell>
                            <TableCell className="py-2 text-right">
                              <div className="flex justify-end gap-1.5">
                                {canManageBrands && (
                                  <Button variant="ghost" size="sm" className="h-8 w-8 p-0" onClick={() => openEdit(brand)} aria-label={`Edit ${brand.name}`}>
                                    <FaPen className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                                {canDeleteBrands && (
                                  <Button variant="ghost" size="sm" className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive" onClick={() => handleDelete(brand)} aria-label={`Delete ${brand.name}`}>
                                    <FaTrash className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ═══ Tab 2: preference order — position in the list IS the rank ═══ */}
        <TabsContent value="preference" forceMount className="data-[state=inactive]:hidden mt-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <Card className="shadow-sm">
              <CardHeader className="pb-4 border-b">
                <CardTitle>Ranked brands</CardTitle>
                <CardDescription>
                  Drag to reorder: #1's products lead category pages. Position is the rank,
                  so no two brands can share a number.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-3">
                {rankedBrands.length === 0 ? (
                  <div className="p-10 text-center text-muted-foreground text-sm">
                    No ranked brands yet. Add them from the right.
                  </div>
                ) : (
                  <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                    <SortableContext items={rankedIds} strategy={verticalListSortingStrategy}>
                      <div className="space-y-1.5 max-h-[560px] overflow-y-auto pr-1">
                        {rankedBrands.map((b, i) => (
                          <SortableRankRow
                            key={b._id}
                            brand={b}
                            index={i}
                            total={rankedBrands.length}
                            onMove={moveRank}
                            onRemove={removeFromRanking}
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </DndContext>
                )}
                <div className="flex items-center justify-between gap-3 pt-3 mt-2 border-t">
                  <p className="text-xs text-muted-foreground m-0 tabular-nums">
                    {orderDirty ? 'Unsaved changes' : 'Order saved'}
                    {', '}{rankedBrands.length} ranked, {brands.length - rankedBrands.length} unranked (unranked always sort last)
                  </p>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={discardOrder} disabled={!orderDirty || savingOrder}>
                      Discard
                    </Button>
                    {canManageBrands && (
                      <Button type="button" size="sm" onClick={saveOrder} disabled={!orderDirty || savingOrder}>
                        <FaSave className="mr-2 h-3.5 w-3.5" />
                        {savingOrder ? 'Saving…' : 'Save order'}
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="shadow-sm">
              <CardHeader className="pb-4 border-b">
                <CardTitle>Not ranked</CardTitle>
                <CardDescription>These brands sort after every ranked brand on category pages.</CardDescription>
                <div className="relative pt-1">
                  <FaSearch className="absolute left-3 top-[calc(50%+2px)] -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={poolQuery}
                    onChange={e => setPoolQuery(e.target.value)}
                    placeholder="Search unranked brands…"
                    className="pl-9"
                  />
                </div>
              </CardHeader>
              <CardContent className="p-3">
                {unrankedBrands.length === 0 ? (
                  <div className="p-10 text-center text-muted-foreground text-sm">
                    {brands.length === rankedIds.length ? 'Every brand is ranked.' : 'No unranked brands match the search.'}
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-[560px] overflow-y-auto pr-1">
                    {unrankedBrands.map(b => {
                      const thumb = thumbOf(b);
                      return (
                        <div key={b._id} className="flex items-center gap-3 px-3 py-2 bg-background border rounded-md">
                          {thumb ? (
                            <div className="h-8 w-8 flex-shrink-0 bg-white rounded border overflow-hidden">
                              <img src={thumb} alt="" className="h-full w-full object-contain" />
                            </div>
                          ) : (
                            <div className="h-8 w-8 flex-shrink-0 rounded border bg-muted flex items-center justify-center text-xs font-semibold text-muted-foreground">
                              {b.name.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <span className="flex-1 min-w-0 truncate text-sm">{b.name}</span>
                          {!b.isActive && <Badge variant="secondary" className="text-xs flex-shrink-0">Inactive</Badge>}
                          <Button type="button" variant="outline" size="sm" className="flex-shrink-0"
                            onClick={() => addToRanking(b._id)}>
                            <FaPlus className="mr-1.5 h-3 w-3" /> Rank
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      {/* ═══ Drawer editor — fields grouped into small tabs so the form never
          reads as a 14-field wall ═══ */}
      <Sheet open={editorOpen} onOpenChange={setEditorOpen}>
        <SheetContent className="w-full sm:max-w-xl overflow-y-auto p-0">
          <form onSubmit={handleSubmit} className="flex flex-col h-full">
            <SheetHeader className="px-6 pt-6 pb-4 border-b text-left">
              <SheetTitle>{selectedId ? `Edit ${formState.name || 'brand'}` : 'Create Brand'}</SheetTitle>
              {/* `asChild` so this renders a <div>, not Radix's default <p>:
                  the Badge below is a <div>, and a block element inside a <p>
                  is invalid HTML that React reports as a hydration error on
                  every open of this editor. Pre-existing; fixed in passing. */}
              <SheetDescription asChild>
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  {selectedId ? (
                    selectedRank !== null
                      ? <><Badge variant="default" className="bg-emerald-600 hover:bg-emerald-700">#{selectedRank} preferred</Badge>
                          <span>rank is managed on the Preference order tab</span></>
                      : <span>Not ranked. Rank it on the Preference order tab</span>
                  ) : <span>Fill the basics; images and SEO can come later.</span>}
                </div>
              </SheetDescription>
            </SheetHeader>

            {error && (
              <div className="mx-6 mt-4 p-3 border border-destructive/50 bg-destructive/10 text-sm text-destructive rounded-md">
                {error}
              </div>
            )}

            <div className="flex-1 px-6 py-4">
              <Tabs defaultValue="details" onValueChange={(v) => setTabsSeen((seen) => (seen.has(v) ? seen : new Set(seen).add(v)))}>
                {/* Seven tabs wrap onto a second row in the drawer instead of squeezing. */}
                <TabsList className="flex h-auto w-full flex-wrap justify-start">
                  <TabsTrigger value="details">Details</TabsTrigger>
                  <TabsTrigger value="images">Images</TabsTrigger>
                  <TabsTrigger value="products">Products</TabsTrigger>
                  <TabsTrigger value="ranges">Shop by range</TabsTrigger>
                  <TabsTrigger value="pricing">Pricing</TabsTrigger>
                  <TabsTrigger value="ownership">Ownership</TabsTrigger>
                  <TabsTrigger value="seo">Content &amp; SEO</TabsTrigger>
                </TabsList>

                <TabsContent value="details" forceMount className="data-[state=inactive]:hidden mt-4 space-y-5">
                  <div className="space-y-2">
                    <Label htmlFor="name">Name <span className="text-destructive">*</span></Label>
                    <Input
                      id="name"
                      value={formState.name}
                      onChange={e => setFormState({ ...formState, name: e.target.value })}
                      placeholder="Brand name"
                      required
                    />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="slug">Slug</Label>
                      <Input
                        id="slug"
                        value={formState.slug}
                        onChange={e => setFormState({ ...formState, slug: e.target.value })}
                        placeholder="Optional custom slug"
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="nickname">Short name</Label>
                      <Input
                        id="nickname"
                        value={formState.nickname}
                        onChange={e => setFormState({ ...formState, nickname: e.target.value })}
                        placeholder="e.g. Father Muller"
                      />
                      <p className="text-xs text-muted-foreground">
                        What people actually call it, when the registered name is long.
                      </p>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="displayOrder">Tile order</Label>
                      <Input
                        id="displayOrder"
                        type="number"
                        value={formState.displayOrder}
                        onChange={e => setFormState({ ...formState, displayOrder: e.target.value })}
                        placeholder="0"
                      />
                      <p className="text-xs text-muted-foreground">Orders brand tiles on brand listing pages (not products).</p>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="description" className="inline-flex items-center gap-1.5">Description <InfoTip text="Two or three sentences shown on the brand page and used as the default meta description." /></Label>
                      <AiTextButton entity="brand" entityId={selectedId || undefined} draft={() => formState} field="brand.description" label="Brand description"
                        value={formState.description} onResult={(v) => setFormState({ ...formState, description: String(v) })} />
                    </div>
                    <Textarea
                      id="description"
                      rows={3}
                      value={formState.description}
                      onChange={e => setFormState({ ...formState, description: e.target.value })}
                      placeholder="Optional short description"
                      className="resize-y"
                    />
                  </div>
                  <div className="flex items-center gap-8 pt-1">
                    <div className="flex items-center space-x-2">
                      <Switch
                        id="isActive"
                        checked={formState.isActive}
                        onCheckedChange={(checked) => setFormState({ ...formState, isActive: checked })}
                      />
                      <Label htmlFor="isActive" className="cursor-pointer">Active</Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Switch
                        id="isFeatured"
                        checked={formState.isFeatured}
                        onCheckedChange={(checked) => setFormState({ ...formState, isFeatured: checked })}
                      />
                      <Label htmlFor="isFeatured" className="cursor-pointer">Featured</Label>
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="images" forceMount className="data-[state=inactive]:hidden mt-4 space-y-5">
                  {/* Each slot names its image spec: the hint under the field, the
                      upload check and the AI generator all size from it. */}
                  <ImageInputWithActions label="Logo" spec="brand.logo" folder="brands" entity="brand" entityId={selectedId || undefined} draft={() => formState}
                    value={formState.logoUrl || ''} onChange={(url: string) => setFormState({ ...formState, logoUrl: url })} placeholder="Logo URL (https://...)" />
                  <ImageInputWithActions label="Main image" spec="brand.main" folder="brands" entity="brand" entityId={selectedId || undefined} draft={() => formState} referenceImages={formState.logoUrl ? [formState.logoUrl] : undefined}
                    value={formState.imageUrl || ''} onChange={(url: string) => setFormState({ ...formState, imageUrl: url })} placeholder="Main image URL (https://...)" />
                  <ImageInputWithActions label="Banner" spec="brand.banner" folder="brands" entity="brand" entityId={selectedId || undefined} draft={() => formState} referenceImages={formState.logoUrl ? [formState.logoUrl] : undefined}
                    value={formState.bannerUrl || ''} onChange={(url: string) => setFormState({ ...formState, bannerUrl: url })} placeholder="Banner URL (https://...)" />
                  <ImageInputWithActions label="Thumbnail" spec="brand.thumbnail" folder="brands" entity="brand" entityId={selectedId || undefined} draft={() => formState}
                    value={formState.thumbnailUrl || ''} onChange={(url: string) => setFormState({ ...formState, thumbnailUrl: url })} placeholder="Thumbnail URL (https://...)" />
                </TabsContent>

                <TabsContent value="products" forceMount className="data-[state=inactive]:hidden mt-4">
                  {tabsSeen.has('products') && <BrandProducts brandId={selectedId} brandSlug={formState.slug} canManage={canManageBrands} />}
                </TabsContent>

                <TabsContent value="ranges" forceMount className="data-[state=inactive]:hidden mt-4">
                  {tabsSeen.has('ranges') && <BrandRanges brandId={selectedId} canManage={canManageBrands} />}
                </TabsContent>

                {/* The policy loads when the tab is first opened, and saves on its own button
                    (Update Brand does not save it). */}
                <TabsContent value="pricing" forceMount className="data-[state=inactive]:hidden mt-4">
                  {tabsSeen.has('pricing') && <PolicyForm
                    scope="brand"
                    id={selectedId}
                    canManage={canManageBrands}
                    narrow
                    heading={(
                      <p className="text-xs text-muted-foreground">
                        Automatic pricing for every item of this brand. Each value inherits from the whole website
                        (Catalog, Pricing) unless set here; one item can still set its own on the product form.
                        Saved with its own Save pricing button.
                      </p>
                    )}
                  />}
                </TabsContent>

                <TabsContent value="ownership" forceMount className="data-[state=inactive]:hidden mt-4 space-y-5">

                  <div className="rounded-md border bg-muted/30 p-3 text-xs text-muted-foreground">

                    A brand is intellectual property. Recording who owns it (and who is licensed

                    to use it) is what lets the same company later appear as a supplier, a seller

                    or a client without being typed in twice. Leave a field blank if you do not know:

                    "not recorded" is a real answer and is stored as one.

                  </div>


                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

                    <CompanyPicker

                      label="Brand owner"

                      hint="The company that owns the trademark."

                      createRole="brand_owner"

                      value={formState.ownerPartyId}

                      onChange={(id) => setFormState({ ...formState, ownerPartyId: id })}

                    />

                    <CompanyPicker

                      label="Manufacturer"

                      hint="Who makes the goods, when that is a different company."

                      createRole="manufacturer"

                      value={formState.manufacturerPartyId}

                      onChange={(id) => setFormState({ ...formState, manufacturerPartyId: id })}

                    />

                  </div>

                  {/* CAT-11 (META-9C): sent to the Meta catalog for this brand's products; Meta asks for both to sell in India. */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <Label htmlFor="brand-origin">Country of origin</Label>
                      <select id="brand-origin" value={formState.originCountry} onChange={(e) => setFormState({ ...formState, originCountry: e.target.value })}
                        className="h-9 w-full rounded-md border bg-white px-2 text-sm">
                        <option value="">Not recorded</option>
                        {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                      </select>
                      <p className="text-xs text-muted-foreground">Where this brand's products are made, unless a product says otherwise.</p>
                    </div>
                    <CompanyPicker
                      label="Importer"
                      hint="The company that imports them, with its registered address. Used when they are made outside your country."
                      createRole="importer"
                      value={formState.importerPartyId}
                      onChange={(id) => setFormState({ ...formState, importerPartyId: id })}
                    />
                  </div>

                  {/* PRODUCT-ID: brands.identifiers_assigned (true / false / null). */}
                  <div className="space-y-1">
                    <Label id="brand-barcodes-label">Does this maker print barcodes on its packs?</Label>
                    <div role="radiogroup" aria-labelledby="brand-barcodes-label" className="flex flex-wrap gap-2">
                      {BARCODE_ANSWERS.map((o) => (
                        <label key={o.label}
                          className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm cursor-pointer ${formState.identifiersAssigned === o.value ? 'border-primary bg-primary/10' : 'bg-white hover:bg-muted/50'}`}>
                          <input type="radio" name="brand-barcodes" className="accent-primary"
                            checked={formState.identifiersAssigned === o.value}
                            onChange={() => setFormState({ ...formState, identifiersAssigned: o.value })} />
                          {o.label}
                        </label>
                      ))}
                    </div>
                    <p className="text-xs text-muted-foreground">No means Google is told these items have no barcode, unless a variation has one.</p>
                  </div>


                  <div className="space-y-2">

                    <Label>Licensed to</Label>

                    <BrandLicenses

                      brandId={selectedId}

                      ownerPartyId={formState.ownerPartyId}

                      canManage

                    />

                  </div>

                </TabsContent>


                <TabsContent value="seo" forceMount className="data-[state=inactive]:hidden mt-4 space-y-5">
                  {storyStatus === 'loading' ? (
                    <p role="status" className="text-sm text-muted-foreground">Loading brand story…</p>
                  ) : storyStatus === 'error' ? (
                    <p role="alert" className="text-sm text-destructive">Could not load the brand story. Reopen this brand to try again.</p>
                  ) : (
                    <ListingContentField
                      page="brand"
                      value={formState.content}
                      onChange={(content) => setFormState({ ...formState, content })}
                      readOnly={!canManageBrands || saving}
                    >
                      <AiTextButton entity="brand" entityId={selectedId || undefined} draft={() => formState}
                        field="brand.content" label="Brand story" format="html" value={formState.content}
                        disabled={!canManageBrands || saving}
                        onResult={(v) => setFormState((form) => ({ ...form, content: String(v) }))} />
                    </ListingContentField>
                  )}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2"><Label htmlFor="metaTitle">Meta title</Label><AiTextButton entity="brand" entityId={selectedId || undefined} draft={() => formState} field="brand.meta_title" label="Meta title" value={formState.metaTitle} onResult={(v) => setFormState({ ...formState, metaTitle: String(v) })} /></div>
                    <Input
                      id="metaTitle"
                      value={formState.metaTitle}
                      onChange={e => setFormState({ ...formState, metaTitle: e.target.value })}
                      placeholder="Shown in the browser tab & search results"
                    />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2"><Label htmlFor="metaDesc">Meta description</Label><AiTextButton entity="brand" entityId={selectedId || undefined} draft={() => formState} field="brand.meta_description" label="Meta description" value={formState.metaDesc} onResult={(v) => setFormState({ ...formState, metaDesc: String(v) })} /></div>
                    <Textarea
                      id="metaDesc"
                      rows={2}
                      value={formState.metaDesc}
                      onChange={e => setFormState({ ...formState, metaDesc: e.target.value })}
                      placeholder="~155 characters for search snippets"
                      className="resize-y"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Social share image (Open Graph)</Label>
                    <ImageInputWithActions
                      spec="brand.og" folder="brands" entity="brand" entityId={selectedId || undefined} draft={() => formState} referenceImages={formState.logoUrl ? [formState.logoUrl] : undefined}
                      value={formState.ogImageUrl || ''}
                      onChange={(url: string) => setFormState({ ...formState, ogImageUrl: url })}
                      label=""
                      placeholder="OG image URL (https://...)"
                    />
                  </div>
                </TabsContent>
              </Tabs>
            </div>

            <div className="sticky bottom-0 bg-background border-t px-6 py-4 flex gap-3">
              {canManageBrands && (
                <Button type="submit" disabled={saving} className="flex-1">
                  <FaSave className="mr-2" />
                  {saving ? 'Saving...' : selectedId ? 'Update Brand' : 'Create Brand'}
                </Button>
              )}
              <Button type="button" variant="outline" onClick={() => setEditorOpen(false)} className="flex-none">
                <FaUndo className="mr-2" />
                Cancel
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>
    </Page>
  );
};

export default Brands;
