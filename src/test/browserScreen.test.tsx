/**
 * The wallet's browser screen (src/app/web.tsx), rendered with react-native-webview replaced by a stub that
 * records its props, so what the screen asks of the WebView can be checked and a page's messages sent through the
 * real onMessage. Fixes from docs/security (browser-links.md).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { renderWithTheme } from '@/test/render';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const mockWeb: { props: Record<string, unknown> | null; injected: string[] } = { props: null, injected: [] };
// Knows no address (audit M16): a recipient is someone the owner has not sent to.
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
let mockUrl = 'https://example.com/';
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: mockUrl }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
// A second address, from a key brought in (a public development key's address, Hardhat/Foundry).
const mockAccounts = {
  wallets: [{ id: 'wk', kind: 'privateKey', backup: 'imported', createdAt: 1 }],
  accounts: [
    { id: 'a1', name: 'メイン', address: ACCOUNT },
    { id: 'k1', walletId: 'wk', name: 'もらった鍵', address: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' },
  ],
  activeId: 'a1',
};
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockAuthorize = jest.fn(async (..._a: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
const mockSheet: { onSelect?: (id: string) => void } = {};
jest.mock('@/components/browser/WalletSheet', () => ({
  WalletSheet: (p: { onSelect: (id: string) => void }) => {
    mockSheet.onSelect = p.onSelect;
    return null;
  },
}));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
jest.mock('@/wallet/phoneNotice', () => ({ askExactTimes: async () => false, exactTimes: async () => 'yes' }));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return { getClient: () => ({ request: async () => '0x' }), useNetwork: () => [NETWORKS.ethereum, () => {}] };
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

async function open(url = 'https://example.com/') {
  mockUrl = url;
  mockWeb.props = null;
  mockWeb.injected.length = 0;
  mockToast.mockClear();
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  expect(mockWeb.props).not.toBeNull();
  return mockWeb.props!;
}

describe('R2-M2: no camera or microphone for pages', () => {
  it('the browser tells the WebView to refuse media capture (iOS; Android refuses in the patched library)', async () => {
    const props = await open();
    expect(props.mediaCapturePermissionGrantType).toBe('deny');
  });
});

describe('R2-L1: a page cannot save a file', () => {
  type Download = (e: { nativeEvent: { downloadUrl: string; mimeType?: string; fileName?: string; contentDisposition?: string } }) => void;
  const download = async (props: Record<string, unknown>, e: Parameters<Download>[0]['nativeEvent']) => {
    expect(typeof props.onFileDownload).toBe('function');
    await act(async () => (props.onFileDownload as Download)({ nativeEvent: e }));
  };

  it('a download is refused with a word naming the site, once a minute', async () => {
    const props = await open('https://shop.example/orders');
    await download(props, { downloadUrl: 'https://shop.example/receipt.pdf', mimeType: 'application/pdf' });
    expect(mockToast).toHaveBeenLastCalledWith('shop.example がファイルを保存しようとしました。このブラウザでは保存しません');
    await download(props, { downloadUrl: 'https://shop.example/receipt2.pdf' });
    expect(mockToast).toHaveBeenCalledTimes(1);
  });

  it('an app file is named as one: EthPay updates come only from the store', async () => {
    const props = await open('https://evil.example/');
    await download(props, { downloadUrl: 'https://evil.example/get', fileName: 'EthPay-update.apk' });
    expect(mockToast).toHaveBeenLastCalledWith('evil.example がアプリのファイルを入れようとしました。EthPay の更新はストアからだけ届きます');
  });

  it('A2-L8: an app file named in a header Android could not read is named as one too', async () => {
    const props = await open('https://evil.example/');
    // The patched WebView gives no name when the header's filename* has a bad escape, and the header as it came.
    await download(props, { downloadUrl: 'https://evil.example/get', fileName: '', contentDisposition: "attachment; filename*=UTF-8''EthPay-update.apk%" });
    expect(mockToast).toHaveBeenLastCalledWith('evil.example がアプリのファイルを入れようとしました。EthPay の更新はストアからだけ届きます');
  });
});

describe('M6: only the top document, with the provider\'s own ids, reaches the wallet', () => {
  const SID = 'a1b2c3d4e5f6a7b8c9d0e1f2';
  const say = async (props: Record<string, unknown>, data: unknown, url = 'https://example.com/') => {
    await act(async () => {
      (props.onMessage as (e: unknown) => void)({ nativeEvent: { data: JSON.stringify(data), url } });
      await Promise.resolve();
    });
  };

  it('a request with an id the provider would not make (as an iframe would guess one) is not answered', async () => {
    const props = await open();
    await say(props, { type: 'request', id: 1, method: 'eth_chainId', params: [] });
    await say(props, { type: 'request', id: '1', method: 'eth_chainId', params: [] });
    expect(mockWeb.injected.filter((c) => c.includes('__ethpay.resolve'))).toEqual([]);
    await say(props, { type: 'request', id: `${SID}:1`, method: 'eth_chainId', params: [] });
    expect(mockWeb.injected.filter((c) => c.includes('__ethpay.resolve'))).toEqual([`window.__ethpay && window.__ethpay.sid === "${SID}" && window.__ethpay.resolve("${SID}:1", "0x1"); true;`]);
  });

  it('D60: the WebView\'s own word that it has no bridge puts up a banner; a page cannot say it', async () => {
    const props = await open();
    await say(props, { type: 'ethpay-no-bridge' });
    expect(screen.queryByText(/WebView が古いため/)).toBeNull();
    await say(props, { type: 'ethpay-no-bridge' }, 'ethpay:no-bridge');
    expect(screen.getByText('この端末の WebView が古いため、サイトとつなげません。Play ストアで Android System WebView を更新してください')).toBeTruthy();
  });
});

describe('M4 (0-2): a page whose address names no site is asked nothing and given nothing', () => {
  it('a request from an address with a user name is refused with 4100, before any sheet', async () => {
    const props = await open('https://jpyc.co.jp@evil.example/');
    const id = 'a1b2c3d4e5f6a7b8c9d0e1f2:1';
    await act(async () => {
      (props.onMessage as (e: unknown) => void)({
        nativeEvent: { data: JSON.stringify({ type: 'request', id, method: 'eth_requestAccounts', params: [] }), url: 'https://jpyc.co.jp@evil.example/' },
      });
      await Promise.resolve();
    });
    expect(mockWeb.injected.filter((c) => c.includes('__ethpay.reject'))).toEqual([`window.__ethpay && window.__ethpay.sid === "${id.split(':')[0]}" && window.__ethpay.reject("${id}", 4100, "This page cannot use the wallet."); true;`]);
    expect(screen.queryByText('つなぐ')).toBeNull();
  });
});

describe('L6: a page opens no app on its own', () => {
  type Nav = (r: { url: string; isTopFrame?: boolean }) => boolean;
  const nav = async (props: Record<string, unknown>, url: string, isTopFrame?: boolean) => {
    let ok = true;
    await act(async () => {
      ok = (props.onShouldStartLoadWithRequest as Nav)({ url, isTopFrame });
    });
    return ok;
  };

  it('every navigation comes to the app (originWhitelist *); ethpay://, intent: and other apps are not loaded', async () => {
    const props = await open('https://evil.example/');
    expect(props.originWhitelist).toEqual(['*']);
    for (const u of ['ethpay://manage/limits', 'ethpay://send/confirm', 'exp+ethpay://x', 'intent://scan/#Intent;scheme=ethpay;end', 'wc:abc@2', 'javascript:alert(1)'])
      expect(await nav(props, u)).toBe(false);
    expect(await nav(props, 'data:text/html,hi')).toBe(false);
    expect(await nav(props, 'data:text/html,hi', false)).toBe(true);
    expect(await nav(props, 'https://example.com/next')).toBe(true);
    expect(screen.queryByText(/ほかのアプリ/)).toBeNull();
  });

  it('mail and phone are asked about first (D61); "やめる" opens nothing, "開く" opens it', async () => {
    const { Linking } = jest.requireActual('react-native') as typeof import('react-native');
    const opened = jest.spyOn(Linking, 'openURL').mockImplementation(async () => {});
    const props = await open('https://shop.example/contact');
    expect(await nav(props, 'mailto:help@shop.example')).toBe(false);
    expect(screen.getByText('shop.example が、ほかのアプリ（メール）を開こうとしています')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('やめる')));
    expect(opened).not.toHaveBeenCalled();
    expect(await nav(props, 'tel:0120000000')).toBe(false);
    expect(screen.getByText('shop.example が、ほかのアプリ（電話）を開こうとしています')).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByText('開く')));
    expect(opened).toHaveBeenCalledWith('tel:0120000000');
    opened.mockRestore();
  });

  it('after three refusals within a minute, the site asks no more for a while', async () => {
    const props = await open('https://spam.example/');
    for (let i = 0; i < 3; i++) {
      await nav(props, 'mailto:a@spam.example');
      await act(async () => fireEvent.press(screen.getByText('やめる')));
    }
    await nav(props, 'mailto:a@spam.example');
    expect(screen.queryByText(/ほかのアプリ/)).toBeNull();
  });

  it('an address with a user name is not loaded, and the owner is told once', async () => {
    const props = await open('https://example.com/');
    expect(await nav(props, 'https://jpyc.co.jp@evil.example/')).toBe(false);
    expect(await nav(props, 'https://jpyc.co.jp@evil.example/')).toBe(false);
    expect(mockToast.mock.calls.filter(([t]) => t === 'ユーザー名の入ったアドレスは開けません')).toHaveLength(1);
  });
});

describe('M5: the address, the lock and the connection are those of the page that loaded', () => {
  type Fn = (x: unknown) => void;
  const call = async (name: string, arg: unknown) => {
    await act(async () => (mockWeb.props![name] as Fn)(arg));
  };
  // The domain is not written in the bar (2026-12-11): the address button says it to a screen reader.
  const barDomain = () => /^このページのアドレス：([^。]+)/.exec(screen.getByRole('button', { name: /^このページのアドレス/ }).props.accessibilityLabel as string)?.[1];
  const tabUrl = () => {
    const { browserTabs } = jest.requireActual('@/wallet/browserTabs') as typeof import('@/wallet/browserTabs');
    const s = browserTabs.get();
    return s.tabs.find((x) => x.id === s.current)?.url;
  };

  it('a load on another site is only "loading" until it has loaded (iOS reports a start a page can stop)', async () => {
    await open('https://evil.example/');
    expect(barDomain()).toBe('evil.example');
    mockWeb.injected.length = 0;
    await call('onNavigationStateChange', { url: 'https://app.uniswap.org/', loading: true, canGoBack: true, title: '' });
    expect(barDomain()).toBe('evil.example');
    expect(tabUrl()).toBe('https://evil.example/');
    expect(screen.getByLabelText('このページのアドレス：evil.example。読み込み中')).toBeTruthy();
    expect(mockWeb.injected.filter((c) => c.includes('setState'))).toEqual([]);
    await call('onLoad', { nativeEvent: { url: 'https://app.uniswap.org/' } });
    expect(barDomain()).toBe('uniswap.org');
    expect(tabUrl()).toBe('https://app.uniswap.org/');
    expect(screen.getByLabelText('このページのアドレス：uniswap.org')).toBeTruthy();
    expect(mockWeb.injected.filter((c) => c.includes('setState'))).toHaveLength(1);
  });

  it('a move within the same site (pushState) moves the address at once', async () => {
    await open('https://chat.example/');
    await call('onNavigationStateChange', { url: 'https://chat.example/room/2', loading: true, canGoBack: true, title: '' });
    expect(tabUrl()).toBe('https://chat.example/room/2');
  });

  it('a failed load leaves the tab where it was, and says so', async () => {
    await open('https://evil.example/');
    // The page is there: the phone has reported its commit (with none, its place says so instead: browserIosMissing).
    await call('onLoadStart', { nativeEvent: { url: 'https://evil.example/', mainDocumentURL: 'https://evil.example/' } });
    await call('onNavigationStateChange', { url: 'https://app.uniswap.org/', loading: true, canGoBack: true, title: '' });
    await call('onError', { nativeEvent: { url: 'https://app.uniswap.org/' } });
    expect(barDomain()).toBe('evil.example');
    expect(screen.getByLabelText('このページのアドレス：evil.example')).toBeTruthy();
    expect(mockToast).toHaveBeenCalledWith('ページを開けませんでした');
  });

  it('a load that never ends is forgotten after 15 s', async () => {
    await open('https://evil.example/');
    // Only the clocks: promises (and React's work behind act) still run.
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    try {
      await call('onNavigationStateChange', { url: 'https://app.uniswap.org/', loading: true, canGoBack: true, title: '' });
      expect(screen.getByLabelText('このページのアドレス：evil.example。読み込み中')).toBeTruthy();
      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
      expect(screen.getByLabelText('このページのアドレス：evil.example')).toBeTruthy();
      expect(tabUrl()).toBe('https://evil.example/');
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('M5: the page the tab is going to, once it speaks, is the one shown', () => {
  type Fn = (x: unknown) => void;
  const call = async (name: string, arg: unknown) => {
    await act(async () => (mockWeb.props![name] as Fn)(arg));
  };
  const say = (url: string) =>
    call('onMessage', { nativeEvent: { data: JSON.stringify({ type: 'request', id: 'a1b2c3d4e5f6a7b8c9d0e1f2:7', method: 'eth_chainId', params: [] }), url } });
  const tabUrl = () => {
    const { browserTabs } = jest.requireActual('@/wallet/browserTabs') as typeof import('@/wallet/browserTabs');
    const s = browserTabs.get();
    return s.tabs.find((x) => x.id === s.current)?.url;
  };

  it('a message from the old site changes nothing; one from the site it is going to moves the tab there', async () => {
    await open('https://evil.example/');
    await call('onNavigationStateChange', { url: 'https://app.uniswap.org/swap', loading: true, canGoBack: true, title: '' });
    await say('https://evil.example');
    expect(tabUrl()).toBe('https://evil.example/');
    await say('https://app.uniswap.org');
    expect(tabUrl()).toBe('https://app.uniswap.org/swap');
    expect(screen.getByLabelText('このページのアドレス：uniswap.org')).toBeTruthy();
  });
});

describe('R2-L9: putting an address brought in from outside in use, from the browser', () => {
  it('asks nothing (owner, 2026-12-23): the wallet sheet marks it', async () => {
    await open();
    mockAuthorize.mockClear();
    await act(async () => {
      mockSheet.onSelect?.('k1');
    });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockWallet.setActiveAccount).toHaveBeenCalledWith('k1');
  });
});

describe('A2-M9: an address the app never loads is never taken as the page that loaded', () => {
  type Fn = (x: unknown) => void;
  const call = async (name: string, arg: unknown) => {
    await act(async () => (mockWeb.props![name] as Fn)(arg));
  };
  const tabUrl = () => {
    const { browserTabs } = jest.requireActual('@/wallet/browserTabs') as typeof import('@/wallet/browserTabs');
    const s = browserTabs.get();
    return s.tabs.find((x) => x.id === s.current)?.url;
  };

  // Here no gate on commits applies (iOS): what the screen itself does with such an end. From the proofs of concept
  // docs/security/poc/2026-12-11/tests/F04-03-code and F04-03-impact, with their expectations turned.
  it('the end of a refused link (another app, a host-shaped scheme, no address) leaves a connected site as it was', async () => {
    const { getSitesStore } = jest.requireActual('@/wallet/browserState') as typeof import('@/wallet/browserState');
    const { connectSite } = jest.requireActual('@/core/provider/sites') as typeof import('@/core/provider/sites');
    getSitesStore().update((l) => connectSite(l, 'https://dapp.example', ACCOUNT, Date.now()));
    try {
      await open('https://dapp.example/');
      mockWeb.injected.length = 0;
      for (const to of ['mailto:help@dapp.example', 'app.uniswap.org:443', '']) {
        await call('onLoad', { nativeEvent: { url: to } });
        expect(tabUrl()).toBe('https://dapp.example/');
      }
      // The page is not told it has no account, and the site is still shown as itself, connected.
      expect(mockWeb.injected.filter((c) => c.includes('__ethpay.setState'))).toEqual([]);
      expect(screen.getByLabelText('このページのアドレス：dapp.example')).toBeTruthy();
      expect(screen.getByLabelText('ウォレット。このサイトにつないでいます')).toBeTruthy();
    } finally {
      // Inside act: the screen is still drawn and hears the store (cross-lane review).
      await act(async () => getSitesStore().update(() => []));
    }
  });
});
