/**
 * Audit A2-L7: a page that keeps opening new sites (subdomains, with no tap) could leave a native icon read hanging
 * for every one of them (JS stopped waiting after 10 s, the read went on), until the IO threads the RPC's answers need
 * were all taken. Now no more than six native reads are alive at once, and a place is given back only when the native
 * read ends. A tab's page holds two places at most and keeps four downloads waiting at most; the app's own (a
 * bookmark's tile, a token's logo) go first. (Adapted from the audit's PoC F14-02,
 * docs/security/poc/2026-12-11/tests/F14-02-code/abandoned.test.ts.)
 */
import type { IconLink } from '@/core/browser/siteIcon';
import { tokenIconUrl } from '@/core/tokens/icon';
import { memoryDriver } from '@/store/settings/drivers';

type Guard = { calls: string[]; pending: ((v: unknown) => void)[] };

/** Fresh modules: the real downloadImage, siteMetaState and tokenIconState, and a native read that ends only when told to. */
function load() {
  let mods!: {
    downloadImage: typeof import('../downloadImage').downloadImage;
    refreshSiteIcon: typeof import('../siteMetaState').refreshSiteIcon;
    refreshTokenIcon: typeof import('../tokenIconState').refreshTokenIcon;
    guard: Guard;
  };
  jest.isolateModules(() => {
    const guard: Guard = { calls: [], pending: [] };
    jest.doMock('../../../modules/ethpay-guard', () => ({
      __esModule: true,
      default: {
        downloadImage: jest.fn((url: string) => {
          guard.calls.push(url);
          return new Promise((resolve) => guard.pending.push(resolve));
        }),
      },
    }));
    const driver = memoryDriver();
    jest.doMock('../appDriver', () => ({ appDriver: () => driver }));
    const token = jest.requireActual('../tokenIconState') as typeof import('../tokenIconState');
    token.provideTokenIconStorage(() => driver);
    mods = {
      downloadImage: (jest.requireActual('../downloadImage') as typeof import('../downloadImage')).downloadImage,
      refreshSiteIcon: (jest.requireActual('../siteMetaState') as typeof import('../siteMetaState')).refreshSiteIcon,
      refreshTokenIcon: token.refreshTokenIcon,
      guard,
    };
  });
  return mods;
}

/** What an attacker's page posts about its icons: four places on hosts that answer a byte at a time. */
const LINKS: IconLink[] = [1, 2, 3, 4].map((i) => ({ href: `https://drip${i}.attacker.example/i.png`, rel: 'icon', sizes: '192x192', type: 'image/png' }));
const PEPE = { id: 'ethereum:0x6982508145454ce325ddbe47a25d4ec3d2311933', symbol: 'PEPE', network: 'ethereum' as const, address: '0x6982508145454ce325ddbe47a25d4ec3d2311933' };
const at = (host: string) => `https://${host}.example/i.png`;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('A2-L7: native icon reads are capped, whatever JS stopped waiting for', () => {
  it('64 new sites at once (the PoC): six native reads, and still six a minute later while none of them ends', async () => {
    const { refreshSiteIcon, guard } = load();
    for (let n = 1; n <= 64; n++) void refreshSiteIcon(`https://s${n}.attacker.example`, LINKS, 1_000);
    await jest.advanceTimersByTimeAsync(0);
    // Before: 64 at once, 128 after 10 s and 384 after a minute, each holding one of the 64 IO threads.
    expect(guard.calls).toHaveLength(6);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(guard.calls).toHaveLength(6);
  });

  it('one page opening 20 new sites holds two native reads at most', async () => {
    const { refreshSiteIcon, guard } = load();
    for (let n = 1; n <= 20; n++) void refreshSiteIcon(`https://s${n}.attacker.example`, LINKS, 1_000, 'tab:t1');
    await jest.advanceTimersByTimeAsync(0);
    expect(guard.calls).toHaveLength(2);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(guard.calls).toHaveLength(2);
  });

  it("meanwhile, a token's logo and a bookmark's tile start at once", async () => {
    const { refreshSiteIcon, refreshTokenIcon, guard } = load();
    for (let n = 1; n <= 20; n++) void refreshSiteIcon(`https://s${n}.attacker.example`, LINKS, 1_000, 'tab:t1');
    await jest.advanceTimersByTimeAsync(0);
    void refreshTokenIcon(PEPE, 1_000);
    void refreshSiteIcon('https://saved.example.org', undefined, 1_000);
    await jest.advanceTimersByTimeAsync(0);
    expect(guard.calls.slice(2)).toEqual([tokenIconUrl(1, PEPE.address), 'https://saved.example.org/apple-touch-icon.png']);
  });

  it("when places are short, the app's own go first, then the tabs take turns, two places each at most", async () => {
    const { downloadImage, guard } = load();
    for (let i = 0; i < 6; i++) void downloadImage(at(`a${i}`), { maxBytes: 1000 });
    for (const x of ['x1', 'x2', 'x3']) void downloadImage(at(x), { maxBytes: 1000, source: 'tab:t1' });
    for (const y of ['y1', 'y2']) void downloadImage(at(y), { maxBytes: 1000, source: 'tab:t2' });
    void downloadImage(at('logo'), { maxBytes: 1000 });
    await jest.advanceTimersByTimeAsync(0);
    expect(guard.calls).toHaveLength(6);
    // The six end one after another: each place that comes free goes to the next in turn.
    for (let i = 0; i < 6; i++) {
      guard.pending[i](null);
      await jest.advanceTimersByTimeAsync(0);
    }
    expect(guard.calls.slice(6)).toEqual([at('logo'), at('x1'), at('y1'), at('x2'), at('y2')]);
    // x3 waits on: its tab already holds two.
  });

  it('a tab keeps four downloads waiting: a fifth pushes its oldest out, which gives nothing and is never started', async () => {
    const { downloadImage, guard } = load();
    const got: unknown[] = [];
    const ask = (n: number) => void downloadImage(at(`p${n}`), { maxBytes: 1000, source: 'tab:t1' }).then((v) => (got[n] = v));
    for (let n = 1; n <= 6; n++) ask(n);
    await jest.advanceTimersByTimeAsync(0);
    expect(guard.calls).toEqual([at('p1'), at('p2')]);
    ask(7);
    await jest.advanceTimersByTimeAsync(0);
    expect(got[3]).toBeNull();
    expect(got[4]).toBeUndefined();
    guard.pending[0](null);
    await jest.advanceTimersByTimeAsync(0);
    expect(guard.calls).toEqual([at('p1'), at('p2'), at('p4')]);
  });

  it('a place is given back when the native read ends, and the next one in line starts', async () => {
    const { downloadImage, guard } = load();
    for (let i = 0; i < 6; i++) void downloadImage(at(`a${i}`), { maxBytes: 1000 });
    const next = downloadImage(at('b'), { maxBytes: 1000 });
    await jest.advanceTimersByTimeAsync(0);
    expect(guard.calls).toHaveLength(6);
    guard.pending[0](Uint8Array.of(1));
    await jest.advanceTimersByTimeAsync(0);
    expect(guard.calls[6]).toBe(at('b'));
    guard.pending[6](Uint8Array.of(2));
    expect(await next).toEqual(Uint8Array.of(2));
  });

  it('a read the app stopped waiting for keeps its place; a download with no place in a minute gives nothing and never starts', async () => {
    const { downloadImage, guard } = load();
    const first = Array.from({ length: 6 }, (_, i) => downloadImage(at(`a${i}`), { maxBytes: 1000 }));
    await jest.advanceTimersByTimeAsync(10_000);
    // The app waits no longer than 10 s for any of them.
    expect(await Promise.all(first)).toEqual([null, null, null, null, null, null]);
    let got: unknown = 'waiting';
    void downloadImage(at('late'), { maxBytes: 1000 }).then((v) => (got = v));
    await jest.advanceTimersByTimeAsync(0);
    expect(guard.calls).toHaveLength(6);
    await jest.advanceTimersByTimeAsync(59_999);
    expect(got).toBe('waiting');
    await jest.advanceTimersByTimeAsync(1);
    expect(got).toBeNull();
    // One of the six ends now: the download that gave up is not started after all.
    guard.pending[0](null);
    await jest.advanceTimersByTimeAsync(0);
    expect(guard.calls).not.toContain(at('late'));
  });

  it('a download that waited for a place still has its full time once its read starts', async () => {
    const { downloadImage, guard } = load();
    for (let i = 0; i < 6; i++) void downloadImage(at(`a${i}`), { maxBytes: 1000 });
    let got: unknown = 'waiting';
    void downloadImage(at('b'), { maxBytes: 1000 }).then((v) => (got = v));
    await jest.advanceTimersByTimeAsync(9_000);
    guard.pending[0](null);
    await jest.advanceTimersByTimeAsync(0);
    expect(guard.calls[6]).toBe(at('b'));
    // 18.9 s after it was asked for, 9.9 s into its own read: still waited for.
    await jest.advanceTimersByTimeAsync(9_900);
    expect(got).toBe('waiting');
    guard.pending[6](Uint8Array.of(7));
    await jest.advanceTimersByTimeAsync(0);
    expect(got).toEqual(Uint8Array.of(7));
  });

  it("one site's page as today: its candidates one after the other", async () => {
    const { refreshSiteIcon, guard } = load();
    const job = refreshSiteIcon('https://one.example.org', [], 1_000, 'tab:t1');
    await jest.advanceTimersByTimeAsync(0);
    expect(guard.calls).toEqual(['https://one.example.org/apple-touch-icon.png']);
    guard.pending[0](null);
    await jest.advanceTimersByTimeAsync(0);
    expect(guard.calls).toEqual(['https://one.example.org/apple-touch-icon.png', 'https://one.example.org/favicon.ico']);
    guard.pending[1](null);
    await job;
  });
});
