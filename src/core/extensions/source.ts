// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { getAddress, type Address } from 'viem';

import { DEV_CHAIN_ID, devContract } from './devFixture';
import { parseAbiFunctions, signatureOf, type RecipeFunction, withoutHiddenCharacters } from './recipe';

/**
 * Published, verified source of contracts (docs/AI_EXTENSIONS.md: ABI は
 * AI の記憶ではなく、検証済みの公開ソースから取る). The place asked is
 * Sourcify's public API (no key); what comes back is treated as data and
 * checked before it is used. A contract that is not verified there cannot
 * be made into a recipe.
 */
export type ContractSource = {
  address: Address;
  name: string;
  /** 'exact': the published source reproduces the code on the chain byte for byte; 'partial': all but its metadata. */
  match: 'exact' | 'partial' | 'fixture';
  functions: RecipeFunction[];
  /** For a proxy: the contract whose code really runs behind this address. */
  implementation?: { address: Address; name: string | null };
};

export type SourceLookup =
  | { status: 'verified'; source: ContractSource }
  /** The source repository does not have this contract. */
  | { status: 'unverified' }
  | { status: 'unsupported-chain' }
  /** The repository could not be asked. */
  | { status: 'failed' };

export type SourceFile = { path: string; content: string };

/** The little of `fetch` this needs, so tests can stand in for the network. */
export type Fetcher = (url: string, init: { headers: Record<string, string> }) => Promise<{ status: number; json(): Promise<unknown> }>;

const BASE = 'https://sourcify.dev/server/v2/contract';
/** The repository asks clients to say who they are. */
const HEADERS = { accept: 'application/json', 'user-agent': 'EthPay (wallet app; contract lookup)' };
const MAX_FILES = 200;
const MAX_FILE_CHARS = 400_000;

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** A name from the source repository: whatever its authors wrote, without anything unseen in it, on one line, not too long. */
const clean = (s: unknown, max: number) => (typeof s === 'string' ? Array.from(withoutHiddenCharacters(s).replace(/\s+/g, ' ').trim()).slice(0, max).join('') : '');

function valid(address: string): Address | null {
  return /^0x[0-9a-fA-F]{40}$/.test(address) ? getAddress(address.toLowerCase()) : null;
}

/** One contract's name, match and functions. */
export async function lookUpSource(fetcher: Fetcher, chainId: number, address: string): Promise<SourceLookup> {
  const a = valid(address);
  if (!a) return { status: 'unverified' };
  let res: Awaited<ReturnType<Fetcher>>;
  try {
    res = await fetcher(`${BASE}/${chainId}/${a}?fields=abi,compilation.name,proxyResolution`, { headers: HEADERS });
  } catch {
    return { status: 'failed' };
  }
  if (res.status === 404) return { status: 'unverified' };
  if (res.status === 400) return { status: 'unsupported-chain' };
  if (res.status !== 200) return { status: 'failed' };
  let j: unknown;
  try {
    j = await res.json();
  } catch {
    return { status: 'failed' };
  }
  if (!isObject(j)) return { status: 'failed' };
  const match = j.match === 'exact_match' ? 'exact' : j.match === 'match' ? 'partial' : null;
  if (!match) return { status: 'unverified' };
  const proxy = isObject(j.proxyResolution) && j.proxyResolution.isProxy === true && Array.isArray(j.proxyResolution.implementations) ? j.proxyResolution.implementations[0] : null;
  const impl = isObject(proxy) && typeof proxy.address === 'string' ? valid(proxy.address) : null;
  return {
    status: 'verified',
    source: {
      address: a,
      name: clean(isObject(j.compilation) ? j.compilation.name : '', 40) || 'Contract',
      match,
      functions: parseAbiFunctions(j.abi),
      ...(impl ? { implementation: { address: impl, name: clean(isObject(proxy) ? proxy.name : '', 40) || null } } : null),
    },
  };
}

/** The source files of a verified contract; null when they cannot be had. */
export async function fetchSourceFiles(fetcher: Fetcher, chainId: number, address: string): Promise<SourceFile[] | null> {
  const a = valid(address);
  if (!a) return null;
  try {
    const res = await fetcher(`${BASE}/${chainId}/${a}?fields=sources`, { headers: HEADERS });
    if (res.status !== 200) return null;
    const j = await res.json();
    if (!isObject(j) || !isObject(j.sources)) return null;
    return Object.entries(j.sources)
      .slice(0, MAX_FILES)
      .flatMap(([path, f]) => (isObject(f) && typeof f.content === 'string' ? [{ path: clean(path, 200), content: f.content.slice(0, MAX_FILE_CHARS) }] : []));
  } catch {
    return null;
  }
}

/**
 * What is known about contracts during one conversation: each contract is
 * asked for once and remembered. On the development chain, in development
 * builds, the app's own fixture stands in for the repository.
 */
export type SourceBook = {
  chainId: number;
  get(address: string): Promise<SourceLookup>;
  files(address: string): Promise<SourceFile[] | null>;
  /**
   * The function of this signature on a verified contract: looked for on the
   * contract itself, then, for a proxy, on its (verified) implementation.
   */
  functionOf(address: string, signature: string): Promise<{ fn: RecipeFunction; source: ContractSource } | { problem: string }>;
};

/** "deposit(uint256,uint256)" from however the AI wrote it: spaces and parameter names are dropped. */
export function canonicalSignature(text: string): string {
  // A signature is short and its brackets are few; anything else names no function (and is not worth unwinding).
  if (text.length > 1000) return '';
  let depth = 0;
  for (const c of text) {
    if (c === '(' && ++depth > 8) return '';
    if (c === ')') depth--;
  }
  return canonical(text);
}

function canonical(text: string): string {
  const s = text.trim().replace(/^function\s+/, '');
  const open = s.indexOf('(');
  if (open < 0) return s.replace(/\s+/g, '');
  const name = s.slice(0, open).trim();
  const inner = s.slice(open + 1, s.lastIndexOf(')'));
  // Keep the type of each parameter and drop its name: "uint256 assets" → "uint256".
  const types = splitTop(inner).map((part) => {
    const p = part.trim();
    if (p.startsWith('(')) {
      const close = p.lastIndexOf(')');
      const suffix = /^(\[\d*\])*/.exec(p.slice(close + 1).trim())?.[0] ?? '';
      return `${canonical(`x${p.slice(0, close + 1)}`).slice(1)}${suffix}`;
    }
    return (p.split(/\s+/)[0] ?? '').replace(/^(u?int)(?=$|\[)/, '$1256');
  });
  return `${name}(${inner.trim() ? types.join(',') : ''})`;
}

/** Splits "a, (b, c), d" at the commas that are not inside brackets. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') depth--;
    else if (s[i] === ',' && depth === 0) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

function find(functions: RecipeFunction[], wanted: string): RecipeFunction | 'ambiguous' | null {
  const exact = functions.find((f) => signatureOf(f) === wanted);
  if (exact) return exact;
  // A bare name is enough when only one function has it.
  if (!wanted.includes('(')) {
    const named = functions.filter((f) => f.name === wanted);
    return named.length === 1 ? named[0] : named.length > 1 ? 'ambiguous' : null;
  }
  return null;
}

export function createSourceBook(p: { fetcher: Fetcher; chainId: number; /** Development builds only: let the fixture answer for the development chain. */ fixture?: boolean }): SourceBook {
  const seen = new Map<string, Promise<SourceLookup>>();
  const files = new Map<string, Promise<SourceFile[] | null>>();
  const fixtureFor = (address: string) => (p.fixture && p.chainId === DEV_CHAIN_ID ? devContract(address) : undefined);

  const get = (address: string): Promise<SourceLookup> => {
    const key = address.toLowerCase();
    let hit = seen.get(key);
    if (!hit) {
      const dev = fixtureFor(address);
      hit = dev
        ? Promise.resolve<SourceLookup>({ status: 'verified', source: { address: dev.address, name: dev.name, match: 'fixture', functions: dev.abi } })
        : lookUpSource(p.fetcher, p.chainId, address);
      // A lookup that failed is asked again next time; an answer is kept.
      void hit.then((r) => r.status === 'failed' && seen.delete(key));
      seen.set(key, hit);
    }
    return hit;
  };

  return {
    chainId: p.chainId,
    get,
    files(address) {
      const key = address.toLowerCase();
      let hit = files.get(key);
      if (!hit) {
        const dev = fixtureFor(address);
        hit = dev ? Promise.resolve([{ path: dev.file, content: dev.note }]) : fetchSourceFiles(p.fetcher, p.chainId, address);
        files.set(key, hit);
      }
      return hit;
    },
    async functionOf(address, signature) {
      const wanted = canonicalSignature(signature);
      const own = await get(address);
      if (own.status === 'failed') return { problem: `The source repository could not be reached for ${address}. Try again.` };
      if (own.status === 'unsupported-chain') return { problem: 'The source repository does not cover this chain, so no contract on it can be used.' };
      if (own.status !== 'verified') return { problem: `${address} has no published, verified source on this chain, so it cannot be used in a recipe.` };
      let pool = own.source.functions;
      let hit = find(pool, wanted);
      if (!hit && own.source.implementation) {
        const impl = await get(own.source.implementation.address);
        if (impl.status === 'verified') {
          pool = impl.source.functions;
          hit = find(pool, wanted);
        } else {
          return { problem: `${address} is a proxy whose implementation ${own.source.implementation.address} has no published source, so it cannot be used.` };
        }
      }
      if (hit === 'ambiguous') {
        return { problem: `"${wanted}" names several functions of ${address}. Give the full signature, one of: ${pool.filter((f) => f.name === wanted).map(signatureOf).join(', ')}.` };
      }
      if (!hit) {
        const name = wanted.split('(')[0];
        const near = pool.filter((f) => f.name === name).map(signatureOf);
        const list = (near.length ? near : pool.map(signatureOf)).slice(0, 40).join(', ');
        return { problem: `${address} has no function "${wanted}" in its published ABI. ${near.length ? 'Same name' : 'Its functions'}: ${list || '(none usable)'}.` };
      }
      return { fn: hit, source: own.source };
    },
  };
}
