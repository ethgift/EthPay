/**
 * Audit A2-L40 on the screens of 7-8: a contract that answers JPYC's line, 日本円のステーブルコイン, as its name and the
 * plain JPY as its symbol. ① says in red that it is not JPYC, as for a plain 'JPYC'; ③ still starts the note with the
 * name; ④ needs the PIN leave (D78); once added, its card says 偽物の可能性, not JPYC's line, and 7-9 says it is not
 * JPYC. Real screens and stores; the router, toasts, the storage driver, the icon and site lookups and the contract read
 * are stood in for. Adapted from the PoC docs/security/poc/2026-12-11/tests/F18-02-code/add-flow.test.tsx.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import TokenAddScreen from '@/app/manage/token-add';
import TokenOptionsScreen from '@/app/manage/token-options';
import TokensScreen from '@/app/manage/tokens';
import { cardLine } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';
import { clearGrants, grant, NotAuthorized } from '@/wallet/authGate';
import { tokenDraft } from '@/wallet/tokenDraft';
import { addCustomToken, allTokens, getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';

const mockRouter = { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: (...a: unknown[]) => mockRouter.push(...a),
    back: () => mockRouter.back(),
    dismissTo: (...a: unknown[]) => mockRouter.dismissTo(...a),
    canGoBack: () => true,
  }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({}),
  Redirect: () => null,
}));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [jest.requireActual('@/core/chain/networks').NETWORKS.ethereum, jest.fn()], getClient: () => ({}) }));
jest.mock('@/wallet/protectedStores', () => ({ getLimitsStore: () => ({ update: jest.fn() }) }));
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null }));
jest.mock('@/wallet/tokenSiteState', () => ({ useTokenSite: () => null }));
// A made-up contract address, no funds.
const FAKE = '0x00000000000000000000000000000000000000c1';
jest.mock('@/core/tokens/info', () => ({
  readTokenInfo: async () => ({ address: '0x00000000000000000000000000000000000000c1', name: '日本円のステーブルコイン', symbol: 'JPY', decimals: 18 }),
}));

beforeEach(() => {
  getTokenStore().update(() => NO_TOKEN_PREFS);
  tokenDraft.clear();
  clearGrants();
});

it("7-8 says in red that a token named with JPYC's line is not JPYC, and once added its card and 7-9 say so too", async () => {
  await renderWithTheme(<TokenAddScreen />);
  await fireEvent.changeText(screen.getByLabelText('トークンのコントラクトアドレス'), FAKE);
  // The contract read (stood in for) answers.
  await act(async () => {});
  // ① The name is shown as the contract gave it, with the red block a plain 'JPYC' gets.
  expect(screen.getByText('日本円のステーブルコイン')).toBeTruthy();
  expect(screen.getByText('これは JPYC ではありません')).toBeTruthy();
  expect(screen.getByText('名前が JPYC と同じか、よく似ています。アプリが知っている JPYC とは、別のアドレスのトークンです。')).toBeTruthy();
  await fireEvent.press(screen.getByText('つぎへ'));
  expect(tokenDraft.get()).toMatchObject({ symbol: 'JPY', name: '日本円のステーブルコイン', imitates: 'JPYC', note: '偽物の可能性' });

  // ③ The note field still starts as the name (the owner's request of 2026-12-11).
  await screen.unmount();
  await renderWithTheme(<TokenOptionsScreen />);
  expect(screen.getByLabelText('メモ').props.value).toBe('日本円のステーブルコイン');

  // ④ Without the PIN leave nothing is added (D78).
  expect(() => addCustomToken(tokenDraft.get()!, 0n)).toThrow(NotAuthorized);
  expect(getTokenStore().get().custom).toEqual([]);
  grant('token.add');
  addCustomToken(tokenDraft.get()!, 0n);
  const added = allTokens('ethereum').find((t) => t.address?.toLowerCase() === FAKE)!;
  expect(added).toMatchObject({ imitates: 'JPYC', note: '偽物の可能性' });
  expect(cardLine(added)).toBe('偽物の可能性');

  await screen.unmount();
  await renderWithTheme(<TokensScreen />);
  expect(screen.getByText('偽物の可能性：JPYC ではありません')).toBeTruthy();
});
