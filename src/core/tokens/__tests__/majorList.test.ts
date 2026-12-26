/**
 * The major tokens the app carries (docs/TOKEN_LIST.md): the bundled list as the app reads it, the order of the page,
 * the search by ticker, and the warning for a token typed by address that reads as one of them.
 */
import { getAddress } from 'viem';

import { MAJOR_ICONS } from '../majorIcons';
import LIST from '../majorList.json';
import { fromTrustWallet, holdingsFirst, majorTokens, MAX_MAJOR, notAdded, passesForMajor, renamedMajor, searchMajor, type MajorToken } from '../majorList';
import { imitated, tokensFor } from '../registry';

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const USDT = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
// A public development address (Hardhat/Foundry): no token there.
const FAKE = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const { existsSync } = jest.requireActual('fs') as { existsSync(path: string): boolean };
const raw = LIST as unknown as { source: string; networks: Record<string, unknown[]> };

const tok = (symbol: string, name = symbol, n = 1): MajorToken => {
  const address = getAddress(`0x${n.toString(16).padStart(40, '0')}`);
  return { key: `ethereum:${address.toLowerCase()}`, network: 'ethereum', list: 'ethereum', address, symbol, name, decimals: 18 };
};

/** Each list and the network that takes it: Arbitrum One and Robinhood Chain are added by hand, by chain number. */
const LISTS = [
  ['ethereum', 'ethereum'],
  ['polygon', 'polygon'],
  ['base', 'base'],
  ['custom:42161', 'arbitrum'],
  ['custom:4663', 'robinhood'],
] as const;

describe('the bundled list', () => {
  it('is read whole: every row is a usable token, none passes for a listed currency, none is one', () => {
    for (const [network, list] of LISTS) {
      const rows = raw.networks[list];
      const read = majorTokens(network);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.length).toBeLessThanOrEqual(MAX_MAJOR);
      // Nothing was left out by the app's own checks: scripts/token-list.mjs and this agree.
      expect(read).toHaveLength(rows.length);
      const listed = tokensFor(network).flatMap((t) => (t.address ? [t.address.toLowerCase()] : []));
      for (const t of read) {
        expect(imitated(network, t.symbol, t.name)).toBeUndefined();
        expect(listed).not.toContain(t.address.toLowerCase());
        expect(t.decimals).toBeGreaterThanOrEqual(0);
        expect(t.decimals).toBeLessThanOrEqual(36);
      }
      expect(new Set(read.map((t) => t.key)).size).toBe(read.length);
    }
  });

  it('knows where it came from: one commit of Trust Wallet’s assets', () => {
    expect(raw.source).toMatch(/^github\.com\/trustwallet\/assets@[0-9a-f]{40}$/);
  });

  it('has Ethereum’s best-known tokens, as their contracts are', () => {
    const eth = majorTokens('ethereum');
    expect(eth.find((t) => t.address === USDC)).toMatchObject({ symbol: 'USDC', decimals: 6 });
    expect(eth.find((t) => t.address === USDT)).toMatchObject({ symbol: 'USDT', decimals: 6 });
    expect(eth.find((t) => t.symbol === 'WETH')).toMatchObject({ decimals: 18 });
  });

  it('is A to Z by ticker, whatever the case; a ticker that starts with a picture comes last', () => {
    const symbols = majorTokens('ethereum').map((t) => t.symbol.toLowerCase());
    const plain = symbols.filter((s) => /^[a-z0-9]/.test(s));
    expect(symbols.slice(0, plain.length)).toEqual([...plain].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
    expect(symbols[0]).toBe('10set');
    // ⚗️ as kept: its variation selector is a hidden character, taken away (cleanTokenText).
    expect(symbols[symbols.length - 1]).toBe('\u2697');
  });

  it('has a picture for each token it names, carried in the app, and names no other', () => {
    const keys = new Set(LISTS.flatMap(([network]) => majorTokens(network).map((t) => `${t.list}:${t.address.toLowerCase()}`)));
    // Every token of every list has one (each folder of Trust Wallet's has a logo.png).
    expect(Object.keys(MAJOR_ICONS)).toHaveLength(keys.size);
    for (const key of Object.keys(MAJOR_ICONS)) expect(keys.has(key)).toBe(true);
    // Each file is there: the bundler would fail without it, the test says which.
    for (const key of Object.keys(MAJOR_ICONS)) {
      const [network, address] = key.split(':');
      expect(existsSync(`assets/tokens/list/${network}/${address}.webp`)).toBe(true);
    }
  });

  it('gives the local chain Ethereum’s list (a fork of it), Sepolia its test tokens, an added network none', () => {
    expect(majorTokens('local').map((t) => t.address)).toEqual(majorTokens('ethereum').map((t) => t.address));
    expect(majorTokens('local')[0].key.startsWith('local:')).toBe(true);
    expect(majorTokens('sepolia').map((t) => t.symbol)).toEqual(['EPT', 'EURC', 'USDC']);
    expect(majorTokens('custom:999')).toEqual([]);
    expect(fromTrustWallet('custom:999')).toBe(false);
    expect(fromTrustWallet('sepolia')).toBe(false);
    // The local chain's pictures are Ethereum's.
    expect(majorTokens('local')[0].list).toBe('ethereum');
  });

  it('gives an added Arbitrum One or Robinhood Chain their lists, by chain number (the owner’s request of 2026-12-16)', () => {
    const arb = majorTokens('custom:42161');
    expect(fromTrustWallet('custom:42161')).toBe(true);
    expect(arb[0].key.startsWith('custom:42161:')).toBe(true);
    expect(arb.every((t) => t.list === 'arbitrum')).toBe(true);
    // Circle's USDC on Arbitrum and ARB, which Trust Wallet's own tokenlist.json there has not.
    expect(arb.find((t) => t.address === '0xaf88d065e77c8cC2239327C5EDb3A432268e5831')).toMatchObject({ symbol: 'USDC', decimals: 6 });
    expect(arb.find((t) => t.symbol === 'ARB')).toMatchObject({ address: '0x912CE59144191C1204E64559FE8253a0e49E6548' });
    // Tokenized shares as their contracts spell them (the owner's decision of 2026-12-16).
    expect(arb.some((t) => t.symbol === 'AAPLx')).toBe(true);
    // A ticker two folders use is left out (scripts/token-list.mjs).
    expect(arb.some((t) => t.symbol === 'MOZ')).toBe(false);

    const rh = majorTokens('custom:4663');
    expect(fromTrustWallet('custom:4663')).toBe(true);
    expect(rh.every((t) => t.list === 'robinhood')).toBe(true);
    expect(rh.map((t) => t.symbol)).toEqual(expect.arrayContaining(['TSLA', 'USDG', 'WETH']));
    // A Robinhood Chain test network (46630) is not the chain: no list.
    expect(majorTokens('custom:46630')).toEqual([]);
  });
});

describe('the page', () => {
  it('leaves out what the owner has: added (shown or hidden) or a listed currency, by address in any case', () => {
    const list = [tok('AAA', 'A', 1), tok('BBB', 'B', 2), tok('CCC', 'C', 3)];
    expect(notAdded(list, [{ address: null }, { address: list[1].address.toLowerCase() as `0x${string}` }]).map((t) => t.symbol)).toEqual(['AAA', 'CCC']);
  });

  it('puts what the address holds first, then the rest, each A to Z as given', () => {
    const list = [tok('AAA', 'A', 1), tok('BBB', 'B', 2), tok('CCC', 'C', 3), tok('DDD', 'D', 4)];
    const balances = { [list[3].key]: 5n, [list[1].key]: 1n, [list[0].key]: 0n };
    expect(holdingsFirst(list, balances).map((t) => t.symbol)).toEqual(['BBB', 'DDD', 'AAA', 'CCC']);
    // Before the balances are read: A to Z.
    expect(holdingsFirst(list, null).map((t) => t.symbol)).toEqual(['AAA', 'BBB', 'CCC', 'DDD']);
  });
});

describe('the search by ticker', () => {
  const list = [tok('AAVE', 'Aave', 1), tok('USDC', 'USD Coin', 2), tok('USDT', 'Tether', 3), tok('sUSD', 'Synth sUSD', 4), tok('WETH', 'Wrapped Ether', 5)];

  it('finds only the tickers that start with what was typed, capitals or not, in the order given (owner, 2026-12-17)', () => {
    expect(searchMajor(list, 'usd').map((t) => t.symbol)).toEqual(['USDC', 'USDT']);
    expect(searchMajor(list, 'w').map((t) => t.symbol)).toEqual(['WETH']);
    // A ticker or a name that only has it inside is left out (sUSD, Tether, Wrapped Ether for "eth").
    expect(searchMajor(list, 'teth')).toEqual([]);
    expect(searchMajor(list, 'eth')).toEqual([]);
  });

  it('reads full-width letters and spaces as typed plainly; nothing typed is everything', () => {
    expect(searchMajor(list, ' ｕｓｄ ｃ').map((t) => t.symbol)).toEqual(['USDC']);
    expect(searchMajor(list, '   ')).toHaveLength(list.length);
    expect(searchMajor(list, 'zzz')).toEqual([]);
  });
});

describe('a token typed by its address that reads as a major one (token-add.tsx)', () => {
  it('is said not to be the list’s USDC when it is another contract, however its ticker is written', () => {
    expect(passesForMajor('ethereum', FAKE, 'USDC')?.address).toBe(USDC);
    // Full-width, and with a Cyrillic С and a zero-width space.
    expect(passesForMajor('ethereum', FAKE, 'ＵＳＤＣ')?.address).toBe(USDC);
    expect(passesForMajor('ethereum', FAKE, 'USDС​')?.address).toBe(USDC);
  });

  it('is nothing when it is the list’s own contract, or reads as no ticker on it', () => {
    expect(passesForMajor('ethereum', USDC, 'USDC')).toBeUndefined();
    expect(passesForMajor('ethereum', USDC.toLowerCase(), 'USDC')).toBeUndefined();
    expect(passesForMajor('ethereum', FAKE, 'MYTOKEN')).toBeUndefined();
    expect(passesForMajor('custom:999', FAKE, 'USDC')).toBeUndefined();
  });
});

describe('a token of the list that calls itself something else than when the list was made (audit A4-I35)', () => {
  it('is found by its address, with the list’s ticker; one as it was, or not on the list, is not', () => {
    expect(renamedMajor('ethereum', USDC.toLowerCase(), 'WETH')).toMatchObject({ symbol: 'USDC', address: USDC });
    expect(renamedMajor('ethereum', USDC, 'USDC')).toBeUndefined();
    expect(renamedMajor('ethereum', FAKE, 'USDC')).toBeUndefined();
    expect(renamedMajor('custom:999', USDC, 'WETH')).toBeUndefined();
  });

  it('knows the ten whose contracts spell themselves otherwise: no caution for what they said already', () => {
    const otherwise = LISTS.flatMap(([network]) => majorTokens(network).filter((t) => t.says));
    expect(otherwise.map((t) => `${t.list} ${t.symbol}: ${t.says}`)).toEqual(expect.arrayContaining(['polygon USDC.e: USDC', 'polygon USDT: USDT0', 'polygon WMATIC: WPOL', 'arbitrum USDT: USD₮0', 'ethereum aETHc: ankrETH']));
    for (const t of otherwise) {
      expect(renamedMajor(t.network, t.address, t.says!)).toBeUndefined();
      // Not even as the list spells it: its contract never said that.
      expect(renamedMajor(t.network, t.address, t.symbol)?.key).toBe(t.key);
    }
  });
});
