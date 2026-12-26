import { MAX_PAGE_MESSAGE, pageBytesOk, pageCountOk, pageLoadOk, pageRateOk, resetPageRate } from '../pageRate';

// Audit M13 (auth-gates-rpc.md §6): a page could spend the owner's endpoint (and a public one's patience) freely.
describe('pageRateOk', () => {
  beforeEach(() => resetPageRate());

  it('40 at once, then 10 a second, per site', () => {
    const t = 1_000_000;
    for (let i = 0; i < 40; i++) expect(pageRateOk('https://a.example', 'eth_call', [], t)).toBe(true);
    expect(pageRateOk('https://a.example', 'eth_call', [], t)).toBe(false);
    // Another site has its own.
    expect(pageRateOk('https://b.example', 'eth_call', [], t)).toBe(true);
    // A tenth of a second later: one more.
    expect(pageRateOk('https://a.example', 'eth_call', [], t + 100)).toBe(true);
    expect(pageRateOk('https://a.example', 'eth_call', [], t + 100)).toBe(false);
  });

  it('one budget for every name under the domain the screen shows (audit A2-L14)', () => {
    const t = 1_000_000;
    for (let i = 0; i < 40; i++) expect(pageRateOk('https://a.evil.example', 'eth_call', [], t)).toBe(true);
    expect(pageRateOk('https://b.evil.example', 'eth_call', [], t)).toBe(false);
    expect(pageRateOk('http://evil.example', 'eth_call', [], t)).toBe(false);
    expect(pageRateOk('https://other.example', 'eth_call', [], t)).toBe(true);
  });

  it('logs only for numbered blocks no more than 2,000 apart, or one block by hash', () => {
    expect(pageRateOk('s', 'eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x7d0' }])).toBe(true);
    expect(pageRateOk('s', 'eth_getLogs', [{ fromBlock: '0x0', toBlock: '0x7d1' }])).toBe(false);
    expect(pageRateOk('s', 'eth_getLogs', [{ fromBlock: '0x10', toBlock: 'latest' }])).toBe(false);
    expect(pageRateOk('s', 'eth_getLogs', [{ fromBlock: '0x10', toBlock: '0x1' }])).toBe(false);
    expect(pageRateOk('s', 'eth_getLogs', [{}])).toBe(false);
    expect(pageRateOk('s', 'eth_getLogs', [{ blockHash: `0x${'ab'.repeat(32)}` }])).toBe(true);
  });

  it('a clock set back an hour stops no site for that hour: its reads go again at once, or within a second', () => {
    const t = 10_000_000;
    const back = t - 3_600_000;
    const read = (site: string, at: number) => pageRateOk(site, 'eth_call', [], at);
    // A site with reads left goes on at once.
    for (let i = 0; i < 20; i++) expect(read('https://a.example', t)).toBe(true);
    expect(read('https://a.example', back)).toBe(true);
    // A site that had spent all 40: nothing saved up meanwhile, but not an hour owed either.
    for (let i = 0; i < 40; i++) expect(read('https://b.example', t)).toBe(true);
    expect(read('https://b.example', back)).toBe(false);
    // A tenth of a second later, one more; then 10 a second, as before.
    expect(read('https://b.example', back + 100)).toBe(true);
    expect(read('https://b.example', back + 100)).toBe(false);
    expect(Array.from({ length: 20 }, () => read('https://b.example', back + 1_100)).filter(Boolean)).toHaveLength(10);
  });
});

// Audit A2-L27: what a page sends was read whole, however much and however often, from any tab.
describe('pageBytesOk', () => {
  beforeEach(() => resetPageRate());
  const MiB = 1024 * 1024;

  it('one message 1 MiB at most', () => {
    expect(MAX_PAGE_MESSAGE).toBe(MiB);
  });

  it('8 MiB at once, then 2 MiB a second, per tab', () => {
    const t = 1_000_000;
    expect(pageBytesOk('t1', 8 * MiB, t)).toBe(true);
    expect(pageBytesOk('t1', 1, t)).toBe(false);
    // Another tab has its own.
    expect(pageBytesOk('t2', MiB, t)).toBe(true);
    // Half a second later: 1 MiB more, and no more than that.
    expect(pageBytesOk('t1', MiB, t + 500)).toBe(true);
    expect(pageBytesOk('t1', 1, t + 500)).toBe(false);
    // Never more than 8 MiB saved up.
    expect(pageBytesOk('t1', 8 * MiB, t + 600_000)).toBe(true);
    expect(pageBytesOk('t1', 1, t + 600_000)).toBe(false);
  });

  it('a message turned away costs nothing', () => {
    const t = 1_000_000;
    expect(pageBytesOk('t1', 7 * MiB, t)).toBe(true);
    expect(pageBytesOk('t1', 2 * MiB, t)).toBe(false);
    expect(pageBytesOk('t1', MiB, t)).toBe(true);
  });

  it('a clock set back stops no tab for longer', () => {
    const t = 10_000_000;
    expect(pageBytesOk('t1', 8 * MiB, t)).toBe(true);
    // An hour back: nothing saved up meanwhile, but not an hour owed either.
    expect(pageBytesOk('t1', 1, t - 3_600_000)).toBe(false);
    expect(pageBytesOk('t1', MiB, t - 3_600_000 + 500)).toBe(true);
  });

  it('resetPageRate fills every tab again', () => {
    expect(pageBytesOk('t1', 8 * MiB, 1)).toBe(true);
    resetPageRate();
    expect(pageBytesOk('t1', 8 * MiB, 1)).toBe(true);
  });
});

// Audit A2-L45 (round 3): the byte budget still let a page send its small messages by the ten thousand a second.
describe('pageCountOk', () => {
  beforeEach(() => resetPageRate());
  /** How many of `n` messages from `tab` at `now` may be read. */
  const take = (tab: string, n: number, now: number) => Array.from({ length: n }, () => pageCountOk(tab, now)).filter(Boolean).length;

  it('1,200 at once, then 300 a second, per tab', () => {
    const t = 1_000_000;
    expect(take('t1', 1_500, t)).toBe(1_200);
    // Another tab has its own.
    expect(take('t2', 10, t)).toBe(10);
    // A tenth of a second later: 30 more, and no more than that.
    expect(take('t1', 100, t + 100)).toBe(30);
    // A second later: 300.
    expect(take('t1', 1_000, t + 1_100)).toBe(300);
    // Never more than 1,200 saved up.
    expect(take('t1', 5_000, t + 600_000)).toBe(1_200);
  });

  it('a message turned away costs nothing', () => {
    const t = 1_000_000;
    expect(take('t1', 1_200, t)).toBe(1_200);
    expect(take('t1', 10_000, t)).toBe(0);
    // 10 ms later: the 3 the window gave back, as if nothing had been turned away.
    expect(take('t1', 10, t + 10)).toBe(3);
  });

  it('an honest page all passes: 120 a second, twice the most it sends, for a minute', () => {
    let now = 1_000_000;
    let read = 0;
    for (let i = 0; i < 120 * 60; i++) {
      now += 1000 / 120;
      if (pageCountOk('t1', now)) read += 1;
    }
    expect(read).toBe(120 * 60);
  });

  it('apart from the byte budget', () => {
    const t = 1_000_000;
    expect(take('t1', 1_200, t)).toBe(1_200);
    expect(pageBytesOk('t1', 8 * 1024 * 1024, t)).toBe(true);
    expect(pageCountOk('t1', t)).toBe(false);
  });

  it('a clock set back stops no tab for longer', () => {
    const t = 10_000_000;
    expect(take('t1', 1_200, t)).toBe(1_200);
    // An hour back: nothing saved up meanwhile, but not an hour owed either.
    expect(pageCountOk('t1', t - 3_600_000)).toBe(false);
    expect(take('t1', 10, t - 3_600_000 + 10)).toBe(3);
  });

  it('resetPageRate fills every tab again', () => {
    expect(take('t1', 1_200, 1)).toBe(1_200);
    resetPageRate();
    expect(take('t1', 1_200, 1)).toBe(1_200);
  });
});

// Audit A2-L45 (round 3 review): on iOS a page's own pushState and replaceState come as onLoad, and a page can post that
// report itself as often as it likes; each onLoad wrote the recent sites whole and asked the page for its name.
describe('pageLoadOk', () => {
  beforeEach(() => resetPageRate());
  /** How many of `n` onLoads of `tab` at `now` count. */
  const take = (tab: string, n: number, now: number) => Array.from({ length: n }, () => pageLoadOk(tab, now)).filter(Boolean).length;

  it('1,200 at once, then 300 a second, per tab', () => {
    const t = 1_000_000;
    expect(take('t1', 5_000, t)).toBe(1_200);
    // Another tab has its own.
    expect(take('t2', 10, t)).toBe(10);
    // A second later: 300, and no more than that.
    expect(take('t1', 1_000, t + 1_000)).toBe(300);
    // Never more than 1,200 saved up.
    expect(take('t1', 5_000, t + 600_000)).toBe(1_200);
  });

  it('a bucket of its own: the page\'s messages and its onLoads do not spend each other\'s', () => {
    const t = 1_000_000;
    expect(take('t1', 1_200, t)).toBe(1_200);
    expect(pageLoadOk('t1', t)).toBe(false);
    expect(pageCountOk('t1', t)).toBe(true);
    for (let i = 0; i < 1_199; i++) pageCountOk('t1', t);
    expect(pageCountOk('t1', t)).toBe(false);
    expect(pageLoadOk('t2', t)).toBe(true);
  });

  it('an honest 60 Hz page that moves itself on every frame is never cut: each onLoad here, and its name in the other bucket', () => {
    let now = 1_000_000;
    let loads = 0;
    let names = 0;
    for (let i = 0; i < 60 * 25; i++) {
      now += 1000 / 60;
      if (pageLoadOk('t1', now)) loads += 1;
      // Its name, answered at each onLoad, is counted in the other bucket.
      if (pageCountOk('t1', now)) names += 1;
    }
    expect([loads, names]).toEqual([60 * 25, 60 * 25]);
  });

  it('resetPageRate fills every tab again', () => {
    expect(take('t1', 1_200, 1)).toBe(1_200);
    resetPageRate();
    expect(take('t1', 1_200, 1)).toBe(1_200);
  });
});
