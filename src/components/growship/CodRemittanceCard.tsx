import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Banknote, Loader2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import InfoTip from '@/components/common/InfoTip';
import { useInView } from '@/components/panelAnalytics/useInView';
import { useAuth } from '../../contexts/AuthContext';
import { errorText } from '../../services/api';
import { formatDateTime } from '../../utils/date';
import { growshipAPI, isNotEnabled, type GsCodChoice, type GsCodRemittance } from '@/lib/v2/growship';
import { RemittanceBankForm } from './RemittanceBankForm';

/** Where the card sits on the Shipping settings page: the COD remittance page links here (`/settings/shipping#...`). */
export const COD_REMITTANCE_ANCHOR = 'cod-remittance';
/** The Shipping settings page at this card. */
export const COD_REMITTANCE_SETTING = `/settings/shipping#${COD_REMITTANCE_ANCHOR}`;

type Choice = 'bank' | 'wallet';

/** The owner's two choices (7 Dec 2026), in the store's words: what happens to its COD. */
const OPTIONS: Array<{ id: Choice; title: string; text: string }> = [
  {
    id: 'bank',
    title: 'Pay to bank',
    text: 'COD is paid to your bank account once the courier has paid Growcord Ship. Growcord Ship approves each payout.',
  },
  {
    id: 'wallet',
    title: 'Add to wallet automatically',
    text: 'All COD goes into your Growcord Ship wallet on its pay day, even before the courier pays. A parcel that then comes back has its COD taken out of the wallet again.',
  },
];

/**
 * What else acts before Pay to bank pays out, as the store's current terms hold it (ship domain/cod_payout.rs
 * instruction_words; review 1 N8): choosing Pay to bank keeps these clauses, so the option says them.
 */
const bankClauses = (c: GsCodChoice | null | undefined): string[] => [
  ...(c?.setoff_wallet ? ['Before that, a wallet below zero is brought back to zero from the COD.'] : []),
  ...(c?.setoff_invoices ? ['Growcord invoices already due are paid from the COD before the rest is paid out.'] : []),
];

/**
 * The choice on file, or null: nothing recorded yet (the server's default row says bank with chosen false), instructions
 * withdrawn, or a split Growcord Ship's team recorded. Re-check 1 RC-S1: with nothing on file no option shows as saved,
 * so either one can be saved (every payout needs a choice on file, ship domain/cod_payout.rs basis).
 */
const choiceOf = (c: GsCodChoice | null | undefined): Choice | null => {
  if (!c?.chosen) return null;
  return c.choice === 'wallet' || c.choice === 'bank' ? c.choice : null;
};
const howText = (m: string | null | undefined): string => (m === 'click' ? 'Chosen by the store' : 'Recorded by Growcord Ship');
const NOTICE = 'rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900';

/**
 * The current choice in words, who made it and when, or plainly that no choice is on file yet; and what holds it back
 * (paused by Growcord Ship's team, moving COD into wallets not switched on yet, no bank account on file). Shown by this
 * card and by the COD remittance page.
 */
export const CodChoiceState: React.FC<{ page: GsCodRemittance }> = ({ page }) => {
  const current = page.choice ?? null;
  const wallet = choiceOf(current) === 'wallet';
  return (
    <div className="space-y-2 text-sm">
      {current?.chosen ? (
        <div>
          {current.words && <p className="text-foreground">{current.words}</p>}
          <p className="text-xs text-muted-foreground">
            {`Chosen by ${current.accepted_by_name || 'your team'}${current.accepted_at ? ` on ${formatDateTime(current.accepted_at, '')}` : ''}.`}
          </p>
        </div>
      ) : (
        <p className={NOTICE}>
          No choice is on file yet. Growcord Ship pays out COD only once one is saved in Shipping settings: Pay to bank
          or Add to wallet automatically.
        </p>
      )}
      {page.held && (
        <p className={NOTICE}>
          Growcord Ship&apos;s team has paused COD payouts for this store. Your choice is kept; nothing is paid out until
          they switch payouts back on.
        </p>
      )}
      {wallet && page.automatic === false && (
        <p className={NOTICE}>
          Moving COD into wallets is not switched on yet on Growcord Ship. Your choice is kept and applies from the day it is.
        </p>
      )}
      {!wallet && page.bank_on_file === false && (
        <p className={NOTICE}>
          Growcord Ship has no bank account of yours on file for COD yet. Add it under Bank account for COD.
        </p>
      )}
    </div>
  );
};

/**
 * COD remittance, a Growcord Ship store setting (lane COD-RTO-1, owner 7 Dec 2026: "add store setting to configure
 * ( cod rematiance to auto add to wallet or to bank )"): Pay to bank or Add to wallet automatically, saved as the
 * store's own instruction (POST /api/v2/ship/cod-remittance/choice; the person's name and e-mail, the time and the
 * request are recorded, the earlier choices kept). THE one control for it: the COD remittance page shows the choice
 * and links here. Read (GET /cod-remittance) only once the card scrolls into view. Saving needs billing.manage, the
 * permission the wallet's Add money uses, and a signed-in person of the store's own team.
 */
const CodRemittanceCard: React.FC = () => {
  const { hasPerm } = useAuth();
  const { hash } = useLocation();
  const [ref, inView] = useInView<HTMLDivElement>();
  const [page, setPage] = useState<GsCodRemittance | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [pick, setPick] = useState<Choice | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const anchored = hash === `#${COD_REMITTANCE_ANCHOR}`;

  const load = useCallback(() => {
    if (!inView) return undefined;
    let live = true;
    setReadError(null);
    growshipAPI.codRemittance()
      .then((p) => { if (live) setPage(p); })
      .catch((e) => {
        if (live) setReadError(isNotEnabled(e) ? 'Growcord Ship is not switched on for this store yet.' : errorText(e, 'Where your COD goes could not be read.'));
      });
    return () => { live = false; };
  }, [inView]);
  useEffect(load, [load]);

  // Opened from the COD remittance page's link: bring the card into view, again once its figures are in (not on a save).
  const loaded = page !== null;
  useEffect(() => {
    if (anchored) ref.current?.scrollIntoView({ block: 'start' });
  }, [anchored, loaded, ref]);

  const current = page?.choice ?? null;
  const was = choiceOf(current);
  // The page read again (after a save): the form shows what is now recorded.
  useEffect(() => { setPick(was); }, [was]);

  const save = () => {
    if (!pick) return;
    setSaving(true); setError(null); setSaved(null);
    growshipAPI.chooseCod({ choice: pick })
      .then((p) => { setPage(p); setSaved(`Saved. ${p.choice?.words ?? ''}`.trim()); })
      .catch((e) => setError(errorText(e, 'Where your COD goes could not be saved.')))
      .finally(() => setSaving(false));
  };

  const history = page?.history ?? [];
  const mayChoose = hasPerm('billing.manage');
  const clauses = bankClauses(current);

  return (
    <div ref={ref} id={COD_REMITTANCE_ANCHOR} className="scroll-mt-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Banknote className="h-5 w-5" /> COD remittance
            <InfoTip text={page?.cycle_words || 'When and where Growcord Ship pays you the cash on delivery it collected for your parcels.'} />
          </CardTitle>
          <CardDescription>
            Where the cash on delivery Growcord Ship collects for your parcels goes: your bank account, or your Growcord
            Ship wallet.{' '}
            <Link to="/growship/cod" className="text-blue-600 hover:underline">See what is due and paid</Link>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {!page && !readError && <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading...</p>}
          {readError && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-red-600">{readError}</p>
              <Button type="button" variant="outline" size="sm" onClick={load}>Try again</Button>
            </div>
          )}

          {page && (
            <>
              <CodChoiceState page={page} />

              {!page.available ? (
                <p className="text-muted-foreground">
                  Where COD goes is chosen here by a store that pays its shipping from its Growcord Ship wallet. Ask Growcord
                  Ship&apos;s team to change it for this account.
                </p>
              ) : !mayChoose ? (
                <p className="text-xs text-muted-foreground">
                  Changing where COD goes needs the billing.manage permission, the one the wallet&apos;s Add money uses. Ask
                  the store owner.
                </p>
              ) : (
                <fieldset className="space-y-2" disabled={saving}>
                  <legend className="sr-only">Where your COD goes</legend>
                  {OPTIONS.map((o) => (
                    <label
                      key={o.id}
                      className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${pick === o.id ? 'border-blue-300 bg-blue-50/40' : 'border-gray-200'}`}
                    >
                      <input
                        type="radio"
                        name="cod-goes-to"
                        className="mt-0.5"
                        checked={pick === o.id}
                        onChange={() => { setPick(o.id); setError(null); setSaved(null); }}
                      />
                      <span className="min-w-0">
                        <span className="block font-medium text-foreground">{o.title}</span>
                        <span className="block text-xs text-muted-foreground">{o.text}</span>
                        {o.id === 'bank' && clauses.map((c) => <span key={c} className="block text-xs text-muted-foreground">{c}</span>)}
                      </span>
                    </label>
                  ))}
                  {current?.choice === 'part' && (
                    <p className="text-xs text-muted-foreground">
                      Your current terms send part of each payout to your wallet, as recorded by Growcord Ship&apos;s team.
                      Choosing here replaces them.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <Button type="button" onClick={save} disabled={saving || !pick || pick === was}>
                      {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Save where COD goes
                    </Button>
                    {saved && <span role="status" className="text-xs text-emerald-700">{saved}</span>}
                  </div>
                  {error && <p className="text-sm text-red-600">{error}</p>}
                </fieldset>
              )}

              {page.available && mayChoose && (
                <section aria-label="Bank account for COD" className="space-y-2 border-t border-gray-100 pt-3">
                  <h3 className="flex items-center gap-1 text-sm font-medium text-foreground">
                    Bank account for COD
                    <InfoTip text="Where Growcord Ship pays your COD and your withdrawals to the bank. Only the last four digits are shown here." />
                  </h3>
                  <RemittanceBankForm onSaved={() => { load(); }} />
                </section>
              )}

              {history.length > 0 && (
                <details className="rounded-lg border border-gray-100 px-3 py-2">
                  <summary className="cursor-pointer text-xs font-medium text-gray-700">Choices recorded ({history.length})</summary>
                  <ul className="mt-2 divide-y divide-gray-100">
                    {history.map((h, i) => (
                      <li key={`${h.accepted_at ?? ''}-${i}`} className="py-2 text-xs">
                        <div className="text-gray-900">{h.words}</div>
                        <div className="text-gray-500">
                          {[h.accepted_by_name, formatDateTime(h.accepted_at, ''), howText(h.method)].filter(Boolean).join(', ')}
                        </div>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default CodRemittanceCard;
