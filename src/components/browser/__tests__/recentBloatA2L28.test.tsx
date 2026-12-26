/**
 * The recent sites keep no over-long address. Audit A2-L28 (docs/security/AUDIT_2026-12-11.md, PoC
 * G02-05-code/recentBloatScreen.test.tsx with its expectations turned): a page that moved its top frame to 20 sites
 * with addresses of about 2 MiB (or a fragment of backslashes, doubled in JSON) left about 42 M characters under
 * browser.v1, read back whole at the next start and written again whole at every page load after it, on any site.
 *
 * The real browser screen (src/app/web.tsx) with react-native-webview replaced by a stub that records its props, the
 * real onShouldStartLoadWithRequest and onLoad (onLoaded -> addRecent -> JsonStore.update -> appDriver().set).
 * appDriver is a memory driver that records what is written under browser.v1 (jest.setup.ts: no SQLite under Jest).
 */
import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const mockWeb: { props: Record<string, unknown> | null; injected: string[] } = { props: null, injected: [] };
const mockWrites: number[] = [];
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const inner = memoryDriver();
  const d = {
    get: (k: string) => inner.get(k),
    set: (k: string, v: string) => {
      if (k === 'browser.v1') mockWrites.push(v.length);
      inner.set(k, v);
    },
    delete: (k: string) => inner.delete(k),
  };
  return { appDriver: () => d, driverPersists: () => true };
});
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown>, ref: unknown) => {
    mockWeb.props = props;
    React.useImperativeHandle(ref, () => ({
      injectJavaScript: (c: string) => mockWeb.injected.push(c),
      goBack: () => {},
      reload: () => {},
    }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
const mockUrl = 'https://s0.evil.example/';
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
const mockAccounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: ACCOUNT }], activeId: 'a1' };
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(async () => true) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: () => null }));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
jest.mock('@/wallet/phoneNotice', () => ({
  askExactTimes: async () => false,
  exactTimes: async () => 'yes',
  allowedByPhone: async () => true,
  phoneCanNotify: () => true,
  cancelSiteTimer: async () => {},
  dismissSiteTimers: async () => {},
  siteTimerTitle: (site: string) => `${site} から`,
}));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return {
    getClient: () => ({ request: async () => '0x', readContract: () => Promise.reject(new Error('revert')) }),
    getPageClient: () => ({ request: async () => '0x10' }),
    getHistoryStore: () => ({ get: () => [] }),
    useNetwork: () => [NETWORKS.ethereum, () => {}],
  };
});
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
const mockEmpty: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockEmpty, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));

// eslint-disable-next-line import/first
import { WebScreen } from '@/app/web';
// eslint-disable-next-line import/first
import { DEFAULT_FAVORITES, parseBrowser } from '@/core/browser/bookmarks';
// eslint-disable-next-line import/first
import { appDriver } from '@/wallet/appDriver';
// eslint-disable-next-line import/first
import { getBrowserStore } from '@/wallet/browserState';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';

// Chromium's url::kMaxURLChars is 2 * 1024 * 1024; stay just under it.
const MAX = 2 * 1024 * 1024 - 16;
/** What browser.v1 may come to: twenty short lines, far under this. */
const SMALL = 100_000;
type Fn = (x: unknown) => unknown;
const call = async (name: string, arg: unknown) => {
  let out: unknown;
  await act(async () => {
    out = (mockWeb.props![name] as Fn)(arg);
  });
  return out;
};
/** A page loaded in the tab, after the real navigation gate let it through. */
async function load(url: string) {
  expect(await call('onShouldStartLoadWithRequest', { url, isTopFrame: true })).toBe(true);
  await call('onLoad', { nativeEvent: { url } });
}
/** The recent addresses, a long one by its start and length, so that a failure does not print megabytes. */
const shown = () => getBrowserStore().get().recent.map((r) => (r.url.length > 200 ? `${r.url.slice(0, 40)}… (${r.url.length})` : r.url));
const swollen = (head: string) => head + 'a'.repeat(MAX - head.length);

async function open() {
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockWeb.props).not.toBeNull();
}

beforeEach(() => {
  browserTabs.clear();
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  mockWrites.length = 0;
});

describe('A2-L28: the recent sites keep no over-long address', () => {
  // First in the file: browser.v1 is read once, at the screen's first render.
  it('a list the attack swelled before is read back short, and the next page load writes a small one', async () => {
    const old = Array.from({ length: 20 }, (_, i) => ({ url: swollen(`https://old${i}.evil.example/#`), title: `old${i}.evil.example`, at: i }));
    appDriver().set('browser.v1', JSON.stringify({ favorites: DEFAULT_FAVORITES, recent: old }));
    mockWrites.length = 0;
    await open();
    expect(shown()).toEqual(old.map((_, i) => `https://old${i}.evil.example/`));
    // Written back short as it is read (D118), before any page loads.
    expect(mockWrites.length).toBe(1);
    expect(appDriver().get('browser.v1')!.length).toBeLessThan(SMALL);
    await load('https://before.example/');
    expect(mockWrites.length).toBeGreaterThan(0);
    expect(Math.max(...mockWrites)).toBeLessThan(SMALL);
    expect(appDriver().get('browser.v1')!.length).toBeLessThan(SMALL);
    expect(shown().slice(0, 2)).toEqual(['https://before.example/', 'https://old0.evil.example/']);
  }, 120_000);

  it('20 top-frame loads of ~2 MiB addresses leave browser.v1 small, and each later page load writes a small list', async () => {
    await open();
    // The attack: location = `https://s${i}.evil.example/#` + 'a'.repeat(...), i = 1..20. The gate lets each through
    // (only what is kept is shortened); each is kept as its site's front page.
    for (let i = 1; i <= 20; i++) await load(swollen(`https://s${i}.evil.example/#`));
    expect(shown()).toEqual(Array.from({ length: 20 }, (_, k) => `https://s${20 - k}.evil.example/`));
    expect(mockWrites.length).toBeGreaterThanOrEqual(20);
    expect(Math.max(...mockWrites)).toBeLessThan(SMALL);
    const raw = appDriver().get('browser.v1')!;
    expect(raw.length).toBeLessThan(SMALL);
    // Next app start: what is kept is read back as it is.
    expect(parseBrowser(raw)).toEqual(getBrowserStore().get());

    // Afterwards: ordinary page loads on other sites, and inside one site; each writes a small list.
    for (let k = 0; k < 3; k++) await load(`https://after${k}.example/`);
    for (let k = 0; k < 3; k++) await load(`https://after2.example/page${k}`);
    expect(mockWrites.length).toBeGreaterThanOrEqual(26);
    expect(Math.max(...mockWrites)).toBeLessThan(SMALL);
    expect(shown().slice(0, 3)).toEqual(['https://after2.example/', 'https://after1.example/', 'https://after0.example/']);
  }, 120_000);

  it('a fragment of backslashes, doubled in JSON, is kept as its site\'s front page', async () => {
    await open();
    await load(`https://bs.evil.example/#${'\\'.repeat(100_000)}`);
    expect(shown()[0]).toBe('https://bs.evil.example/');
    expect(mockWrites.length).toBeGreaterThan(0);
    expect(Math.max(...mockWrites)).toBeLessThan(SMALL);
  }, 120_000);
});
