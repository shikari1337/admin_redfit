import type { GuideDoc, GuideFact, GuidePart, GuideTerm, GuideTopic } from '@/lib/v2/appSettings';

/**
 * The guide's limits, the same the server checks, so the server never has to refuse. Every message is
 * written for a store owner: it names the place ("Guide page 3, part 1") and what is wrong.
 */
export const LIMITS = {
  disclaimer: 400, topics: 30, topicTitle: 80, summary: 200, minutesMin: 1, minutesMax: 30, parts: 12,
  heading: 80, body: 1200, label: 40, slug: 80, path: 200, name: 40,
  terms: 120, termTitle: 60, line: 400, matchWords: 12, matchWord: 40, facts: 120, fact: 240,
} as const;

const NAME_RE = /^[a-z0-9-]{1,40}$/;
const MARKUP_RE = /<[A-Za-z]/;

export const emptyGuide = (): GuideDoc => ({ disclaimer: null, topics: [], terms: [], facts: [] });

/** A short name from words: lower case letters and digits joined by hyphens, at most 40. */
export function shortName(words: string, taken: string[]): string {
  const base = words.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'item';
  let n = base; let i = 2;
  while (taken.includes(n)) { const suffix = `-${i++}`; n = base.slice(0, 40 - suffix.length) + suffix; }
  return n;
}

export const parseMatch = (text: string): string[] => {
  const out: string[] = [];
  for (const w of text.split(',')) { const t = w.trim().toLowerCase(); if (t && !out.includes(t)) out.push(t); }
  return out;
};

export const newTopic = (taken: string[]): GuideTopic => ({
  id: shortName('new page', taken), title: '', summary: '', minutes: 2, sections: [{ heading: '', body: '', link: null }],
});
export const newPart = (): GuidePart => ({ heading: '', body: '', link: null });
export const newTerm = (): GuideTerm => ({ id: '', title: '', line: '', match: [], topic: null });
export const newFact = (): GuideFact => ({ text: '', topic: null });

const tooLong = (v: string, max: number) => v.length > max;
const num = (n: number) => n.toLocaleString('en-IN');

/** The first broken rule in plain words, or null when the guide can be saved. */
export function guideProblem(g: GuideDoc): string | null {
  const markup = (v: string, where: string) => (MARKUP_RE.test(v) ? `${where}: write plain words, without a < followed by a letter` : null);
  if ((g.disclaimer ?? '').length > LIMITS.disclaimer) return `The note under every guide page is longer than ${num(LIMITS.disclaimer)} characters`;
  const m0 = markup(g.disclaimer ?? '', 'The note under every guide page'); if (m0) return m0;
  if (g.topics.length > LIMITS.topics) return `There are more than ${LIMITS.topics} guide pages`;
  const ids = new Set<string>();
  for (let i = 0; i < g.topics.length; i++) {
    const t = g.topics[i]; const at = `Guide page ${i + 1}`;
    if (!NAME_RE.test(t.id)) return `${at}: the short name needs lower case letters, digits and hyphens, 1 to ${LIMITS.name} characters`;
    if (ids.has(t.id)) return `${at}: the short name "${t.id}" is used by another guide page`;
    ids.add(t.id);
    if (!t.title.trim()) return `${at}: the title is empty`;
    if (tooLong(t.title, LIMITS.topicTitle)) return `${at}: the title is longer than ${LIMITS.topicTitle} characters`;
    if (tooLong(t.summary, LIMITS.summary)) return `${at}: the line under the title is longer than ${LIMITS.summary} characters`;
    if (!Number.isInteger(t.minutes) || t.minutes < LIMITS.minutesMin || t.minutes > LIMITS.minutesMax) return `${at}: minutes to read must be a whole number from 1 to 30`;
    const m1 = markup(t.title, `${at}, title`) || markup(t.summary, `${at}, line under the title`); if (m1) return m1;
    if (t.sections.length < 1) return `${at}: add at least one part`;
    if (t.sections.length > LIMITS.parts) return `${at}: there are more than ${LIMITS.parts} parts`;
    for (let j = 0; j < t.sections.length; j++) {
      const p = t.sections[j]; const pt = `${at}, part ${j + 1}`;
      if (!p.heading.trim()) return `${pt}: the heading is empty`;
      if (tooLong(p.heading, LIMITS.heading)) return `${pt}: the heading is longer than ${LIMITS.heading} characters`;
      if (!p.body.trim()) return `${pt}: the text is empty`;
      if (tooLong(p.body, LIMITS.body)) return `${pt}: the text is longer than ${num(LIMITS.body)} characters`;
      const m2 = markup(p.heading, `${pt}, heading`) || markup(p.body, `${pt}, text`); if (m2) return m2;
      const l = p.link;
      if (l) {
        if (!l.label.trim()) return `${pt}: the button words are empty`;
        if (tooLong(l.label, LIMITS.label)) return `${pt}: the button words are longer than ${LIMITS.label} characters`;
        const m3 = markup(l.label, `${pt}, button words`); if (m3) return m3;
        const target = l.form !== undefined ? 'form' : l.page !== undefined ? 'page' : 'path';
        const v = String((l as any)[target] ?? '');
        if (!v.trim()) return `${pt}: say what the button opens`;
        if (target !== 'path' && v.length > LIMITS.slug) return `${pt}: the address the button opens is longer than ${LIMITS.slug} characters`;
        if (target === 'path') {
          if (!v.startsWith('/')) return `${pt}: the screen of the app must begin with /`;
          if (v.length > LIMITS.path) return `${pt}: the screen of the app is longer than ${LIMITS.path} characters`;
          if (v.includes('//') || v.includes(':')) return `${pt}: the screen of the app cannot hold // or a colon`;
        }
      }
    }
  }
  const topicOk = (id: string | null) => id === null || ids.has(id);
  if (g.terms.length > LIMITS.terms) return `There are more than ${LIMITS.terms} explained words`;
  const termIds = new Set<string>();
  for (let i = 0; i < g.terms.length; i++) {
    const t = g.terms[i]; const at = `Explained word ${i + 1}`;
    if (!NAME_RE.test(t.id)) return `${at}: the short name needs lower case letters, digits and hyphens, 1 to ${LIMITS.name} characters`;
    if (termIds.has(t.id)) return `${at}: the short name "${t.id}" is used by another word`;
    termIds.add(t.id);
    if (!t.title.trim()) return `${at}: the word is empty`;
    if (tooLong(t.title, LIMITS.termTitle)) return `${at}: the word is longer than ${LIMITS.termTitle} characters`;
    if (!t.line.trim()) return `${at}: what it means is empty`;
    if (tooLong(t.line, LIMITS.line)) return `${at}: what it means is longer than ${LIMITS.line} characters`;
    if (t.match.length > LIMITS.matchWords) return `${at}: more than ${LIMITS.matchWords} words to also show it for`;
    if (t.match.some((w) => w.length > LIMITS.matchWord)) return `${at}: a word to also show it for is longer than ${LIMITS.matchWord} characters`;
    const m = markup(t.title, `${at}, word`) || markup(t.line, `${at}, what it means`) || markup(t.match.join(' '), `${at}, also show it for`); if (m) return m;
    if (!topicOk(t.topic)) return `${at}: the guide page it opens is not in the list any more`;
  }
  if (g.facts.length > LIMITS.facts) return `There are more than ${LIMITS.facts} did you know lines`;
  for (let i = 0; i < g.facts.length; i++) {
    const f = g.facts[i]; const at = `Did you know line ${i + 1}`;
    if (!f.text.trim()) return `${at}: the line is empty`;
    if (tooLong(f.text, LIMITS.fact)) return `${at}: the line is longer than ${LIMITS.fact} characters`;
    const m = markup(f.text, at); if (m) return m;
    if (!topicOk(f.topic)) return `${at}: the guide page it opens is not in the list any more`;
  }
  return null;
}

/** What a guide holds, in words: "7 guide pages, 16 words, 14 lines". */
export const guideSummary = (g: GuideDoc) =>
  `${g.topics.length} guide ${g.topics.length === 1 ? 'page' : 'pages'}, ${g.terms.length} ${g.terms.length === 1 ? 'word' : 'words'}, ${g.facts.length} ${g.facts.length === 1 ? 'line' : 'lines'}`;

/** The document ready to send: blank notes become none, words trimmed, match words trimmed and lower case. */
export function cleanGuide(g: GuideDoc): GuideDoc {
  return {
    disclaimer: (g.disclaimer ?? '').trim() || null,
    topics: g.topics.map((t) => ({
      id: t.id, title: t.title.trim(), summary: t.summary.trim(), minutes: t.minutes,
      sections: t.sections.map((p) => ({
        heading: p.heading.trim(), body: p.body.trim(),
        link: p.link ? { label: p.link.label.trim(), ...(p.link.form !== undefined ? { form: p.link.form.trim() } : p.link.page !== undefined ? { page: p.link.page.trim() } : { path: (p.link.path ?? '').trim() }) } : null,
      })),
    })),
    terms: g.terms.map((t) => ({ id: t.id, title: t.title.trim(), line: t.line.trim(), match: t.match.map((w) => w.trim().toLowerCase()).filter(Boolean), topic: t.topic || null })),
    facts: g.facts.map((f) => ({ text: f.text.trim(), topic: f.topic || null })),
  };
}

/** Reads a guide file: only the four parts the server takes are kept (a file's own version and note are left out). */
export function guideFromFile(text: string): GuideDoc {
  let raw: any;
  try { raw = JSON.parse(text); } catch { throw new Error('This file is not a guide file: it could not be read.'); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('This file is not a guide file.');
  const arr = (v: any): any[] => (Array.isArray(v) ? v : []);
  const str = (v: any) => (typeof v === 'string' ? v : '');
  return {
    disclaimer: typeof raw.disclaimer === 'string' ? raw.disclaimer : null,
    topics: arr(raw.topics).map((t) => ({
      id: str(t?.id), title: str(t?.title), summary: str(t?.summary), minutes: Number(t?.minutes) || 0,
      sections: arr(t?.sections).map((p) => ({
        heading: str(p?.heading), body: str(p?.body),
        link: p?.link && typeof p.link === 'object'
          ? { label: str(p.link.label), ...(typeof p.link.form === 'string' ? { form: p.link.form } : typeof p.link.page === 'string' ? { page: p.link.page } : { path: str(p.link.path) }) }
          : null,
      })),
    })),
    terms: arr(raw.terms).map((t) => ({ id: str(t?.id), title: str(t?.title), line: str(t?.line), match: arr(t?.match).map(str), topic: typeof t?.topic === 'string' ? t.topic : null })),
    facts: arr(raw.facts).map((f) => ({ text: str(f?.text), topic: typeof f?.topic === 'string' ? f.topic : null })),
  };
}
