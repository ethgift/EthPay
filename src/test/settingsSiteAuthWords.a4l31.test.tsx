/**
 * A4-L31 (the security review of 2026-12-23): Settings › サイトの承認 said 「赤い警告が出る依頼は、いつもたしかめます」, but
 * a request of an address other than the one in use has a red box too, and a signature of words for it went with the
 * swipe alone. The owner left that as it is (D15 of 2026-12-24: only what Settings says is confirmed, the red words are
 * enough). So Settings names all that is confirmed whatever is chosen, in the owner's own four lines (D27 of 2026-12-25,
 * and the last of them D28 of 2026-12-26), and there is nothing else. What each of them holds: alwaysAsked in
 * authPolicy.test.ts, requests through the browser in siteAuthD27.test.tsx, and feeReaskSheetD116.test.tsx for the fee.
 */
import { fireEvent, screen } from '@testing-library/react-native';

import SettingsScreen from '@/app/(tabs)/settings';
import { needsAuth } from '@/core/provider/authPolicy';
import { renderWithTheme } from '@/test/render';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), back: jest.fn(), canGoBack: () => true }), Link: ({ children }: { children: unknown }) => children }));
jest.mock('expo-localization', () => ({ useLocales: () => [{ languageTag: 'ja-JP', languageCode: 'ja' }], getLocales: () => [{ languageTag: 'ja-JP', languageCode: 'ja' }] }));
jest.mock('@/components/ui/GemBackdrop', () => ({ GemBackdrop: () => null }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ biometricSupport: async () => 'none', biometricLabel: async () => null, setBiometrics: jest.fn(), biometricsOn: false }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAskPin: () => jest.fn(), useAuthorize: () => jest.fn() }));
jest.mock('@/wallet/aiKeys', () => ({ useMaskedAiKeys: () => ({}) }));
jest.mock('@/wallet/rpcTrust', () => ({ takeDroppedRpc: () => false }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => 'パスワード認証' }));
jest.mock('@/wallet/protectedStores', () => {
  const store = { get: () => 'never', subscribe: () => () => {}, update: jest.fn() };
  return { getSiteAuthStore: () => store };
});

const ALWAYS = ['無制限の金額の引き出し許可', '内容がわからない署名', '手数料が大きく変動した場合', '似ているアドレスへの送金'];
const POLICIES = ['always', 'money', 'large', 'never'] as const;

describe('A4-L31, D15: what the setting promises', () => {
  it('names the four that are always confirmed, and nothing by the colour of a mark or a box', async () => {
    await renderWithTheme(<SettingsScreen />);
    await fireEvent.press(screen.getByText('サイトの承認'));
    expect(screen.getByText('どれを選んでも、次の 4 つは、いつもたしかめます。')).toBeTruthy();
    for (const text of ALWAYS) expect(screen.getByLabelText(text)).toBeTruthy();
    expect(screen.getAllByTestId('point')).toHaveLength(ALWAYS.length);
    // Not an allowance over the amount (D26), nor a send by a signature (D27): these go by the choice, as any other send.
    for (const gone of [/赤い/, /額をこえる許可/, /署名だけ/]) expect(screen.queryByText(gone)).toBeNull();
  });

  it('keeps that promise at every level', () => {
    for (const policy of POLICIES) {
      for (const movesMoney of [true, false]) expect(needsAuth(policy, { movesMoney, always: true, large: false, unregistered: false })).toBe(true);
    }
  });

  it('and with 「たしかめない」 asks for nothing else (but every send, for a while, after the app has said so: unsureSend)', () => {
    for (const movesMoney of [true, false]) {
      for (const large of [true, false, undefined]) {
        for (const unregistered of [true, false]) {
          for (const bigAllowance of [true, false]) expect(needsAuth('never', { movesMoney, always: false, large, unregistered, bigAllowance })).toBe(false);
        }
      }
    }
  });
});
