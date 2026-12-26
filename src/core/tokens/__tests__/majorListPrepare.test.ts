/**
 * The major tokens' list read without holding the screen (docs/TECH.md: ロック解除からホームまで; the owner's report of
 * 2026-12-17): read a few rows at a time while the lock screen waits, the same list as read at once, in the same
 * order as the phone's collator would sort it, with every row checked as before.
 */
import LIST from '../majorList.json';
import { forgetMajorTokens, majorTokens, majorTokensIfRead, prepareMajorTokens, tickerSortKey, type MajorToken } from '../majorList';
import { imitated, imitationCheck } from '../registry';

const raw = LIST as unknown as { networks: Record<string, unknown[]> };
const NETWORKS = ['ethereum', 'polygon', 'base', 'custom:42161', 'custom:4663', 'sepolia'] as const;

/** The order before (localeCompare with the collator for each pair), kept here to hold the new one to it. */
const plain = (s: string) => /^[\p{L}\p{N}]/u.test(s);
const collatorOrder = (a: MajorToken, b: MajorToken) =>
  Number(!plain(a.symbol)) - Number(!plain(b.symbol)) || a.symbol.localeCompare(b.symbol, 'en', { sensitivity: 'base' }) || a.address.localeCompare(b.address);

beforeEach(() => forgetMajorTokens());

it('sorts every bundled list as the collator does, without asking it for each pair', () => {
  for (const network of NETWORKS) {
    const read = majorTokens(network);
    expect(read.length).toBeGreaterThan(0);
    expect(read.map((t) => t.key)).toEqual([...read].sort(collatorOrder).map((t) => t.key));
  }
});

it('sorts tickers as a person reads them: case and accents aside, signs before digits before letters', () => {
  const sorted = ['weth', 'WBTC', 'Éclat', 'ecu', '1INCH', 'USD+', 'USDC', 'usdc.e', 'A-B', 'AB'].sort((a, b) =>
    tickerSortKey(a) < tickerSortKey(b) ? -1 : tickerSortKey(a) > tickerSortKey(b) ? 1 : 0,
  );
  expect(sorted).toEqual([...sorted].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })));
  expect(tickerSortKey('USDC')).toBe(tickerSortKey('usdc'));
  expect(tickerSortKey('Éclat')).toBe(tickerSortKey('eclat'));
});

it('reads a list a few rows at a time, to the same list as read at once, and keeps it', async () => {
  for (const network of NETWORKS) {
    expect(majorTokensIfRead(network)).toBeNull();
    const first = prepareMajorTokens(network);
    // One reading for each network while it reads.
    expect(prepareMajorTokens(network)).toBe(first);
    const read = await first;
    expect(majorTokensIfRead(network)).toBe(read);
    // Read at once afterwards: the one kept.
    expect(majorTokens(network)).toBe(read);
  }
  const prepared = NETWORKS.map((n) => majorTokens(n));
  forgetMajorTokens();
  NETWORKS.forEach((n, i) => expect(majorTokens(n)).toEqual(prepared[i]));
});

it('lets other work run between its slices', async () => {
  // A clock that moves 5 ms at each look: a slice of about 8 ms reads a row or two, then lets the timers run.
  let now = 0;
  const spy = jest.spyOn(performance, 'now').mockImplementation(() => (now += 5));
  try {
    let between = 0;
    const timer = setInterval(() => (between += 1), 0);
    await prepareMajorTokens('ethereum');
    clearInterval(timer);
    expect(between).toBeGreaterThan(10);
  } finally {
    spy.mockRestore();
  }
  expect(majorTokensIfRead('ethereum')).toEqual((forgetMajorTokens(), majorTokens('ethereum')));
});

it('keeps the list read at once while a slow reading goes on', async () => {
  const slow = prepareMajorTokens('base');
  const now = majorTokens('base');
  expect(await slow).toBe(now);
});

it('checks each token as imitated does, with the listed currencies read once', () => {
  const said = [
    ['JPYC', 'JPY Coin'],
    ['ＪＰＹＣ', 'x'],
    ['ETH', 'Ether'],
    ['ETHx', 'Ether X'],
    ['C○INU', 'coin'],
    ['USDC', 'USD Coin'],
    ['WETH', 'Wrapped Ether'],
  ] as const;
  for (const network of ['ethereum', 'polygon', 'custom:42161'] as const) {
    const check = imitationCheck(network);
    for (const [symbol, name] of said) expect(check(symbol, name)).toBe(imitated(network, symbol, name));
    for (const row of raw.networks.ethereum.slice(0, 40) as [string, string, string, number][]) {
      expect(check(row[1], row[2])).toBe(imitated(network, row[1], row[2]));
    }
  }
});
