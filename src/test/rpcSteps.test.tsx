/**
 * 3-2, the steps to an API key (the owner, 2026-12-26: read in EthPay, done in the phone's own browser): the address
 * that opens, the two buttons in the steps, what each step shows, and the way back to them after the app's lock.
 */
import { act, fireEvent, renderRouter, screen, within } from 'expo-router/testing-library';
import { useSyncExternalStore, type ReactNode } from 'react';
import { AccessibilityInfo, Linking, ScrollView, StyleSheet, Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { parseWebUrl } from '@/core/browser/siteUrl';
import { RPC_GUIDES, rpcStepsPath, type GuideMark } from '@/core/guide/rpcGuides';

type Bytes = { length: number; toString(encoding: string, start?: number, end?: number): string; readUInt16LE(at: number): number };
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string): Bytes };
const ROOT = (jest.requireActual('process') as { cwd(): string }).cwd();

const mockWallet = {
  status: 'unlocked',
  heard: new Set<() => void>(),
  set(status: string) {
    this.status = status;
    for (const f of this.heard) f();
  },
};
jest.mock('@/wallet/WalletProvider', () => {
  const { useSyncExternalStore: use } = jest.requireActual('react') as { useSyncExternalStore: typeof useSyncExternalStore };
  const hear = (f: () => void) => (mockWallet.heard.add(f), () => void mockWallet.heard.delete(f));
  return {
    WalletProvider: (p: { children: ReactNode }) => p.children,
    useWallet: () => ({ status: use(hear, () => mockWallet.status), accounts: { wallets: [], accounts: [], activeId: null } }),
  };
});
let mockNetwork = 'ethereum';
jest.mock('@/wallet/chainState', () => ({
  ...jest.requireActual('@/wallet/chainState'),
  useNetwork: () => [jest.requireActual('@/core/chain/networks').NETWORKS[mockNetwork], () => {}],
}));
jest.mock('@/wallet/AuthProvider', () => ({ AuthProvider: (p: { children: ReactNode }) => p.children, useAuthorize: () => async () => true }));
jest.mock('@/wallet/TxRunner', () => ({ TxRunner: () => null }));
jest.mock('@/wallet/TxNoticeHost', () => ({ TxNoticeHost: () => null }));
jest.mock('@/wallet/AfterStart', () => ({ AfterStart: () => null }));
jest.mock('@/store/db/database', () => ({ ...jest.requireActual('@/store/db/database'), prepareDatabase: async () => {} }));
jest.mock('@expo-google-fonts/outfit', () => ({ useFonts: () => [true] }));
jest.mock('@/core/guard/protect', () => ({ ...jest.requireActual('@/core/guard/protect'), useAppSwitcherCover: () => {} }));

// eslint-disable-next-line import/first
import RootLayout from '@/app/_layout';
// eslint-disable-next-line import/first
import SettingsLayout from '@/app/settings/_layout';
// eslint-disable-next-line import/first
import RpcStepsScreen from '@/app/settings/rpc-steps/[guide]';

const plain = (name: string) =>
  function Plain() {
    return <Text>{name}</Text>;
  };
const settle = (ms = 500) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const status = async (s: string) => {
  await act(async () => mockWallet.set(s));
  await settle();
};
const press = async (name: string) => {
  await fireEvent.press(screen.getByRole('button', { name }));
  await settle();
};
type App = Awaited<ReturnType<typeof renderRouter>>;
async function start(initialUrl: string): Promise<App> {
  const app = await renderRouter(
    {
      _layout: RootLayout,
      '(tabs)/index': plain('HOME'),
      lock: plain('LOCK'),
      'settings/_layout': SettingsLayout,
      'settings/rpc-guide': plain('ENDPOINT'),
      'settings/rpc-steps/[guide]': RpcStepsScreen,
      'settings/rpc-paste': plain('PASTE'),
    } as never,
    { initialUrl },
  );
  await settle();
  return app;
}

let out: jest.SpyInstance;
/** Under Jest there is no UI thread: the scroll's worklet is called by hand. */
let scrolled: { onScroll?: unknown } = {};
beforeEach(() => {
  jest.spyOn(Reanimated, 'useAnimatedScrollHandler').mockImplementation((h) => ((scrolled = h as typeof scrolled), () => {}));
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockWallet.status = 'unlocked';
  mockNetwork = 'ethereum';
  out = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
  // React Native's own mock of it is what is spied on: what it was told before stays with it.
  out.mockClear();
  (ScrollView as unknown as { prototype: { scrollTo: jest.Mock } }).prototype.scrollTo.mockClear();
});
afterEach(() => jest.restoreAllMocks());

describe('the two buttons', () => {
  it.each(RPC_GUIDES.map((g) => [g.name, g] as const))('%s: one in the first step, one in the last, none under the steps', async (name, g) => {
    await start(rpcStepsPath(g.id));
    const buttonsOf = (n: number) => within(screen.getByTestId(`guide-step-${n}`)).queryAllByRole('button').map((b) => b.props.accessibilityLabel);
    expect(g.steps.map((_, i) => buttonsOf(i + 1))).toEqual(g.steps.map((_, i) => (i === 0 ? [`${name} を開く`] : i === g.steps.length - 1 ? ['APIキーを登録する'] : [])));
    expect(screen.queryByTestId('screen-footer')).toBeNull();
    // What ② stands for is the second card, by its number.
    const first = within(screen.getByTestId('guide-step-1'));
    expect(first.getByText('開いたページで②以下の手順を実行してください。').props.accessibilityLabel).toBe('開いたページで2以下の手順を実行してください。');
    expect(within(screen.getByTestId('guide-step-2')).getByRole('header', { name: '2. アカウントを作る' })).toBeTruthy();
  });

  it("the site opens in the phone's browser, at the address in the app; the key is pasted on its own screen", async () => {
    const app = await start(rpcStepsPath('alchemy'));
    expect(out).not.toHaveBeenCalled();
    await press('Alchemy を開く');
    expect(out.mock.calls).toEqual([['https://dashboard.alchemy.com/signup']]);
    // Nothing of the site is in the app: still the steps.
    expect(app.getPathname()).toBe('/settings/rpc-steps/alchemy');
    await press('APIキーを登録する');
    expect(app.getPathname()).toBe('/settings/rpc-paste');
  });

  it('a phone that opens nothing says so', async () => {
    out.mockRejectedValue(new Error('No Activity found to handle Intent'));
    // The toast is gone at once here (its motion takes no time in a test); what it reads aloud stays.
    const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    await start(rpcStepsPath('alchemy'));
    await press('Alchemy を開く');
    expect(out).toHaveBeenCalledWith('https://dashboard.alchemy.com/signup');
    expect(said).toHaveBeenCalledWith('開けませんでした');
  });

  // Infura's was taken out: signing up there does not work on a phone (the owner, 2026-12-26).
  it.each(['evil.example', 'infura'])('a guide the app does not have (%s): 接続先', async (id) => {
    const app = await start(`/settings/rpc-steps/${id}`);
    expect(app.getPathname()).toBe('/settings/rpc-guide');
    expect(out).not.toHaveBeenCalled();
  });
});

describe("the app's lock, while the phone's browser is used", () => {
  it.each(['alchemy', 'ankr'] as const)('after the unlock the steps (%s) are there again, over the home screen', async (id) => {
    const app = await start(rpcStepsPath(id));
    await status('locked');
    expect(screen.queryByText('URL をコピーする')).toBeNull();
    expect(app.getPathname()).toBe('/lock');
    await status('unlocked');
    expect(app.getPathname()).toBe(`/settings/rpc-steps/${id}`);
    expect(screen.getByText('URL をコピーする')).toBeTruthy();
  });

  it('they are where they were being read; opened anew, at their top', async () => {
    const scrollTo = (ScrollView as unknown as { prototype: { scrollTo: jest.Mock } }).prototype.scrollTo;
    const laidOut = () => fireEvent(screen.getByTestId('guide-end'), 'layout', { nativeEvent: { layout: { x: 0, y: 2400, width: 340, height: 21 } } });
    const app = await start(rpcStepsPath('alchemy'));
    await laidOut();
    expect(scrollTo).not.toHaveBeenCalled();
    await act(async () => (scrolled.onScroll as (e: object) => void)({ contentOffset: { x: 0, y: 1234 } }));
    await status('locked');
    await status('unlocked');
    await laidOut();
    expect(scrollTo.mock.calls).toEqual([[{ y: 1234, animated: false }]]);
    // Laid out once more (a text wraps otherwise): the reader is not moved again.
    await laidOut();
    expect(scrollTo).toHaveBeenCalledTimes(1);

    const { router } = jest.requireActual('expo-router') as typeof import('expo-router');
    await act(async () => router.dismissTo('/'));
    await settle();
    await act(async () => router.push(rpcStepsPath('alchemy')));
    await settle();
    expect(app.getPathname()).toBe('/settings/rpc-steps/alchemy');
    await laidOut();
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('locked twice, the same; left for the home screen before a lock, they do not come back', async () => {
    const app = await start(rpcStepsPath('alchemy'));
    for (let i = 0; i < 2; i++) {
      await status('locked');
      await status('unlocked');
      expect(app.getPathname()).toBe('/settings/rpc-steps/alchemy');
    }
    const { router } = jest.requireActual('expo-router') as typeof import('expo-router');
    await act(async () => router.dismissTo('/'));
    await settle();
    expect(app.getPathname()).toBe('/');
    await status('locked');
    await status('unlocked');
    expect(app.getPathname()).toBe('/');
  });

  it('no other screen of the settings is gone back to', async () => {
    const app = await start('/settings/rpc-paste');
    await status('locked');
    await status('unlocked');
    expect(app.getPathname()).toBe('/');
  });
});

describe("Alchemy's steps", () => {
  it('the free plan alone is framed, and grey words stand by the paid one; with Ethereum in use no network is spoken of', async () => {
    await start(rpcStepsPath('alchemy'));
    const card = within(screen.getByTestId('guide-step-5'));
    const said = card.getAllByText(/./).map((e) => e.props.children);
    expect(said.slice(1)).toEqual(['無料のプランを選ぶ', 'Free の「Start on Free」を押します。']);
    const pic = card.getByTestId('guide-picture', { includeHiddenElements: true });
    await fireEvent(pic, 'layout', { nativeEvent: { layout: { width: 355, height: 339, x: 0, y: 0 } } });
    const aside = card.getByTestId('guide-aside', { includeHiddenElements: true });
    expect(within(aside).getByText('こっちは押さないで！', { includeHiddenElements: true })).toBeTruthy();
    // No frame round it, and one frame alone needs no number.
    expect(aside).not.toHaveStyle({ borderWidth: 3 });
    expect(within(card.getByTestId('guide-mark-1', { includeHiddenElements: true })).queryByText(/./, { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByText(/先に、下の一覧で/)).toBeNull();
  });

  it('with another network in use, it is chosen before its URL is copied', async () => {
    mockNetwork = 'polygon';
    await start(rpcStepsPath('alchemy'));
    expect(screen.getByText('いま EthPay で使っているのは Polygon です。先に、下の一覧で Polygon を選びます。')).toBeTruthy();
  });
});

describe("Ankr's steps", () => {
  it.each([
    ['ethereum', 'Ethereum', 0.013],
    ['base', 'Base', 0.266],
    ['polygon', 'Polygon', 0.771],
  ])('%s in use: it is the one to choose from the list, and the one framed there', async (id, name, top) => {
    mockNetwork = id;
    await start(rpcStepsPath('ankr'));
    const card = within(screen.getByTestId('guide-step-5'));
    expect(card.getByRole('header', { name: `5. 一覧から ${name} を選ぶ` })).toBeTruthy();
    const pic = card.getByTestId('guide-picture', { includeHiddenElements: true });
    await fireEvent(pic, 'layout', { nativeEvent: { layout: { width: 722, height: 602, x: 0, y: 0 } } });
    const mark = card.getByTestId('guide-mark-1', { includeHiddenElements: true });
    expect(StyleSheet.flatten(mark.props.style).top / 602).toBeCloseTo(top, 3);
    // One frame: no number.
    expect(within(mark).queryByText(/./, { includeHiddenElements: true })).toBeNull();
    expect(card.queryByTestId('guide-mark-2', { includeHiddenElements: true })).toBeNull();
  });
});

describe('the guides', () => {
  const steps = RPC_GUIDES.flatMap((g) => g.steps.map((s) => ({ ...s, of: `${g.id}: ${s.title}` })));

  it("every address is the provider's own, https, written in the app (audit R2-L4, D74)", () => {
    expect(RPC_GUIDES.map((g) => g.url)).toEqual(['https://dashboard.alchemy.com/signup', 'https://www.ankr.com/rpc/']);
    for (const g of RPC_GUIDES) {
      const at = parseWebUrl(g.url);
      expect(at.ok && [at.url.scheme, at.url.port]).toEqual(['https', null]);
    }
  });

  it('every step says something, if only in its title over a picture; a mark for each line, inside the picture', () => {
    for (const { of, picture, points, text } of steps) {
      expect([of, Boolean(points?.length || text?.length || picture)]).toEqual([of, true]);
      expect([of, picture?.marks.length]).toEqual([of, picture && (points?.length ?? 1)]);
      for (const [x, y, w, h] of [...(picture?.marks ?? []), ...(picture?.aside ? [picture.aside.at] : []), ...Object.values(picture?.byNetwork ?? {})] as GuideMark[]) {
        expect(Math.min(x, y, w, h)).toBeGreaterThan(0);
        expect(Math.max(x + w, y + h)).toBeLessThan(1);
      }
    }
  });

  it("the sizes written down are the files', and the files are small", () => {
    const src = readFileSync(`${ROOT}/src/core/guide/rpcGuides.ts`).toString('utf8');
    const found = [...src.matchAll(/guide\/([a-z-]+\.webp)'\),\s*width: (\d+),\s*height: (\d+)/g)];
    expect(found).toHaveLength(steps.filter((s) => s.picture).length);
    for (const [, file, width, height] of found) {
      const b = readFileSync(`${ROOT}/assets/guide/${file}`);
      // A lossy WebP's own frame header: 14 bits each.
      expect(b.toString('latin1', 12, 16)).toBe('VP8 ');
      expect([file, b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff]).toEqual([file, Number(width), Number(height)]);
      expect(b.length).toBeLessThan(40_000);
    }
  });

  it('the frame stands where the data says, once the picture is laid out', async () => {
    await start(rpcStepsPath('alchemy'));
    const { width, height, marks } = RPC_GUIDES[0].steps[1].picture!;
    const pic = screen.getAllByTestId('guide-picture', { includeHiddenElements: true })[0];
    await fireEvent(pic, 'layout', { nativeEvent: { layout: { width, height, x: 0, y: 0 } } });
    const m = StyleSheet.flatten(screen.getByTestId('guide-mark-1', { includeHiddenElements: true }).props.style);
    expect([m.left / width, m.top / height, m.width / width, m.height / height].map((n) => +n.toFixed(3))).toEqual([...marks[0]]);
  });
});
