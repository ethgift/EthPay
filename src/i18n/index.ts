/**
 * The app's languages (docs/I18N.md). The Japanese text in the code is the key: `t('送る')` gives 「送る」 in
 * Japanese and the catalog's text in any other language. A text missing from a catalog falls back to English, then
 * to the Japanese (src/test/i18nCatalogs.test.ts keeps every catalog complete).
 *
 * The owner's decisions (2026-12-13): the phone's language by default, a choice in Settings, and first the main
 * languages of the countries the app ships to (日本語, English, Deutsch, Français, Italiano, 繁體中文, 简体中文);
 * a phone in any other language gets English.
 */
import { createElement, Fragment, isValidElement, useSyncExternalStore, type ReactNode } from 'react';

import de from './catalogs/de.json';
import en from './catalogs/en.json';
import fr from './catalogs/fr.json';
import it from './catalogs/it.json';
import zhHans from './catalogs/zh-Hans.json';
import zhHant from './catalogs/zh-Hant.json';

export const LANGUAGES = ['ja', 'en', 'de', 'fr', 'it', 'zh-Hant', 'zh-Hans'] as const;
export type Language = (typeof LANGUAGES)[number];
/** The Settings choice: the phone's language, or one of the app's. */
export type LanguageChoice = 'system' | Language;

/** Each language's own name, as the picker shows it. */
export const LANGUAGE_NAMES: Record<Language, string> = {
  ja: '日本語', // i18n: skip
  en: 'English',
  de: 'Deutsch',
  fr: 'Français',
  it: 'Italiano',
  'zh-Hant': '繁體中文', // i18n: skip
  'zh-Hans': '简体中文', // i18n: skip
};

export function isLanguage(x: unknown): x is Language {
  return typeof x === 'string' && (LANGUAGES as readonly string[]).includes(x);
}

export function isLanguageChoice(x: unknown): x is LanguageChoice {
  return x === 'system' || isLanguage(x);
}

/** A plural text: the forms Intl.PluralRules gives for the language, chosen by the `n` value. */
export type PluralText = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
export type CatalogText = string | PluralText;
export type Catalog = Record<string, CatalogText>;

const CATALOGS: Record<Exclude<Language, 'ja'>, Catalog> = {
  en: en as Catalog,
  de: de as Catalog,
  fr: fr as Catalog,
  it: it as Catalog,
  'zh-Hant': zhHant as Catalog,
  'zh-Hans': zhHans as Catalog,
};

/** For the catalog tests. */
export function catalogOf(language: Exclude<Language, 'ja'>): Catalog {
  return CATALOGS[language];
}

/** One of the phone's preferred languages, as expo-localization's getLocales() gives them. */
export type PhoneLocale = { languageCode: string | null; languageScriptCode?: string | null; regionCode?: string | null };

/**
 * The app's language for the phone's list of preferred languages: the first one the app has, else English.
 * Chinese is told apart by its script, or else by the region (Hong Kong, Macao and Taiwan write traditional).
 */
export function languageForPhone(locales: readonly PhoneLocale[]): Language {
  for (const l of locales) {
    const code = l.languageCode?.toLowerCase();
    if (!code) continue;
    if (code === 'zh') {
      const script = l.languageScriptCode?.toLowerCase();
      if (script === 'hant') return 'zh-Hant';
      if (script === 'hans') return 'zh-Hans';
      return l.regionCode && ['HK', 'MO', 'TW'].includes(l.regionCode.toUpperCase()) ? 'zh-Hant' : 'zh-Hans';
    }
    if (isLanguage(code)) return code;
  }
  return 'en';
}

let current: Language = 'ja';
const listeners = new Set<() => void>();

/** The language the app is shown in now. */
export function language(): Language {
  return current;
}

/** Sets the language the app is shown in (the root layout does, from the setting and the phone). */
export function setLanguage(next: Language): void {
  if (next === current) return;
  current = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The language the app is shown in, re-rendering when it changes. */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribe, language, language);
}

type Vars = Record<string, string | number | bigint>;

/** A catalog's own text for `key`: not "constructor", "toString" or another name every object has (audit A3-L12). */
const own = (c: Catalog, key: string): CatalogText | undefined => (Object.hasOwn(c, key) ? c[key] : undefined);

function lookup(key: string, lang: Language): CatalogText {
  if (lang === 'ja') return key;
  return own(CATALOGS[lang], key) ?? own(CATALOGS.en, key) ?? key;
}

function pick(text: CatalogText, lang: Language, vars: Record<string, unknown> | undefined): string {
  if (typeof text === 'string') return text;
  const n = vars?.n;
  const count = typeof n === 'number' ? n : typeof n === 'bigint' ? Number(n) : Number.NaN;
  if (Number.isNaN(count)) return text.other;
  return text[pluralForm(lang, count)] ?? text.other;
}

/**
 * The plural form of `count` in `lang`: Intl.PluralRules when the engine has it, else the CLDR cardinal rule written
 * out (A3-I2: Android's Hermes has no Intl.PluralRules; checked on a device 2026-12-14). Never throws.
 */
export function pluralForm(lang: Language, count: number): Intl.LDMLPluralRule {
  try {
    if (typeof Intl.PluralRules === 'function') {
      return new Intl.PluralRules(lang === 'zh-Hant' || lang === 'zh-Hans' ? 'zh' : lang).select(count);
    }
  } catch {
    // fall through to the table
  }
  return pluralByTable(lang, count);
}

/** CLDR cardinal rules for the app's languages, for an engine without Intl.PluralRules. */
export function pluralByTable(lang: Language, count: number): Intl.LDMLPluralRule {
  const n = Math.abs(count);
  switch (lang) {
    case 'en':
    case 'de':
    case 'it':
      // one: i = 1 and v = 0
      return n === 1 ? 'one' : 'other';
    case 'fr':
      // one: i = 0,1 (the many form for millions is left to 'other')
      return Math.trunc(n) === 0 || Math.trunc(n) === 1 ? 'one' : 'other';
    default:
      // ja, zh: only other
      return 'other';
  }
}

const SLOT = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;

/**
 * The text for `key` (the Japanese) in the app's language, with `{name}` slots filled from `vars`. A slot with no
 * value is left as it is. A plural text picks its form by `vars.n`.
 */
export function t(key: string, vars?: Vars): string {
  const lang = current;
  const text = pick(lookup(key, lang), lang, vars);
  if (!vars) return text;
  return text.replace(SLOT, (all, name: string) => (name in vars ? String(vars[name]) : all));
}

/**
 * Marks a text kept in a table or constant, to be shown later through `t(value)`: it gives the key back as it is,
 * and scripts/i18n.js collects it. A table made when the module loads must hold keys, not t() results, since the
 * language can change while the app runs.
 */
export function msg<K extends string>(key: K): K {
  return key;
}

/**
 * As `t`, for a text whose slots hold parts to draw (a bold amount, a link): the pieces in order, each part keyed,
 * to put inside a <Text>.
 */
export function tr(key: string, vars: Record<string, ReactNode | string | number | bigint>): ReactNode[] {
  const lang = current;
  const text = pick(lookup(key, lang), lang, vars);
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(SLOT)) {
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const name = m[1];
    if (name in vars) {
      const v = vars[name];
      out.push(isValidElement(v) ? createElement(Fragment, { key: `${name}-${i++}` }, v) : typeof v === 'bigint' ? String(v) : v);
    } else out.push(m[0]);
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** The BCP 47 tag for Intl (dates, lists) in the app's language. */
export function localeTag(lang: Language = current): string {
  return lang === 'ja' ? 'ja-JP' : lang;
}

/**
 * The mark between groups of three digits in amounts. Amounts keep "." for decimals in every language, so a
 * language that writes "," for decimals (Deutsch, Français, Italiano) groups with "’" as Switzerland does, and
 * "1,050" is never read as 1.05.
 */
export function groupMark(lang: Language = current): string {
  return lang === 'de' || lang === 'fr' || lang === 'it' ? '’' : ',';
}
