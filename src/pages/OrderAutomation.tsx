import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, Save, RotateCcw, ArrowRight } from 'lucide-react';
import { Page, PageHeader, SectionCard, Btn, Chip, TextInput, SelectInput } from '@/components/erp';
import { Switch } from '@/components/ui/switch';
import { ErrorNote, Loading, Notice, useLoad, whyDisabled } from '@/pages/panels/erp/shared';
import { useAuth } from '../contexts/AuthContext';
import { settingsRegistryAPI } from '../services/api';
import { durationText } from '../lib/v2/flow';
import { fmtRupees } from '../lib/money';

/**
 * ORDER AUTOMATION (program FLOW, plan 35 sections 3.1 to 3.7): what happens to an order on its own after it is
 * placed, in sentences with switches. One setting, `orderAutomation`, read and saved through the Settings Center
 * by key (`settingsRegistryAPI`, the registry's own `PATCH /commerce/settings/registry/orderAutomation`): no route
 * of its own. Every master switch is off until a person turns it on. The courier mode (Best, Cheapest, Fastest,
 * Fixed order) is not here: it lives with the courier rule on Shipping settings.
 */

type Values = Record<string, any>;

/** The registry's own defaults, read from the definition's fields (never typed here), else this fallback. */
const FALLBACK: Values = {
  'confirm.enabled': false, 'confirm.paymentMethods': ['cod'], 'confirm.maxRiskBand': 'low', 'confirm.requireKnownPin': true,
  'confirm.requireServiceable': true, 'confirm.minShelfLifeDays': 0, 'confirm.autoConfirmUpToMinor': null, 'confirm.bulkQtyCap': 10,
  'confirm.refusalLimit': 2, 'confirm.refusalWindowOrders': 5, 'release.enabled': false, 'release.smallOrderMaxLines': 6,
  'release.supervisorAfterSecs': 60, 'release.activeMinutes': 10, 'release.useAttendance': true, 'courier.enabled': false,
  'courier.maxCandidates': 3, 'invoice.enabled': false, 'message.enabled': false, 'packGate.requireLabel': false,
  'packGate.requireInvoice': false, 'sla.watchEnabled': false,
  'sla.targets': {
    confirm: { targetSecs: 5, alertSecs: 60 }, assign: { targetSecs: 5, alertSecs: 60 }, firstScan: { targetSecs: 60, alertSecs: 120 },
    pick: { targetSecs: 180, alertSecs: 300 }, pack: { targetSecs: 180, alertSecs: 300 }, label: { targetSecs: 60, alertSecs: 180 },
    invoice: { targetSecs: 30, alertSecs: 180 }, total: { targetSecs: 600, alertSecs: 900 },
  },
};

const SPANS: Array<{ key: string; words: string }> = [
  { key: 'confirm', words: 'Placed to confirmed' },
  { key: 'assign', words: 'Confirmed to pick assigned' },
  { key: 'firstScan', words: 'Assigned to first scan' },
  { key: 'pick', words: 'Picking' },
  { key: 'pack', words: 'At the bench to sealed' },
  { key: 'label', words: 'Courier label ready' },
  { key: 'invoice', words: 'Invoice issued' },
  { key: 'total', words: 'Placed to ready for the courier' },
];

const getAt = (v: any, path: string) => path.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), v);
const num = (v: any, d: number) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

/** A number written inside a sentence. */
const Num: React.FC<{ value: number | ''; onChange: (n: number | '') => void; label: string; min?: number; max?: number; disabled?: boolean; w?: string }> = ({ value, onChange, label, min, max, disabled, w = 'w-20' }) => (
  <TextInput
    type="number" inputMode="numeric" aria-label={label} value={value} min={min} max={max} disabled={disabled}
    className={`mx-1 inline-block h-8 ${w} px-2 text-center`}
    onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
  />
);

/** One line: the sentence, a one line explanation, and a note on what changes when it is on. */
const Line: React.FC<{
  on?: boolean; onToggle?: (v: boolean) => void; label: string; disabled?: boolean;
  help?: string; whenOn?: string; children: React.ReactNode;
}> = ({ on, onToggle, label, disabled, help, whenOn, children }) => (
  <div className="flex items-start gap-3 py-3">
    {onToggle ? (
      <Switch checked={!!on} onCheckedChange={onToggle} disabled={disabled} aria-label={label} className="mt-0.5 shrink-0" />
    ) : <span className="w-11 shrink-0" aria-hidden />}
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center text-sm text-gray-900">{children}</div>
      {help && <p className="mt-0.5 text-xs text-gray-500">{help}</p>}
      {whenOn && on && <p className="mt-1 rounded-md bg-emerald-50 px-2 py-1 text-xs text-emerald-800">When this is on: {whenOn}</p>}
    </div>
  </div>
);

const OrderAutomation: React.FC = () => {
  const { hasPerm } = useAuth();
  const canManage = hasPerm('settings.manage');
  const def = useLoad(() => settingsRegistryAPI.definition('orderAutomation'), []);
  const [work, setWork] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);

  /** Stored value over the registry's default over the fallback, per path. */
  const stored = useMemo<Values>(() => {
    const d: any = def.data;
    const out: Values = {};
    const fields: any[] = Array.isArray(d?.fields) ? d.fields : [];
    for (const path of Object.keys(FALLBACK)) {
      const f = fields.find((x) => x?.path === path);
      const v = getAt(d?.value, path);
      out[path] = v !== undefined ? v : f && f.default !== undefined ? f.default : FALLBACK[path];
    }
    return out;
  }, [def.data]);

  useEffect(() => { setWork({}); setSaved(false); }, [stored]);

  const val = (path: string) => (path in work ? work[path] : stored[path]);
  const set = (path: string, v: any) => { setWork((w) => ({ ...w, [path]: v })); setSaved(false); };
  const dirty = Object.keys(work).filter((p) => JSON.stringify(work[p]) !== JSON.stringify(stored[p]));
  const can = !!(def.data as any)?.canWrite && canManage;
  const off = whyDisabled(can, [dirty.length === 0 && 'Nothing has changed.', targetsProblem(val('sla.targets'))]);

  const save = async () => {
    setBusy(true); setSaveError(null); setSaved(false);
    try {
      const patch: Values = {};
      for (const p of dirty) patch[p] = work[p];
      await settingsRegistryAPI.update('orderAutomation', patch);
      setSaved(true);
      await def.reload();
    } catch (e) { setSaveError(e); } finally { setBusy(false); }
  };

  const confirmOn = !!val('confirm.enabled');
  const upToMinor = val('confirm.autoConfirmUpToMinor');
  const methods: string[] = Array.isArray(val('confirm.paymentMethods')) ? val('confirm.paymentMethods') : [];
  const riskWords: Record<string, string> = { low: 'low', medium: 'low or medium', high: 'any' };
  const targets: Record<string, { targetSecs: number; alertSecs: number }> = val('sla.targets') ?? {};

  /** The summary strip: what is on, in words. */
  const summary: Array<{ on: boolean; text: string }> = [
    {
      on: confirmOn,
      text: confirmOn
        ? `Orders are confirmed by rule: ${methods.length ? methods.join(' and ') : 'no payment method'}${upToMinor !== null && upToMinor !== '' && upToMinor !== undefined ? ` up to ${fmtRupees(num(upToMinor, 0) / 100)}` : ''}, risk ${riskWords[String(val('confirm.maxRiskBand'))] ?? 'low'} at most.`
        : 'Orders are not confirmed by rule: every one waits for a person.',
    },
    { on: !!val('release.enabled'), text: val('release.enabled') ? 'Confirmed orders go to the warehouse and a picker is given the list.' : 'Orders are not sent to the warehouse by rule.' },
    { on: !!val('courier.enabled'), text: val('courier.enabled') ? `The courier is booked by rule, trying up to ${val('courier.maxCandidates')} couriers.` : 'The courier is not booked by rule.' },
    { on: !!val('invoice.enabled'), text: val('invoice.enabled') ? 'The invoice is issued by rule.' : 'The invoice is not issued by rule.' },
    { on: !!val('message.enabled'), text: val('message.enabled') ? 'The customer is told when the parcel is packed.' : 'The customer is not told by rule.' },
    { on: !!val('sla.watchEnabled'), text: val('sla.watchEnabled') ? 'The team is alerted when an order runs late.' : 'Late orders raise no alert.' },
  ];
  const anyOn = summary.some((s) => s.on);

  return (
    <Page width="narrow">
      <PageHeader
        icon={Bot}
        title="Order automation"
        description="What happens to an order on its own after it is placed. Every switch is off until you turn it on. Turn on one step at a time."
        actions={<Btn variant="outline" asChild><Link to="/orders/needs-person">Orders that need a person<ArrowRight className="h-4 w-4" /></Link></Btn>}
      />

      {def.loading && !def.data ? <Loading label="Reading the automation settings" /> : def.error ? (
        <ErrorNote error={def.error} what="Order automation" onRetry={() => void def.reload()} />
      ) : !def.data ? (
        <Notice tone="warn" title="You cannot see this setting">You need the Settings, read permission to see order automation. Ask an owner to add it to your role.</Notice>
      ) : (
        <>
          <SectionCard title="What is on now" description="In words, from what is saved. Change a switch below, then save.">
            <ul className="space-y-1.5" aria-label="What is on now">
              {summary.map((s, i) => (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <Chip tone={s.on ? 'green' : 'neutral'} className="mt-0.5 shrink-0">{s.on ? 'On' : 'Off'}</Chip>
                  <span className={s.on ? 'text-gray-900' : 'text-gray-500'}>{s.text}</span>
                </li>
              ))}
            </ul>
            {!anyOn && <p className="mt-3 text-xs text-gray-500">Nothing is automatic yet. Orders behave as they always did until you turn a step on.</p>}
          </SectionCard>

          {!can && <Notice tone="info">You can read these settings. To change them you need the Manage settings permission.</Notice>}

          <SectionCard title="Confirm orders automatically" description="An order that passes every line below is confirmed at once. One that fails a line waits in Needs a person, with the reason in words.">
            <div className="divide-y divide-gray-100">
              <Line on={confirmOn} onToggle={(v) => set('confirm.enabled', v)} disabled={!can} label="Confirm orders automatically"
                help="Prepaid orders are still confirmed when they are paid, as now."
                whenOn="a cash on delivery order that passes every check below is confirmed within seconds, with no one touching it.">
                <span className="font-medium">Confirm orders by rule</span>
              </Line>
              <Line label="Payment methods confirmed" help="The payment method words as they appear on the order, separated by commas. The usual one is cod.">
                <span>Confirm orders paid by</span>
                <TextInput aria-label="Payment methods confirmed automatically" className="mx-2 h-8 w-40" disabled={!can}
                  value={methods.join(', ')} onChange={(e) => set('confirm.paymentMethods', e.target.value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean))} />
              </Line>
              <Line on={upToMinor !== null && upToMinor !== undefined && upToMinor !== ''}
                onToggle={(v) => set('confirm.autoConfirmUpToMinor', v ? 500000 : null)} disabled={!can}
                label="Limit the order value confirmed automatically"
                help="Larger orders wait for a person. Off means no limit."
                whenOn="an order above this value is held for a person, even if every other check passes.">
                <span>Confirm COD orders up to Rs</span>
                <Num label="Highest order value confirmed automatically, in rupees" w="w-28" disabled={!can || upToMinor === null || upToMinor === undefined}
                  value={upToMinor === null || upToMinor === undefined || upToMinor === '' ? '' : num(upToMinor, 0) / 100}
                  onChange={(n) => set('confirm.autoConfirmUpToMinor', n === '' ? null : Math.round(Number(n) * 100))} min={0} />
              </Line>
              <Line label="Highest risk confirmed" help="Each order gets a risk band from the store's own risk check.">
                <span>Only when the risk is</span>
                <SelectInput aria-label="Highest risk confirmed automatically" className="mx-2 h-8" disabled={!can}
                  value={String(val('confirm.maxRiskBand'))} onChange={(e) => set('confirm.maxRiskBand', e.target.value)}>
                  <option value="low">low</option>
                  <option value="medium">low or medium</option>
                  <option value="high">any</option>
                </SelectInput>
              </Line>
              <Line on={!!val('confirm.requireKnownPin')} onToggle={(v) => set('confirm.requireKnownPin', v)} disabled={!can}
                label="PIN code must be in the postal directory" help="Checked against the Department of Posts directory."
                whenOn="an order whose PIN code is not in the directory is held.">
                <span>The PIN code must be in the postal directory</span>
              </Line>
              <Line on={!!val('confirm.requireServiceable')} onToggle={(v) => set('confirm.requireServiceable', v)} disabled={!can}
                label="A courier must deliver to the PIN code" help="From your couriers' own lists, for the order's payment method."
                whenOn="an order that no courier delivers to is held.">
                <span>A courier must deliver to the PIN code</span>
              </Line>
              <Line label="Shelf life" help="0 leaves it to the stop selling window in Warehouse automation.">
                <span>Hold when an item has less than</span>
                <Num label="Minimum shelf life left in days" value={num(val('confirm.minShelfLifeDays'), 0)} onChange={(n) => set('confirm.minShelfLifeDays', n === '' ? 0 : n)} min={0} max={730} disabled={!can} />
                <span>days of shelf life left</span>
              </Line>
              <Line label="Most units of one item" help="A very large quantity of one item is checked by a person first.">
                <span>Hold when one item is ordered in more than</span>
                <Num label="Most units of one item confirmed automatically" value={num(val('confirm.bulkQtyCap'), 10)} onChange={(n) => set('confirm.bulkQtyCap', n === '' ? 1 : n)} min={1} max={10000} disabled={!can} />
                <span>units</span>
              </Line>
              <Line label="Buyer history" help="Counts orders the buyer cancelled or refused at the door. 0 switches this check off.">
                <span>Hold when the buyer refused</span>
                <Num label="Orders refused or cancelled that hold the order" value={num(val('confirm.refusalLimit'), 2)} onChange={(n) => set('confirm.refusalLimit', n === '' ? 0 : n)} min={0} max={50} disabled={!can} />
                <span>of the last</span>
                <Num label="How many of the buyer's last orders are looked at" value={num(val('confirm.refusalWindowOrders'), 5)} onChange={(n) => set('confirm.refusalWindowOrders', n === '' ? 1 : n)} min={1} max={100} disabled={!can} />
                <span>orders</span>
              </Line>
              <p className="py-3 text-xs text-gray-500">
                Also checked every time, with no setting: the address is complete, the buyer has no open cash on delivery hold after a returned parcel,
                every item is in stock, no prescription is awaited, no medicine pack limit applies and no one marked the order do not ship.
              </p>
            </div>
          </SectionCard>

          <SectionCard title="Choose and book the courier" description="The courier is booked beside the pick, so the label is ready when the parcel is sealed.">
            <div className="divide-y divide-gray-100">
              <Line on={!!val('courier.enabled')} onToggle={(v) => set('courier.enabled', v)} disabled={!can} label="Book the courier automatically"
                help="Uses your courier rule: Best, Cheapest, Fastest or Fixed order."
                whenOn="the best courier for each order is chosen and booked without anyone, and the reasons are kept so you can read why.">
                <span className="font-medium">Book the courier by rule</span>
              </Line>
              <Line label="Couriers to try" help="If a courier refuses, the next one is tried. After this many, the order waits for a person.">
                <span>Try up to</span>
                <Num label="Couriers to try before asking a person" value={num(val('courier.maxCandidates'), 3)} onChange={(n) => set('courier.maxCandidates', n === '' ? 1 : n)} min={1} max={5} disabled={!can} />
                <span>couriers before asking a person</span>
              </Line>
              <p className="py-3 text-xs text-gray-500">
                The courier mode (Best, Cheapest, Fastest, Fixed order), the couriers left out and the pause of a courier are set on{' '}
                <Link to="/settings/shipping" className="font-medium text-gray-900 underline">Shipping settings</Link>.
              </p>
            </div>
          </SectionCard>

          <SectionCard title="Issue and send the invoice">
            <div className="divide-y divide-gray-100">
              <Line on={!!val('invoice.enabled')} onToggle={(v) => set('invoice.enabled', v)} disabled={!can} label="Issue the invoice automatically"
                help="When your books are kept in an outside ERP, the order waits for the ERP's invoice number instead."
                whenOn="the invoice is issued once per order, beside the pick, and never twice.">
                <span className="font-medium">Issue the invoice by rule</span>
              </Line>
              <Line on={!!val('packGate.requireInvoice')} onToggle={(v) => set('packGate.requireInvoice', v)} disabled={!can} label="Seal a parcel only with its invoice"
                help="The packing bench will not seal a parcel until its invoice exists."
                whenOn="a parcel cannot be sealed before its invoice is issued.">
                <span>Seal a parcel only when its invoice is ready</span>
              </Line>
            </div>
          </SectionCard>

          <SectionCard title="Tell the customer">
            <div className="divide-y divide-gray-100">
              <Line on={!!val('message.enabled')} onToggle={(v) => set('message.enabled', v)} disabled={!can} label="Tell the customer when the parcel is packed"
                help="With the invoice and the tracking link, on the customer's own message channels. Nothing is sent twice."
                whenOn="the customer gets the invoice and the tracking link once the parcel is packed.">
                <span className="font-medium">Tell the customer when the parcel is packed</span>
              </Line>
            </div>
          </SectionCard>

          <SectionCard title="Send orders to the warehouse" description="Holds the stock by batch, makes the pick list and gives it to a free picker at once.">
            <div className="divide-y divide-gray-100">
              <Line on={!!val('release.enabled')} onToggle={(v) => set('release.enabled', v)} disabled={!can} label="Release confirmed orders to the warehouse"
                help="A confirmed order goes to the floor without anyone sending it."
                whenOn="every confirmed order appears on a picker's phone within seconds.">
                <span className="font-medium">Release confirmed orders to the warehouse</span>
              </Line>
              <Line label="One pick list per order" help="Larger orders are split by zone and meet at the packing bench.">
                <span>One pick list for orders up to</span>
                <Num label="Most lines on one pick list" value={num(val('release.smallOrderMaxLines'), 6)} onChange={(n) => set('release.smallOrderMaxLines', n === '' ? 1 : n)} min={1} max={100} disabled={!can} />
                <span>lines</span>
              </Line>
              <Line label="Tell the supervisor" help="When a pick list has no taker for this long, the shift lead is told.">
                <span>Tell the supervisor after a list waits</span>
                <Num label="Seconds a pick list waits before the supervisor is told" value={num(val('release.supervisorAfterSecs'), 60)} onChange={(n) => set('release.supervisorAfterSecs', n === '' ? 10 : n)} min={10} max={3600} disabled={!can} />
                <span>seconds</span>
              </Line>
              <Line on={!!val('release.useAttendance')} onToggle={(v) => set('release.useAttendance', v)} disabled={!can} label="Use attendance to see who is on shift"
                help="Otherwise a picker counts as active for the minutes below after their last scan.">
                <span>Use attendance to see who is on shift</span>
              </Line>
              {!val('release.useAttendance') && (
                <Line label="Active minutes" help="Used when the store does not record attendance.">
                  <span>A picker counts as active for</span>
                  <Num label="Minutes a picker counts as active" value={num(val('release.activeMinutes'), 10)} onChange={(n) => set('release.activeMinutes', n === '' ? 1 : n)} min={1} max={120} disabled={!can} />
                  <span>minutes after their last scan</span>
                </Line>
              )}
              <Line on={!!val('packGate.requireLabel')} onToggle={(v) => set('packGate.requireLabel', v)} disabled={!can} label="Seal a parcel only with its courier label"
                help="The packing bench will not seal a parcel until its label exists."
                whenOn="a parcel cannot be sealed before the courier label is ready.">
                <span>Seal a parcel only when its courier label is ready</span>
              </Line>
            </div>
          </SectionCard>

          <SectionCard title="Time targets" description="Seconds for each stage: the target, and when the team is told. The whole run, placed to ready for the courier, is meant to take under 10 minutes.">
            <div className="divide-y divide-gray-100">
              <Line on={!!val('sla.watchEnabled')} onToggle={(v) => set('sla.watchEnabled', v)} disabled={!can} label="Alert when an order runs late"
                help="One alert per late order and stage, to the person who owns that stage and then to the supervisor."
                whenOn="a stage that runs past its alert time raises a notice.">
                <span className="font-medium">Alert when an order runs late</span>
              </Line>
            </div>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[34rem] text-sm">
                <thead>
                  <tr className="border-b border-gray-200 text-left text-xs text-gray-500">
                    <th className="py-2 pr-3 font-medium">Stage</th>
                    <th className="px-2 py-2 font-medium">Target, seconds</th>
                    <th className="px-2 py-2 font-medium">Tell the team at, seconds</th>
                  </tr>
                </thead>
                <tbody>
                  {SPANS.map((s) => {
                    const t = targets[s.key] ?? { targetSecs: 0, alertSecs: 0 };
                    const change = (k: 'targetSecs' | 'alertSecs', n: number | '') =>
                      set('sla.targets', { ...targets, [s.key]: { ...t, [k]: n === '' ? 0 : n } });
                    return (
                      <tr key={s.key} className="border-b border-gray-100 last:border-0">
                        <td className="py-2 pr-3 text-gray-900">{s.words}</td>
                        <td className="px-2 py-2">
                          <Num label={`${s.words}: target in seconds`} value={t.targetSecs} onChange={(n) => change('targetSecs', n)} min={5} max={86400} disabled={!can} />
                          <span className="text-xs text-gray-500">{durationText(t.targetSecs)}</span>
                        </td>
                        <td className="px-2 py-2">
                          <Num label={`${s.words}: alert in seconds`} value={t.alertSecs} onChange={(n) => change('alertSecs', n)} min={5} max={86400} disabled={!can} />
                          <span className="text-xs text-gray-500">{durationText(t.alertSecs)}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SectionCard>

          <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white/95 px-4 py-3 shadow-sm backdrop-blur">
            <Btn onClick={() => void save()} disabled={!!off || busy} title={off ?? undefined}><Save className="h-4 w-4" />Save changes</Btn>
            <Btn variant="outline" onClick={() => { setWork({}); setSaved(false); }} disabled={dirty.length === 0 || busy}><RotateCcw className="h-4 w-4" />Undo changes</Btn>
            <span className="text-xs text-gray-500" role="status">
              {saved ? 'Saved.' : dirty.length ? `${dirty.length} change${dirty.length === 1 ? '' : 's'} not saved yet.` : off && can ? off : ''}
            </span>
          </div>
          {saveError ? <ErrorNote error={saveError} what="Order automation" /> : null}
        </>
      )}
    </Page>
  );
};

/** The alert time may not be shorter than the target (the server folds it up; the page says so first). */
function targetsProblem(t: any): string | false {
  if (!t || typeof t !== 'object') return false;
  for (const s of SPANS) {
    const x = t[s.key];
    if (x && Number(x.alertSecs) < Number(x.targetSecs)) return `${s.words}: the alert time cannot be shorter than the target.`;
    if (x && (Number(x.targetSecs) < 5 || Number(x.alertSecs) < 5)) return `${s.words}: times start at 5 seconds.`;
  }
  return false;
}

export default OrderAutomation;
