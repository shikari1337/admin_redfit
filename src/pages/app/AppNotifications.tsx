import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bell, ChevronDown, ChevronRight, KeyRound, RefreshCw, Send } from 'lucide-react';
import {
  Btn, EmptyRow, Field, Page, PageHeader, Pagination, SectionCard, SelectInput, StatusChip, TabBar,
  TableShell, TBody, Td, TextInput, Th, THead, Tr, btn,
} from '@/components/erp';
import { ConfirmDialog, ErrorNote, Loading, Notice, OnOff, useLoad, whyDisabled } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { CompareBars } from '@/components/panelAnalytics/Kit';
import PushOverview from './PushOverview';
import { CatalogItemPicker, useCatalogItems } from '@/components/common/CatalogItemPicker';
import ImageInputWithActions from '@/components/common/ImageInputWithActions';
import { ProductPicker, type PickedProduct } from '@/components/reviews/ProductPicker';
import CustomerPicker, { type PickedCustomer } from '@/components/sales/CustomerPicker';
import { productsAPI, settingsRegistryAPI } from '@/services/api';
import { getAppSettings } from '@/lib/v2/appSettings';
import { errorText } from '@/lib/v2/erp';
import { formatDateTime, fromStoreDateTimeInput, storeDateTimeInput } from '@/utils/date';
import {
  KIND_WORDS, OPENS, appWords, attachFirebaseKey, blankDraft, bodyOf, cancelPushSend, createAndroidApp, createWebKeys, keyFileFacts,
  listPushApps, listPushSends, openPath, openRate, pageProblem, pushFigures, pushHealth, reportWords, sendBlocker,
  sendKindWords, sendPush, sendSteps, setInbox,
  type Draft, type OpensKind, type PushApp, type PushSend, type PushSwitches, type WhoKind,
} from '@/lib/v2/push';

/**
 * APP NOTIFICATIONS, four tabs: what they did (`PushOverview`), write one (what a tap opens, who gets it, now or later),
 * what became of each, and the setup.
 * Everything goes through Push (`/api/v2/push`), which asks Comms before each delivery: consent, quiet hours and the
 * weekly limit hold here as everywhere. The store's own automatic messages stay on Messaging, Notifications.
 *
 * Read `marketing.read`, set up `marketing.manage`, send `marketing.send`.
 */

const TABS = [
  { key: 'overview', label: 'Overview' }, { key: 'new', label: 'New notification' }, { key: 'sent', label: 'Sent' }, { key: 'settings', label: 'Settings' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

const PAGE_SIZE = 20;
const CANCELLABLE = ['queued', 'scheduled', 'sending'];
const newKey = () => crypto.randomUUID();

/** One action at a time, with its answer in words. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const run = async (fn: () => Promise<string>): Promise<boolean> => {
    setBusy(true); setDone(null); setError(null);
    try { setDone(await fn()); return true; } catch (e) { setError(e); return false; } finally { setBusy(false); }
  };
  const view = error ? <ErrorNote error={error} what="This" /> : done ? <Notice tone="good">{done}</Notice> : null;
  return { busy, run, view };
}

/** Null when this login may not read the store's settings, or this server has no such setting. */
async function loadSwitches(): Promise<PushSwitches | null> {
  try {
    const def = await settingsRegistryAPI.definition('push.automation');
    return def ? { fanout: def.value?.fanout === true, campaigns: def.value?.campaigns === true } : null;
  } catch { return null; }
}

const AppNotifications: React.FC = () => {
  const apps = useLoad(listPushApps, []);
  // What a message goes through and what is being looked at are two choices: looking never moves a message.
  const [through, setThrough] = useState('');
  const [looking, setLooking] = useState('');
  const [round, setRound] = useState(0);
  const { hasPerm } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs = TABS.filter((t) => t.key !== 'new' || hasPerm('marketing.send'));
  const tab: TabKey = tabs.find((t) => t.key === params.get('tab'))?.key ?? 'overview';
  const [writing, setWriting] = useState(false);
  useEffect(() => { if (tab === 'new') setWriting(true); }, [tab]);
  const go = (key: string) => setParams((p) => { const q = new URLSearchParams(p); if (key === 'overview') q.delete('tab'); else q.set('tab', key); return q; }, { replace: true });
  const list = useMemo(() => [...(apps.data ?? [])], [apps.data]);
  // The phone app first: this is its page.
  const appOf = (id: string) => list.find((a) => a.id === id) ?? list.find((a) => a.kind === 'android') ?? list[0] ?? null;
  const sender = appOf(through);
  const looked = appOf(looking);
  const app = tab === 'new' ? sender : looked;

  return (
    <Page>
      <PageHeader
        icon={Bell}
        title="App notifications"
        description="Send offers and news to phones and browsers, and see what people open."
        actions={<Btn variant="outline" size="sm" onClick={() => { setRound((x) => x + 1); void apps.reload(); }}><RefreshCw className="h-4 w-4" />Refresh</Btn>}
      />
      {apps.loading && !apps.data ? <Loading label="Reading your notification setup" /> : apps.error ? (
        <ErrorNote error={apps.error} what="App notifications" onRetry={() => void apps.reload()} />
      ) : (
        <>
          <TabBar tabs={tabs} active={tab} onChange={go} />
          {tab === 'overview' && list.length > 0 && !list.some((a) => a.kind === 'android') && (
            <Notice>Your phone app cannot get notifications yet. <button type="button" className="font-medium underline" onClick={() => go('settings')}>Set it up</button></Notice>
          )}
          {tab === 'overview' && (list.length > 0 ? <PushOverview round={round} apps={list} /> : <Notice>Nothing is set up yet. Open Settings to add your app.</Notice>)}
          {tab !== 'overview' && list.length > 1 && (
            <Field label={tab === 'new' ? 'Send through' : 'Show'} className="max-w-xs">
              <SelectInput value={app?.id ?? ''} onChange={(e) => (tab === 'new' ? setThrough : setLooking)(e.target.value)}>
                {list.map((a) => <option key={a.id} value={a.id}>{appWords(a)}</option>)}
              </SelectInput>
            </Field>
          )}
          {tab === 'settings' && !list.some((a) => a.kind === 'android') && <AndroidSetup onDone={(id) => { setThrough(id); setLooking(id); void apps.reload(); }} />}
          {/* Kept once opened, so a half written notification survives a look at the other tabs. */}
          {sender && hasPerm('marketing.send') && (writing || tab === 'new') && (
            <div className={tab === 'new' ? undefined : 'hidden'}><Writing open={tab === 'new'} round={round} app={sender} onSettings={() => { setLooking(sender.id); go('settings'); }} /></div>
          )}
          {looked && tab === 'settings' && <Setup key={looked.id} round={round} app={looked} onChanged={() => void apps.reload()} />}
          {looked && tab === 'sent' && <Sent key={looked.id} round={round} app={looked} />}
          {!app && tab !== 'overview' && tab !== 'settings' && <Notice>Nothing is set up yet. Open Settings to add your app.</Notice>}
        </>
      )}
    </Page>
  );
};

/** The store has no Android app in Push yet: make it from what Mobile App settings already hold. */
const AndroidSetup: React.FC<{ onDone: (id: string) => void }> = ({ onDone }) => {
  const { hasPerm } = useAuth();
  const settings = useLoad(getAppSettings, [], hasPerm('settings.read'));
  const act = useAction();
  const doc = settings.data?.settings;
  const project = String(doc?.push?.project_id ?? '').trim();
  const pack = String(doc?.android?.package ?? '').trim();
  const off = whyDisabled(hasPerm('marketing.manage'), [], 'Manage marketing');
  return (
    <SectionCard title="Set up the Android app" description="Phones get notifications through Google's Firebase, which is free.">
      <div className="space-y-3 text-sm text-gray-700">
        {settings.loading ? <Loading label="Reading Mobile App settings" /> : settings.error ? <ErrorNote error={settings.error} what="Mobile App settings" /> : !hasPerm('settings.read') ? (
          <p>Somebody who can see the store's settings has to do this step.</p>
        ) : !project || !pack ? (
          <>
            <ol className="list-decimal space-y-1 pl-5">
              <li>Create a project at console.firebase.google.com and add your Android app to it{pack ? ` with the package name ${pack}` : ''}.</li>
              <li>Copy its project ID, sender ID, web API key and Android app ID into Mobile App settings{pack ? '' : ', with the Android package name'}.</li>
              <li>Come back here to finish.</li>
            </ol>
            <Link to="/settings/app" className={btn({ size: 'sm', variant: 'outline' })}>Open Mobile App settings</Link>
          </>
        ) : (
          <>
            <p>Your Firebase project {project} is saved in Mobile App settings. Add the app here, then upload its key.</p>
            <Btn size="sm" disabled={!!off || act.busy} title={off ?? undefined}
              onClick={() => void act.run(async () => { const a = await createAndroidApp(KIND_WORDS.android, pack, project); onDone(a.id); return 'Added.'; })}>
              Add the Android app
            </Btn>
            {off && <p className="text-xs text-gray-500">{off}</p>}
          </>
        )}
        {act.view}
      </div>
    </SectionCard>
  );
};

/** The composer with what it has to know first; nothing is read while another tab is open. */
const Writing: React.FC<{ open: boolean; round: number; app: PushApp; onSettings: () => void }> = ({ open, round, app, onSettings }) => {
  const health = useLoad(() => pushHealth(app.id), [app.id, app.key_id, round], open);
  const figures = useLoad(() => pushFigures(app.id), [app.id, round], open);
  const switches = useLoad(loadSwitches, [round], open);
  // While another app's answers are on the way, the ones held are not this app's.
  const ready = !health.loading && health.data?.key_state === 'ok';
  return (
    <div className="space-y-4">
      {health.error ? <ErrorNote error={health.error} what="The key check" onRetry={() => void health.reload()} /> : !health.loading && !ready && (
        <Notice tone="warn">This cannot send yet: its setup is not finished. <button type="button" className="font-medium underline" onClick={onSettings}>Open Settings</button></Notice>
      )}
      <Composer app={app} ready={ready} subscribers={figures.loading ? null : figures.data?.subscribers_active ?? null} switches={switches.data}
        loading={health.loading || figures.loading || switches.loading} onSent={() => void figures.reload()} />
    </div>
  );
};

const Setup: React.FC<{ round: number; app: PushApp; onChanged: () => void }> = ({ round, app, onChanged }) => {
  const health = useLoad(() => pushHealth(app.id), [app.id, app.key_id, round]);
  const switches = useLoad(loadSwitches, [round]);
  return (
    <>
      <SetupCard app={app} ready={health.data?.key_state === 'ok'} detail={health.data?.key_detail ?? null} loading={health.loading} error={health.error}
        onChanged={() => { onChanged(); void health.reload(); }} />
      {switches.data && <Switches value={switches.data} onSaved={() => void switches.reload()} />}
    </>
  );
};

const Sent: React.FC<{ round: number; app: PushApp }> = ({ round, app }) => {
  const { hasPerm } = useAuth();
  const [page, setPage] = useState(1);
  const sends = useLoad(() => listPushSends(app.id, page, PAGE_SIZE), [app.id, page, round]);
  return (
    <SentList rows={sends.data?.rows ?? []} total={sends.data?.total ?? 0} loading={sends.loading && !sends.data} error={sends.error}
      page={page} onPage={setPage} canSend={hasPerm('marketing.send')} onChanged={() => void sends.reload()} />
  );
};

const SetupCard: React.FC<{
  app: PushApp; ready: boolean; detail: string | null; loading: boolean; error: unknown; onChanged: () => void;
}> = ({ app, ready, detail, loading, error, onChanged }) => {
  const { hasPerm } = useAuth();
  const act = useAction();
  const off = whyDisabled(hasPerm('marketing.manage'), [], 'Manage marketing');
  const chooseKey = async (file: File | undefined) => {
    if (!file) return;
    await act.run(async () => {
      const text = await file.text();
      const facts = keyFileFacts(text);
      if ('problem' in facts) throw pageProblem(facts.problem);
      await attachFirebaseKey(app.id, text);
      onChanged();
      return `The key of ${facts.project} is saved. It is kept sealed and is not shown again.`;
    });
  };
  if (loading && !error) return null;
  return (
    <SectionCard title="Setup" action={error ? undefined : <StatusChip status={ready ? 'active' : 'pending'} label={ready ? 'Ready' : 'Key needed'} />}>
      <div className="space-y-3 text-sm text-gray-700">
        {error ? <ErrorNote error={error} what="The key check" /> : null}
        {!ready && detail && <p>{detail}</p>}
        {app.kind === 'android' && (
          <div className="space-y-2">
            {!ready && <p>In Firebase open Project settings, Service accounts, and press Generate new private key. Choose the file it downloads.</p>}
            <label className={btn({ size: 'sm', variant: ready ? 'outline' : 'primary' })} aria-disabled={!!off || act.busy}>
              <KeyRound className="h-4 w-4" />{ready ? 'Replace the key' : 'Choose the key file'}
              <input type="file" accept="application/json,.json" className="sr-only" disabled={!!off || act.busy}
                onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; void chooseKey(file); }} />
            </label>
          </div>
        )}
        {app.kind === 'web' && !app.key_id && (
          <Btn size="sm" disabled={!!off || act.busy} title={off ?? undefined}
            onClick={() => void act.run(async () => { await createWebKeys(app.id); onChanged(); return 'The website key is ready. People who already said yes are kept.'; })}>
            Create the website key
          </Btn>
        )}
        {app.kind === 'ios' && !ready && <p>The iPhone app needs an Apple key, which cannot be added here yet.</p>}
        {app.kind !== 'web' && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>Keep a copy in the app's inbox, for people who miss the notification</span>
            <OnOff on={app.inbox_enabled} label="Keep a copy in the app's inbox" disabled={!!off} title={off ?? undefined} busy={act.busy}
              onToggle={() => void act.run(async () => { await setInbox(app.id, !app.inbox_enabled); onChanged(); return 'Saved.'; })} />
          </div>
        )}
        {off && <p className="text-xs text-gray-500">{off}</p>}
        {act.view}
      </div>
    </SectionCard>
  );
};

const Composer: React.FC<{
  app: PushApp; ready: boolean; subscribers: number | null; switches: PushSwitches | null; loading: boolean; onSent: () => void;
}> = ({ app, ready, subscribers, switches, loading, onSent }) => {
  const [d, setD] = useState<Draft>(blankDraft);
  // One key per message as written: pressing Send twice cannot send it twice.
  const [key, setKey] = useState(newKey);
  const [product, setProduct] = useState<PickedProduct | null>(null);
  const [item, setItem] = useState<string[]>([]);
  const [customer, setCustomer] = useState<PickedCustomer | null>(null);
  const [asking, setAsking] = useState(false);
  const act = useAction();
  const edit = (patch: Partial<Draft>) => { setD((x) => ({ ...x, ...patch })); setKey(newKey()); };
  const why = sendBlocker({ app, ready, subscribers, switches, loading, draft: d, now: Date.now() });

  // The newest choice wins: a slow answer for an earlier product is dropped.
  const choice = useRef(0);
  const pickProduct = async (p: PickedProduct | null) => {
    const mine = ++choice.current;
    setProduct(p); edit({ target: '' });
    if (!p) return;
    await act.run(async () => {
      const slug = (await productsAPI.getById(p.product_id))?.slug;
      if (mine !== choice.current) return '';
      if (!slug) throw pageProblem('This product has no page address, so nothing could open.');
      edit({ target: String(slug) });
      return `A tap opens ${p.name}.`;
    });
  };

  const who = d.who === 'customer' ? (customer?.name || 'one customer')
    : d.who === 'signed_in' ? 'signed in people with notifications on'
      : d.who === 'new' ? `people who turned notifications on in the last ${d.newDays} days`
        : subscribers === null ? 'everyone with notifications on' : `${subscribers} ${subscribers === 1 ? 'device' : 'devices'}`;

  const send = async () => {
    const ok = await act.run(async () => {
      // Asked again: the time chosen may have passed while this question was open.
      const late = sendBlocker({ app, ready, subscribers, switches, loading, draft: d, now: Date.now() });
      if (late) throw pageProblem(late);
      return reportWords(await sendPush(bodyOf(app, d, key, Date.now())), !!d.sendAt);
    });
    setAsking(false);
    if (ok) { setKey(newKey()); onSent(); }
  };

  return (
    <SectionCard title="New notification">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-4">
          <Field label="Title"><TextInput value={d.title} maxLength={200} onChange={(e) => edit({ title: e.target.value })} /></Field>
          <Field label="Message">
            <textarea value={d.body} maxLength={1500} rows={3} onChange={(e) => edit({ body: e.target.value })}
              className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm focus:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-200" />
          </Field>
          {(d.title.length > 50 || d.body.length > 120) && <p className="text-xs text-gray-500">Phones cut long text short. About 50 letters of title and 120 of message always show.</p>}
          <ImageInputWithActions label="Picture (optional, wide)" value={d.image} onChange={(url) => edit({ image: url })} folder="notifications" compact />

          <Field label="A tap opens">
            <SelectInput value={d.opens} onChange={(e) => { choice.current += 1; setProduct(null); setItem([]); edit({ opens: e.target.value as OpensKind, target: '' }); }}>
              {OPENS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </SelectInput>
          </Field>
          {d.opens === 'product' && <ProductPicker value={product} onChange={(p) => void pickProduct(p)} />}
          {(d.opens === 'category' || d.opens === 'brand') && (
            <SlugPicker kind={d.opens} value={item} onChange={(ids, slug) => { setItem(ids); edit({ target: slug }); }} />
          )}
          {d.opens === 'path' && (
            <Field label="Page address, as on your website"><TextInput value={d.target} placeholder="/blog/winter-care" maxLength={500} onChange={(e) => edit({ target: e.target.value })} /></Field>
          )}

          <Field label="Who gets it">
            <SelectInput value={d.who} onChange={(e) => { setCustomer(null); edit({ who: e.target.value as WhoKind, customerId: '' }); }}>
              <option value="everyone">Everyone with notifications on</option>
              <option value="signed_in">Only signed in people</option>
              <option value="new">People who joined lately</option>
              <option value="customer">One customer (try it on yourself first)</option>
            </SelectInput>
          </Field>
          {d.who === 'new' && (
            <Field label="Joined in the last">
              <SelectInput value={String(d.newDays)} onChange={(e) => edit({ newDays: Number(e.target.value) })}>
                {[7, 30, 90].map((n) => <option key={n} value={n}>{n} days</option>)}
              </SelectInput>
            </Field>
          )}
          {d.who === 'customer' && (
            <CustomerPicker mode="find" customer={customer} accountChoice="guest" onAccountChoice={() => undefined}
              onPick={(c) => { setCustomer(c); edit({ customerId: c.id }); }} onClear={() => { setCustomer(null); edit({ customerId: '' }); }} />
          )}

          <Field label="When (store time; empty is now)">
            <TextInput type="datetime-local" value={storeDateTimeInput(d.sendAt)} onChange={(e) => edit({ sendAt: fromStoreDateTimeInput(e.target.value) ?? '' })} />
          </Field>

          <div className="flex flex-wrap items-center gap-3">
            <Btn disabled={!!why || act.busy} title={why ?? undefined} onClick={() => setAsking(true)}><Send className="h-4 w-4" />{d.sendAt ? 'Schedule' : 'Send'}</Btn>
            {why && <span className="text-sm text-gray-600">{why}</span>}
          </div>
          {act.view}
        </div>
        <Preview d={d} />
      </div>
      <ConfirmDialog open={asking} title={d.sendAt ? 'Schedule this notification?' : 'Send this notification?'} confirmLabel={d.sendAt ? 'Schedule' : 'Send'}
        busy={act.busy} onClose={() => setAsking(false)} onConfirm={() => void send()}>
        <p><span className="font-medium text-gray-900">{d.title.trim()}</span></p>
        <p>Through {appWords(app)}, to {who}{d.sendAt ? `, on ${formatDateTime(d.sendAt, '')}` : ', now'}. A tap opens {openPath(d)}.</p>
        <p>People who said no to offers are left out. It cannot be taken back once it is delivered.</p>
      </ConfirmDialog>
    </SectionCard>
  );
};

/** One category or brand, answered with its address word. */
const SlugPicker: React.FC<{ kind: 'category' | 'brand'; value: string[]; onChange: (ids: string[], slug: string) => void }> = ({ kind, value, onChange }) => {
  const { items } = useCatalogItems(kind);
  const chosen = value.length ? items.find((i) => i.id === value[0]) : undefined;
  return (
    <>
      <CatalogItemPicker kind={kind} value={value} max={1} ordered={false} onChange={(ids) => onChange(ids, items.find((i) => i.id === ids[0])?.slug ?? '')} />
      {chosen && !chosen.slug && <p className="text-xs text-amber-800">This {kind} has no page address, so nothing could open.</p>}
    </>
  );
};

/** About how a phone shows it. */
const Preview: React.FC<{ d: Draft }> = ({ d }) => {
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [d.image]);
  return (
    <div>
      <div className="mb-2 text-xs font-medium text-gray-600">Preview</div>
      <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="space-y-1 p-4">
          <div className="flex items-center gap-1.5 text-xs text-gray-500"><Bell className="h-3.5 w-3.5" />Your app, now</div>
          <div className="line-clamp-1 text-sm font-semibold text-gray-900">{d.title.trim() || 'Title'}</div>
          <div className="line-clamp-3 whitespace-pre-line text-sm text-gray-600">{d.body.trim() || 'Message'}</div>
        </div>
        {d.image.trim() && !broken && <img src={d.image.trim()} alt="" className="aspect-[2/1] w-full object-cover" onError={() => setBroken(true)} />}
      </div>
      {broken && <p className="mt-2 text-xs text-amber-800">This picture could not be opened.</p>}
    </div>
  );
};

const Switches: React.FC<{ value: PushSwitches; onSaved: () => void }> = ({ value, onSaved }) => {
  const { hasPerm } = useAuth();
  const act = useAction();
  const off = whyDisabled(hasPerm('settings.manage'), []);
  const rows: { key: keyof PushSwitches; label: string }[] = [
    { key: 'campaigns', label: 'Scheduled sends, and sends to more than 1,000 people' },
    { key: 'fanout', label: 'Large sends: deliver past the first 100 and try failed ones again' },
  ];
  return (
    <SectionCard title="Sending settings">
      <div className="space-y-3 text-sm text-gray-700">
        {rows.map((r) => (
          <div key={r.key} className="flex flex-wrap items-center justify-between gap-3">
            <span>{r.label}</span>
            <OnOff on={value[r.key]} label={r.label} disabled={!!off} title={off ?? undefined} busy={act.busy}
              onToggle={() => void act.run(async () => { await settingsRegistryAPI.update('push.automation', { [r.key]: !value[r.key] }); onSaved(); return 'Saved.'; })} />
          </div>
        ))}
        {act.view}
      </div>
    </SectionCard>
  );
};

const SentList: React.FC<{
  rows: PushSend[]; total: number; loading: boolean; error: unknown; page: number; onPage: (p: number) => void;
  canSend: boolean; onChanged: () => void;
}> = ({ rows, total, loading, error, page, onPage, canSend, onChanged }) => {
  const [shown, setShown] = useState<string | null>(null);
  const [stopping, setStopping] = useState<PushSend | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const cols = 8;
  const stop = async () => {
    if (!stopping) return;
    setBusy(true); setFailed(null);
    try { await cancelPushSend(stopping.id); setStopping(null); onChanged(); } catch (e) { setFailed(errorText(e)); setStopping(null); } finally { setBusy(false); }
  };
  return (
    <SectionCard title="Sent and scheduled">
      {error ? <ErrorNote error={error} what="The list" onRetry={onChanged} /> : loading ? <Loading label="Reading what was sent" /> : (
        <>
          {failed && <Notice tone="bad" className="mb-3">{failed}</Notice>}
          <TableShell>
            <table className="w-full text-sm">
              <THead>
                <Th>When</Th><Th>Notification</Th><Th>Kind</Th><Th>State</Th><Th className="text-right">Sent</Th><Th className="text-right">Opened</Th>
                <Th className="text-right">Not sent</Th><Th><span className="sr-only">Cancel</span></Th>
              </THead>
              <TBody>
                {rows.length === 0 && <EmptyRow colSpan={cols}>Nothing sent yet.</EmptyRow>}
                {rows.map((s) => (
                  <React.Fragment key={s.id}>
                  <Tr>
                    <Td className="whitespace-nowrap">{formatDateTime(s.scheduled_for ?? s.created_at, '')}</Td>
                    <Td>
                      <button type="button" className="flex items-start gap-1.5 text-left" aria-expanded={shown === s.id} onClick={() => setShown(shown === s.id ? null : s.id)}>
                        {shown === s.id ? <ChevronDown aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" /> : <ChevronRight aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />}
                        <span><span className="block font-medium text-gray-900">{s.message?.title || 'No title'}</span><span className="line-clamp-2 text-xs text-gray-500">{s.message?.body}</span></span>
                      </button>
                    </Td>
                    <Td className="whitespace-nowrap">{sendKindWords(s.kind)}</Td>
                    <Td><StatusChip status={s.status} />{s.status_detail && <div className="mt-1 text-xs text-gray-500">{s.status_detail}</div>}</Td>
                    <Td className="text-right tabular-nums">{s.sent}</Td>
                    <Td className="text-right tabular-nums">{s.clicked}{openRate(s) && s.clicked > 0 ? <div className="text-xs text-gray-500">{openRate(s)}</div> : null}</Td>
                    <Td className="text-right tabular-nums">{s.failed + s.gone + s.held + s.refused}</Td>
                    <Td>{canSend && CANCELLABLE.includes(s.status) && <Btn variant="ghost" size="sm" onClick={() => setStopping(s)}>Cancel</Btn>}</Td>
                  </Tr>
                  {shown === s.id && (
                    <Tr>
                      <Td colSpan={cols}>
                        <CompareBars className="max-w-xl py-1" rows={sendSteps(s).map((x, i) => ({ label: x.label, value: x.value, text: x.value.toLocaleString('en-IN'), muted: i > 2 }))} />
                        {s.message?.url && <p className="mt-2 text-xs text-gray-500">A tap opens {s.message.url}</p>}
                      </Td>
                    </Tr>
                  )}
                  </React.Fragment>
                ))}
              </TBody>
            </table>
          </TableShell>
          <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={onPage} className="mt-3" />
        </>
      )}
      <ConfirmDialog open={!!stopping} title="Cancel this notification?" confirmLabel="Cancel the notification" danger busy={busy} onClose={() => setStopping(null)} onConfirm={() => void stop()}>
        <p>{stopping?.message?.title}</p>
        <p>Devices that already have it keep it.</p>
      </ConfirmDialog>
    </SectionCard>
  );
};

export default AppNotifications;
