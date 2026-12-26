/**
 * 接続先 on a network the owner added (found 2026-12-17): its endpoint is the one given when it was added. The card
 * shows that one, not 「標準（公開の接続先）」, and no endpoint of the owner's own is offered over it: one pasted here
 * asked for the PIN and kept nothing. On Ethereum the screen is as before.
 */
import { screen } from '@testing-library/react-native';

import RpcGuideScreen from '@/app/settings/rpc-guide';
import { customNetwork, NETWORKS, type Network } from '@/core/chain/networks';
import { renderWithTheme } from '@/test/render';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(async () => false) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
const mockNetwork: { value: Network | null } = { value: null };
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [mockNetwork.value, () => {}], resetClient: () => {} }));
jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

it('an added network: its own endpoint, masked, and nothing to register', async () => {
  mockNetwork.value = customNetwork({ chainId: 42161, name: 'Arbitrum', rpc: 'https://arb-mainnet.g.alchemy.com/v2/placeholderkey', symbol: 'ETH' });
  await renderWithTheme(<RpcGuideScreen />);
  expect(screen.getByText('Arbitrum のいまの接続先')).toBeTruthy();
  expect(screen.getByText('arb-mainnet.g.alchemy.com ••••rkey')).toBeTruthy();
  expect(screen.queryByText('標準（公開の接続先）')).toBeNull();
  expect(screen.getByTestId('rpc-not-here')).toBeTruthy();
  expect(screen.queryByText('もう持っている（貼り付ける）')).toBeNull();
  expect(screen.queryByText(/で作る$/)).toBeNull();
});

it('Ethereum: the standard endpoint, the guides and the paste button', async () => {
  mockNetwork.value = NETWORKS.ethereum;
  await renderWithTheme(<RpcGuideScreen />);
  expect(screen.getByText('標準（公開の接続先）')).toBeTruthy();
  expect(screen.queryByTestId('rpc-not-here')).toBeNull();
  expect(screen.getByText('もう持っている（貼り付ける）')).toBeTruthy();
  expect(screen.getAllByText(/で作る$/).length).toBeGreaterThan(0);
});
