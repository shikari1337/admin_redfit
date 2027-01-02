import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, FolderTree, Package, Store, Tags, X } from 'lucide-react';
import { Btn, Card, Field, SearchInput, SectionCard, inrMinor } from '@/components/erp';
import CatalogItemPicker, { useCatalogItems } from '@/components/common/CatalogItemPicker';
import InfoTip from '@/components/common/InfoTip';
import { ErrorNote, Loading, Notice, useLoad } from '@/pages/panels/erp/shared';
import { loadEngine, previewEngine, type EngineConfig, type EngineRule, type RuleChannel, type RuleScope } from '@/lib/v2/pricing';
import { channelName, policyUrl, scopeName, targetName, type Target } from './engineRules';
import PricePreview from './PricePreview';
import EngineEditor from './EngineEditor';

const scopes = [
  { key:'brand', label:'Brands', icon:Tags },
  { key:'category', label:'Categories', icon:FolderTree },
  { key:'variation', label:'SKUs', icon:Package },
  { key:'store', label:'Whole store', icon:Store },
] as const;
const channels = ['', 'online_store', 'app'] as const;
const PRIORITY = "When several rules cover one item, its SKU's rule is used first, then its category's, then its brand's, then the store's. At the same step, a rule for the website or the app is used before one for every channel. If an item sits in several categories with rules, the highest minimum margin is used. A category rule covers products filed in that category itself, not in its subcategories. The lowest discount cap of all matching rules always holds. A new order your staff take uses the website's rules; changing an app order uses the app's. Marketplaces keep their own prices. The app's preview starts from the catalogue price, before any app only price.";

function SavedRules({rules, labels, edit}: {
  rules:EngineRule[]; labels:Map<string,string>; edit:(target:Target) => void;
}) {
  const [scope,setScope] = useState('');
  const [page,setPage] = useState(0);
  const [search,setSearch] = useState('');
  const matches = rules.filter(rule => (!scope || rule.scope === scope) &&
    (rule.id === null ? 'whole store' : (labels.get(rule.id) ?? '') + ' ' + rule.id).toLowerCase().includes(search.toLowerCase().trim()));
  const perPage = 10;
  const visible = matches.slice(page * perPage,(page + 1) * perPage);
  const ids = visible.flatMap(r => r.scope === 'variation' && r.id ? [r.id] : []);
  const names = useLoad(() => previewEngine(rules,{ids}), [rules,ids.join(',')], ids.length > 0);
  function targetOf(rule:EngineRule):Target {
    const row = names.data?.rows.find(r => r.id === rule.id);
    const label = rule.id === null ? 'Whole store' : labels.get(rule.id) || row?.sku || row?.name || rule.id;
    return { scope:rule.scope, ids:rule.id ? [rule.id] : [], names:[label], channel:rule.channel ?? undefined };
  }
  return <SectionCard title={'Saved rules (' + rules.length + ')'} description="For a SKU search by product name or code, use the catalogue above.">
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Find by brand, category or rule ID" className="min-w-0 flex-1 basis-48">
        <SearchInput className="h-11 w-full" value={search} onChange={e => {setSearch(e.target.value); setPage(0);}}/>
      </Field>
      {[{key:'',label:'All'}, ...scopes].map(s => <Btn key={s.key} size="lg" variant={scope === s.key ? 'outline' : 'ghost'}
        aria-pressed={scope === s.key} onClick={() => {setScope(s.key);setPage(0);}}>{s.label}</Btn>)}
    </div>
    <ul className="mt-3 divide-y text-sm">
      {visible.map(rule => {
        const target = targetOf(rule);
        return <li key={rule.scope + rule.id + (rule.channel ?? '')} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0 flex-1 basis-48">
            <p className="break-words font-semibold">{scopeName[rule.scope]}: {targetName(target)}, {channelName[rule.channel ?? ''].toLowerCase()}{!rule.enabled && ' (disabled)'}</p>
            <p className="text-gray-600">Margin at least {rule.margin_pct}%, shipping {inrMinor(rule.shipping_minor)}
              {rule.max_discount_pct != null && ', cap ' + rule.max_discount_pct + '%'}
              {rule.target_discount_pct != null && ', target ' + rule.target_discount_pct + '%'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {rule.scope !== 'category' && <Btn asChild variant="ghost" size="lg"><Link to={policyUrl(target)} state={{label:targetName(target)}}>Google</Link></Btn>}
            <Btn size="lg" variant="outline" onClick={() => edit(target)}>Edit</Btn>
          </div>
        </li>;
      })}
      {!visible.length && <li className="py-4 text-sm text-gray-600">No saved rules match these filters.</li>}
    </ul>
    {matches.length > perPage && <div className="flex items-center justify-end gap-2 text-sm">
      Page {page + 1}
      <Btn size="lg" variant="outline" disabled={!page} onClick={() => setPage(page-1)}>Previous</Btn>
      <Btn size="lg" variant="outline" disabled={(page + 1) * perPage >= matches.length} onClick={() => setPage(page+1)}>Next</Btn>
    </div>}
  </SectionCard>;
}

function Workspace({initial}: {initial:EngineConfig}) {
  const [query] = useSearchParams();
  const initialSearch = query.get('sku') || '';
  const [config,setConfig] = useState(initial);
  const [saved,setSaved] = useState('');
  const [target,setTarget] = useState<Target>();
  const [scope,setScope] = useState<RuleScope>(initialSearch ? 'variation' : 'brand');
  const [channel,setChannel] = useState<'' | RuleChannel>('');
  const [brandIds,setBrandIds] = useState<string[]>([]);
  const [categoryIds,setCategoryIds] = useState<string[]>([]);
  const [picks,setPicks] = useState<Record<string,string>>({});
  const top = useRef<HTMLDivElement>(null);
  const brands = useCatalogItems('brand');
  const categories = useCatalogItems('category');
  const labels = new Map([...brands.items, ...categories.items].map(b => [b.id,b.name]));
  const ids = {variation:Object.keys(picks), brand:brandIds, category:categoryIds, store:[]}[scope];
  const names = scope === 'store' ? ['Whole store'] : ids.map(id => scope === 'variation' ? picks[id] : labels.get(id) || id);
  const selection:Target = {scope, ids, names, channel:channel || undefined};
  const enabled = config.rules.filter(r => r.enabled).length;
  const go = (next?:Target) => {
    setTarget(next);
    setSaved('');
    requestAnimationFrame(() => top.current?.focus());
  };
  function save(next:EngineConfig) {
    setConfig(next);
    setPicks({});
    setBrandIds([]);
    setCategoryIds([]);
    setChannel('');
    go();
    setSaved('Saved pricing for ' + targetName(target!) + '. Check the refreshed catalogue below.');
  }
  return <div className="scroll-mt-24 space-y-5 outline-none" tabIndex={-1} ref={top}>
    {saved && <Notice tone="good">{saved}</Notice>}
    {target ? <EngineEditor config={config} target={target} onBack={() => go()} onSaved={save}/> : <>
      <Card className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-display text-lg font-bold">Choose what to price <InfoTip text={PRIORITY}/></h2>
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-700">
            {enabled > 0 && <CheckCircle2 className="h-4 w-4 text-emerald-700"/>}
            {enabled ? enabled + ' active ' + (enabled === 1 ? 'rule' : 'rules') : 'Dynamic pricing is off'}
          </span>
        </div>
        <p className="max-w-3xl text-sm text-gray-600">Choose products, set a minimum margin, then preview costs and discounts for retail shoppers and business buyers. Pricing changes only when you apply a rule.</p>
        <div className="flex flex-wrap gap-2">
          {scopes.map(s => <Btn key={s.key} size="lg" aria-pressed={scope === s.key}
            variant="outline" className={scope === s.key ? 'border-brand-500 bg-brand-50 font-bold text-gray-900' : undefined}
            onClick={() => setScope(s.key)}><s.icon/>{s.label}</Btn>)}
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Where the rule applies">
          <span className="text-sm text-gray-700">Where it applies</span>
          {channels.map(c => <Btn key={c} size="lg" aria-pressed={channel === c} variant="outline"
            className={channel === c ? 'border-brand-500 bg-brand-50 font-bold text-gray-900' : undefined}
            onClick={() => setChannel(c)}>{channelName[c]}</Btn>)}
        </div>
        {scope === 'category' && <div className="max-w-xl [&_input]:h-11">
          <CatalogItemPicker kind="category" value={categoryIds} onChange={setCategoryIds} max={500} ordered={false}
            label="Find one or more categories"/>
        </div>}
        {scope === 'brand' && <div className="max-w-xl [&_input]:h-11">
          <CatalogItemPicker kind="brand" value={brandIds} onChange={setBrandIds} max={500} ordered={false}
            label="Find one or more brands"/>
        </div>}
        {scope === 'store' && <Notice tone="warn">A store rule can affect every product. SKU rules come first, then category rules, brand rules and the store's. The lowest discount cap wins.</Notice>}
        {scope === 'variation' && !ids.length && <p className="text-sm text-gray-700">Tick SKUs in the catalogue below. Your selection stays across pages.</p>}
        {scope === 'variation' && ids.length > 0 && <div className="flex max-h-36 flex-wrap gap-2 overflow-auto">
          {ids.map(id => <Btn key={id} variant="outline" aria-label={'Remove ' + picks[id]} onClick={() => {
            const next = {...picks}; delete next[id]; setPicks(next);
          }}>{picks[id]}<X/></Btn>)}
        </div>}
        {ids.length > 500 && <Notice tone="bad">Select up to 500 SKUs at once.</Notice>}
        <div className="flex flex-wrap items-center gap-3">
          <Btn size="lg" onClick={() => go(selection)} disabled={!names.length || names.length > 500}>
            {names.length > 1 ? 'Set rule for ' + targetName(selection) : 'Set ' + scopeName[scope] + ' rule'} <ArrowRight/>
          </Btn>
          {names.length === 1 && scope !== 'category' && <Btn asChild size="lg" variant="outline">
            <Link to={policyUrl(selection)} state={{label:targetName(selection)}}>Google & discovery</Link>
          </Btn>}
          {ids.length > 0 && <Btn variant="ghost" size="lg" onClick={() => scope === 'brand' ? setBrandIds([]) : scope === 'category' ? setCategoryIds([]) : setPicks({})}>Clear selection</Btn>}
        </div>
      </Card>
      <SectionCard title="Catalogue prices" description="Today's retail and B2B prices, unit cost and margins, sales and the last price change of every item. Products without an active rule keep today's price.">
        {(brands.error || categories.error) && <Notice tone="bad">{brands.error || categories.error}</Notice>}
        <PricePreview key={initialSearch} initialSearch={initialSearch} rules={config.rules} tiers={Object.keys(config.tiers).sort()} brands={brands.items}
          selection={{picks, change: next => {setScope('variation');setPicks(next);}}}/>
        {scope === 'variation' && ids.length > 0 && <div className="mt-3 flex justify-end">
          <Btn size="lg" disabled={ids.length > 500} onClick={() => go(selection)}>Set rule for {ids.length} selected <ArrowRight/></Btn>
        </div>}
      </SectionCard>
      {config.rules.length > 0 && <SavedRules rules={config.rules} labels={labels} edit={go}/>}
    </>}
  </div>;
}

export default function PricingEngine() {
  const config = useLoad(loadEngine,[]);
  if (config.error) return <ErrorNote error={config.error} what="Dynamic pricing" onRetry={config.reload}/>;
  if (!config.data) return <Loading label="Loading pricing rules"/>;
  return <Workspace initial={config.data}/>;
}
