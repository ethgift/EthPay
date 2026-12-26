/**
 * Audit L34: other apps' windows could be drawn over the places where the owner decides (a tap or a swipe made
 * through them). The JS side always asked the native guard for overlays=false. Now a site's request sheet, the PIN
 * sheet, the secret words and the send confirmation keep them off (hidden from Android 12; below, a touch through
 * one is thrown away and the owner is told), as long as the build can say when it threw one away.
 */
import { act, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Platform, StyleSheet } from 'react-native';

import { OBSCURED_LINE, ObscuredTouchNotice } from '@/components/wallet/ObscuredTouchNotice';
import { NETWORKS } from '@/core/chain/networks';
import { renderWithTheme } from '@/test/render';
import { light } from '@/theme/colors';
import { AuthProvider, useAuthorize } from '@/wallet/AuthProvider';

import { RequestSheet, type SheetRequest } from '../../../components/browser/RequestSheet';
import { OBSCURED_SHOWN_MS, noticeObscuredTouch, resetObscuredTouch } from '../obscuredTouch';
import { protect, release, useProtectedSurface } from '../protect';

// The native guard as a build has it: with or without the obscured-touch report.
const mockGuard: {
  setProtection: jest.Mock;
  reportsObscuredTouches?: () => boolean;
  addListener: jest.Mock;
} = {
  setProtection: jest.fn(async () => {}),
  reportsObscuredTouches: () => true,
  addListener: jest.fn(),
};
// Read when used (the modules that import it are loaded before this file's own lines run).
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('../../../../modules/ethpay-guard', () => ({
  __esModule: true,
  get default() {
    return mockGuard;
  },
}));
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
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({
    biometricSupport: async () => 'none',
    biometricLabel: async () => '指紋認証',
    confirmWithBiometrics: async () => false,
    checkPin: async () => ({ ok: false, waitMs: 0 }),
  }),
}));

const android = (version: number) => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version);
};
const calls = () => mockGuard.setProtection.mock.calls.map(([key, secure, overlays]) => [String(key).replace(/:.*$/, ':*'), secure, overlays]);

afterEach(() => {
  jest.restoreAllMocks();
});
beforeEach(() => {
  mockGuard.setProtection.mockClear();
  mockGuard.addListener.mockReset();
  mockGuard.reportsObscuredTouches = () => true;
});

describe('L34: which places keep other apps’ windows off', () => {
  function Surface({ name }: { name: Parameters<typeof useProtectedSurface>[0] }) {
    useProtectedSurface(name);
    return null;
  }

  it.each([
    ['words', true, true],
    ['import', true, true],
    ['confirm', false, true],
    ['request', false, true],
    // The lock screen and the PIN screens too (the owner's decision of 2026-12-11).
    ['pin', true, true],
  ] as const)('%s: out of captures %s, overlays kept off %s', async (name, secure, overlays) => {
    android(30);
    await renderWithTheme(<Surface name={name} />);
    await act(async () => {});
    expect(calls()).toEqual([[`${name}:*`, secure, overlays]]);
    await act(async () => screen.unmount());
    expect(calls().at(-1)).toEqual([`${name}:*`, false, false]);
  });

  it('a site’s request sheet, while it asks', async () => {
    android(30);
    let close: () => void = () => {};
    function Host() {
      const [request, setRequest] = useState<SheetRequest | null>({ kind: 'notify', host: 'chat.example' });
      close = () => setRequest(null);
      return <RequestSheet request={request} network={NETWORKS.ethereum} onApprove={jest.fn()} onReject={jest.fn()} />;
    }
    await renderWithTheme(<Host />);
    await act(async () => {});
    expect(calls()).toEqual([['request:*', false, true]]);
    await act(async () => close());
    expect(calls()).toEqual([
      ['request:*', false, true],
      ['request:*', false, false],
    ]);
  });

  it('the PIN sheet, before it is made', async () => {
    android(30);
    let authorize: ReturnType<typeof useAuthorize> | null = null;
    function Grab() {
      authorize = useAuthorize();
      return null;
    }
    await renderWithTheme(
      <AuthProvider>
        <Grab />
      </AuthProvider>,
    );
    await act(async () => {
      void authorize!('サイトの依頼を確認します。');
    });
    expect(mockGuard.setProtection).toHaveBeenCalledWith('pin:auth-sheet', true, true);
  });
});

describe('L34: a build that cannot say it threw a touch away', () => {
  it('below Android 12, overlays are left alone (the owner would press a screen that does nothing, not told why)', async () => {
    android(30);
    delete mockGuard.reportsObscuredTouches;
    await protect('request:a', { secure: false, overlays: true });
    await protect('words:b', { overlays: true });
    expect(calls()).toEqual([['words:*', true, false]]);
  });

  it('from Android 12, they are hidden all the same (nothing has to be thrown away)', async () => {
    android(31);
    delete mockGuard.reportsObscuredTouches;
    await protect('request:a', { secure: false, overlays: true });
    await release('request:a');
    expect(calls()).toEqual([
      ['request:*', false, true],
      ['request:*', false, false],
    ]);
  });
});

describe('L34: the owner is told when a touch was thrown away', () => {
  afterEach(async () => {
    await act(async () => resetObscuredTouch());
    jest.useRealTimers();
  });

  it("says it in the owner's words, in the caution colour, for a few seconds, and takes no touches", async () => {
    jest.useFakeTimers();
    await renderWithTheme(<ObscuredTouchNotice />);
    expect(screen.queryByTestId('obscured-touch')).toBeNull();
    await act(async () => noticeObscuredTouch());
    expect(OBSCURED_LINE).toBe('ほかのアプリが画面に重なっているので、押せません。重ねて表示しているアプリを止めてください。');
    const text = screen.getByText(OBSCURED_LINE);
    expect(StyleSheet.flatten(text.props.style).color).toBe(light.warn);
    expect(screen.getByTestId('obscured-touch').parent?.props.pointerEvents).toBe('none');
    await act(async () => void jest.advanceTimersByTime(OBSCURED_SHOWN_MS - 1));
    expect(screen.getByText(OBSCURED_LINE)).toBeTruthy();
    await act(async () => void jest.advanceTimersByTime(1));
    expect(screen.queryByText(OBSCURED_LINE)).toBeNull();
  });

  it('listens to the native guard only in a build that sends the event', async () => {
    const remove = jest.fn();
    let fire: () => void = () => {};
    mockGuard.addListener.mockImplementation((_name: string, l: () => void) => {
      fire = l;
      return { remove };
    });
    await renderWithTheme(<ObscuredTouchNotice />);
    expect(mockGuard.addListener).toHaveBeenCalledWith('onObscuredTouch', expect.any(Function));
    await act(async () => fire());
    expect(screen.getByText(OBSCURED_LINE)).toBeTruthy();
    await act(async () => screen.unmount());
    expect(remove).toHaveBeenCalled();

    mockGuard.addListener.mockClear();
    delete mockGuard.reportsObscuredTouches;
    await renderWithTheme(<ObscuredTouchNotice />);
    expect(mockGuard.addListener).not.toHaveBeenCalled();
  });
});
