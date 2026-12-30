import React, { useEffect, useState } from 'react';
import { RotateCcw, Loader2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { errorText, settingsRegistryAPI } from '../../services/api';
import {
  NDR_AUTO_DEFAULTS, NDR_AUTO_HOLD_HOURS, NDR_AUTO_HOURS, NDR_AUTO_KEY, NDR_BUYER_DEFAULTS, ndrAutoOf, ndrBuyerOf,
  type NdrAutoSetting, type NdrBuyerSetting,
} from '@/lib/ndrQueue';

/** What the customer's own answer may start by itself (NDR-ASK-1): both on unless the store switches them off (owner, 30 Dec 2026). */
const BUYER_SWITCHES: Array<{ key: keyof NdrBuyerSetting; label: string; help: string }> = [
  {
    key: 'buyerComplaint',
    label: 'Report to the courier when the customer says nobody came',
    help: 'The failed try is reported as soon as the customer answers. When this is off, your team sends each report.',
  },
  {
    key: 'buyerRefusalRto',
    label: 'Return the parcel when the customer says they refused it',
    help: 'The courier is asked to bring the parcel back, if it takes that request online. When this is off, your team decides each return.',
  },
];

/**
 * Failed deliveries, a store setting (lane NDR-ACT-1, owner 4 Dec 2026): whether the courier is asked to try a failed
 * delivery again by itself when nobody answers it, and after how many hours. Read and written as the settings registry
 * key `ndrAuto` (growcord-rs commerce settings_fields.json; read by the ship job ship_ndr_auto), as LabelPrintCard
 * does for `shippingLabels`. Off until the store switches it on. The two customer switches (NDR-ASK-1) are fields of the
 * same key, shown and saved only when this server lists them.
 */
const NdrAutoCard: React.FC<{ canManage: boolean }> = ({ canManage }) => {
  const [value, setValue] = useState<NdrAutoSetting>(NDR_AUTO_DEFAULTS);
  const [buyer, setBuyer] = useState<NdrBuyerSetting>(NDR_BUYER_DEFAULTS);
  const [listed, setListed] = useState<Array<keyof NdrBuyerSetting>>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'absent' | 'error'>('loading');
  const [canWrite, setCanWrite] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    settingsRegistryAPI.definition(NDR_AUTO_KEY)
      .then((def: any) => {
        if (!def) { setState('absent'); return; }
        const fromFields: Record<string, unknown> = {};
        for (const f of Array.isArray(def.fields) ? def.fields : []) if (f?.path && f.default !== undefined) fromFields[f.path] = f.default;
        const stored = def.value && typeof def.value === 'object' ? def.value : {};
        setValue(ndrAutoOf({ ...fromFields, ...stored }));
        setBuyer(ndrBuyerOf({ ...fromFields, ...stored }));
        setListed(BUYER_SWITCHES.map((s) => s.key).filter((k) => (Array.isArray(def.fields) ? def.fields : []).some((f: any) => f?.path === k)));
        setCanWrite(def.canWrite === true);
        setState('ready');
      })
      .catch((e) => { setState('error'); setNote(errorText(e, 'The failed delivery setting could not be read.')); });
  }, []);

  const set = (patch: Partial<NdrAutoSetting>) => { setValue((v) => ({ ...v, ...patch })); setNote(null); };
  const editable = state === 'ready' && canWrite && canManage;

  const save = async () => {
    setSaving(true); setNote(null);
    try {
      const v = ndrAutoOf(value);
      await settingsRegistryAPI.update(NDR_AUTO_KEY, {
        reattempt: v.reattempt, afterHours: v.afterHours, ...Object.fromEntries(listed.map((k) => [k, buyer[k]])),
      });
      setValue(v);
      setNote(v.reattempt
        ? `Saved. A failed delivery nobody answers within ${v.afterHours} hours is sent back to the courier to try again.`
        : 'Saved. Failed deliveries wait for someone here to answer them.');
    } catch (e) {
      setNote(errorText(e, 'The failed delivery setting could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg"><RotateCcw className="h-5 w-5" /> Failed deliveries</CardTitle>
        <CardDescription>
          When a delivery fails, the buyer gets a link to answer at once. If neither the buyer nor your team answers within
          the hours you set, the courier can be asked to try again by itself, so the parcel is not sent back after one try.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {state === 'loading' && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading...</p>}
        {state === 'absent' && (
          <p className="text-sm text-muted-foreground">This server has no failed delivery setting yet, so every failed delivery waits for your team.</p>
        )}
        {state !== 'loading' && state !== 'absent' && (
          <fieldset disabled={!editable} className="space-y-4">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={value.reattempt} onChange={(e) => set({ reattempt: e.target.checked })} />
              Ask the courier to try again when nobody answers
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">Ask after no answer for (hours, {NDR_AUTO_HOURS.min} to {NDR_AUTO_HOURS.max})</span>
              <input
                type="number"
                min={NDR_AUTO_HOURS.min}
                max={NDR_AUTO_HOURS.max}
                step={1}
                className="h-9 w-28 rounded-md border px-2"
                value={value.afterHours}
                onChange={(e) => set({ afterHours: Number(e.target.value) })}
              />
            </label>
            <div className="space-y-1 text-xs text-muted-foreground">
              <p>Asked only when the buyer could not be reached, was not available, asked for another day, or the courier did not try. Each failed try is asked once.</p>
              <p>Never asked when the buyer refused the parcel, cancelled it with the delivery code, or the address is wrong or outside the courier's area: those wait for your team.</p>
              <p>Some couriers take no request to try again online, including some couriers behind Growcord Ship. Their failed deliveries are marked in the list for your team.</p>
              <p>A try that failed more than {NDR_AUTO_HOLD_HOURS} hours ago is never asked: the courier is already sending it back.</p>
            </div>
            {BUYER_SWITCHES.filter((s) => listed.includes(s.key)).map((s) => (
              <div key={s.key} className="space-y-1">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={buyer[s.key]}
                    aria-describedby={`ndr-${s.key}-help`}
                    onChange={(e) => { const checked = e.target.checked; setBuyer((b) => ({ ...b, [s.key]: checked })); setNote(null); }}
                  />
                  {s.label}
                </label>
                <p id={`ndr-${s.key}-help`} className="text-xs text-muted-foreground">{s.help}</p>
              </div>
            ))}
          </fieldset>
        )}
        {note && <p className={`text-sm ${state === 'error' ? 'text-red-600' : 'text-muted-foreground'}`}>{note}</p>}
        {state === 'ready' && !editable && <p className="text-xs text-muted-foreground">Changing this needs the settings.manage permission.</p>}
        {editable && (
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save failed delivery setting
          </Button>
        )}
      </CardContent>
    </Card>
  );
};

export default NdrAutoCard;
