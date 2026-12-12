/**
 * Duties where no estimate exists (INTL-ADMIN-2 part 2; backend INTL-SELL-2, `country_returns.rs` duties decision): what the
 * company's country stores do for a destination where Growcord Ship holds no import duty rule. By default such an order is
 * refused: that is the normal, safe state. A person may record that the stores sell anyway; the shopper is then told that duties
 * and taxes are not in the price and may be collected at delivery. The decision names the countries kept closed (`except`),
 * which is always sent, also when empty. Recorded by a person with a reason, after reading the sentence below word for word.
 */
import React, { useMemo, useState } from 'react';
import { Btn, Chip, Field, SectionCard, SelectInput } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { useCountries } from '@/lib/v2/reference';
import { DUTIES_DOOR_SENTENCE, DUTIES_REASON, intlApi, type DutiesDecision as Decision } from '@/lib/v2/intlCheckout';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import { formatDateTime } from '@/utils/date';
import { isNotServed } from '@/lib/v2/erp';

const CHOICE_WORDS: Record<string, string> = {
  refuse: 'Refuse such orders',
  door: 'Sell without a duty estimate',
};

export const DutiesDecision: React.FC = () => {
  const { hasPerm } = useAuth();
  const canRead = hasPerm('settings.read') || hasPerm('settings.manage');
  const canSet = hasPerm('settings.manage');
  const countries = useCountries();
  const read = useLoad(() => intlApi.dutiesDecision(), [], canRead);
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState<'door' | 'refuse'>('refuse');
  const [except, setExcept] = useState<string[]>([]);
  const [adding, setAdding] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');
  const v: Decision | null = read.data;
  const nameOf = useMemo(() => {
    const m = new Map(countries.map((c) => [c.code.toUpperCase(), c.name]));
    return (code: string) => m.get(code.toUpperCase()) ?? code;
  }, [countries]);
  const open = (d: Decision | null) => {
    setChoice(d?.choice === 'door' ? 'door' : 'refuse');
    setExcept([...(d?.except ?? [])].sort());
    setAdding('');
    setFailure(null);
    setDone('');
    setEditing(true);
  };

  const save = async (reason: string) => {
    setBusy(true);
    setFailure(null);
    try {
      // `except` is always sent, also when it is empty: the server refuses a body that leaves it out.
      await intlApi.setDutiesDecision({ choice, reason, except: [...except].sort() });
      setDone(choice === 'door' ? 'Recorded: country stores sell where no import rules are on file, without a duty estimate.' : 'Recorded: orders to a country with no import rules on file are refused.');
      setAsking(false);
      setEditing(false);
      await read.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title={<>Duties where no estimate exists <InfoTip text="Growcord Ship estimates import duties and taxes from the rules it holds for each country. Where it holds none, this decision says whether your country stores sell anyway. Orders already placed are not touched." /></>}
      description="What your country stores do for a country with no import rules on file."
    >
      {!canRead ? <p className="text-sm text-gray-600">You do not have permission to read this decision.</p> : read.loading ? (
        <Loading label="Reading the decision" />
      ) : isNotServed(read.error) ? (
        <p className="text-sm text-gray-600">Recording what the stores do where no import rules are on file arrives with the next update of the server. Until then such orders are refused, which is the safe state.</p>
      ) : read.error ? (
        <ReadFailure error={read.error} what="The duties decision" onRetry={() => void read.reload()} />
      ) : v && (
        <div className="space-y-3">
          {done && <Notice tone="good">{done}</Notice>}
          {v.problem && <Notice tone="warn" title="The stored decision cannot be read, so such orders are refused">{v.problem}</Notice>}
          {v.choice === 'door' ? (
            <p className="text-sm text-gray-800">
              Country stores <span className="font-medium">sell without a duty estimate</span> where no import rules are on file.
              {v.except.length > 0 && ` Kept closed: ${v.except.map(nameOf).join(', ')}.`}
            </p>
          ) : (
            <p className="text-sm text-gray-800">
              Orders to a country with no import rules on file are <span className="font-medium">refused</span>. This is the normal, safe state; nothing is wrong.
            </p>
          )}
          {(v.decided_by || v.decided_at || v.reason) && (
            <p className="text-sm text-gray-700">
              Decided by a staff member{v.decided_at ? `, ${formatDateTime(v.decided_at)}` : ''}.{v.reason ? ` Reason: ${v.reason}` : ''}
            </p>
          )}
          {v.history.length > 0 && (
            <div>
              <div className="text-xs font-medium text-gray-600">Earlier decisions, newest first</div>
              <ul className="space-y-0.5 text-sm text-gray-800">
                {v.history.map((h, i) => (
                  <li key={`${h.at ?? ''}-${i}`}>
                    {CHOICE_WORDS[h.choice] ?? h.choice}{h.except.length > 0 ? `, ${h.except.length} ${h.except.length === 1 ? 'country' : 'countries'} kept closed` : ''}, by a staff member{h.at ? `, ${formatDateTime(h.at)}` : ''}: {h.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!editing && canSet && <Btn size="sm" variant="outline" onClick={() => open(v)}>Change the decision</Btn>}
          {editing && (
            <div className="space-y-3 border-t border-gray-100 pt-3">
              <Field label="Where no import rules are on file">
                <SelectInput value={choice} onChange={(e) => setChoice(e.target.value === 'door' ? 'door' : 'refuse')}>
                  <option value="refuse">{CHOICE_WORDS.refuse}</option>
                  <option value="door">{CHOICE_WORDS.door}</option>
                </SelectInput>
              </Field>
              <div>
                <div className="text-xs font-medium text-gray-600">Countries kept closed <InfoTip text="Even when you sell without an estimate, these countries are refused as with no decision. Leave the list empty to keep none closed." /></div>
                <div className="flex flex-wrap items-end gap-2 pt-1">
                  <SelectInput value={adding} onChange={(e) => setAdding(e.target.value)} className="min-w-[14rem]">
                    <option value="">Choose a country</option>
                    {countries.filter((c) => !except.includes(c.code.toUpperCase())).map((c) => <option key={c.code} value={c.code.toUpperCase()}>{c.name}</option>)}
                  </SelectInput>
                  <Btn size="sm" variant="outline" disabled={!adding} onClick={() => { setExcept([...except, adding].sort()); setAdding(''); }}>Keep closed</Btn>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-2">
                  {except.length === 0 && <span className="text-xs text-gray-600">No country is kept closed.</span>}
                  {except.map((c) => (
                    <button key={c} type="button" onClick={() => setExcept(except.filter((x) => x !== c))} title="Take it off the list">
                      <Chip tone="neutral">{nameOf(c)} (remove)</Chip>
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <Btn onClick={() => { setFailure(null); setAsking(true); }}>Record the decision</Btn>
                <Btn variant="outline" onClick={() => setEditing(false)}>Cancel</Btn>
              </div>
            </div>
          )}
        </div>
      )}
      <ReasonDialog
        open={asking}
        title={choice === 'door' ? 'Sell without a duty estimate' : 'Refuse orders with no duty estimate'}
        confirmLabel="Record the decision"
        label="Why this is decided"
        min={DUTIES_REASON.min}
        max={DUTIES_REASON.max}
        busy={busy}
        danger={choice === 'door'}
        onClose={() => { if (!busy) setAsking(false); }}
        onConfirm={(reason) => void save(reason)}
      >
        {choice === 'door' ? (
          <>
            <p className="font-medium text-gray-900">{DUTIES_DOOR_SENTENCE}</p>
            <p>Read it before you choose. The buyer is told that duties and taxes are not in the price and may be collected at delivery.{except.length > 0 ? ` ${except.length} ${except.length === 1 ? 'country stays' : 'countries stay'} closed.` : ''}</p>
          </>
        ) : (
          <p>Orders to a country with no import rules on file are refused. Orders already placed are not touched.</p>
        )}
        {failure ? <OrgFailure error={failure} /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};

export default DutiesDecision;
