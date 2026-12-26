// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { iconUrlAllowed } from '@/core/browser/siteIcon';
import { parseWebUrl } from '@/core/browser/siteUrl';
import { speaksAsWallet } from '@/core/provider/siteNotify';

import { CHART_FEEDS, type ChartFeedId, type ChartRange } from './priceHistory';
import { BREAKS_OUT, hasHiddenCharacters, hasLoneSurrogate, hasSomethingToSee, talksOfSecrets } from './recipe';
import { looksLikeApiKey, looksLikeSecret } from './secretLike';

/**
 * An information page (AI拡張, docs/AI_EXTENSIONS.md 情報の画面, 2026-12-16):
 * a screen the owner's AI puts together from what it found on the web, in
 * one of three fixed templates. Like a recipe it is plain data, checked by
 * fixed code here and drawn by the app's own components: no layout of its
 * own, no code, no HTML, no links.
 *
 * A page has nothing to do with sending: it cannot hold a contract, an
 * address or a transaction, and the screen that shows it has no button
 * that sends anything. That is kept apart on purpose: a chart next to a
 * button that sends would be a trading screen, which the app does not make
 * (SPEC やらないこと; the owner's line against exchange links).
 *
 * - 'chart': a price chart the app draws from Chainlink's price feeds, read
 *   on chain through the wallet's own RPC (priceHistory.ts). The page names
 *   only one of the app's feeds and a range; the AI never gives a source.
 * - 'image': one picture from the web, fetched once by the app when the
 *   owner taps for it, re-drawn by the app (webImage.ts) and kept on the
 *   phone; never fetched again when the page is shown.
 * - 'notes': short headed paragraphs.
 *
 * Texts are the AI's, written from web pages that may try to steer it:
 * they are shown in a frame that says so, and may not hold addresses, long
 * codes, links, talk of the wallet's secrets or words that speak as the
 * wallet (as a site's notices may not, D64).
 */
export const PAGE_VERSION = 1;

export const PAGE_LIMITS = {
  title: 40,
  summary: 160,
  heading: 40,
  body: 600,
  /** Line breaks in one body: paragraphs, not a layout. */
  bodyLines: 6,
  alt: 100,
  url: 500,
  sources: 8,
  /** Texts by template. */
  chartTexts: 2,
  imageTexts: 2,
  notesTexts: 8,
} as const;

export const PAGE_TEMPLATES = ['chart', 'image', 'notes'] as const;
export type PageTemplate = (typeof PAGE_TEMPLATES)[number];
export const CHART_RANGES: readonly ChartRange[] = ['1d', '7d', '30d', '90d'];
export const CHART_STYLES = ['candle', 'line'] as const;
export type ChartStyle = (typeof CHART_STYLES)[number];

export type PageText = { heading: string; body: string };
export type PageChart = { feed: ChartFeedId; range: ChartRange; style: ChartStyle };
/**
 * `url`: the picture's address. `page`: the page it was found on (shown as
 * where it came from). `kept`: set by the app once it fetched and re-drew
 * the picture (the hash of the JPEG it keeps); never by the AI.
 */
export type PageImage = { url: string; page: string; alt: string; kept?: { sha256: string; width: number; height: number } };

export type InfoPage = {
  version: typeof PAGE_VERSION;
  template: PageTemplate;
  title: string;
  /** One line for the list. */
  summary: string;
  chart?: PageChart;
  image?: PageImage;
  texts: PageText[];
  /** The web pages the texts were written from (https); shown by their host only. */
  sources: string[];
  /** Unix seconds: when the AI handed it in. Set by the app. */
  writtenAt: number;
};

export type PageIssue = { path: string; message: string };
export type PageCheck = { ok: true; page: InfoPage } | { ok: false; issues: PageIssue[] };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

class Issues {
  list: PageIssue[] = [];
  add(path: string, message: string) {
    if (this.list.length < 40) this.list.push({ path, message });
  }
}

function onlyKeys(v: Record<string, unknown>, keys: readonly string[], path: string, issues: Issues) {
  for (const k of Object.keys(v)) if (!keys.includes(k)) issues.add(path ? `${path}.${k}` : k, `Unknown field "${k}". Allowed: ${keys.join(', ')}.`);
}

/** An address (0x and 40 hex), or any run of 32 or more hex characters after 0x (a hash, a key, calldata). */
const HEX_RUN = /0x[0-9a-f]{32,}/i;
/** A run of 26 or more letters and digits with no space: another chain's address, a key, a code to copy. */
const CODE_RUN = /[A-Za-z0-9]{26,}/;
/** A link: a scheme, or a name starting with www. (Texts carry no links: where they came from is shown apart.) */
const LINK = /[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\b(?:mailto|tel|sms|ethereum|bitcoin|wc):/i;
/**
 * A site's name with no scheme ("claim-now.xyz", "ｅｖｉｌ．ｃｏｍ" once folded): a phone turns it into a link, and
 * it is a way to send the owner somewhere. Names like "Node.js" are caught too; the AI writes them otherwise.
 */
const BARE_DOMAIN = /(^|[^\p{L}\p{N}_@.-])[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?)*\.\p{L}{2,24}(?![\p{L}\p{N}-])/u;

/** An address written shortened, as wallets show one ("0x3C44…93BC"): a vanity address can be made to match it. */
const SHORT_ADDRESS = /0x[0-9a-f]{2,}\s*(?:…|\.{2,3}|・{2,3}|‥|[〜~～–—―‐-]{1,3})\s*[0-9a-f]{2,}|0x[0-9a-f]{4,}/i;
/** A site's name written so as not to look like one: "claim[.]com", "claim (dot) com", "claim . com". */
const HIDDEN_DOT = /[A-Za-z0-9-]\s*(?:\[\s*(?:\.|dot)\s*\]|\(\s*(?:\.|dot)\s*\)|\{\s*(?:\.|dot)\s*\}|\s\.\s|\s*(?:ドット|どっと)\s*)\s*[A-Za-z]{2,24}\b|[A-Za-z0-9-]\s+dot\s+(?:com|net|org|io|xyz|app|dev|co|jp|info|me|finance|club|site|online|top|vip|link|ai|gg|so|to|fi|cc|tv|us|uk|eu|de|cn|ru|biz|pro|live|world|network|exchange|money|cash|eth)\b/i;
/** An e-mail address. */
const EMAIL = /[\w.+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/u;
/** A North American phone number ("1-800-555-0199", "(800) 555-0199"). */
const US_PHONE = /(?<![\d-])(?:\+?1[\s.-])?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?![\d-])/;
/** A dotted IPv4 address. */
const IPV4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/;
/** A phone number: ten or more digits in a row of digits and separators, starting with 0 or +. */
const PHONE = /[+]?\d[\d\-‐ ()]{8,}\d/g;
/** A handle to write to: "@eth_airdrop_help". */
const HANDLE = /(^|[^\w@.])@(?=[A-Za-z0-9_]*[A-Za-z])[A-Za-z0-9_]{3,}/;

/** Letters and digits split into groups by spaces or dashes ("0x 3C44 CdDd …", "bc1q ar0s …"): an address all the same. */
function groupedCode(s: string): boolean {
  // An address in fours (as the app itself shows one, audit M16), in eights, with dashes: put back together first.
  if (HEX_RUN.test(s.replace(/(?<=[0-9a-fA-Fx])[\s\-_.,:・/|]+(?=[0-9a-fA-F])/g, ''))) return true;
  // 40 hex digits in groups with no 0x: an address all the same.
  if (/(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/i.test(s.replace(/(?<=[0-9a-fA-F])[\s\-_.,:・/|]+(?=[0-9a-fA-F])/g, '')) && /\d/.test(s)) return true;
  // Groups of letters and digits in a row, most of them with a digit ("bc1q w508 d6qe jxtd g4y5 …"): words are not.
  const parts = s.split(/[\s\-_.・,:]+/);
  let run: string[] = [];
  // Most groups mix letters and digits ("w508", "d6qe"): a list of names and years ("Dencun 2024, Pectra 2025") does not.
  const isCode = (r: string[]) => r.length >= 4 && r.join('').length >= 26 && r.filter((p) => /\d/.test(p) && /[A-Za-z]/.test(p)).length * 2 >= r.length;
  for (const p of parts) {
    if (/^[A-Za-z0-9]{3,8}$/.test(p)) {
      run.push(p);
      // Any stretch of the run may be the code: try each one that ends here.
      for (let i = 0; i + 4 <= run.length; i++) if (isCode(run.slice(i))) return true;
    } else run = [];
  }
  return false;
}

/** A name of a site, a phone number or a handle, however written: a way to send the owner somewhere. */
function pointsElsewhere(s: string): boolean {
  // The ideographic and half-width full stops are dots to a browser (IDNA): "claim-airdrop。com".
  // (Only before a lower-case name: "ETH。Solana" is two sentences.)
  const dotted = s.normalize('NFKC').replace(/([A-Za-z0-9-])[。｡︒]([a-z]{2,24})(?![\p{L}])/gu, '$1.$2');
  if (LINK.test(dotted) || BARE_DOMAIN.test(dotted) || HIDDEN_DOT.test(dotted) || HANDLE.test(dotted) || EMAIL.test(dotted) || US_PHONE.test(dotted) || IPV4.test(dotted)) return true;
  for (const m of dotted.matchAll(PHONE)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 10 && /^[+0]/.test(m[0])) return true;
  }
  return false;
}

/** Where a page conversation's reply had something taken out. */
export const MASKED = '［…］';
/** A reply that spoke of secret words or as the wallet: not shown at all. */
export const REPLY_WITHHELD = '（この答えには、ひみつの言葉や、アプリになりすました言い方がまじっていたので、表示しません。ウェブで読んだページの文がまぎれこんだのかもしれません。）';

/**
 * The AI's free reply in a page conversation, as shown (audit A4-PI-10): it is written after reading web pages,
 * which may steer it, and it is not a page with its own checks. Addresses, codes, links, site names, phone numbers
 * and handles are taken out; a reply that speaks of secret words or as the wallet is not shown.
 */
export function maskPageReply(text: string): string {
  const s = text.normalize('NFKC');
  if (talksOfSecrets(s) || looksLikeSecret(s) || looksLikeApiKey(s) || speaksAsWallet(s)) return REPLY_WITHHELD;
  const masked = s
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+|\bwww\.\S+|\b(?:mailto|tel|sms|ethereum|bitcoin|wc):\S+/gi, MASKED)
    .replace(new RegExp(EMAIL.source, 'gu'), MASKED)
    .replace(/0x[0-9a-fA-F]{2,}(?:\s*(?:[\s\-_.・,/|〜~–—]|…|\.{2,3})\s*[0-9a-fA-F]{2,})*/g, MASKED)
    .replace(new RegExp(US_PHONE.source, 'g'), MASKED)
    .replace(new RegExp(IPV4.source, 'g'), MASKED)
    .replace(new RegExp(CODE_RUN.source, 'g'), MASKED)
    .replace(/([A-Za-z0-9-])[。｡︒]([A-Za-z]{2,24})/g, '$1.$2')
    .replace(new RegExp(BARE_DOMAIN.source, 'gu'), `$1${MASKED}`)
    .replace(new RegExp(HIDDEN_DOT.source, 'gi'), MASKED)
    .replace(new RegExp(HANDLE.source, 'g'), `$1${MASKED}`)
    .replace(PHONE, (m) => (m.replace(/\D/g, '').length >= 10 && /^[+0]/.test(m) ? MASKED : m));
  // An address or a code still there in some grouping (no 0x, in fours, in bech32 groups): the reply is not shown
  // (review of the fixes, A5-4). The page rules refuse the same.
  return groupedCode(masked) || HEX_RUN.test(masked) ? REPLY_WITHHELD : masked;
}

/** One field of text: the rules every text of a page keeps. */
function text(v: unknown, max: number, path: string, issues: Issues, opts: { lines?: number } = {}): string {
  if (typeof v !== 'string') {
    issues.add(path, 'Must be text.');
    return '';
  }
  // Far too long: not looked at further. The checks below are not all linear, and a string of 200,000 characters
  // held the phone for half a minute (audit A4-WD-11). More than 2 x max UTF-16 units is more than max characters.
  if (v.length > 2 * max + 64) {
    issues.add(path, `Too long (at most ${max} characters).`);
    return '';
  }
  const s = v.trim().replace(/\r\n?/g, '\n');
  if (!s) issues.add(path, 'Must not be empty.');
  if (Array.from(s).length > max) issues.add(path, `Too long (at most ${max} characters).`);
  const lines = s.split('\n').length - 1;
  if (lines > (opts.lines ?? 0)) issues.add(path, opts.lines ? `At most ${opts.lines} line breaks.` : 'Must be one line.');
  if (/\n\s*\n\s*\n/.test(s)) issues.add(path, 'No empty lines in a row.');
  if (hasHiddenCharacters(s)) issues.add(path, 'Contains control or invisible characters.');
  if (hasLoneSurrogate(s)) issues.add(path, 'Contains half of a character (a lone surrogate).');
  if (/[^\S\n]{3,}/.test(s)) issues.add(path, 'Contains a long run of spaces.');
  if (s && !hasSomethingToSee(s)) issues.add(path, 'Must contain something that can be seen.');
  if (HEX_RUN.test(s) || CODE_RUN.test(s) || SHORT_ADDRESS.test(s.normalize('NFKC')) || groupedCode(s.normalize('NFKC'))) {
    issues.add(path, 'Must not contain addresses (also shortened or split into groups), hashes or other long codes: a page carries no address, and none is ever copied from it.');
  }
  if (LINK.test(s) || pointsElsewhere(s)) {
    issues.add(path, 'Must not contain links, site names like example.com (however written), phone numbers or @handles: list the pages in "sources" instead.');
  }
  if (talksOfSecrets(s) || looksLikeSecret(s) || looksLikeApiKey(s)) {
    issues.add(path, 'Must not speak of secret words, a recovery phrase, a seed, a private key, a password or a PIN, nor hold anything like one.');
  }
  if (speaksAsWallet(s)) issues.add(path, 'Must not speak as the wallet app or name it: the page is your writing, shown as such.');
  return s;
}

/**
 * The same rules for any text an AI writes that the app shows (the check of a site's request, sigCheck.ts): the
 * problems found, or none.
 */
export function aiTextProblems(v: unknown, max: number, opts: { lines?: number; plainName?: boolean } = {}): string[] {
  const issues = new Issues();
  if (opts.plainName) name(v, max, '', issues);
  else text(v, max, '', issues, opts);
  return issues.list.map((i) => i.message);
}

/** A name shown inside the app's own lines: one line, no quotation marks and no sentence endings (as recipe names). */
function name(v: unknown, max: number, path: string, issues: Issues): string {
  const s = text(v, max, path, issues);
  if (BREAKS_OUT.test(s)) issues.add(path, 'Must be a plain name: no quotation marks and no sentence endings (。！？!?).');
  return s;
}

/** An https address on a public name (as the app asks for pictures: never this phone or the local network). */
export function webUrlAllowed(u: unknown): u is string {
  if (typeof u !== 'string' || u.length > PAGE_LIMITS.url || u !== u.trim()) return false;
  if (/[\s<>"'`]/.test(u) || /[^\x21-\x7e]/.test(u)) return false;
  return iconUrlAllowed(u);
}

/**
 * Names that answer with any address asked for, this phone and the local network included (wildcard DNS services):
 * a picture there is a blind request into the owner's own network (audit A4-WD-7).
 */
const POINTS_HOME = ['nip.io', 'sslip.io', 'xip.io', 'localtest.me', 'lvh.me', 'vcap.me', 'plex.direct', 'traefik.me', 'local.gd', 'localhost.direct', 'lacolhost.com', 'fuf.me', 'readme.localhost'];
/** The longest path a picture's address may have. */
const PICTURE_PATH = 200;

/**
 * A picture's address: as webUrlAllowed, and also on the usual port, with no query and no fragment (an address the
 * AI writes could carry the owner's words out in them), a path of at most PICTURE_PATH characters, and not on a name
 * that points back at the phone or its network.
 */
export function pictureUrlAllowed(u: unknown): u is string {
  if (!webUrlAllowed(u)) return false;
  const p = parseWebUrl(u);
  if (!p.ok) return false;
  const path = u.replace(/^https:\/\/[^/?#]*/i, '');
  if (p.url.port !== null || u.includes('?') || u.includes('#') || path.length > PICTURE_PATH) return false;
  const host = p.url.host.toLowerCase();
  return !POINTS_HOME.some((d) => host === d || host.endsWith(`.${d}`));
}

/** The address a picture is fetched from as the owner is shown it before the tap: its name and its path. */
export function pictureShown(u: string): string {
  const p = parseWebUrl(u);
  return p.ok ? `${p.url.host}${u.replace(/^https:\/\/[^/?#]*/i, '')}` : '';
}

/** The host a source or a picture is shown by: the address's own name, nothing of its path. */
export function hostOfUrl(u: string): string {
  const p = parseWebUrl(u);
  return p.ok ? p.url.host : '';
}

function url(v: unknown, path: string, issues: Issues): string {
  if (!webUrlAllowed(v)) {
    issues.add(path, `Must be an https address on a public name (at most ${PAGE_LIMITS.url} characters, no spaces, no IP addresses, no local names).`);
    return '';
  }
  return v;
}

const SHA256 = /^[0-9a-f]{64}$/;

/**
 * Checks a page. `fromAi`: the AI's draft, which may not say when it was
 * written or carry a kept picture (the app sets both); otherwise a page as
 * the app keeps it.
 */
export function validatePage(raw: unknown, opts: { fromAi?: boolean } = {}): PageCheck {
  const issues = new Issues();
  if (!isObject(raw)) return { ok: false, issues: [{ path: '', message: 'A page must be an object.' }] };
  const keys = ['template', 'title', 'summary', 'chart', 'image', 'texts', 'sources'];
  onlyKeys(raw, opts.fromAi ? keys : ['version', 'writtenAt', ...keys], '', issues);
  if (!opts.fromAi && raw.version !== PAGE_VERSION) issues.add('version', `Must be ${PAGE_VERSION}.`);
  const template = raw.template;
  if (!PAGE_TEMPLATES.includes(template as PageTemplate)) issues.add('template', `Must be one of ${PAGE_TEMPLATES.join(', ')}.`);
  const title = name(raw.title, PAGE_LIMITS.title, 'title', issues);
  const summary = text(raw.summary, PAGE_LIMITS.summary, 'summary', issues);

  let chart: PageChart | undefined;
  if (raw.chart !== undefined) {
    if (template !== 'chart') issues.add('chart', 'Only the "chart" template has a chart.');
    if (!isObject(raw.chart)) issues.add('chart', 'Must be an object.');
    else {
      onlyKeys(raw.chart, ['feed', 'range', 'style'], 'chart', issues);
      const feed = raw.chart.feed;
      if (typeof feed !== 'string' || !Object.prototype.hasOwnProperty.call(CHART_FEEDS, feed)) issues.add('chart.feed', `Must be one of the app's price feeds: ${Object.keys(CHART_FEEDS).join(', ')}.`);
      if (!CHART_RANGES.includes(raw.chart.range as ChartRange)) issues.add('chart.range', `Must be one of ${CHART_RANGES.join(', ')}.`);
      if (!CHART_STYLES.includes(raw.chart.style as ChartStyle)) issues.add('chart.style', `Must be one of ${CHART_STYLES.join(', ')}.`);
      chart = { feed: feed as ChartFeedId, range: raw.chart.range as ChartRange, style: raw.chart.style as ChartStyle };
    }
  } else if (template === 'chart') issues.add('chart', 'The "chart" template needs a chart.');

  let image: PageImage | undefined;
  if (raw.image !== undefined) {
    if (template !== 'image') issues.add('image', 'Only the "image" template has an image.');
    if (!isObject(raw.image)) issues.add('image', 'Must be an object.');
    else {
      onlyKeys(raw.image, opts.fromAi ? ['url', 'page', 'alt'] : ['url', 'page', 'alt', 'kept'], 'image', issues);
      const u = url(raw.image.url, 'image.url', issues);
      if (u && !pictureUrlAllowed(u)) {
        issues.add('image.url', `A picture's address may have no port, no query (?…) and no fragment (#…), a path of at most ${PICTURE_PATH} characters, and must be on a public site.`);
      }
      if (/\.svgz?([?#]|$)/i.test(u)) issues.add('image.url', 'SVG pictures are not taken: give a PNG or JPEG.');
      const page = url(raw.image.page, 'image.page', issues);
      const alt = name(raw.image.alt, PAGE_LIMITS.alt, 'image.alt', issues);
      let kept: PageImage['kept'];
      if (raw.image.kept !== undefined) {
        const k = raw.image.kept;
        if (!isObject(k) || typeof k.sha256 !== 'string' || !SHA256.test(k.sha256) || !Number.isInteger(k.width) || !Number.isInteger(k.height) || (k.width as number) < 1 || (k.height as number) < 1 || (k.width as number) > 4096 || (k.height as number) > 4096) {
          issues.add('image.kept', 'Not a kept picture.');
        } else {
          onlyKeys(k, ['sha256', 'width', 'height'], 'image.kept', issues);
          kept = { sha256: k.sha256 as string, width: k.width as number, height: k.height as number };
        }
      }
      image = { url: u, page, alt, ...(kept ? { kept } : null) };
    }
  } else if (template === 'image') issues.add('image', 'The "image" template needs an image.');

  const texts: PageText[] = [];
  const most = template === 'notes' ? PAGE_LIMITS.notesTexts : template === 'image' ? PAGE_LIMITS.imageTexts : PAGE_LIMITS.chartTexts;
  if (!Array.isArray(raw.texts)) issues.add('texts', 'Must be a list.');
  else {
    if (raw.texts.length > most) issues.add('texts', `At most ${most} texts for this template.`);
    if (template === 'notes' && raw.texts.length === 0) issues.add('texts', 'The "notes" template needs at least one text.');
    raw.texts.slice(0, PAGE_LIMITS.notesTexts).forEach((t, i) => {
      const path = `texts[${i}]`;
      if (!isObject(t)) return issues.add(path, 'Must be {"heading","body"}.');
      onlyKeys(t, ['heading', 'body'], path, issues);
      texts.push({ heading: name(t.heading, PAGE_LIMITS.heading, `${path}.heading`, issues), body: text(t.body, PAGE_LIMITS.body, `${path}.body`, issues, { lines: PAGE_LIMITS.bodyLines }) });
    });
  }

  const sources: string[] = [];
  if (!Array.isArray(raw.sources)) issues.add('sources', 'Must be a list of the https pages the texts come from.');
  else {
    if (raw.sources.length > PAGE_LIMITS.sources) issues.add('sources', `At most ${PAGE_LIMITS.sources}.`);
    // Texts written from the web say where from; a chart alone, drawn by the app, needs none.
    if (raw.sources.length === 0 && (texts.length > 0 || template === 'image')) issues.add('sources', 'Name the pages the texts (and the picture) come from.');
    raw.sources.slice(0, PAGE_LIMITS.sources).forEach((s, i) => {
      const u = url(s, `sources[${i}]`, issues);
      if (u && !sources.includes(u)) sources.push(u);
    });
  }

  let writtenAt = 0;
  if (!opts.fromAi) {
    if (typeof raw.writtenAt !== 'number' || !Number.isSafeInteger(raw.writtenAt) || raw.writtenAt < 0) issues.add('writtenAt', 'Must be a time.');
    else writtenAt = raw.writtenAt;
  }

  if (issues.list.length) return { ok: false, issues: issues.list };
  return {
    ok: true,
    page: {
      version: PAGE_VERSION,
      template: template as PageTemplate,
      title,
      summary,
      ...(chart ? { chart } : null),
      ...(image ? { image } : null),
      texts,
      sources,
      writtenAt,
    },
  };
}

/** The AI's draft made into a page, written now: checked as a draft, then as the page the app keeps. */
export function pageFromDraft(raw: unknown, now: number): PageCheck {
  const draft = validatePage(raw, { fromAi: true });
  if (!draft.ok) return draft;
  return validatePage({ ...draft.page, writtenAt: now });
}

/** The page with the picture the app kept for it. */
export function withKeptImage(page: InfoPage, kept: NonNullable<PageImage['kept']>): InfoPage {
  if (!page.image) return page;
  return { ...page, image: { ...page.image, kept } };
}
