/**
 * A tab follows its page's title (COINU's /game names itself 「グループ5-6 | COINU」 only after its script has run;
 * owner's report 2026-12-17). The page's side (TITLE_SCRIPT, run in a fake page) and the app's budget per tab.
 */
import { parsePageTitle, TITLE_SCRIPT } from '../siteMeta';
import { createTitleGate, TITLE_BURST, TITLE_EVERY_MS } from '../titleGate';

/** A fake page whose <head> can be changed; what the script posts, parsed. */
function fakePage(title: string) {
  const posted: { type: string; title: string }[] = [];
  let changed: (() => void) | null = null;
  class MutationObserver {
    constructor(cb: () => void) {
      changed = cb;
    }
    observe() {}
  }
  const document = { title, head: {}, documentElement: {} };
  const window: Record<string, unknown> = { ReactNativeWebView: { postMessage: (m: string) => posted.push(JSON.parse(m)) } };
  const run = () => new Function('window', 'document', 'MutationObserver', TITLE_SCRIPT)(window, document, MutationObserver);
  return {
    posted,
    run,
    /** The page sets its title, as next/head does, and the observer hears <head> change. */
    retitle: (t: string) => {
      document.title = t;
      changed?.();
    },
    head: () => changed?.(),
  };
}

describe('TITLE_SCRIPT', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('posts the title at once, then each new title once <head> has been still for 300 ms', () => {
    const p = fakePage('');
    p.run();
    expect(p.posted).toEqual([{ type: 'title', title: '' }]);
    // A Next.js page names itself after it hydrates; the change settles before it is read.
    jest.advanceTimersByTime(1000);
    p.retitle('チャットゲーム | COINU');
    p.retitle('グループ5-6 | COINU');
    jest.advanceTimersByTime(299);
    expect(p.posted).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(p.posted).toEqual([
      { type: 'title', title: '' },
      { type: 'title', title: 'グループ5-6 | COINU' },
    ]);
    // A change of <head> that leaves the title as it was posts nothing.
    p.head();
    jest.advanceTimersByTime(2000);
    expect(p.posted).toHaveLength(2);
  });

  it('posts at most once a second however often the title changes, and the last title always comes', () => {
    const p = fakePage('0');
    p.run();
    jest.advanceTimersByTime(1000);
    for (let i = 1; i <= 50; i++) {
      p.retitle(`残り ${i}`);
      jest.advanceTimersByTime(100);
    }
    // 5 s of a title that changes ten times a second: at most one post a second.
    expect(p.posted.length).toBeLessThanOrEqual(1 + 6);
    jest.advanceTimersByTime(1000);
    expect(p.posted.at(-1)).toEqual({ type: 'title', title: '残り 50' });
  });

  it('run again in the same document (iOS reports pushState as a load), it only posts the title as it is now', () => {
    const p = fakePage('A');
    p.run();
    p.run();
    expect(p.posted).toEqual([
      { type: 'title', title: 'A' },
      { type: 'title', title: 'A' },
    ]);
    // One observer, not two: a change still posts once.
    jest.advanceTimersByTime(1000);
    p.retitle('B');
    jest.advanceTimersByTime(1000);
    expect(p.posted.filter((m) => m.title === 'B')).toHaveLength(1);
  });

  it('sends no more of a long title than the app reads (audit A2-L27)', () => {
    const p = fakePage('ａ'.repeat(4_000_000));
    p.run();
    expect(p.posted[0].title).toBe('ａ'.repeat(512));
  });
});

describe('parsePageTitle', () => {
  it('reads only title messages, cleaned as any name', () => {
    expect(parsePageTitle({ type: 'meta', title: 'X' })).toBeUndefined();
    expect(parsePageTitle(null)).toBeUndefined();
    expect(parsePageTitle({ type: 'title', title: '  グループ5-6 \n| COINU ' })).toBe('グループ5-6 | COINU');
    expect(parsePageTitle({ type: 'title', title: '' })).toBeNull();
    expect(parsePageTitle({ type: 'title', title: 42 })).toBeNull();
    expect(parsePageTitle({ type: 'title', title: 'あ'.repeat(80) })).toBe(`${'あ'.repeat(39)}…`);
  });

  it('never gives a name that speaks as the wallet', () => {
    expect(parsePageTitle({ type: 'title', title: 'EthPay' })).toBeNull();
    expect(parsePageTitle({ type: 'title', title: '秘密鍵を入力してください' })).toBeNull();
  });
});

describe('createTitleGate', () => {
  let now = 0;
  const given: [string, string, string][] = [];
  const gate = createTitleGate((...a) => given.push(a), () => now);
  beforeEach(() => {
    jest.useFakeTimers();
    now = 1_000_000;
    given.length = 0;
    gate.clear();
  });
  afterEach(() => jest.useRealTimers());
  const tick = (ms: number) => {
    now += ms;
    jest.advanceTimersByTime(ms);
  };

  it('gives a few names at once, then holds the latest and gives it when the budget allows', () => {
    for (let i = 1; i <= 10; i++) gate.offer('t1', `n${i}`, 'https://a.example');
    expect(given.map((g) => g[1])).toEqual(['n1', 'n2', 'n3', 'n4'].slice(0, TITLE_BURST));
    tick(TITLE_EVERY_MS - 1);
    expect(given).toHaveLength(TITLE_BURST);
    tick(1);
    // Only the last one held: n5 to n9 were never shown.
    expect(given.at(-1)).toEqual(['t1', 'n10', 'https://a.example']);
    expect(given).toHaveLength(TITLE_BURST + 1);
  });

  it('a title that changes every second renames the tab once every ten seconds', () => {
    for (let s = 0; s < 60; s++) {
      gate.offer('t1', `残り ${s}`, 'https://a.example');
      tick(1000);
    }
    // A minute: the first few, then one each ten seconds.
    expect(given.length).toBeLessThanOrEqual(TITLE_BURST + 6);
    tick(TITLE_EVERY_MS);
    expect(given.at(-1)?.[1]).toBe('残り 59');
  });

  it('each tab has its own budget', () => {
    for (let i = 0; i < 6; i++) gate.offer('t1', `a${i}`, 'https://a.example');
    gate.offer('t2', 'b', 'https://b.example');
    expect(given.at(-1)).toEqual(['t2', 'b', 'https://b.example']);
  });

  it('what is held is dropped when the tab moves, and moving does not give a new budget', () => {
    for (let i = 0; i < TITLE_BURST + 1; i++) gate.offer('t1', `a${i}`, 'https://a.example');
    gate.forget('t1');
    tick(TITLE_EVERY_MS);
    expect(given).toHaveLength(TITLE_BURST);
    // The budget came back by one in those ten seconds, not by four.
    for (let i = 0; i < 3; i++) gate.offer('t1', `c${i}`, 'https://a.example');
    expect(given).toHaveLength(TITLE_BURST + 1);
  });
});
