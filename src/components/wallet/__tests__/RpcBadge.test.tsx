import { act, screen } from '@testing-library/react-native';

import { renderWithTheme } from '@/test/render';
import { grant } from '@/wallet/authGate';
import { setRpcUrl } from '@/wallet/rpcKeys';
import { clearRpcDisagreement, noteRpcDisagreement } from '@/wallet/rpcTrust';

import { RpcBadge } from '../RpcBadge';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

// Audit H3 / R2-L2 (auth-gates-rpc.md §4): the owner's own endpoint decides what a send screen shows; it is said.
async function own(url: string | null) {
  grant(url ? 'rpc.set' : 'rpc.remove');
  await act(async () => setRpcUrl('ethereum', url));
}

describe('RpcBadge', () => {
  afterEach(async () => {
    clearRpcDisagreement('ethereum');
    await own(null);
  });

  it('nothing on the standard endpoints', async () => {
    await renderWithTheme(<RpcBadge networkId="ethereum" />);
    expect(screen.queryByText(/接続先/)).toBeNull();
  });

  it('a provider EthPay knows, by name; never the key', async () => {
    await own('https://eth-mainnet.g.alchemy.com/v2/secret-key-0123456789');
    await renderWithTheme(<RpcBadge networkId="ethereum" />);
    expect(screen.getByText('接続先：自分の Alchemy')).toBeTruthy();
    expect(screen.queryByText(/secret-key/)).toBeNull();
  });

  it('a host it does not know (saved before the rules), by host', async () => {
    await own('https://eth-mainnet.g-alchemy.app/v2/secret-key-0123456789');
    await renderWithTheme(<RpcBadge networkId="ethereum" />);
    expect(screen.getByText('接続先：知らない接続先（eth-mainnet.g-alchemy.app）')).toBeTruthy();
  });

  it('after it disagreed with the public ones: red, with the way back', async () => {
    await own('https://mainnet.infura.io/v3/0123456789abcdef0123456789abcdef');
    noteRpcDisagreement('ethereum');
    await renderWithTheme(<RpcBadge networkId="ethereum" onStandard={() => {}} />);
    expect(screen.getByText('接続先の答えがほかと合いませんでした')).toBeTruthy();
    expect(screen.getByText('標準にもどす')).toBeTruthy();
  });
});
