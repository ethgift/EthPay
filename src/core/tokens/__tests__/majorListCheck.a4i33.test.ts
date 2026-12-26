/**
 * Audit A4-I33: a false row in Trust Wallet's list (a second "USDC", or one with a Cyrillic С) went into the app's list
 * of major tokens when it was made again, and neither the script nor a test said a word. Now the script names every
 * new, gone and changed row and every letter that is not plain, and stops when two rows read the same; and the list
 * that is in the app is checked here for the same.
 */
import { cleanTokenText, readsAs } from '../lookalike';
import LIST from '../majorList.json';
import { MAX_MAJOR } from '../majorList';

type Row = [string, string, string, number, string?];
type Check = {
  sameReading(network: string, rows: Row[], readsAs: (s: string) => string): Row[][];
  oddLetters(rows: Row[]): { row: Row; odd: string[] }[];
  review(network: string, before: Row[], after: Row[], app: { readsAs: (s: string) => string; max: number }): { lines: string[]; stops: string[] };
};
const check = jest.requireActual('../../../../scripts/token-list-check.js') as Check;
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, as: 'utf8'): string };
const networks = LIST.networks as unknown as Record<string, Row[]>;
const app = { readsAs, max: MAX_MAJOR };
const eth = networks.ethereum;
const USDC: Row = ['0x5FbDB2315678afecb367f032d93F642f64180aa3', 'USDC', 'USD Coin', 6];

describe('the list in the app', () => {
  it.each(Object.keys(networks))('%s: no two rows read the same, but the pairs known by name', (network) => {
    expect(check.sameReading(network, networks[network], readsAs)).toEqual([]);
  });

  it('has these contracts for the best-known tokens, and no other row that reads as them', () => {
    const at = (network: string, symbol: string) => networks[network].filter((r) => readsAs(r[1]) === symbol).map((r) => r[0]);
    expect(at('ethereum', 'USDC')).toEqual(['0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48']);
    expect(at('ethereum', 'USDT')).toEqual(['0xdAC17F958D2ee523a2206206994597C13D831ec7']);
    expect(at('ethereum', 'WETH')).toEqual(['0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2']);
    expect(at('arbitrum', 'USDC')).toEqual(['0xaf88d065e77c8cC2239327C5EDb3A432268e5831']);
  });
});

describe('what the script says of a new list', () => {
  it('the same list: nothing new, nothing that stops it', () => {
    const { lines, stops } = check.review('ethereum', eth, eth, app);
    expect(stops).toEqual([]);
    // Only the tokens with a letter that is not plain, said every time.
    expect(lines.filter((l) => !l.startsWith('letters that are not plain'))).toEqual([]);
  });

  it.each([
    ['a second USDC', USDC],
    ['one with a Cyrillic С', [USDC[0], 'USD\u0421', 'USD Coin', 6] as Row],
    ['full-width letters', [USDC[0], 'ＵＳＤＣ', 'USD Coin', 6] as Row],
  ])('%s: named as new, and stopped', (_, row) => {
    const { lines, stops } = check.review('ethereum', eth, [...eth, row], app);
    expect(lines).toContain(`new: ${row[1]} (USD Coin) ${USDC[0]}`);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toContain('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
    expect(stops[0]).toContain(USDC[0]);
  });

  it('a third YLD is not let through by the pair that is known, unless it has the ticker as written', () => {
    expect(check.review('ethereum', eth, [...eth, [USDC[0], 'Y\u200bLD', 'Yield', 18]], app).stops).toHaveLength(1);
    expect(check.review('base', [], [[USDC[0], 'YLD', 'Yield', 18], [`${USDC[0].slice(0, -1)}4`, 'YLD', 'Yield App', 18]], app).stops).toHaveLength(1);
  });

  it('names a row gone and one changed, and the code of each letter that is not plain', () => {
    const [first, second, ...rest] = eth;
    const { lines } = check.review('ethereum', eth, [[second[0], second[1], 'Tensеt', second[3]], ...rest], app);
    expect(lines).toContain(`gone: ${first[1]} (${first[2]}) ${first[0]}`);
    expect(lines).toContain(`changed: 10SET / Tenset / 18 is now 10SET / Tensеt / 18 ${second[0]}`);
    expect(lines).toContain(`letters that are not plain: 10SET (Tensеt) ${second[0]}: е U+0435`);
  });

  it('more rows than the app reads: stopped, not cut without a word', () => {
    const many = Array.from({ length: MAX_MAJOR + 1 }, (_, i): Row => [`0x${(i + 1).toString(16).padStart(40, '0')}`, `T${i}`, `Token ${i}`, 18]);
    expect(check.review('base', many, many, app).stops).toEqual([`${MAX_MAJOR + 1} rows, more than the ${MAX_MAJOR} the app reads`]);
  });

  it('the script asks for the review before it writes, by the app’s own reading', () => {
    const script = readFileSync('scripts/token-list.mjs', 'utf8');
    expect(script).toContain("from '../src/core/tokens/lookalike.ts'");
    expect(script.indexOf('review(network.id')).toBeGreaterThan(0);
    expect(script.indexOf('Stopped, nothing written')).toBeLessThan(script.indexOf('rmSync(dir'));
    expect(cleanTokenText('USDC', 12)).toBe('USDC');
  });
});
