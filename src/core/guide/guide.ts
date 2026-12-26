// i18n: skip-file — development builds only (docs/I18N.md): the guide is read by the owner's AI, never shown.
/**
 * The usage guide the app carries for the owner's AI (docs/guide/README.md). Only its list of headings goes with
 * every request; a section is read when the AI asks for it (read_guide, search_guide). It comes with the app and
 * changes with an app update: nothing of it is fetched.
 */
import { catalogOf, type Language } from '@/i18n';

import data from './guide.json';
import type { GuideSection } from './parse';

export const GUIDE: readonly GuideSection[] = (data as { sections: GuideSection[] }).sections;

const byId = new Map(GUIDE.map((s) => [s.id, s]));

/** Sections one read_guide call may ask for. */
export const MAX_READ = 4;
/** Sections search_guide names at most. */
export const MAX_FOUND = 8;

/** The list the AI picks from: each part, and under it each section's id and heading. */
export function guideIndex(): string {
  const out: string[] = [];
  let part = '';
  for (const s of GUIDE) {
    if (s.part !== part) {
      part = s.part;
      out.push(`${part}`);
    }
    out.push(`- ${s.id}: ${s.heading}`);
  }
  return out.join('\n');
}

/**
 * The screens' words in the owner's language. The guide quotes the app's Japanese labels in 「」, which are the keys
 * of the app's own translations: each one that has a translation is given as the owner sees it.
 */
export function labelsFor(text: string, lang: Language): string[] {
  if (lang === 'ja') return [];
  const catalog = catalogOf(lang);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/「([^」\n]{1,200})」/g)) {
    // A label with a line break in it is written with "\\n" in the guide, as in the code.
    const key = m[1].replace(/\\n/g, '\n');
    if (seen.has(key) || !Object.prototype.hasOwnProperty.call(catalog, key)) continue;
    seen.add(key);
    const v = catalog[key];
    const shown = typeof v === 'string' ? v : v.other;
    out.push(`「${m[1]}」 = 「${shown.replace(/\n/g, '\\n')}」`);
  }
  // A label that has 「」 in it ("「{name}」を使うのをやめますか？"): the plain match above cuts it short.
  for (const key of nestedKeys(lang)) {
    const written = key.replace(/\n/g, '\\n');
    if (seen.has(key) || !text.includes(`「${written}」`)) continue;
    seen.add(key);
    const v = catalog[key];
    out.push(`「${written}」 = 「${(typeof v === 'string' ? v : v.other).replace(/\n/g, '\\n')}」`);
  }
  return out;
}

const nested = new Map<Language, string[]>();
const nestedKeys = (lang: Exclude<Language, 'ja'>): string[] => {
  let keys = nested.get(lang);
  if (!keys) nested.set(lang, (keys = Object.keys(catalogOf(lang)).filter((k) => k.includes('「'))));
  return keys;
};

/** The sections asked for, whole, with the labels they quote in the owner's language. */
export function readGuide(ids: readonly string[], lang: Language): { content: string; isError?: boolean } {
  const unknown = ids.filter((id) => !byId.has(id));
  const found = [...new Set(ids)].map((id) => byId.get(id)).filter((s): s is GuideSection => !!s);
  if (!found.length) return { content: `No such section: ${unknown.join(', ')}. Use the ids in the guide's list, or search_guide.`, isError: true };
  const parts = found.map((s) => `# ${s.part} / ${s.heading} {#${s.id}}\n\n${s.body}`);
  const labels = labelsFor(found.map((s) => s.body).join('\n'), lang);
  if (labels.length) parts.push(`# The screens' words as the user sees them (${lang})\nThe guide quotes the app's Japanese labels. In this user's language they read:\n${labels.join('\n')}`);
  if (unknown.length) parts.push(`(No such section: ${unknown.join(', ')}.)`);
  return { content: parts.join('\n\n---\n\n') };
}

/** Words of a query: split at spaces and punctuation, each looked for as is (Japanese has no spaces between words). */
const termsOf = (q: string): string[] =>
  [...new Set(q.toLowerCase().split(/[\s、。,.;:!?！？「」『』()（）/]+/u).filter((w) => w.length >= 1))].slice(0, 12);

const count = (hay: string, w: string): number => {
  let n = 0;
  for (let i = hay.indexOf(w); i >= 0 && n < 50; i = hay.indexOf(w, i + w.length)) n++;
  return n;
};

/** The sections where the query's words come up most, with their summaries. */
export function searchGuide(query: string, lang: Language): { content: string; isError?: boolean } {
  const terms = termsOf(query);
  if (!terms.length) return { content: 'Give some words to look for.', isError: true };
  // The owner's language may have given the AI a translated label: look for its Japanese key too.
  const keys = lang === 'ja' ? [] : japaneseKeysOf(terms, lang);
  const words = [...terms, ...keys];
  const scored = GUIDE.map((s) => {
    const head = s.heading.toLowerCase();
    const sum = s.summary.toLowerCase();
    const body = s.body.toLowerCase();
    let score = 0;
    let hits = 0;
    for (const w of words) {
      const n = count(head, w) * 6 + count(sum, w) * 3 + Math.min(count(body, w), 10);
      if (n) hits++;
      score += n;
    }
    return { s, score: score * hits };
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_FOUND);
  if (!scored.length) return { content: `Nothing found for: ${terms.join(' ')}. Try other words (the guide is in Japanese and quotes the app's Japanese labels), or pick from the list.` };
  return { content: scored.map(({ s }) => `- ${s.id}: ${s.part} / ${s.heading}\n  ${s.summary}`).join('\n') };
}

/** Japanese labels whose translation in the owner's language holds one of the words. */
function japaneseKeysOf(terms: readonly string[], lang: Exclude<Language, 'ja'>): string[] {
  const catalog = catalogOf(lang);
  const out: string[] = [];
  for (const [key, v] of Object.entries(catalog)) {
    const shown = (typeof v === 'string' ? v : v.other).toLowerCase();
    if (shown.length <= 40 && terms.some((w) => w.length >= 3 && shown === w)) out.push(key.toLowerCase());
    if (out.length >= 6) break;
  }
  return out;
}
