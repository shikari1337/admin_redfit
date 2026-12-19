import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileUp, Plus, Save } from 'lucide-react';
import { Btn, Field, SectionCard, SelectInput, TextInput } from '@/components/erp';
import { ErrorNote, Loading, Notice, useLoad, whyDisabled } from '@/pages/panels/erp/shared';
import { isNotServed } from '@/lib/v2/erp';
import { saveBlob } from '@/lib/saveBlob';
import { codeLabel, getGuide, putGuide, type GuideDoc, type GuidePart, type GuideTopic } from '@/lib/v2/appSettings';
import { LEGAL_KINDS } from './appDocForms';
import { Counted, MatchField, RowTools, TopicSelect, moveIn } from './GuideFields';
import {
  LIMITS, cleanGuide, emptyGuide, formSlug, guideFromFile, guideFromObject, guideProblem, guideSummary, linkKind, newFact, newPart,
  newTerm, newTopic, problemWords, refusalWords, shortName, type LinkKind,
} from './guideRules';

/**
 * The Guide tab (APP-LOOK-GUIDE-1): the guide the app shows, kept as its own stored document with its own
 * Save, like the hidden categories. `GET/PUT /api/v2/commerce/app/guide/settings`; both answer 404 until
 * the guide routes are released, and the page says so and stops Save.
 */
const PartEditor: React.FC<{
  part: GuidePart; n: number; i: number; total: number; disabled: boolean;
  onChange: (p: GuidePart) => void; onMove: (by: number) => void; onRemove: () => void;
}> = ({ part, n, i, total, disabled, onChange, onMove, onRemove }) => {
  const kind = linkKind(part.link);
  const value = kind ? String((part.link as any)[kind] ?? '') : '';
  const setKind = (k: string) => onChange({ ...part, link: k ? ({ label: part.link?.label ?? '', [k]: '' } as GuidePart['link']) : null });
  const setTarget = (v: string) => kind && onChange({ ...part, link: { label: part.link?.label ?? '', [kind as LinkKind]: v } });
  return (
    <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-gray-900">Part {n}</span>
        <RowTools i={i} n={total} disabled={disabled} what={`part ${n}`} itemKey={part._k} onMove={onMove} onRemove={onRemove} />
      </div>
      <Counted label="Heading" value={part.heading} max={LIMITS.heading} disabled={disabled} onChange={(v) => onChange({ ...part, heading: v })} />
      <Counted label="Text" rows={4} value={part.body} max={LIMITS.body} disabled={disabled} onChange={(v) => onChange({ ...part, body: v })} />
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="The button opens">
          <SelectInput value={kind} disabled={disabled} onChange={(e) => setKind(e.target.value)}>
            <option value="">No button</option>
            <option value="form">Products of one kind</option>
            <option value="page">One of the store's policy pages</option>
            <option value="path">A screen of the app</option>
          </SelectInput>
        </Field>
        {kind && <Counted label="Button words" value={part.link?.label ?? ''} max={LIMITS.label} disabled={disabled} onChange={(v) => onChange({ ...part, link: { ...(part.link as any), label: v } })} />}
        {kind === 'form' && (
          <div className="md:col-span-2">
            <Counted label="The kind" value={value} max={LIMITS.slug} disabled={disabled} onChange={setTarget}
              hint="The last part of that kind's web address in your shop, for example dilution or mother-tincture" />
            {value.trim() !== '' && formSlug(value) !== value && <p className="mt-1 text-xs text-gray-600">It will be saved as: {formSlug(value)}</p>}
          </div>
        )}
        {kind === 'page' && (
          <Field label="The policy page" className="md:col-span-2">
            <SelectInput value={value} disabled={disabled} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Choose a page</option>
              {LEGAL_KINDS.map((k) => <option key={k} value={k}>{codeLabel(k)} page</option>)}
              {value && !(LEGAL_KINDS as readonly string[]).includes(value) && <option value={value}>{value} (not one of the policy pages)</option>}
            </SelectInput>
            <span className="text-xs text-gray-500">The page itself is chosen on the Legal and privacy tab.</span>
          </Field>
        )}
        {kind === 'path' && (
          <Counted label="The screen" value={value} max={LIMITS.path} disabled={disabled} className="md:col-span-2" onChange={setTarget}
            hint="The screen's address in the app, for example /brands for all brands or /track-order to track an order" />
        )}
      </div>
    </div>
  );
};

const GuideEditor: React.FC<{ canSave: boolean }> = ({ canSave }) => {
  const data = useLoad(getGuide, []);
  const [g, setG] = useState<GuideDoc>(emptyGuide());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const [found, setFound] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<{ topics: string[]; terms: string[] }>({ topics: [], terms: [] });
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const s = data.data?.settings;
    // Growcord may answer a link with its unused places as null; reading it through the file reader tidies that.
    setG(s ? guideFromObject(s) : emptyGuide());
    setSavedIds({ topics: (s?.topics ?? []).map((t) => t.id), terms: (s?.terms ?? []).map((t) => t.id) });
  }, [data.data]);

  const problem = useMemo(() => guideProblem(g), [g]);

  if (data.loading && !data.data) return <Loading label="Reading the guide" />;
  const notServed = !!data.error && isNotServed(data.error);
  if (data.error && !notServed) return <ErrorNote error={data.error} what="The guide" onRetry={() => void data.reload()} />;

  const edit = (next: GuideDoc) => { setG(next); setSaved(false); };
  const off = whyDisabled(canSave, [notServed && 'The guide cannot be saved until the next update of Growcord.', problem]);
  const locked = !canSave;
  const topicList = g.topics.map((t) => ({ id: t.id, title: t.title }));
  const refusal = error ? refusalWords(error) : null;

  const setTopic = (i: number, t: GuideTopic) => edit({ ...g, topics: g.topics.map((x, j) => (j === i ? t : x)) });
  const save = async () => {
    setBusy(true); setError(null); setSaved(false);
    try { await putGuide(cleanGuide(g)); setSaved(true); await data.reload(); } catch (e) { setError(e); } finally { setBusy(false); }
  };

  const readFile = async (f: File | undefined) => {
    setFound(null); setFileError(null);
    if (!f) return;
    try {
      const next = guideFromFile(await f.text());
      edit(next);
      const p = guideProblem(next);
      setFound(`${guideSummary(next)}.${p ? ` Check before saving: ${p}.` : ' Nothing is wrong. It is not saved yet.'}`);
    } catch (e) { setFileError(e instanceof Error ? e.message : 'The file could not be read.'); }
    if (fileRef.current) fileRef.current.value = '';
  };
  const download = () => saveBlob(new Blob([JSON.stringify(cleanGuide(g), null, 2)], { type: 'application/json' }), 'app-guide.json');

  return (
    <div className="space-y-6">
      {notServed && (
        <Notice tone="warn" title="Not available yet">
          The Guide tab starts working with the next update of Growcord. Nothing you type here can be saved until then.
        </Notice>
      )}
      {!notServed && !data.data?.stored && (
        <Notice tone="info" title="Not saved yet">
          The app is showing the guide it was built with. Save a guide here and every phone shows yours the next time the app opens.
        </Notice>
      )}
      {data.data?.problem && <Notice tone="bad" title="The saved guide is not being used">{problemWords(data.data.problem)} The page shows an empty guide: start from a file or add the pages again, then save.</Notice>}

      <div className="flex flex-wrap items-center gap-3">
        <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => void readFile(e.target.files?.[0])} />
        <Btn variant="outline" size="sm" disabled={locked} onClick={() => fileRef.current?.click()}><FileUp className="h-4 w-4" />Start from a file</Btn>
        <Btn variant="outline" size="sm" onClick={download}><Download className="h-4 w-4" />Save a copy as a file</Btn>
        {found && <span className="text-sm text-gray-700" role="status">{found}</span>}
        {fileError && <span className="text-sm text-red-700" role="alert">{fileError}</span>}
      </div>

      <SectionCard title="Guide pages" description="Short pages that explain how the app and the shop work. Shoppers read them in this order."
        action={<Btn size="sm" variant="outline" disabled={locked || g.topics.length >= LIMITS.topics}
          onClick={() => edit({ ...g, topics: [...g.topics, newTopic(g.topics.map((t) => t.id))] })}><Plus className="h-4 w-4" />Add a guide page</Btn>}>
        {g.topics.length === 0 ? <p className="text-sm text-gray-500">No guide page yet.</p> : (
          <div className="space-y-4">
            {g.topics.map((t, i) => (
              <div key={t._k} className="space-y-3 rounded-lg border border-gray-300 bg-white p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-gray-900">{t.title || `Guide page ${i + 1}`}</span>
                  <RowTools i={i} n={g.topics.length} disabled={locked} what={`guide page ${i + 1}`} itemKey={t._k}
                    onMove={(by) => edit({ ...g, topics: moveIn(g.topics, i, by) })}
                    onRemove={() => edit({ ...g, topics: g.topics.filter((_, j) => j !== i), terms: g.terms.map((x) => (x.topic === t.id ? { ...x, topic: null } : x)), facts: g.facts.map((x) => (x.topic === t.id ? { ...x, topic: null } : x)) })} />
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <Counted label="Title" value={t.title} max={LIMITS.topicTitle} disabled={locked}
                    onChange={(v) => {
                      const others = g.topics.filter((_, j) => j !== i).map((x) => x.id);
                      const follows = !savedIds.topics.includes(t.id) && (t.id === shortName(t.title, others) || t.id.startsWith('new-page'));
                      const id = follows ? shortName(v, others) : t.id;
                      if (id === t.id) { setTopic(i, { ...t, title: v }); return; }
                      // Words and lines that point at the old short name follow the page to the new one.
                      edit({
                        ...g,
                        topics: g.topics.map((x, j) => (j === i ? { ...t, title: v, id } : x)),
                        terms: g.terms.map((x) => (x.topic === t.id ? { ...x, topic: id } : x)),
                        facts: g.facts.map((x) => (x.topic === t.id ? { ...x, topic: id } : x)),
                      });
                    }} />
                  <Field label="Minutes to read">
                    <TextInput type="number" min={1} max={30} value={String(t.minutes || '')} disabled={locked} onChange={(e) => setTopic(i, { ...t, minutes: Number(e.target.value) })} />
                    <span className="text-xs text-gray-500">From 1 to 30</span>
                  </Field>
                  <Counted label="One line under the title" value={t.summary} max={LIMITS.summary} disabled={locked} className="md:col-span-2" onChange={(v) => setTopic(i, { ...t, summary: v })} />
                  <Field label="Short name">
                    <TextInput value={t.id} disabled={locked || savedIds.topics.includes(t.id)} onChange={(e) => setTopic(i, { ...t, id: e.target.value })} />
                    <span className="text-xs text-gray-500">Used in the app's address for this page. It cannot change after the first save.</span>
                  </Field>
                </div>
                <div className="space-y-3">
                  {t.sections.map((p, j) => (
                    <PartEditor key={p._k} part={p} n={j + 1} i={j} total={t.sections.length} disabled={locked}
                      onChange={(np) => setTopic(i, { ...t, sections: t.sections.map((x, k) => (k === j ? np : x)) })}
                      onMove={(by) => setTopic(i, { ...t, sections: moveIn(t.sections, j, by) })}
                      onRemove={() => setTopic(i, { ...t, sections: t.sections.filter((_, k) => k !== j) })} />
                  ))}
                  <Btn size="sm" variant="outline" disabled={locked || t.sections.length >= LIMITS.parts} onClick={() => setTopic(i, { ...t, sections: [...t.sections, newPart()] })}><Plus className="h-4 w-4" />Add a part</Btn>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard title="Words explained" description="The small (i) beside a choice on a product opens these."
        action={<Btn size="sm" variant="outline" disabled={locked || g.terms.length >= LIMITS.terms} onClick={() => edit({ ...g, terms: [...g.terms, newTerm()] })}><Plus className="h-4 w-4" />Add a word</Btn>}>
        {g.terms.length === 0 ? <p className="text-sm text-gray-500">No word yet.</p> : (
          <div className="space-y-4">
            {g.terms.map((t, i) => {
              const put = (n: Partial<typeof t>) => edit({ ...g, terms: g.terms.map((x, j) => (j === i ? { ...x, ...n } : x)) });
              const others = g.terms.filter((_, j) => j !== i).map((x) => x.id);
              const fixed = savedIds.terms.includes(t.id);
              return (
                <div key={t._k} className="space-y-3 rounded-lg border border-gray-200 bg-white p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-gray-900">{t.title || `Word ${i + 1}`}</span>
                    <RowTools i={i} n={g.terms.length} disabled={locked} what={`word ${i + 1}`} itemKey={t._k} onMove={(by) => edit({ ...g, terms: moveIn(g.terms, i, by) })} onRemove={() => edit({ ...g, terms: g.terms.filter((_, j) => j !== i) })} />
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <Counted label="Word" value={t.title} max={LIMITS.termTitle} disabled={locked}
                      onChange={(v) => put({ title: v, ...(fixed || (t.id && t.id !== shortName(t.title, others)) ? {} : { id: shortName(v, others) }) })} />
                    <Field label="Short name">
                      <TextInput value={t.id} disabled={locked || fixed} onChange={(e) => put({ id: e.target.value })} />
                      <span className="text-xs text-gray-500">Used by the app to find this word. It cannot change after the first save.</span>
                    </Field>
                    <Counted label="What it means" rows={3} value={t.line} max={LIMITS.line} disabled={locked} className="md:col-span-2" onChange={(v) => put({ line: v })} />
                    <MatchField label="Also show it for" value={t.match} disabled={locked} onChange={(v) => put({ match: v })} hint="Other words that mean the same, typed with commas." />
                    <TopicSelect value={t.topic} topics={topicList} disabled={locked} onChange={(v) => put({ topic: v })} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      <SectionCard title="Did you know lines" description="One of these shows on the app's Home each day."
        action={<Btn size="sm" variant="outline" disabled={locked || g.facts.length >= LIMITS.facts} onClick={() => edit({ ...g, facts: [...g.facts, newFact()] })}><Plus className="h-4 w-4" />Add a line</Btn>}>
        {g.facts.length === 0 ? <p className="text-sm text-gray-500">No line yet.</p> : (
          <div className="space-y-3">
            {g.facts.map((f, i) => (
              <div key={f._k} className="grid gap-3 rounded-lg border border-gray-200 bg-white p-3 md:grid-cols-[1fr_14rem_auto]">
                <Counted label="The line" rows={2} value={f.text} max={LIMITS.fact} disabled={locked} onChange={(v) => edit({ ...g, facts: g.facts.map((x, j) => (j === i ? { ...x, text: v } : x)) })} />
                <TopicSelect value={f.topic} topics={topicList} disabled={locked} onChange={(v) => edit({ ...g, facts: g.facts.map((x, j) => (j === i ? { ...x, topic: v } : x)) })} />
                <RowTools i={i} n={g.facts.length} disabled={locked} what={`line ${i + 1}`} itemKey={f._k} onMove={(by) => edit({ ...g, facts: moveIn(g.facts, i, by) })} onRemove={() => edit({ ...g, facts: g.facts.filter((_, j) => j !== i) })} />
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard title="Note under every guide page">
        <Counted label="Note under every guide page" rows={2} value={g.disclaimer ?? ''} max={LIMITS.disclaimer} disabled={locked}
          onChange={(v) => edit({ ...g, disclaimer: v })} hint="Optional. Leave it empty to show no note." />
      </SectionCard>

      <p className="text-sm text-gray-700">
        This guide explains words and labels. Do not write what a remedy treats or cures, and do not give doses: the law does not allow it in an app.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <Btn onClick={() => void save()} disabled={!!off || busy} title={off ?? undefined}><Save className="h-4 w-4" />{busy ? 'Saving' : 'Save the guide'}</Btn>
        {off && <span className="text-xs text-red-700">{off}</span>}
        {saved && <span className="text-sm text-emerald-700" role="status">Saved. Phones show it the next time the app opens.</span>}
      </div>
      {error ? (refusal ? <Notice tone="bad" title="Growcord did not save the guide">{refusal}</Notice> : <ErrorNote error={error} />) : null}
    </div>
  );
};

export default GuideEditor;
