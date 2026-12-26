/**
 * A4-L3 (the security review of 2026-12-23): there is one browser screen, never two on top of each other. The tabs are
 * the app's, not a screen's: with two screens the same tab was drawn twice, and the page of the one out of sight could
 * give the page in view its address (the real site's, without the red warning).
 *
 * The app's own root and its real router, with the browser's home, the browser, the history, the check of a link from
 * outside and the notices' host. The wallet is a fixed one, and a stub stands for the web views.
 */
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Text } from 'react-native';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

/** The web views that are drawn now, each with the props it was given last. */
const mockViews = new Map<number, { props: Record<string, unknown>; injected: string[] }>();
let mockNext = 0;
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    const [me] = React.useState(() => ({ n: ++mockNext, props, injected: [] as string[] }));
    me.props = props;
    React.useEffect(() => {
      mockViews.set(me.n, me);
      return () => void mockViews.delete(me.n);
    }, [me]);
    React.useImperativeHandle(ref, () => ({ injectJavaScript: (c: string) => me.injected.push(c), goBack: () => {}, reload: () => {} }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
const mockWallet = {
  status: 'unlocked',
  accounts: { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', icon: 'person', color: 'blue' }], activeId: 'a1' },
  withSigningKey: jest.fn(),
  setActiveAccount: jest.fn(),
};
jest.mock('@/wallet/WalletProvider', () => ({ WalletProvider: (p: { children: ReactNode }) => p.children, useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ AuthProvider: (p: { children: ReactNode }) => p.children, useAuthorize: () => async () => true }));
jest.mock('@/wallet/TxRunner', () => ({ TxRunner: () => null }));
jest.mock('@/store/db/database', () => ({ ...jest.requireActual('@/store/db/database'), prepareDatabase: async () => {} }));
jest.mock('@expo-google-fonts/outfit', () => ({ useFonts: () => [true] }));
jest.mock('@/core/guard/protect', () => ({ ...jest.requireActual('@/core/guard/protect'), useAppSwitcherCover: () => {} }));
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
const mockEmpty: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockEmpty, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'always', subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}), subscribe: () => () => {} }),
}));
jest.mock('@/wallet/siteMetaState', () => ({
  getSiteMeta: () => null,
  useSiteMeta: () => null,
  useSiteMetaReader: () => () => null,
  refreshSiteIcon: async () => {},
  rememberSiteName: () => {},
}));

// eslint-disable-next-line import/first
import RootLayout from '@/app/_layout';
// eslint-disable-next-line import/first
import TabsLayout from '@/app/(tabs)/_layout';
// eslint-disable-next-line import/first
import BrowserHomeScreen from '@/app/(tabs)/browser';
// eslint-disable-next-line import/first
import HistoryScreen from '@/app/history';
// eslint-disable-next-line import/first
import LinkCheck from '@/app/link-check';
// eslint-disable-next-line import/first
import WebRoute from '@/app/web';
// eslint-disable-next-line import/first
import type { TxRecord } from '@/core/activity/activity';
// eslint-disable-next-line import/first
import { allowNotify } from '@/core/provider/siteNotify';
// eslint-disable-next-line import/first
import { getActivityStore } from '@/wallet/activityStore';
// eslint-disable-next-line import/first
import { addressCheck } from '@/wallet/addressCheck';
// eslint-disable-next-line import/first
import { agreeToBrowserNotice, getBrowserNoticeStore } from '@/wallet/browserNotice';
// eslint-disable-next-line import/first
import { toBrowser } from '@/wallet/browserScreen';
// eslint-disable-next-line import/first
import { getBrowserStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs, webParams } from '@/wallet/browserTabs';
// eslint-disable-next-line import/first
import { openSite } from '@/wallet/siteNotice';
// eslint-disable-next-line import/first
import { getNotifySitesStore } from '@/wallet/siteNotifyState';
// eslint-disable-next-line import/first
import { openTx } from '@/wallet/txNotice';

const NEWS = 'https://news.example/';
const SHOP = 'https://shop.example/';
const HASH = `0x${'ab'.repeat(32)}`;
const EXPLORER = `https://polygonscan.com/tx/${HASH}`;

const plain = (name: string) =>
  function Plain() {
    return <Text>{name}</Text>;
  };
type State = { index?: number; routes: { name: string; state?: State }[] };
type App = Awaited<ReturnType<typeof renderRouter>>;
/** The screens on the app's own stack, from the bottom. */
const stack = (app: App): string[] => {
  let s = app.getRouterState() as State;
  while (s.routes.length === 1 && s.routes[0].name === '__root' && s.routes[0].state) s = s.routes[0].state;
  return s.routes.slice(0, (s.index ?? 0) + 1).map((r) => r.name);
};
const settle = (ms = 500) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const press = (el: Parameters<typeof fireEvent.press>[0]) => fireEvent.press(el);
const card = (title: string) => screen.getByRole('link', { name: new RegExp(`^${title}。`) });
const tabs = () => browserTabs.get().tabs.map((t) => t.url);
const inFront = () => browserTabs.get().tabs.find((t) => t.id === browserTabs.get().current)?.url;
/** The addresses of the web views that are drawn, on every screen. */
const drawn = () => [...mockViews.values()].map((v) => (v.props.source as { uri: string }).uri).sort();

async function start(): Promise<App> {
  const app = await renderRouter(
    {
      _layout: RootLayout,
      '(tabs)/_layout': TabsLayout,
      '(tabs)/index': plain('HOME'),
      '(tabs)/browser': BrowserHomeScreen,
      '(tabs)/settings': plain('SETTINGS'),
      history: HistoryScreen,
      'link-check': LinkCheck,
      web: WebRoute,
    } as never,
    { initialUrl: '/browser' },
  );
  await settle();
  return app;
}
/** A transaction on another network than the one in use has ended, and its notice is tapped: the history comes. */
async function historyOver() {
  const record = { id: 'r1', network: 'polygon', from: ME, fn: '送金', site: null, at: Date.now(), state: 'done', nonce: 3, hashes: [HASH], mined: HASH } as unknown as TxRecord;
  await act(async () => getActivityStore().update(() => [record]));
  await act(async () => openTx(record));
  await settle();
}
const explorerLink = () => screen.getByRole('link', { name: /エクスプローラーで見る/ });

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  browserTabs.clear();
  getNotifySitesStore().update(() => []);
  addressCheck.reset();
  addressCheck.mark(['a1'], []);
  agreeToBrowserNotice();
  getBrowserStore().update((d) => ({ ...d, favorites: [NEWS, SHOP].map((url, i) => ({ url, title: ['ニュース', 'お店'][i], at: 0 })) as never }));
});
afterEach(() => jest.restoreAllMocks());

describe('A4-L3: one browser screen', () => {
  it('a card of the home opens the browser over it', async () => {
    const app = await start();
    expect(stack(app)).toEqual(['(tabs)']);
    await press(card('ニュース'));
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    expect(tabs()).toEqual([NEWS]);
    expect(drawn()).toEqual([NEWS]);
  });

  it('a card pressed twice: one browser, one tab', async () => {
    const app = await start();
    const el = card('ニュース');
    await press(el);
    await press(el);
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    expect(tabs()).toEqual([NEWS]);
  });

  it('two cards pressed before anything is drawn again: the first is what opens', async () => {
    const app = await start();
    const [a, b] = [card('ニュース'), card('お店')];
    await act(async () => {
      await press(a);
      await press(b);
    });
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    expect(tabs()).toEqual([NEWS]);
  });

  it('a link of the history that lies over the browser: a tab more in the same browser, which comes back', async () => {
    const app = await start();
    await press(card('ニュース'));
    await settle();
    await historyOver();
    expect(stack(app)).toEqual(['(tabs)', 'web', 'history']);
    await press(explorerLink());
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    expect(tabs()).toEqual([NEWS, EXPLORER]);
    expect(inFront()).toBe(EXPLORER);
    // Each page is drawn once.
    expect(drawn()).toEqual([NEWS, EXPLORER]);
    // And "back" from there leaves the browser.
    await act(async () => router.back());
    await settle();
    expect(stack(app)).toEqual(['(tabs)']);
  });

  it.each([
    ['the address sheet', /^このページのアドレス/, 'page-address'],
    ['the panel of the open tabs', /^開いているタブ/, 'panel-outline'],
  ])('no sheet of the page before it stays up: %s', async (_what, button, inside) => {
    const app = await start();
    await press(card('ニュース'));
    await settle();
    await press(screen.getByLabelText(button));
    await settle();
    expect(screen.getByTestId(inside)).toBeTruthy();
    await historyOver();
    await press(explorerLink());
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    expect(inFront()).toBe(EXPLORER);
    expect(screen.queryByTestId(inside)).toBeNull();
  });

  it('the same link pressed twice: one tab', async () => {
    const app = await start();
    await press(card('ニュース'));
    await settle();
    await historyOver();
    const el = explorerLink();
    await press(el);
    await press(el);
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    expect(tabs()).toEqual([NEWS, EXPLORER]);
  });

  it('with no browser under it the history stays, and the browser comes over it', async () => {
    const app = await start();
    await historyOver();
    await press(explorerLink());
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'history', 'web']);
    expect(tabs()).toEqual([EXPLORER]);
    await act(async () => router.back());
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'history']);
    // Opened again: a new browser, a tab more.
    await press(explorerLink());
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'history', 'web']);
    expect(tabs()).toEqual([EXPLORER, EXPLORER]);
  });

  it('a link from outside the app, over the browser: opened in it, not in a second one', async () => {
    const app = await start();
    await press(card('ニュース'));
    await settle();
    await act(async () => router.push({ pathname: '/link-check', params: { url: SHOP } }));
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web', 'link-check']);
    await press(screen.getByText('開く'));
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    expect(tabs()).toEqual([NEWS, SHOP]);
    expect(drawn()).toEqual([NEWS, SHOP]);
  });

  it('what the page under the history asked for is told no when another page comes in front of it', async () => {
    const app = await start();
    await press(card('ニュース'));
    await settle();
    const news = [...mockViews.values()][0];
    await historyOver();
    const id = 'a1b2c3d4e5f6a7b8c9d0e1f2:1';
    await act(async () => {
      (news.props.onMessage as (e: unknown) => void)({ nativeEvent: { url: NEWS, data: JSON.stringify({ type: 'request', id, method: 'eth_requestAccounts', params: [] }) } });
    });
    await settle();
    const answers = () => news.injected.filter((c) => c.includes(id));
    expect(answers()).toEqual([]);
    await press(explorerLink());
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    expect(inFront()).toBe(EXPLORER);
    expect(screen.queryByText('つなぐ')).toBeNull();
    expect(answers()).toHaveLength(1);
    expect(answers()[0]).toContain('4001');
  });

  it("a site's notice, with the browser open under the history and with none open: one browser", async () => {
    getNotifySitesStore().update((l) => allowNotify(l, new URL(SHOP).origin, 1));
    const app = await start();
    await press(card('ニュース'));
    await settle();
    await historyOver();
    await act(async () => openSite({ url: SHOP }));
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    expect(tabs()).toEqual([NEWS, SHOP]);
    // A link of the history again, now in the same browser; then the browser is left.
    await historyOver();
    await press(explorerLink());
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    await act(async () => router.back());
    await settle();
    expect(stack(app)).toEqual(['(tabs)']);
    await act(async () => openSite({ url: SHOP }));
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    expect(tabs()).toEqual([NEWS, SHOP, EXPLORER]);
    expect(inFront()).toBe(SHOP);
  });

  it('before the notice of the first use is agreed to: one, and what was asked for last opens after it', async () => {
    getBrowserNoticeStore().update(() => ({ agreed: 0, at: 0 }));
    const app = await start();
    await act(async () => toBrowser(router, webParams(NEWS)));
    await settle();
    await historyOver();
    expect(stack(app)).toEqual(['(tabs)', 'web', 'history']);
    await press(explorerLink());
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    // No page is loaded and no tab is opened behind the notice.
    expect(tabs()).toEqual([]);
    expect(drawn()).toEqual([]);
    await act(async () => agreeToBrowserNotice());
    await settle();
    expect(tabs()).toEqual([EXPLORER]);
  });

  it('a link from outside the app, with no browser: the check gives way to it', async () => {
    const app = await start();
    await act(async () => router.push({ pathname: '/link-check', params: { url: SHOP } }));
    await settle();
    await press(screen.getByText('開く'));
    await settle();
    expect(stack(app)).toEqual(['(tabs)', 'web']);
    expect(tabs()).toEqual([SHOP]);
  });
});
