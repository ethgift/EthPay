import { withoutHidden } from '../tokens/lookalike';
import { declaredMessage, type Decoded } from './decode';
import { oneLine } from './siteWords';

/**
 * What a site's typed data has signed, written out for くわしく見る when the sheet's rows do not say it (audit A4-I29):
 * data the app does not know, or could not read; an order; a call someone else carries out that is not read; and what
 * is signed along with a Permit2 transfer. Before this, none of it was anywhere on the sheet.
 *
 * Only what is signed: the members the types declare (declaredMessage), and the five fields of the domain that the app
 * signs when they are there (web.tsx leaves the site's own EIP712Domain out). What the rows show is not said again.
 */
export type SignedContent = {
  text: string;
  /** Some of it is left out: it is too long, or too deep. */
  cut: boolean;
  /** Not the whole of it, but what is signed along with a Permit2 transfer (an order it also stands for). */
  with?: true;
};

/** The most characters written out (a request may be a megabyte), and of them the most for one value: words, and bytes (0x…), which nobody reads to the end. */
const MAX_TEXT = 20_000;
const MAX_WORDS = 10_000;
const MAX_BYTES = 1_000;
const MAX_NAME = 200;
/** How far structs and lists inside one another are written out. */
const MAX_DEPTH = 12;

const DOMAIN = ['name', 'version', 'chainId', 'verifyingContract', 'salt'] as const;
/** What the sheet's rows say of a Permit2 transfer; its nonce says nothing to a reader. */
const TRANSFER = new Set(['permitted', 'spender', 'nonce', 'deadline']);

/** One character as it is written out: a line break, a quote and what is not seen as their codes, so that words cannot look like another field, nor hide. */
function seen(ch: string): string {
  if (ch >= ' ' && ch <= '~' && ch !== '"' && ch !== '\\') return ch;
  const code = JSON.stringify(ch).slice(1, -1);
  return code === ch && withoutHidden(ch) === '' ? `\\u{${ch.codePointAt(0)!.toString(16)}}` : code;
}

type Written = { text: string; cut: boolean };

function words(v: string, max: number): Written {
  let text = '"';
  for (const ch of v) {
    const c = seen(ch);
    if (text.length + c.length > max) return { text: `${text}…`, cut: true };
    text += c;
  }
  return { text: `${text}"`, cut: false };
}

function valueText(v: unknown, room: number): Written {
  if (typeof v === 'string') {
    if (/^\d{1,78}$/.test(v)) return { text: v, cut: false };
    if (!/^0x[0-9a-fA-F]*$/.test(v)) return words(v, Math.min(room, MAX_WORDS));
    const max = Math.min(room, MAX_BYTES);
    return v.length > max ? { text: `${v.slice(0, max)}…`, cut: true } : { text: v, cut: false };
  }
  // A number as it is signed, not as 1e+21.
  return { text: typeof v === 'number' && Number.isInteger(v) ? BigInt(v).toString() : String(v), cut: false };
}

/** A member's name, which is the site's own word: as it is when it is a plain one, else as words are. */
const nameText = (name: string): string => (/^[A-Za-z_$][\w$]{0,63}$/.test(name) ? name : words(name, MAX_NAME).text);

function writer() {
  const lines: string[] = [];
  let room = MAX_TEXT;
  let cut = false;
  const line = (text: string) => {
    lines.push(text);
    room -= text.length + 1;
  };
  /** One field on its line, and what is in it below, two spaces further in. A list's entries are [1], [2], …: no plain name is written so. */
  const field = (name: string, v: unknown, depth: number): void => {
    if (room <= 0) {
      cut = true;
      return;
    }
    const head = `${'  '.repeat(depth)}${name}:`;
    if (v === null || typeof v !== 'object') {
      const value = valueText(v, room);
      cut ||= value.cut;
      return line(`${head} ${value.text}`);
    }
    const names = Array.isArray(v) ? null : Object.keys(v);
    const count = names ? names.length : (v as unknown[]).length;
    if (count === 0) return line(`${head} ${names ? '{}' : '[]'}`);
    if (depth >= MAX_DEPTH) {
      cut = true;
      return line(`${head} …`);
    }
    line(head);
    for (let i = 0; i < count && !(cut && room <= 0); i++) {
      if (names) field(nameText(names[i]), (v as Record<string, unknown>)[names[i]], depth + 1);
      else field(`[${i + 1}]`, (v as unknown[])[i], depth + 1);
    }
  };
  return {
    field,
    line,
    done: (): Written => {
      const text = lines.join('\n');
      return { text: room <= 0 && cut && !text.endsWith('…') ? `${text}\n…` : text, cut };
    },
  };
}

/** The parts the sheet's rows show of what is signed, as they are; null for a request whose rows say all of it. */
function inRows(d: Decoded): Set<string> | null {
  const has = new Set<string>();
  switch (d.kind) {
    case 'raw-message':
      return has;
    case 'typed-data':
      // A type or a name its row shows cut or cleaned is written out as well, as it is signed.
      if (oneLine(d.primaryType) === d.primaryType) has.add('primaryType');
      if (oneLine(d.domainName) === d.domainName) has.add('name');
      if (d.contract) has.add('verifyingContract');
      return has.add('chainId');
    case 'order':
      return oneLine(d.marketplace) === d.marketplace ? has.add('name') : has;
    case 'meta-tx':
      if (d.inner) return null;
      if (d.target && d.target === d.contract) has.add('verifyingContract');
      return has.add('primaryType').add('chainId');
    default:
      return null;
  }
}

/** See above. `typedData`: the site's JSON, which is what is signed. Null when the rows say it all, and when nothing in it can be signed. */
export function signedContent(d: Decoded, typedData: string): SignedContent | null {
  try {
    const td = JSON.parse(typedData) as { types?: Record<string, unknown>; primaryType?: unknown; domain?: Record<string, unknown>; message?: unknown };
    const type = td.primaryType;
    if (typeof type !== 'string') return null;
    // Under the domain's own type name only the domain is signed, never the message.
    const domainAlone = type === 'EIP712Domain';
    if (!domainAlone && !Array.isArray(td.types?.[type])) return null;
    const message = domainAlone ? {} : ((declaredMessage(td.types!, type, td.message ?? {}) ?? {}) as Record<string, unknown>);
    const out = writer();
    if (d.kind === 'permit') {
      const along = d.once ? Object.keys(message).filter((k) => !TRANSFER.has(k)) : [];
      if (!along.length) return null;
      for (const k of along) out.field(nameText(k), message[k], 0);
      return { ...out.done(), with: true };
    }
    const shown = inRows(d);
    if (!shown) return null;
    if (!shown.has('primaryType')) out.line(`primaryType: ${nameText(type)}`);
    const domain = DOMAIN.filter((k) => td.domain?.[k] !== undefined && td.domain[k] !== null && !shown.has(k));
    if (domain.length) out.field('domain', Object.fromEntries(domain.map((k) => [k, td.domain![k]])), 0);
    if (!domainAlone) out.field('message', message, 0);
    return out.done();
  } catch {
    // The sheet says already that the content cannot be told.
    return null;
  }
}
