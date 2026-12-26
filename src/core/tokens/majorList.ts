import { getAddress, isAddress, type Address } from 'viem';

import type { NetworkId } from '@/core/chain/networks';

import { cleanTokenText, readsAs } from './lookalike';
import LIST from './majorList.json';
import { imitationCheck, tokensFor } from './registry';

/**
 * The major tokens (docs/TOKEN_LIST.md): the list the app carries of each network's well-known tokens, from Trust
 * Wallet's public assets list (scripts/token-list.mjs; github.com/trustwallet/assets, MIT), checked on the chain when
 * it was written. It changes only with an app release: the app never fetches a list, so no answer from a server can
 * put a token in front of the owner (decision of 2026-12-16; D74 for the same reason).
 *
 * The list is a convenience, not trust. A token picked from it is added as one typed by its address is: its symbol,
 * name and decimals read from its contract, its lookalike checks, the PIN (manage/token-add.tsx). What the list says
 * stands only on its own page and in the picker, as the list's words.
 */
export type MajorToken = {
  /** `${network}:${lowercase address}`, as an added token's id. */
  key: string;
  network: NetworkId;
  /** Which list it is from (`ethereum`, `arbitrum`, …): the key of its picture is `${list}:${lowercase address}`. */
  list: string;
  address: Address;
  /** As the list spells it (Polygon's USDC.e; its contract says USDC). */
  symbol: string;
  name: string;
  decimals: number;
  /** What its contract called itself when the list was made, where that is not the list's spelling (audit A4-I35). */
  says?: string;
};

type Row = [string, string, string, number, string?];
type Raw = { source: string; made: string; networks: Record<string, unknown[]> };
/** The file as the bundler gives it: each row is checked as it is read (parseRow). */
const RAW = LIST as unknown as Raw;

/**
 * Test tokens of Sepolia, which only development builds show (networks.ts). Not on Trust Wallet's list: Circle's own
 * test USDC and EURC, and EPT, the test token of the emulator checks (dev/contracts/MockToken.sol, 2026-12-15).
 */
const SEPOLIA: readonly Row[] = [
  ['0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4', 'EURC', 'EURC', 6],
  ['0x7476134e296435782E095EAB8F1eC868c91Fb622', 'EPT', 'EthPay Test', 18],
  ['0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', 'USDC', 'USDC', 6],
];

/**
 * Where each network's list comes from. The 'local' chain of development builds is a copy of Ethereum's (anvil
 * forking mainnet, docs/TECH.md), so it takes Ethereum's list: on a fresh chain those contracts are not there, and
 * the page shows them with no balance.
 */
const FROM: Partial<Record<NetworkId, string>> = {
  ethereum: 'ethereum',
  polygon: 'polygon',
  base: 'base',
  local: 'ethereum',
};

/**
 * Networks the app does not carry but the owner may add by hand (7-7), by their chain number: Arbitrum One and
 * Robinhood Chain (the owner's request of 2026-12-16). Any other added network has no list.
 */
const BY_CHAIN: Readonly<Record<number, string>> = {
  42161: 'arbitrum',
  4663: 'robinhood',
};

/** The list a network takes, if any (Sepolia's is the app's own few test tokens, SEPOLIA). */
export function majorListOf(network: NetworkId): string | undefined {
  if (network === 'sepolia') return 'sepolia';
  const added = /^custom:(\d+)$/.exec(network);
  return added ? BY_CHAIN[Number(added[1])] : FROM[network];
}

/** Most tokens a network's list may have: what the screens and one round of balance reads are made for. */
export const MAX_MAJOR = 400;

/** Where the list came from, for the screens' small print: `github.com/trustwallet/assets@…`. */
export const MAJOR_SOURCE = RAW.source;

/** Whether a network's list is Trust Wallet's (Sepolia's is the app's own few test tokens). */
export const fromTrustWallet = (network: NetworkId): boolean => network !== 'sepolia' && !!majorListOf(network);

const contracts = new Map<NetworkId, ReadonlySet<string>>();

/**
 * The contract addresses of a network's major tokens, lower case: only the address column of the file, so asking costs
 * nothing like {@link majorTokens}. For what is never a recipient (tokenState.checkSendTo, audit A4-L49).
 */
export function majorContracts(network: NetworkId): ReadonlySet<string> {
  const done = contracts.get(network);
  if (done) return done;
  const from = majorListOf(network);
  const rows = from === 'sepolia' ? SEPOLIA : from ? (RAW.networks[from] ?? []) : [];
  const set = new Set(rows.flatMap((r) => (Array.isArray(r) && typeof r[0] === 'string' ? [r[0].toLowerCase()] : [])));
  contracts.set(network, set);
  return set;
}

const made = new Map<NetworkId, MajorToken[]>();

/**
 * The major tokens of a network, A to Z. Read once per network. Each row is checked again as the app checks a
 * token's own words (an address, decimals 0 to 36, the symbol and name as they read, audit L11), and one whose symbol
 * or name reads as a listed currency's (JPYC, COINU, ETH) or whose address is one's is left out: the list never
 * offers a second JPYC, nor the real one (it is put back from トークンの追加, never added by hand).
 *
 * Reading a list costs: on a slow phone, seconds for a few hundred rows (the checks run in JavaScript). Home does not
 * wait for it: it takes the list from {@link prepareMajorTokens}, which reads it a few rows at a time while the lock
 * screen waits for the PIN (docs/TECH.md: ロック解除からホームまで). Called first here, it is read at once.
 */
export function majorTokens(network: NetworkId): MajorToken[] {
  const done = made.get(network);
  if (done) return done;
  const reading = reader(network);
  reading.step(Infinity);
  return reading.list();
}

/** The list of a network if it has been read, else null (Home's first frame does not wait for it). */
export function majorTokensIfRead(network: NetworkId): MajorToken[] | null {
  return made.get(network) ?? null;
}

/** About how long one slice of reading may hold the JavaScript thread (ms): under a frame's time. */
const SLICE_MS = 8;
const preparing = new Map<NetworkId, Promise<MajorToken[]>>();

/**
 * Reads a network's list a few rows at a time, letting the screen draw and the keys answer between (a timer between
 * slices), and keeps it for {@link majorTokens}. The same promise for each network while it reads.
 */
export function prepareMajorTokens(network: NetworkId): Promise<MajorToken[]> {
  const done = made.get(network);
  if (done) return Promise.resolve(done);
  const on = preparing.get(network);
  if (on) return on;
  const reading = reader(network);
  const job = new Promise<MajorToken[]>((resolve, reject) => {
    const slice = () => {
      try {
        // Read all at once meanwhile (majorTokens): that list is the one kept.
        const kept = made.get(network);
        if (kept) return resolve(kept);
        if (reading.step(SLICE_MS)) return resolve(reading.list());
        setTimeout(slice, 0);
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    };
    setTimeout(slice, 0);
  }).finally(() => preparing.delete(network));
  preparing.set(network, job);
  return job;
}

const clock = (): number => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

/** One reading of a network's list, done in steps: each `step` reads rows for about `ms`, and says whether it is done. */
function reader(network: NetworkId): { step: (ms: number) => boolean; list: () => MajorToken[] } {
  const from = majorListOf(network);
  const rows = (from === 'sepolia' ? SEPOLIA : from ? (RAW.networks[from] ?? []) : []).slice(0, MAX_MAJOR);
  const listed = new Set(tokensFor(network).flatMap((t) => (t.address ? [t.address.toLowerCase()] : [])));
  // The listed currencies' readings, worked out once for the whole list (each row is checked as imitated checks it).
  const imitated = imitationCheck(network);
  const seen = new Set<string>();
  const out: MajorToken[] = [];
  let next = 0;
  let result: MajorToken[] | null = null;
  const finish = () => {
    sortByTicker(out);
    // Kept as the first reading to end left it: a second one (at once, meanwhile) gives the same.
    const kept = made.get(network) ?? out;
    made.set(network, kept);
    result = kept;
  };
  return {
    step(ms) {
      if (result) return true;
      const until = clock() + ms;
      while (next < rows.length) {
        const token = parseRow(network, from ?? '', rows[next++]);
        if (token && !seen.has(token.key) && !listed.has(token.address.toLowerCase()) && !imitated(token.symbol, token.name)) {
          seen.add(token.key);
          out.push(token);
        }
        if (clock() >= until) break;
      }
      if (next < rows.length) return false;
      finish();
      return true;
    },
    list() {
      if (!result) throw new Error('The list is not read yet.');
      return result;
    },
  };
}

/** For tests: forget the lists read. */
export function forgetMajorTokens(): void {
  made.clear();
  preparing.clear();
}

function parseRow(network: NetworkId, list: string, row: unknown): MajorToken | null {
  if (!Array.isArray(row) || row.length < 4 || row.length > 5) return null;
  const [address, symbol, name, decimals, says] = row as unknown[];
  if (says !== undefined && typeof says !== 'string') return null;
  if (typeof address !== 'string' || !isAddress(address, { strict: false })) return null;
  if (typeof symbol !== 'string' || typeof name !== 'string') return null;
  if (typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) return null;
  const s = cleanTokenText(symbol, 12);
  if (!s) return null;
  const a = getAddress(address);
  return {
    key: `${network}:${a.toLowerCase()}`,
    network,
    list,
    address: a,
    symbol: s,
    name: cleanTokenText(name, 40) || s,
    decimals,
    ...(says ? { says: cleanTokenText(says, 12) } : null),
  };
}

/** A ticker that starts with a letter or a digit; one that starts with a sign or a picture (⚗️) goes after them. */
const plain = (symbol: string) => /^[\p{L}\p{N}]/u.test(symbol);

/**
 * How a ticker sorts, as a string compared character by character: the order of `localeCompare(…, 'en', { sensitivity:
 * 'base' })` for tickers (case and accents aside; signs before digits, digits before letters), without asking the
 * phone's collator for each pair. On Android, Hermes asks Java for every localeCompare with a locale; sorting a list
 * of 286 that way took over a second on the emulator and many on a slow phone, before the home screen's first frame
 * (2026-12-17). The test checks that every bundled list comes out in the collator's order.
 */
export function tickerSortKey(symbol: string): string {
  let out = '';
  for (const ch of symbol.normalize('NFKD')) {
    // Accents (combining marks) are left out, as the collator leaves them out at its first level.
    if (/\p{M}/u.test(ch)) continue;
    if (/[\p{L}\p{N}]/u.test(ch)) out += ch.toLowerCase();
    // Signs come before digits and letters: kept, under them.
    else out += `\u0001${ch}`;
  }
  return out;
}

/**
 * A to Z by ticker, as a person reads it (case aside), tickers that start with a sign or a picture last (the list
 * has ⚗️), then by address so the order never changes between runs. In place.
 */
function sortByTicker(list: MajorToken[]): void {
  const keys = new Map(list.map((t) => [t, { last: !plain(t.symbol), key: tickerSortKey(t.symbol), address: t.address.toLowerCase() }]));
  const cmp = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
  list.sort((a, b) => {
    const ka = keys.get(a)!;
    const kb = keys.get(b)!;
    return Number(ka.last) - Number(kb.last) || cmp(ka.key, kb.key) || cmp(ka.address, kb.address);
  });
}

/**
 * The major tokens the owner has not on their list: none they added (shown or hidden), and none of the app's own
 * (JPYC, COINU, also one taken off the list). `known` is every token of the network the app knows of
 * (tokenState.everyToken).
 */
export function notAdded(list: readonly MajorToken[], known: readonly { address: Address | null }[]): MajorToken[] {
  const have = new Set(known.flatMap((t) => (t.address ? [t.address.toLowerCase()] : [])));
  return list.filter((t) => !have.has(t.address.toLowerCase()));
}

/**
 * The order of the page (the owner's request of 2026-12-16): the tokens the address holds first, then the rest, each
 * A to Z. A balance not read yet counts as none.
 */
export function holdingsFirst(list: readonly MajorToken[], balances: Readonly<Record<string, bigint>> | null): MajorToken[] {
  const held = (t: MajorToken) => (balances?.[t.key] ?? 0n) > 0n;
  return [...list.filter(held), ...list.filter((t) => !held(t))];
}

/** What is typed in the search, as it is compared: NFKC, no spaces, capitals. */
const searchKey = (s: string) => s.normalize('NFKC').replace(/\s+/g, '').toUpperCase();

/**
 * The search by ticker (the owner's request of 2026-12-17): only the tokens whose ticker starts with what was typed,
 * capitals or not ("w": WBTC, WETH…, nothing else), in the order given. Nothing typed: all.
 */
export function searchMajor(list: readonly MajorToken[], typed: string): MajorToken[] {
  const q = searchKey(typed);
  if (!q) return [...list];
  return list.filter((t) => searchKey(t.symbol).startsWith(q));
}

/**
 * The major token whose ticker a token about to be added by its address reads as, when it is another contract: a
 * "USDC" that is not the list's USDC (token-add.tsx warns). Read as the lookalike rules read (full-width letters,
 * Cyrillic ones, hidden characters), on the token's symbol only: names of real tokens share words (USD Coin, USD
 * Base Coin).
 */
export function passesForMajor(network: NetworkId, address: string, symbol: string): MajorToken | undefined {
  const key = readsAs(cleanTokenText(symbol, 12));
  if (!key) return undefined;
  const mine = address.toLowerCase();
  const list = majorTokens(network);
  // The same contract on the list: it is that token, whatever else shares its ticker (the list has two YLD).
  if (list.some((t) => t.address.toLowerCase() === mine)) return undefined;
  return list.find((t) => readsAs(t.symbol) === key);
}

/**
 * The major token at this address when its contract calls itself something else than when the list was made (audit
 * A4-I35): the code behind some of the list's tokens can be changed with one key, and a token that says USDC then had
 * no caution, as its address is on the list. `symbol` is what the contract answers now (readTokenInfo).
 */
export function renamedMajor(network: NetworkId, address: string, symbol: string): MajorToken | undefined {
  const mine = address.toLowerCase();
  const t = majorTokens(network).find((x) => x.address.toLowerCase() === mine);
  return t && (t.says ?? t.symbol) !== cleanTokenText(symbol, 12) ? t : undefined;
}
