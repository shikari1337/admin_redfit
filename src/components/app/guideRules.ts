import type { GuideDoc, GuideFact, GuideLink, GuidePart, GuideTerm, GuideTopic } from '@/lib/v2/appSettings';
import { LEGAL_KINDS } from './appDocForms';

/**
 * The guide's limits, the same the backend checks, so Growcord never has to refuse. Every message is
 * written for a store owner: it names the place ("Guide page 3, part 1") and what is wrong.
 */
export const LIMITS = {
  disclaimer: 400, topics: 30, topicTitle: 80, summary: 200, minutesMin: 1, minutesMax: 30, parts: 12,
  heading: 80, body: 1200, label: 40, slug: 80, path: 200, name: 40,
  terms: 120, termTitle: 60, line: 400, matchWords: 12, matchWord: 40, facts: 120, fact: 240,
  /** The backend refuses more than 500,000 bytes; this stops a little short of it. */
  bytes: 480000,
} as const;

/** Short names: lower case letters and digits, single hyphens between them. */
const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FORM_RE = /^[a-z0-9-]{1,80}$/;
/** A `<` followed by `/` or by a letter of any script is refused. */
const MARKUP_RE = /<[\p{Alphabetic}/]/u;

export const emptyGuide = (): GuideDoc => ({ disclaimer: null, topics: [], terms: [], facts: [] });

let counter = 0;
const key = () => `k${++counter}`;

/** A short name from words: lower case letters and digits joined by single hyphens, at most 40. */
export function shortName(words: string, taken: string[]): string {
  const clean = (v: string) => v.replace(/^-+|-+$/g, '');
  const base = clean(words.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)) || 'item';
  let n = base; let i = 2;
  while (taken.includes(n)) { const suffix = `-${i++}`; n = clean(base.slice(0, 40 - suffix.length)) + suffix; }
  return n;
}

/** What "The kind" will be saved as: lower case, spaces and underscores turned into hyphens. */
export const formSlug = (v: string) => v.trim().toLowerCase().replace(/[\s_-]+/g, '-').replace(/^-|-$/g, '');

export const parseMatch = (text: string): string[] => {
  const out: string[] = [];
  for (const w of text.split(',')) { const t = w.trim().toLowerCase(); if (t && !out.includes(t)) out.push(t); }
  return out;
};

export const newPart = (): GuidePart => ({ _k: key(), heading: '', body: '', link: null });
export const newTopic = (taken: string[]): GuideTopic => ({ _k: key(), id: shortName('new page', taken), title: '', summary: '', minutes: 2, sections: [newPart()] });
export const newTerm = (): GuideTerm => ({ _k: key(), id: '', title: '', line: '', match: [], topic: null });
export const newFact = (): GuideFact => ({ _k: key(), text: '', topic: null });

/** The one place a link names, if any. A place that is null or absent is not chosen. */
export type LinkKind = 'form' | 'page' | 'path';
export const linkKind = (l: GuideLink | null | undefined): LinkKind | '' =>
  !l ? '' : typeof l.form === 'string' ? 'form' : typeof l.page === 'string' ? 'page' : typeof l.path === 'string' ? 'path' : '';
export const linkValue = (l: GuideLink | null | undefined): string => { const k = linkKind(l); return k ? String((l as any)[k]) : ''; };

const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

function tidyLink(l: any): GuideLink | null {
  if (!l || typeof l !== 'object') return null;
  const k = typeof l.form === 'string' ? 'form' : typeof l.page === 'string' ? 'page' : typeof l.path === 'string' ? 'path' : null;
  return k ? { label: str(l.label), [k]: l[k] } as GuideLink : null;
}

/**
 * Any guide shape (an answer from Growcord, a file) as the form edits it: only the four parts, no null
 * places in a link, minutes 1 when missing, every item with its own screen key.
 */
export function guideFromObject(raw: any): GuideDoc {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    disclaimer: typeof r.disclaimer === 'string' ? r.disclaimer : null,
    topics: arr(r.topics).map((t) => ({
      _k: key(), id: str(t?.id), title: str(t?.title), summary: str(t?.summary), minutes: Number(t?.minutes) || 1,
      sections: arr(t?.sections).map((p) => ({ _k: key(), heading: str(p?.heading), body: str(p?.body), link: tidyLink(p?.link) })),
    })),
    terms: arr(r.terms).map((t) => ({
      _k: key(), id: str(t?.id), title: str(t?.title), line: str(t?.line),
      match: parseMatch(arr(t?.match).map(str).join(',')), topic: typeof t?.topic === 'string' ? t.topic : null,
    })),
    facts: arr(r.facts).map((f) => ({ _k: key(), text: str(f?.text), topic: typeof f?.topic === 'string' ? f.topic : null })),
  };
}

/** Reads a guide file: only the four parts the backend takes are kept (a file's own version and note are left out). */
export function guideFromFile(text: string): GuideDoc {
  let raw: any;
  try { raw = JSON.parse(text); } catch { throw new Error('This file is not a guide file: it could not be read.'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('This file is not a guide file.');
  return guideFromObject(raw);
}

/** The document ready to send: words trimmed, the kind made lower case with hyphens, match words trimmed. Never throws. */
export function cleanGuide(g: GuideDoc): GuideDoc {
  const t = (v: unknown) => str(v).trim();
  const d = (g ?? {}) as Partial<GuideDoc>;
  return {
    disclaimer: t(d.disclaimer) || null,
    topics: arr(d.topics).map((x) => ({
      id: str(x?.id), title: t(x?.title), summary: t(x?.summary), minutes: Number(x?.minutes) || 0,
      sections: arr(x?.sections).map((p) => {
        const l = tidyLink(p?.link);
        const k = linkKind(l);
        const v = linkValue(l);
        return { heading: t(p?.heading), body: t(p?.body), link: l && k ? { label: t(l.label), [k]: k === 'form' ? formSlug(v) : t(v) } as GuideLink : null };
      }),
    })),
    terms: arr(d.terms).map((x) => ({ id: str(x?.id), title: t(x?.title), line: t(x?.line), match: parseMatch(arr(x?.match).map(str).join(',')), topic: str(x?.topic) || null })),
    facts: arr(d.facts).map((x) => ({ text: t(x?.text), topic: str(x?.topic) || null })),
  };
}

const tooLong = (v: string, max: number) => v.length > max;
const num = (n: number) => n.toLocaleString('en-IN');

/** The first broken rule in plain words, or null when the guide can be saved. */
export function guideProblem(raw: GuideDoc): string | null {
  const g = cleanGuide(raw);
  const markup = (v: string, where: string) => (MARKUP_RE.test(v) ? `${where}: write plain words, without a < followed by a letter or a /` : null);
  if ((g.disclaimer ?? '').length > LIMITS.disclaimer) return `The note under every guide page is longer than ${num(LIMITS.disclaimer)} characters`;
  const m0 = markup(g.disclaimer ?? '', 'The note under every guide page'); if (m0) return m0;
  if (g.topics.length > LIMITS.topics) return `There are more than ${LIMITS.topics} guide pages`;
  const ids = new Set<string>();
  for (let i = 0; i < g.topics.length; i++) {
    const t = g.topics[i]; const at = `Guide page ${i + 1}`;
    if (t.id.length > LIMITS.name || !NAME_RE.test(t.id)) return `${at}: the short name needs lower case letters and digits, with single hyphens between them, 1 to ${LIMITS.name} characters`;
    if (ids.has(t.id)) return `${at}: the short name "${t.id}" is used by another guide page`;
    ids.add(t.id);
    if (!t.title) return `${at}: the title is empty`;
    if (tooLong(t.title, LIMITS.topicTitle)) return `${at}: the title is longer than ${LIMITS.topicTitle} characters`;
    if (tooLong(t.summary, LIMITS.summary)) return `${at}: the line under the title is longer than ${LIMITS.summary} characters`;
    if (!Number.isInteger(t.minutes) || t.minutes < LIMITS.minutesMin || t.minutes > LIMITS.minutesMax) return `${at}: minutes to read must be a whole number from 1 to 30`;
    const m1 = markup(t.title, `${at}, title`) || markup(t.summary, `${at}, line under the title`); if (m1) return m1;
    if (t.sections.length < 1) return `${at}: add at least one part`;
    if (t.sections.length > LIMITS.parts) return `${at}: there are more than ${LIMITS.parts} parts`;
    for (let j = 0; j < t.sections.length; j++) {
      const p = t.sections[j]; const pt = `${at}, part ${j + 1}`;
      if (!p.heading) return `${pt}: the heading is empty`;
      if (tooLong(p.heading, LIMITS.heading)) return `${pt}: the heading is longer than ${LIMITS.heading} characters`;
      if (!p.body) return `${pt}: the text is empty`;
      if (tooLong(p.body, LIMITS.body)) return `${pt}: the text is longer than ${num(LIMITS.body)} characters`;
      const m2 = markup(p.heading, `${pt}, heading`) || markup(p.body, `${pt}, text`); if (m2) return m2;
      const l = p.link;
      if (l) {
        if (!l.label) return `${pt}: the button words are empty`;
        if (tooLong(l.label, LIMITS.label)) return `${pt}: the button words are longer than ${LIMITS.label} characters`;
        const m3 = markup(l.label, `${pt}, button words`); if (m3) return m3;
        const k = linkKind(l); const v = linkValue(l);
        if (!v) return `${pt}: say what the button opens`;
        const m4 = markup(v, `${pt}, what the button opens`); if (m4) return m4;
        if (k === 'form' && !FORM_RE.test(v)) return `${pt}: the kind needs lower case letters, digits and hyphens, 1 to ${LIMITS.slug} characters`;
        if (k === 'page' && !(LEGAL_KINDS as readonly string[]).includes(v)) return `${pt}: choose one of the store's policy pages`;
        if (k === 'path') {
          if (!v.startsWith('/')) return `${pt}: the screen of the app must begin with /`;
          if (v.length > LIMITS.path) return `${pt}: the screen of the app is longer than ${LIMITS.path} characters`;
          if (v.includes('//') || v.includes(':')) return `${pt}: the screen of the app cannot hold // or a colon`;
          if (/\s/.test(v)) return `${pt}: the screen of the app cannot hold spaces`;
        }
      }
    }
  }
  const topicOk = (id: string | null) => id === null || ids.has(id);
  if (g.terms.length > LIMITS.terms) return `There are more than ${LIMITS.terms} explained words`;
  const termIds = new Set<string>();
  for (let i = 0; i < g.terms.length; i++) {
    const t = g.terms[i]; const at = `Explained word ${i + 1}`;
    if (t.id.length > LIMITS.name || !NAME_RE.test(t.id)) return `${at}: the short name needs lower case letters and digits, with single hyphens between them, 1 to ${LIMITS.name} characters`;
    if (termIds.has(t.id)) return `${at}: the short name "${t.id}" is used by another word`;
    termIds.add(t.id);
    if (!t.title) return `${at}: the word is empty`;
    if (tooLong(t.title, LIMITS.termTitle)) return `${at}: the word is longer than ${LIMITS.termTitle} characters`;
    if (!t.line) return `${at}: what it means is empty`;
    if (tooLong(t.line, LIMITS.line)) return `${at}: what it means is longer than ${LIMITS.line} characters`;
    if (t.match.length > LIMITS.matchWords) return `${at}: more than ${LIMITS.matchWords} words to also show it for`;
    if (t.match.some((w) => w.length > LIMITS.matchWord)) return `${at}: a word to also show it for is longer than ${LIMITS.matchWord} characters`;
    const m = markup(t.title, `${at}, word`) || markup(t.line, `${at}, what it means`) || markup(t.match.join(' '), `${at}, also show it for`); if (m) return m;
    if (!topicOk(t.topic)) return `${at}: the guide page it opens is not in the list any more`;
  }
  if (g.facts.length > LIMITS.facts) return `There are more than ${LIMITS.facts} did you know lines`;
  for (let i = 0; i < g.facts.length; i++) {
    const f = g.facts[i]; const at = `Did you know line ${i + 1}`;
    if (!f.text) return `${at}: the line is empty`;
    if (tooLong(f.text, LIMITS.fact)) return `${at}: the line is longer than ${LIMITS.fact} characters`;
    const m = markup(f.text, at); if (m) return m;
    if (!topicOk(f.topic)) return `${at}: the guide page it opens is not in the list any more`;
  }
  if (new TextEncoder().encode(JSON.stringify(g)).length > LIMITS.bytes) return 'The guide is too long to save. Shorten some pages.';
  return null;
}

/** What a guide holds, in words: "7 guide pages, 16 words, 14 lines". */
export const guideSummary = (g: GuideDoc) =>
  `${g.topics.length} guide ${g.topics.length === 1 ? 'page' : 'pages'}, ${g.terms.length} ${g.terms.length === 1 ? 'word' : 'words'}, ${g.facts.length} ${g.facts.length === 1 ? 'line' : 'lines'}`;

const LEAF: Record<string, string> = {
  title: 'the title', summary: 'the line under the title', minutes: 'minutes to read', heading: 'the heading', body: 'the text',
  label: 'the button words', form: 'the kind', page: 'the policy page', path: 'the screen of the app', line: 'what it means',
  match: 'also show it for', topic: 'read more opens', text: 'the line', id: 'the short name', link: 'the button',
};
/** An explained word's own title is labelled "Word" on the page. */
const TERM_LEAF: Record<string, string> = { title: 'the word' };

/** A field path such as `topics[2].sections[0].body` in the page's own words ("Guide page 3, part 1, the text"), or '' when it is not one. */
export function placeWords(field: string): string {
  const bits: string[] = [];
  const toks = field.replace(/^\$\.?/, '').split(/[.\[\]/]+/).filter(Boolean);
  let row = '';
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i]; const n = /^\d+$/.test(toks[i + 1] ?? '') ? Number(toks[i + 1]) + 1 : null;
    if (tk === 'topics' && n) { bits.push(`Guide page ${n}`); row = 'topics'; i++; }
    else if (tk === 'sections' && n) { bits.push(`part ${n}`); i++; }
    else if (tk === 'terms' && n) { bits.push(`Explained word ${n}`); row = 'terms'; i++; }
    else if (tk === 'facts' && n) { bits.push(`Did you know line ${n}`); row = 'facts'; i++; }
    else if (tk === 'disclaimer') bits.push('The note under every guide page');
    else if (row === 'terms' && TERM_LEAF[tk]) bits.push(TERM_LEAF[tk]);
    else if (LEAF[tk]) bits.push(LEAF[tk]);
  }
  return bits.join(', ');
}

/** A refusal from Growcord (`details.errors[0]`, a field and a reason) in the page's own words, or null. */
export function refusalWords(error: unknown): string | null {
  const first = (error as any)?.response?.data?.details?.errors?.[0];
  if (!first) return null;
  const reason = typeof first === 'string' ? first : str(first.message ?? first.reason ?? first.error ?? first.code);
  const field = typeof first === 'string' ? '' : str(first.field ?? first.path ?? first.pointer);
  const where = placeWords(field);
  if (!where && !reason) return null;
  return `${where || 'The guide'}: ${reason || 'Growcord did not accept it.'}`;
}

/** The stored guide's `problem` ("topics[2].sections[0].body: 1 to 1200 characters") with its place in the page's words. */
export function problemWords(problem: string): string {
  const at = problem.indexOf(': ');
  const where = at > 0 && /^[\w.\[\]$/]+$/.test(problem.slice(0, at)) ? placeWords(problem.slice(0, at)) : '';
  return where ? `${where}: ${problem.slice(at + 2)}` : `The saved guide: ${problem}`;
}
