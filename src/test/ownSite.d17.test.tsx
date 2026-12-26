/**
 * D17 (the owner, 2026-12-24): the ways out to EthPay's own site and to its developer. The app's own card and rows
 * open the phone's browser and its mail app; none of them opens the site inside EthPay, where the form and the
 * wallet would stand side by side, and nothing about the phone goes out unseen.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Linking, StyleSheet } from 'react-native';

import { DEFAULT_FAVORITES, parseBrowser } from '@/core/browser/bookmarks';
import { catalogOf, LANGUAGES, setLanguage, t } from '@/i18n';
import { renderWithTheme } from '@/test/render';

const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
const mockCopy = jest.fn(async (..._a: unknown[]) => true);
jest.mock('@/wallet/appInfo', () => ({ thisApp: () => ({ app: '1.0.0', os: 'Android 16', model: 'Google Pixel 9' }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: (...a: unknown[]) => mockCopy(...a) }));
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  return {
    useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() }),
    useLocalSearchParams: () => ({ url: 'https://shop.example/' }),
    useFocusEffect: (cb: () => void | (() => void)) => React.useEffect(cb, [cb]),
  };
});
// The browser screen, with its WebView and its sheets out of the way: the shelf and the address field speak through these.
const mockWeb: { uri: string[] } = { uri: [] };
jest.mock('react-native-webview', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const Stub = React.forwardRef((props: { source: { uri: string } }, ref: unknown) => {
    mockWeb.uri.push(props.source.uri);
    React.useImperativeHandle(ref, () => ({ injectJavaScript: () => {}, goBack: () => {}, reload: () => {} }));
    return React.createElement(View, { testID: 'webview' });
  });
  Stub.displayName = 'WebView';
  return { __esModule: true, default: Stub };
});
const mockPanel: { onOpenBookmark?: (url: string) => void; visible?: boolean } = {};
jest.mock('@/components/browser/TabTreePanel', () => ({
  TabTreePanel: (p: { onOpenBookmark: (url: string) => void; visible: boolean }) => {
    mockPanel.onOpenBookmark = p.onOpenBookmark;
    mockPanel.visible = p.visible;
    return null;
  },
}));
jest.mock('@/components/browser/WalletSheet', () => ({ WalletSheet: () => null }));
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' }, withSigningKey: jest.fn(), setActiveAccount: jest.fn() }),
}));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/wallet/useAccountsStore', () => ({ useAccountsStore: () => ({ update: jest.fn() }) }));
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
import AboutScreen from '@/app/settings/about';
// eslint-disable-next-line import/first
import { WebScreen } from '@/app/web';
// eslint-disable-next-line import/first
import { shownNote, shownTitle } from '@/components/browser/bookmarkNote';
// eslint-disable-next-line import/first
import { CONTACT_MAIL } from '@/core/contact';
// eslint-disable-next-line import/first
import { browserTabs } from '@/wallet/browserTabs';

let out: jest.SpyInstance;
beforeEach(() => {
  mockToast.mockClear();
  mockCopy.mockClear();
  mockWeb.uri.length = 0;
  setLanguage('ja');
  out = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
});
afterEach(() => {
  out.mockRestore();
  setLanguage('ja');
});

describe('設定 › アプリについて', () => {
  const about = () => renderWithTheme(<AboutScreen /> as ReactNode as never);

  it('says of the mail and of the two pages where they lead, and does not name EthPay\'s site a second time', async () => {
    await about();
    for (const text of ['お問い合わせ', 'メールのアプリが開きます', '利用規約', 'プライバシーポリシー', '外部ブラウザで開きます']) expect(screen.getAllByText(text)).toHaveLength(1);
    expect(screen.queryByText(/公式サイト|EthPay公式|ethpay\.dev/)).toBeNull();
    expect(screen.getAllByRole('button').map((b) => b.props.accessibilityLabel).filter(Boolean)).toEqual(['戻る']);
  });

  it('「お問い合わせ」 begins a mail in the phone\'s mail app, with what helps to find a fault for its writer to see', async () => {
    await about();
    await fireEvent.press(screen.getByText('お問い合わせ'));
    expect(out).toHaveBeenCalledTimes(1);
    const mail = decodeURIComponent(String(out.mock.calls[0][0]));
    expect(mail).toMatch(new RegExp(`^mailto:${CONTACT_MAIL}\\?subject=EthPay へのお問い合わせ&body=\r\n\r\n\r\n――――\r\nEthPay 1\\.0\\.0 / Google Pixel 9 / Android 16\r\n`));
    expect(mail).toMatch(/ひみつの言葉と秘密鍵は、書かないでください。EthPay がたずねることはありません。$/);
    // Never an address of the wallet.
    expect(mail).not.toMatch(/0x[0-9a-fA-F]{6}/);
    expect(mockToast).not.toHaveBeenCalled();
    expect(mockCopy).not.toHaveBeenCalled();
  });

  it('on a phone with no mail app: the address is copied, and it says so', async () => {
    out.mockRejectedValue(new Error('No Activity found to handle Intent'));
    await about();
    await fireEvent.press(screen.getByText('お問い合わせ'));
    await act(async () => {});
    expect(mockCopy.mock.calls).toEqual([[CONTACT_MAIL]]);
    expect(mockToast.mock.calls).toEqual([['メールのアプリを開けないので、宛先をコピーしました']]);
    // Not said when it is not so.
    mockToast.mockClear();
    mockCopy.mockRejectedValueOnce(new Error('busy'));
    await fireEvent.press(screen.getByText('お問い合わせ'));
    await act(async () => {});
    expect(mockToast.mock.calls).toEqual([['開けませんでした']]);
  });

  it('「プライバシーポリシー」 and 「利用規約」 open their pages in the phone\'s browser, in the language in use', async () => {
    await about();
    await fireEvent.press(screen.getByText('プライバシーポリシー'));
    await fireEvent.press(screen.getByText('利用規約'));
    await screen.unmount();
    setLanguage('zh-Hant');
    await about();
    await fireEvent.press(screen.getByText('私隱政策'));
    await fireEvent.press(screen.getByText('使用條款'));
    expect(out.mock.calls).toEqual([['https://ethpay.dev/privacy/'], ['https://ethpay.dev/terms/'], ['https://ethpay.dev/en/privacy/'], ['https://ethpay.dev/en/terms/']]);
    out.mockRejectedValue(new Error('none'));
    await fireEvent.press(screen.getByText('私隱政策'));
    await act(async () => {});
    expect(mockToast.mock.calls).toEqual([['未能開啟']]);
  });
});

describe('the shelf of the tab panel, over a page', () => {
  const start = async () => {
    await renderWithTheme(<WebScreen /> as ReactNode as never);
    await act(async () => {});
    return browserTabs.get().tabs.map((x) => x.url);
  };

  it('opens EthPay\'s own site outside, and the page in front stays', async () => {
    const before = await start();
    const own = DEFAULT_FAVORITES[4].url;
    await act(async () => mockPanel.onOpenBookmark?.(own));
    expect(out.mock.calls).toEqual([['https://ethpay.dev/']]);
    expect(browserTabs.get().tabs.map((x) => x.url)).toEqual(before);
    expect(mockPanel.visible).toBe(false);
    expect(mockWeb.uri.some((u) => u.includes('ethpay.dev'))).toBe(false);
    // Every other bookmark: a tab of its own here, as before.
    await act(async () => mockPanel.onOpenBookmark?.('https://jpyc.co.jp'));
    expect(out).toHaveBeenCalledTimes(1);
    expect(browserTabs.get().tabs.map((x) => x.url)).toContain('https://jpyc.co.jp');
  });
});

describe('the words on the card', () => {
  /** How wide a text is at least drawn, in points: full-width letters as wide as the type is high, others about 0.55 of it. */
  const wide = (text: string, size: number) => [...text].reduce((n, c) => n + (/[\u3000-\u9fff\uff00-\uffef]/.test(c) ? size : size * 0.55), 0);

  it('stand on one line each in every language on a phone 360 wide (the owner: 「1行表示にして」)', () => {
    const own = parseBrowser(null).favorites[4];
    // The screen, less its margins (14), the card's padding (14), the icon (52) and the space beside it (14).
    const room = 360 - 28 - 28 - 52 - 14;
    for (const l of LANGUAGES) {
      setLanguage(l);
      expect([l, wide(shownTitle(own), 17) < room, wide(shownNote(own), 13) < room]).toEqual([l, true, true]);
    }
  });

  it('are the app\'s own in every language', () => {
    const own = parseBrowser(null).favorites[4];
    const seen = LANGUAGES.map((l) => {
      setLanguage(l);
      return `${shownTitle(own)} / ${shownNote(own)}`;
    });
    expect(new Set(seen).size).toBe(LANGUAGES.length);
    for (const l of LANGUAGES) if (l !== 'ja') expect(catalogOf(l)).toHaveProperty(['EthPay公式']);
    setLanguage('ja');
    expect(t('EthPay公式')).toBe('EthPay公式');
  });
});

describe('a row of Settings with a small line under its name', () => {
  it('has the line on its own, under the name, in the grey of a note', async () => {
    await renderWithTheme(<AboutScreen /> as ReactNode as never);
    const note = StyleSheet.flatten(screen.getByText('メールのアプリが開きます').props.style) as { width?: string; fontSize?: number };
    expect([note.width, note.fontSize]).toEqual(['100%', 13]);
  });
});
