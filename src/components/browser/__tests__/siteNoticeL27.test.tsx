/**
 * Audit L27 on the screen: a site's notice is never drawn over a request sheet or the PIN sheet (it waits for them
 * to close), and it has a × that only puts it away.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useState } from 'react';

import { NETWORKS } from '@/core/chain/networks';
import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';
import { AuthProvider, useAuthorize } from '@/wallet/AuthProvider';
import { currentSiteNotices, pushSiteNotice, resetSiteNotice, setSiteOpener } from '@/wallet/siteNotice';

import { RequestSheet, type SheetRequest } from '../RequestSheet';
import { TxNoticeLayer } from '../TxNoticeLayer';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}) }));
const mockWallet = {
  biometricSupport: async () => 'none',
  biometricLabel: async () => '指紋認証',
  confirmWithBiometrics: async () => false,
  checkPin: async () => ({ ok: false, waitMs: 0 }),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));

const CHAT = 'https://chat.example';
// Each one well after the last, so none is let go for coming too soon.
let at = 1_800_000_000_000;
const say = (title: string) => act(async () => void pushSiteNotice({ origin: CHAT, url: `${CHAT}/room/3`, tab: 't2', title, body: '' }, (at += 60_000)));
testClock();

afterEach(async () => {
  await act(async () => resetSiteNotice());
});

describe('L27: the × on a site notice', () => {
  it('puts the notice away and opens nothing; tapping the notice still opens the page', async () => {
    const show = jest.fn();
    setSiteOpener('root', { busy: () => false, show });
    await renderWithTheme(<TxNoticeLayer />);
    await say('さくら');
    const close = screen.getByRole('button', { name: '閉じる' });
    await fireEvent.press(close);
    expect(screen.queryByTestId('site-notice-chat.example')).toBeNull();
    expect(currentSiteNotices()).toEqual([]);
    expect(show).not.toHaveBeenCalled();
    await say('もう一度');
    await fireEvent.press(screen.getByTestId('site-notice-chat.example'));
    expect(show).toHaveBeenCalledWith({ url: `${CHAT}/room/3`, tab: 't2' });
  });
});

describe('L27: nothing of a site over the wallet’s sheets', () => {
  it('a request sheet holds site notices back until it closes', async () => {
    let close: () => void = () => {};
    function Host() {
      const [request, setRequest] = useState<SheetRequest | null>({ kind: 'notify', host: 'chat.example' });
      close = () => setRequest(null);
      return (
        <>
          <TxNoticeLayer />
          <RequestSheet request={request} network={NETWORKS.ethereum} onApprove={jest.fn()} onReject={jest.fn()} />
        </>
      );
    }
    await renderWithTheme(<Host />);
    await say('いま来た');
    expect(screen.queryByTestId('site-notice-chat.example')).toBeNull();
    await act(async () => close());
    expect(screen.getByTestId('site-notice-chat.example')).toBeTruthy();
  });

  it('the PIN sheet holds them back until it closes', async () => {
    let authorize: ReturnType<typeof useAuthorize> | null = null;
    function Grab() {
      authorize = useAuthorize();
      return <TxNoticeLayer />;
    }
    await renderWithTheme(
      <AuthProvider>
        <Grab />
      </AuthProvider>,
    );
    await say('前から出ていた');
    expect(screen.getByTestId('site-notice-chat.example')).toBeTruthy();
    let answer: Promise<boolean> | null = null;
    await act(async () => {
      answer = authorize!('アドレスの名前や色を変えます。');
    });
    expect(screen.getByText('パスワード認証')).toBeTruthy();
    expect(screen.queryByTestId('site-notice-chat.example')).toBeNull();
    await say('シートの間に来た');
    expect(screen.queryByTestId('site-notice-chat.example')).toBeNull();
    await act(async () => {
      // The sheet's backdrop (no site notice is drawn now, so it is the only 閉じる).
      fireEvent.press(screen.getByLabelText('閉じる', { includeHiddenElements: true }));
    });
    await expect(answer).resolves.toBe(false);
    expect(screen.getByText('シートの間に来た')).toBeTruthy();
  });
});
