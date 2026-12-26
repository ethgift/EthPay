/**
 * Audit A2-L32 (PoCs F04-06-code/downloadFlood and F04-06-impact/httpDownloadToasts, docs/security/poc/2026-12-11):
 * a download whose address is not https (http:, blob:, data:) was spoken of every time, from a tab behind and under a
 * request sheet. It now keeps the rule an https one keeps (R2-L1): nothing from a tab behind or under a sheet, and one
 * word a minute for a site. The real browser screen (src/app/web.tsx) with the real judgeDownload and downloadToast;
 * react-native-webview is a stub that keeps each tab's props (by its first address), so a tab behind can be driven too.
 * onFileDownload is what the patched library sends for every download (it saves nothing).
 */
import { act } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { DOWNLOAD_QUIET_MS } from '@/core/browser/download';
import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';

const ACCOUNT = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';

const mockWebs = new Map<string, Record<string, unknown>>();
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: Record<string, unknown> & { source: { uri: string } }, ref: unknown) => {
    const first = React.useRef(props.source.uri);
    mockWebs.set(first.current, props);
    React.useImperativeHandle(ref, () => ({ injectJavaScript: () => {}, goBack: () => {}, reload: () => {} }));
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
const mockAccounts = {
  wallets: [{ id: 'w1', kind: 'mnemonic', backup: 'done', createdAt: 1 }],
  accounts: [{ id: 'a1', walletId: 'w1', name: 'メイン', address: ACCOUNT }],
  activeId: 'a1',
};
const mockWallet = { accounts: mockAccounts, withSigningKey: jest.fn(), setActiveAccount: jest.fn() };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: () => null }));
// The request sheet: which one is up, if any.
const mockReq: { request?: { kind: string; host: string } | null } = {};
jest.mock('@/components/browser/RequestSheet', () => ({
  RequestSheet: (p: { request: { kind: string; host: string } | null }) => {
    mockReq.request = p.request;
    return null;
  },
}));
jest.mock('@/components/browser/TabTreePanel', () => ({ TabTreePanel: () => null }));
jest.mock('@/wallet/phoneNotice', () => ({ askExactTimes: async () => false, exactTimes: async () => 'yes' }));
jest.mock('@/wallet/siteMetaState', () => ({ getSiteMeta: () => null, refreshSiteIcon: async () => {}, rememberSiteName: () => {} }));
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return { getClient: () => ({ request: async () => '0x' }), getPageClient: () => ({ request: async () => '0x' }), useNetwork: () => [NETWORKS.ethereum, () => {}] };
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
import { browserTabs } from '@/wallet/browserTabs';

const clock = testClock();

type Fn = (x: unknown) => unknown;
const call = async (page: string, name: string, arg: unknown) => {
  const props = mockWebs.get(page);
  if (!props) throw new Error(`no WebView for ${page}; have ${[...mockWebs.keys()].join(', ')}`);
  await act(async () => {
    (props[name] as Fn)(arg);
  });
};
const download = (page: string, url: string) => call(page, 'onFileDownload', { nativeEvent: { downloadUrl: url, mimeType: 'application/octet-stream', fileName: 'f.bin' } });
const SAID = (host: string) => `${host} がファイルを保存しようとしました。このブラウザでは保存しません`;

async function open(url: string) {
  mockUrl = url;
  mockWebs.clear();
  await renderWithTheme(<WebScreen /> as ReactNode as never);
  await act(async () => {});
  await call(url, 'onLoad', { nativeEvent: { url } });
}

/** a.example opens b.example in a new tab: b.example is in front, a.example behind. */
async function aBehindB() {
  await open('https://a.example/');
  await call('https://a.example/', 'onOpenWindow', { nativeEvent: { targetUrl: 'https://b.example/' } });
  await act(async () => {});
  await call('https://b.example/', 'onLoad', { nativeEvent: { url: 'https://b.example/' } });
  const s = browserTabs.get();
  expect(s.tabs.find((x) => x.id === s.current)?.url).toBe('https://b.example/');
}

beforeEach(async () => {
  mockToast.mockClear();
  mockReq.request = null;
  await act(async () => browserTabs.clear());
});

describe('A2-L32: a download that is not https keeps the rule an https one keeps', () => {
  it('from the front tab: one word a minute for the site, whatever the address', async () => {
    await open('https://evil.example/');
    for (let i = 0; i < 5; i++) await download('https://evil.example/', `https://evil.example/f${i}`);
    expect(mockToast).toHaveBeenCalledTimes(1);
    // <a download> clicked by script (blob:, data:, no server needed), or a plain http address, right after.
    for (let i = 0; i < 4; i++) await download('https://evil.example/', `blob:https://evil.example/${i}`);
    for (let i = 0; i < 3; i++) await download('https://evil.example/', `data:application/octet-stream;base64,QUJD${i}`);
    for (let i = 0; i < 3; i++) await download('https://evil.example/', `http://evil.example/f${i}`);
    expect(mockToast).toHaveBeenCalledTimes(1);
  });

  it('from the front tab with nothing up, it is still spoken of, with the same words, once a minute', async () => {
    await open('https://shop.example/');
    await download('https://shop.example/', 'http://shop.example/receipt.pdf');
    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenLastCalledWith(SAID('shop.example'));
    await download('https://shop.example/', 'blob:https://shop.example/0b1c');
    expect(mockToast).toHaveBeenCalledTimes(1);
    clock.later(DOWNLOAD_QUIET_MS);
    await download('https://shop.example/', 'data:application/pdf;base64,QUJD');
    expect(mockToast).toHaveBeenCalledTimes(2);
    expect(mockToast).toHaveBeenLastCalledWith(SAID('shop.example'));
  });

  it('from a tab behind: nothing, whatever the address (an app file is still named)', async () => {
    await aBehindB();
    mockToast.mockClear();
    for (let i = 0; i < 3; i++) await download('https://a.example/', `https://a.example/f${i}.bin`);
    for (let i = 0; i < 6; i++) await download('https://a.example/', `http://a.example/f${i}.bin`);
    for (let i = 0; i < 6; i++) await download('https://a.example/', `blob:https://a.example/0000-${i}`);
    for (let i = 0; i < 3; i++) await download('https://a.example/', `data:application/octet-stream;base64,AA${i}=`);
    expect(mockToast).not.toHaveBeenCalled();
    await download('https://a.example/', 'http://a.example/EthPay-update.apk');
    expect(mockToast).toHaveBeenCalledTimes(1);
    expect(mockToast).toHaveBeenLastCalledWith('a.example がアプリのファイルを入れようとしました。EthPay の更新はストアからだけ届きます');
  });

  it('under a request sheet: nothing, from the tab in front or the one behind, and the sheet stays', async () => {
    await aBehindB();
    // b.example asks to connect: the request sheet is up.
    await call('https://b.example/', 'onMessage', {
      nativeEvent: { data: JSON.stringify({ type: 'request', id: 'a1b2c3d4e5f6a7b8c9d0e1f2:1', method: 'eth_requestAccounts', params: [] }), url: 'https://b.example' },
    });
    expect(mockReq.request).toMatchObject({ kind: 'connect', host: 'b.example' });
    mockToast.mockClear();
    for (let i = 0; i < 4; i++) await download('https://a.example/', `http://a.example/g${i}.bin`);
    for (let i = 0; i < 4; i++) await download('https://b.example/', `http://b.example/g${i}.bin`);
    for (let i = 0; i < 6; i++) await download('https://b.example/', `blob:https://b.example/${i}`);
    for (let i = 0; i < 3; i++) await download('https://b.example/', `data:application/octet-stream;base64,QUJD${i}`);
    await download('https://b.example/', 'https://b.example/h.bin');
    expect(mockToast).not.toHaveBeenCalled();
    expect(mockReq.request).toMatchObject({ kind: 'connect', host: 'b.example' });
  });
});
