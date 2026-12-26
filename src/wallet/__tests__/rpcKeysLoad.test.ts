import { secureStorage } from '@/core/vault/secureStorage';

import { loadRpcKeys, rpcUrlFor } from '../rpcKeys';
import { takeDroppedRpc } from '../rpcTrust';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));

// Audit H3 / R2-L2 (auth-gates-rpc.md §5): an endpoint saved before the host rules, of a form never taken, is not
// loaded (and the owner is told once); a well-formed host EthPay does not know stays (shown in yellow).
it('drops an IP or local endpoint at start, keeps an unknown well-formed one', async () => {
  await secureStorage.set('rpc.ethereum', 'https://192.168.1.10/rpc');
  await secureStorage.set('rpc.base', 'https://rpc.example.org/base');
  await loadRpcKeys();
  expect(rpcUrlFor('ethereum')).toBeUndefined();
  expect(await secureStorage.get('rpc.ethereum')).toBeNull();
  expect(rpcUrlFor('base')).toBe('https://rpc.example.org/base');
  expect(takeDroppedRpc()).toBe(true);
  expect(takeDroppedRpc()).toBe(false);
});
