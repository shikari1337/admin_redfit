import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, ShieldCheck } from 'lucide-react';
import { Btn, Field, SectionCard, TextInput, inrMinor } from '@/components/erp';
import { ErrorNote, Notice } from '@/pages/panels/erp/shared';
import { majorToMinor, minorToMajor } from '@/lib/v2/money';
import { saveEngine, type EngineConfig, type EngineRule, type PriceScenario } from '@/lib/v2/pricing';
import { channelName, replaceRules, selectedRules, targetFilter, targetName, type Target } from './engineRules';
import PricePreview from './PricePreview';

interface Props {
  config: EngineConfig;
  target: Target;
  onBack: () => void;
  onSaved: (config: EngineConfig) => void;
}
type Proposal = {rules: EngineRule[]; draft: EngineRule | null; filter: PriceScenario};

function readRule(form: HTMLFormElement, tiers: string[], target: Target): EngineRule {
  const fields = new FormData(form);
  const value = (key: string) => String(fields.get(key) ?? '').trim() || null;
  const money = (key: string) => {
    const raw = value(key);
    const amount = majorToMinor(raw);
    if (raw != null && amount == null) throw Error('Check each cost and enter an amount in rupees.');
    return amount;
  };
  const tier_discounts: Record<string,string> = {};
  for (const t of tiers) {
    const rate = value('tier-' + t);
    if (rate !== null) tier_discounts[t] = rate;
  }
  return {
    scope:target.scope, id:target.ids[0] ?? null, enabled:true,
    margin_pct:value('margin')!, target_discount_pct:value('target'), max_discount_pct:value('max'),
    fee_pct:value('fee'), fee_minor:money('fixed'), overhead_minor:money('overhead'),
    shipping_minor:money('shipping'), tier_discounts,
  };
}

function Rate({label, name, value, required, placeholder}: {
  label:string; name:string; value?:string | null; required?:boolean; placeholder?:string;
}) {
  return <Field label={label}>
    <TextInput className="h-11 w-full" name={name} defaultValue={value ?? ''} placeholder={placeholder}
      required={required} pattern="[0-9]{1,2}([.][0-9]{1,4})?" title="Enter 0 to 99.9999, using up to four decimal places." inputMode="decimal"/>
  </Field>;
}

function Amount({label, name, value, required, placeholder}: {
  label:string; name:string; value?:number | null; required?:boolean; placeholder?:string;
}) {
  return <Field label={label}>
    <TextInput className="h-11 w-full" name={name} defaultValue={value == null ? '' : minorToMajor(value)}
      required={required} placeholder={placeholder} inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?"
      title="Enter rupees, using up to two decimal places."/>
  </Field>;
}

function Confirmation({ issues, sampled, target, proposal, config, onSaved }: Props & {
  issues:number; sampled:boolean; proposal:Proposal;
}) {
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  async function apply() {
    if (busy || !accepted) return;
    setBusy(true);
    try { onSaved(await saveEngine(config.revision,proposal.rules)); }
    catch (e) { setError(e); setAccepted(false); setBusy(false); }
  }
  const name = targetName(target);
  return <div className="space-y-3">
    <Notice tone="warn" title={issues ? issues + ' affected SKUs on this page need attention' : 'Check the full scope before applying'}>
      {sampled && <p>This preview shows a sample. Your filters, buyer and PIN only affect the preview.</p>}
      <p>The change applies to {name} ({channelName[target.channel ?? ''].toLowerCase()}), including items outside this page. An unknown unit cost or a minimum price above MRP stops that item from being sold.</p>
    </Notice>
    {error ? <ErrorNote error={error} what="Saving price rules"/> : null}
    <div className="flex flex-wrap items-center justify-between gap-3">
      <label className="flex min-h-11 max-w-2xl items-center gap-3 text-sm">
        <input type="checkbox" className="h-5 w-5 shrink-0 accent-brand-700" checked={accepted} disabled={busy}
          onChange={e => setAccepted(e.target.checked)}/>
        I reviewed the selected scope and accept the impact on selling prices and availability, including unpreviewed products.
      </label>
      <Btn size="lg" variant={proposal.draft ? 'primary' : 'danger'} disabled={!accepted || busy} onClick={apply}>
        <Check/>{busy ? 'Saving…' : proposal.draft ? 'Apply pricing' : 'Remove rules'}
      </Btn>
    </div>
  </div>;
}

export default function EngineEditor(props: Props) {
  const { config, target, onBack } = props;
  const [proposal,setProposal] = useState<Proposal>();
  const heading = useRef<HTMLHeadingElement>(null);
  function showProposal(next?: Proposal) {
    setProposal(next);
    requestAnimationFrame(() => heading.current?.focus());
  }
  const [error,setError] = useState('');
  const selected = selectedRules(config.rules,target);
  const original = target.names.length === 1 ? selected[0] : undefined;
  const tiers = Object.keys(config.tiers).sort();
  const name = targetName(target);
  const draft = proposal?.draft;
  function preview(rule:EngineRule|null) {
    const rules = replaceRules(config.rules,target,rule);
    showProposal({ rules, draft:rule, filter:targetFilter(target) });
    setError('');
  }
  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try { preview(readRule(e.currentTarget,tiers,target)); }
    catch(e) { setError(e instanceof Error ? e.message : 'Please check the rule.'); }
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3">
      <Btn size="lg" variant="outline" onClick={() => proposal ? showProposal() : onBack()}>
        <ArrowLeft/>{proposal ? 'Edit rule' : 'Choose products'}
      </Btn>
      <h2 ref={heading} tabIndex={-1} className="min-w-0 scroll-mt-24 break-words text-lg font-bold outline-none">{proposal ? 'Review prices' : 'Set a rule'}: {name}, {channelName[target.channel ?? ''].toLowerCase()}</h2>
    </div>
    {target.names.length > 1 && <details className="rounded-lg border bg-white p-3 text-sm">
      <summary className="cursor-pointer">Selected {name}: {selected.length} existing rules {proposal && !draft ? 'will be removed' : 'will be replaced in full'}</summary>
      <p className="mt-2 max-h-48 overflow-auto break-words">{target.names.join(', ')}</p>
    </details>}
    <form className={proposal ? 'hidden' : 'space-y-4'} onSubmit={submit}>
      <SectionCard title="Margin and discount limits" description="For this scope, each enabled rule replaces the broader settings. The strictest discount cap still applies.">
        <div className="grid gap-4 sm:grid-cols-3">
          <Rate name="margin" label="Minimum margin on net sales (%)" value={original?.margin_pct ?? '5'} required/>
          <Rate name="target" label="Target discount off MRP (%)" value={original?.target_discount_pct} placeholder="Use existing price"/>
          <Rate name="max" label="Total discount cap off MRP (%)" value={original?.max_discount_pct} placeholder="No extra cap"/>
        </div>
        <p className="mt-3 text-sm text-gray-600">The cap includes Google discounts. Enter 0 to prevent discounting. The margin floor can reduce a requested discount.</p>
      </SectionCard>
      <SectionCard title="Costs per unit" description="The unit cost comes from your pricing policy on the Google and discovery tab: the ERP's price to stockist (PTS) of the batch sold next, a % of MRP for the whole website, a brand or one SKU, or the stock ledger's average cost. Enter a delivery fallback for when the destination is not known yet.">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Amount label="Shipping fallback (₹)" name="shipping" value={original?.shipping_minor} placeholder="Required" required/>
          <Rate label="Growcord fee (%)" name="fee" value={original?.fee_pct} placeholder="Automatic"/>
          <Amount label="Fixed fee (₹)" name="fixed" value={original?.fee_minor} placeholder="0"/>
          <Amount label="Other fixed costs (₹)" name="overhead" value={original?.overhead_minor} placeholder="0"/>
        </div>
        <p className="mt-3 text-sm text-gray-600">Margin uses revenue after included product tax. The automatic rate includes tax on the Growcord fee. The fixed fee is added separately. Other fixed costs are added to the unit cost of every item in this rule.</p>
      </SectionCard>
      <SectionCard title="Business buyers" description="A business buyer keeps the B2B price set on each product (the B2B price column). This rule only raises it to the minimum price, never lowers it. For a buyer tier you can set a target off MRP instead; leave a box empty to keep that tier's price.">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {tiers.map(t => <Rate key={t} label={t + ' (%)'} name={'tier-'+t} value={original?.tier_discounts[t]} placeholder="Existing price"/>)}
        </div>
        {!tiers.length && <p className="text-sm text-gray-600">No buyer tiers are set up, so every business buyer pays the product's B2B price, protected by this rule's minimum price.</p>}
        <Link className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold underline" to="/b2b?tab=tiers">Manage buyer tiers</Link>
      </SectionCard>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex flex-wrap justify-end gap-3">
        {selected.length > 0 && <Btn size="lg" variant="dangerOutline" type="button" onClick={() => preview(null)}>Preview removal</Btn>}
        <Btn size="lg" type="submit">Preview prices <ArrowRight/></Btn>
      </div>
    </form>
    {proposal && <SectionCard title={<span className="flex items-center gap-2"><ShieldCheck className="h-5 w-5"/>Preview only</span>}
      description="Prices have not changed. Check retail and business buyer prices before you apply (Engine price for).">
      <div className="mb-4 rounded-lg bg-brand-50 p-4 text-sm">
        {draft ? <>
          <p className="font-medium">Margin at least {draft.margin_pct}%, target {draft.target_discount_pct == null ? 'existing price' : draft.target_discount_pct + '% off'}, cap {draft.max_discount_pct == null ? 'unchanged at broader scopes' : draft.max_discount_pct + '% off'}</p>
          <p className="mt-1 text-gray-700">Shipping fallback {inrMinor(draft.shipping_minor)}, fee {draft.fee_pct == null ? 'automatic' : draft.fee_pct + '%'}, fixed fee {inrMinor(draft.fee_minor ?? 0)}, other fixed costs {inrMinor(draft.overhead_minor ?? 0)}</p>
          {Object.entries(draft.tier_discounts).map(([t,rate]) => <span key={t} className="mr-4 inline-block">{t} {rate}% off</span>)}
        </> : <p>Remove {selected.length} rules. Broader rules or existing catalogue pricing will take over.</p>}
      </div>
      <PricePreview rules={proposal.rules} tiers={tiers} filter={proposal.filter}
        review={(issues,sampled) => <Confirmation {...props} issues={issues} sampled={sampled} proposal={proposal}/>}/>
    </SectionCard>}
  </div>;
}
