/**
 * Audit A2-L1: a fake that a version before the fix kept unmarked (its symbol "JPY" + U+E0100 + "C") is read back
 * without the selector and marked at the next start: the list is read with customToken again (tokenState parsePrefs).
 * From the PoC docs/security/poc/2026-12-11/tests/F18-01-impact/vs17-fake-jpyc-path.test.tsx, step (5).
 */
import { screen } from '@testing-library/react-native';

import TokensScreen from '@/app/manage/tokens';
import { renderWithTheme } from '@/test/render';
import { allTokens } from '@/wallet/tokenState';

// A public development address (Hardhat/Foundry): no real funds.
const FAKE = '0x5FC8d32690cc91D4c39d9d3abcBD16989F875707';

jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  // As the version before the fix kept it: the selector in the symbol, the note of a token that passes for nothing.
  const old = {
    id: 'ethereum:0x5fc8d32690cc91d4c39d9d3abcbd16989f875707',
    network: 'ethereum',
    symbol: `JPY${String.fromCodePoint(0xe0100)}C`,
    name: '日本円のステーブルコイン',
    note: '追加したトークン',
    decimals: 18,
    address: '0x5FC8d32690cc91D4c39d9d3abcBD16989F875707',
    mark: 'J',
  };
  const driver = memoryDriver({ 'tokens.v1': JSON.stringify({ custom: [old], hidden: [], removed: [], looks: {} }) });
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: () => {}, useLocalSearchParams: () => ({}) }));
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [jest.requireActual('@/core/chain/networks').NETWORKS.ethereum, jest.fn()], getClient: () => ({}) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null }));
jest.mock('@/wallet/tokenSiteState', () => ({ useTokenSite: () => null }));

it('is read back as JPYC, marked as not JPYC, and 7-9 says so', async () => {
  const fake = allTokens('ethereum').find((t) => t.address === FAKE)!;
  expect(fake).toMatchObject({ symbol: 'JPYC', imitates: 'JPYC', note: '偽物の可能性' });
  await renderWithTheme(<TokensScreen />);
  expect(screen.getByText('偽物の可能性：JPYC ではありません')).toBeTruthy();
});
