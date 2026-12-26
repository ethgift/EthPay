/**
 * Audit A4-L20: the real JPYC on Avalanche and Kaia (networks the owner added), and the real POL token on Ethereum, were
 * called 「これは JPYC（POL）ではありません」 in red, and 「別のアドレスのトークンです」 of the very same address. Now POL, on a
 * network whose endpoints are compared, is an added token like any other; JPYC there is said to have the same address,
 * by an endpoint only the owner chose. Chain and address must both be right. Real screens and stores; the contract's
 * answer, the router, toasts, the storage driver and the token icon are stood in for.
 */
import { act, screen } from '@testing-library/react-native';

import TokenAddScreen from '@/app/manage/token-add';
import TokensScreen from '@/app/manage/tokens';
import { customNetwork, NETWORKS, setCustomNetworks, type Network } from '@/core/chain/networks';
import { cardLine, customToken, tokenMemo } from '@/core/tokens/registry';
import { renderWithTheme } from '@/test/render';
import { tokenColor } from '@/theme/tokenColors';
import { getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';

const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29' as const;
const POL = '0x455e53CBB86018Ac2B8092FdCd39d8444aFFC3F6' as const;
const OTHER = '0x5FC8d32690cc91D4c39d9d3abcBD16989F875707' as const;
const added = (chainId: number, name: string, symbol: string) => customNetwork({ chainId, name, rpc: 'https://rpc.example.invalid', symbol, explorer: null });
const AVALANCHE = added(43114, 'Avalanche', 'AVAX');
const KAIA = added(8217, 'Kaia', 'KAIA');
const ELSEWHERE = added(7_777_777, 'Elsewhere', 'ELS');

let mockNetwork: Network = AVALANCHE;
let mockAddress = '';
let mockInfo: { symbol: string; name: string } = { symbol: 'JPYC', name: 'JPY Coin' };
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({ address: mockAddress }),
  Redirect: () => null,
}));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('@/wallet/chainState', () => ({ ...jest.requireActual('@/wallet/chainState'), useNetwork: () => [mockNetwork, jest.fn()], getClient: () => ({}) }));
jest.mock('@/wallet/opinions', () => ({ opinions: () => [], publicOpinions: () => [] }));
jest.mock('@/wallet/tokenIconState', () => ({ useTokenIcon: () => null, tokenIconColour: () => null }));
jest.mock('@/wallet/tokenSiteState', () => ({ useTokenSite: () => null }));
jest.mock('@/wallet/tokenInfoCheck', () => ({
  ...jest.requireActual('@/wallet/tokenInfoCheck'),
  readTokenInfoChecked: async (_network: string, address: string) => ({ address, decimals: 18, ...mockInfo }),
}));

beforeEach(() => {
  setCustomNetworks([AVALANCHE, KAIA, ELSEWHERE]);
  getTokenStore().update(() => NO_TOKEN_PREFS);
  mockInfo = { symbol: 'JPYC', name: 'JPY Coin' };
});
afterAll(() => setCustomNetworks([]));

async function openAdd(network: Network, address: string) {
  mockNetwork = network;
  mockAddress = address;
  await renderWithTheme(<TokenAddScreen />);
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}

const FAKE = '名前が JPYC と同じか、よく似ています。アプリが知っている JPYC とは、別のアドレスのトークンです。';
const SAME = 'JPYC と同じアドレスです。ただし、このネットワークの接続先はあなたが入れたもので、アプリは本物か確かめられません。';

it.each([
  ['Avalanche', AVALANCHE],
  ['Kaia', KAIA],
])('JPYC’s own address on %s: said to be the same address, not that it is another token', async (_, network) => {
  await openAdd(network, JPYC);
  expect(screen.getByText(SAME)).toBeTruthy();
  expect(screen.queryByText('これは JPYC ではありません')).toBeNull();
  expect(screen.queryByText(FAKE)).toBeNull();
});

it.each<[string, Network, string]>([
  ['another address on Avalanche', AVALANCHE, OTHER],
  ['JPYC’s address on a network where JPYC is not', ELSEWHERE, JPYC],
])('%s is in red as before', async (_, network, address) => {
  await openAdd(network, address);
  expect(screen.getByText('これは JPYC ではありません')).toBeTruthy();
  expect(screen.getByText(FAKE)).toBeTruthy();
  expect(screen.queryByText(SAME)).toBeNull();
});

it('once added: the line says it on the list and the card, also for a wallet that added it before; grey, and no ¥', async () => {
  // As it was kept by the version before: marked when read, not when saved.
  getTokenStore().update(() => ({ ...NO_TOKEN_PREFS, custom: [customToken(AVALANCHE.id, JPYC, 'JPYC', 18, { hue: 218 }, 'JPY Coin')] }));
  mockNetwork = AVALANCHE;
  await renderWithTheme(<TokensScreen />);
  expect(screen.queryByText('偽物の可能性：JPYC ではありません')).toBeNull();
  expect(screen.getAllByText('追加したトークン（JPYC と同じアドレス）')).toHaveLength(1);
  const [tok] = getTokenStore().get().custom;
  expect([cardLine(tok), tokenMemo(tok), tok.mark, tok.imitates]).toEqual(['追加したトークン（JPYC と同じアドレス）', '追加したトークン（JPYC と同じアドレス）', 'J', undefined]);
  expect(tokenColor(tok)).toEqual(tokenColor(customToken(AVALANCHE.id, OTHER, 'JPYC', 18)));
  // The owner's own note stands, as for any added token.
  expect(cardLine(customToken(AVALANCHE.id, JPYC, 'JPYC', 18, { memo: '旅行用' }, 'JPY Coin'))).toBe('旅行用');
});

it('the POL token on Ethereum is an added token like any other; at another address, or reading as another currency, it is not', async () => {
  expect(customToken('ethereum', POL, 'POL', 18, {}, 'Polygon Ecosystem Token')).toMatchObject({ note: '追加したトークン' });
  expect(customToken('ethereum', POL, 'POL', 18).imitates).toBeUndefined();
  expect(customToken('ethereum', POL, 'POL', 18).sameAs).toBeUndefined();
  expect(customToken('ethereum', OTHER, 'POL', 18).imitates).toBe('POL');
  expect(customToken('base', POL, 'POL', 18).imitates).toBe('POL');
  expect(customToken('ethereum', POL, 'JPYC', 18).imitates).toBe('JPYC');
  mockInfo = { symbol: 'POL', name: 'Polygon Ecosystem Token' };
  await openAdd(NETWORKS.ethereum, POL);
  expect(screen.getByText('POL')).toBeTruthy();
  expect(screen.queryByText('これは POL ではありません')).toBeNull();
  expect(screen.queryByTestId('not-major')).toBeNull();
});
