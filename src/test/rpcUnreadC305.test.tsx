/**
 * Audit A4, C305: the owner's own endpoint could not be read at start. It was taken for "none": the public ones answered
 * and 接続先 said 「標準」, as if it had gone. It is read again a few times, and the screen says so until it is.
 */
import { act, screen } from '@testing-library/react-native';

import RpcGuideScreen from '@/app/settings/rpc-guide';
import { NETWORKS } from '@/core/chain/networks';
import { renderWithTheme } from '@/test/render';
import { grant } from '@/wallet/authGate';
import { forgetRpcKeys, loadRpcKeys, rpcUrlFor, setRpcUrl } from '@/wallet/rpcKeys';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(async () => false) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [jest.requireActual('@/core/chain/networks').NETWORKS.ethereum, () => {}], resetClient: jest.fn() }));
const mockKept = new Map<string, string>();
let mockFails = 0;
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => {
      if (k === 'rpc.ethereum' && mockFails > 0) {
        mockFails -= 1;
        throw new Error('no answer');
      }
      return mockKept.get(k) ?? null;
    },
    set: async (k: string, v: string) => void mockKept.set(k, v),
    delete: async (k: string) => void mockKept.delete(k),
  },
}));

const OWN = 'https://eth-mainnet.g.alchemy.com/v2/placeholderkey';
const id = NETWORKS.ethereum.id;
const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

beforeEach(async () => {
  jest.useFakeTimers();
  mockFails = 0;
  await forgetRpcKeys();
  mockKept.set('rpc.ethereum', OWN);
});
afterEach(() => jest.useRealTimers());

it('one failed reading: used again as soon as it can be read, and the line goes', async () => {
  mockFails = 2;
  await loadRpcKeys();
  await renderWithTheme(<RpcGuideScreen />);
  expect(rpcUrlFor(id)).toBeUndefined();
  expect(screen.getByTestId('rpc-unread')).toBeTruthy();
  await wait(1400);
  expect(rpcUrlFor(id)).toBe(OWN);
  expect(screen.queryByTestId('rpc-unread')).toBeNull();
  expect(screen.getByText('eth-mainnet.g.alchemy.com ••••rkey')).toBeTruthy();
});

it('it cannot be read at all: the screen goes on saying so, and nothing is erased; one pasted anew counts', async () => {
  mockFails = 99;
  await loadRpcKeys();
  await renderWithTheme(<RpcGuideScreen />);
  await wait(10_000);
  expect(screen.getByTestId('rpc-unread')).toBeTruthy();
  expect(mockKept.get('rpc.ethereum')).toBe(OWN);
  grant('rpc.set');
  await act(async () => setRpcUrl(id, `${OWN}2`));
  expect(screen.queryByTestId('rpc-unread')).toBeNull();
  expect(rpcUrlFor(id)).toBe(`${OWN}2`);
});

it('one set while the old one is read again is not written over; none kept says nothing', async () => {
  mockFails = 1;
  await loadRpcKeys();
  grant('rpc.set');
  await setRpcUrl(id, `${OWN}2`);
  mockKept.set('rpc.ethereum', OWN);
  await wait(10_000);
  expect(rpcUrlFor(id)).toBe(`${OWN}2`);
  await forgetRpcKeys();
  await loadRpcKeys();
  await renderWithTheme(<RpcGuideScreen />);
  expect(screen.queryByTestId('rpc-unread')).toBeNull();
});
