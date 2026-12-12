/**
 * Product facts (INTL-ADMIN-2 part 1, program INTL-3): the facts a pack needs before it may be sold abroad, keyed by two
 * people, one group at a time. Three sections, only the one shown is mounted and read: Groups to key (the first key),
 * Waiting for a second person (the second key) and Accept in the store. The pharmacist's name and registration number live
 * in this component's memory only: never in the browser's storage, never carried to another person.
 * Backend: INTL-FACTS-1 (`docs/PORT_NOTES/INTL-FACTS-1.md`); the typed calls are `lib/v2/productFacts.ts`.
 */
import React, { useEffect, useRef, useState } from 'react';
import { TabBar } from '@/components/erp';
import { useIntlAccess } from '@/hooks/useIntlAccess';
import { ProductIds } from '../ids/ProductIds';
import { productIdsApi } from '@/lib/v2/productIds';
import { useLoad } from '@/pages/panels/erp/shared';
import { AcceptInStore } from './AcceptInStore';
import { GroupsToKey, type Pharmacist } from './GroupsToKey';
import { WaitingSecond } from './WaitingSecond';

const SECTIONS = [
  { key: 'ids', label: 'Product ids' },
  { key: 'key', label: 'Groups to key' },
  { key: 'second', label: 'Waiting for a second person' },
  { key: 'accept', label: 'Accept in the store' },
] as const;
type SectionKey = (typeof SECTIONS)[number]['key'];

export const ProductFacts: React.FC = () => {
  const { home } = useIntlAccess();
  // The section opens once, after the overview read has settled (no section is mounted, or read, before that).
  const [section, setSection] = useState<SectionKey | null>(null);
  // The overview of product ids is read once for this tab. It decides which section opens: "Product ids" while no pack has an id.
  const overview = useLoad(() => productIdsApi.overview(home?.store_id as string), [home?.store_id], !!home);
  const touched = useRef(false);
  useEffect(() => {
    if (touched.current || !home || !(overview.data || overview.error)) return;
    setSection((cur) => cur ?? (overview.data && overview.data.issued === 0 ? 'ids' : 'key'));
  }, [home, overview.data, overview.error]);
  const [pharmacist, setPharmacist] = useState<Pharmacist>({ name: '', registration: '' });
  // Bumped when a batch is keyed, so the waiting list reads again the next time it is opened.
  const [keyed, setKeyed] = useState(0);
  if (!home) return <p className="text-sm text-gray-700">Product facts belong to the home store. Open this page from the home store's admin.</p>;
  if (section === null) return <p className="text-sm text-gray-600">Reading where product ids stand</p>;
  return (
    <div className="space-y-4">
      <TabBar tabs={SECTIONS} active={section} onChange={(k) => { touched.current = true; setSection(k as SectionKey); }} />
      {section === 'ids' && <ProductIds storeId={home.store_id} overview={overview} />}
      {section === 'key' && <GroupsToKey storeId={home.store_id} pharmacist={pharmacist} onPharmacist={setPharmacist} onKeyed={() => setKeyed((n) => n + 1)} />}
      {section === 'second' && <WaitingSecond refresh={keyed} />}
      {section === 'accept' && <AcceptInStore storeId={home.store_id} />}
    </div>
  );
};

export default ProductFacts;
