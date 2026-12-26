/**
 * 「手数料はお店」: the signature is handed out only when it is in the history (audit A4-L40), as the 24-hour count and
 * the warning about a second payment (D155) read it there. The chain, the key and the reading of the account are
 * replaced (as in src/test/sponsoredScreens.test.tsx); the hook, the signature and the store are the real ones.
 */
import { act, renderHook } from '@testing-library/react-native';
import { getAddress, pad, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import { clockNow } from '@/core/guard/clock';
import { parseHistory, type SendRecord } from '@/core/history/history';
import { CALIBUR } from '@/core/sponsored/calibur';
import type { Order } from '@/core/sponsored/payment';
import { createJsonStore } from '@/store/jsonStore';

import { useSponsoredPay } from '../sponsoredPay';
import { resetSponsoredWatches } from '../sponsoredWatch';
import { markUnlocked } from '../unlockClock';

const KEY = generatePrivateKey();
const ME = privateKeyToAccount(KEY).address;
const SHOP = privateKeyToAccount(generatePrivateKey()).address;
const ORDER: Order = { chainId: 1, token: getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29'), amount: 5000n * 10n ** 18n, shop: SHOP };

const mockWho = { key: KEY as Hex, address: ME as Address };
const mockDisk = { full: false };
const mockStore: { value: ReturnType<typeof createJsonStore<SendRecord[]>> | null } = { value: null };
jest.mock('../WalletProvider', () => ({ useWallet: () => ({ accounts: { accounts: [] }, withSigningKey: async (_id: string, fn: (k: Hex) => Promise<unknown>) => fn(mockWho.key) }) }));
jest.mock('../authorizeContext', () => ({ ...jest.requireActual('../authorizeContext'), useAuthorize: () => async () => true }));
const mockClient = {
  readContract: async ({ functionName }: { functionName: string }) => (functionName === 'balanceOf' ? 10n ** 24n : 0n),
  getBlock: async () => ({ timestamp: BigInt(Math.floor(Date.now() / 1000)), number: 100n }),
  getBlockNumber: async () => 100n,
  getTransactionCount: async () => 3,
  getCode: async () => undefined,
  getLogs: async () => [],
};
jest.mock('../chainState', () => ({ getClient: () => mockClient, getHistoryStore: () => mockStore.value }));
jest.mock('../opinions', () => ({ opinions: () => [mockClient, mockClient], publicOpinions: () => [] }));
jest.mock('../tokenState', () => ({ allTokens: () => [{ id: 'ethereum:JPYC', network: 'ethereum', symbol: 'JPYC', note: '', decimals: 18, address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', mark: '¥' }] }));
jest.mock('../spending', () => ({ needsAuthNow: () => false, sentAt: () => ({ at: Date.now() }) }));
const mockSalt = pad(CALIBUR.address, { size: 32 });
jest.mock('@/core/sponsored/account', () => ({
  ...jest.requireActual('@/core/sponsored/account'),
  readAccount: async () => ({ delegation: { kind: 'none' }, seq: 0n, domain: { name: 'Calibur', version: '1.0.0', chainId: 1, verifyingContract: mockWho.address, salt: mockSalt }, keys: [], entryPointChanged: false, spenders: [], tooMany: false }),
  confirmAccount: async () => true,
}));

beforeEach(() => {
  mockDisk.full = false;
  mockStore.value = createJsonStore<SendRecord[]>(
    {
      get: () => null,
      set: () => {
        if (mockDisk.full) throw new Error('database or disk is full');
      },
      delete: () => {},
    },
    'history.v1',
    parseHistory,
  );
  resetSponsoredWatches();
  markUnlocked(clockNow());
});
afterAll(() => resetSponsoredWatches());

async function sign() {
  const hook = await renderHook(() => useSponsoredPay(ORDER, { id: 'a1', address: ME, name: 'Main' }));
  await act(async () => {});
  await act(async () => {
    await hook.result.current.pay();
  });
  const kind = hook.result.current.phase.kind;
  await hook.unmount();
  return kind;
}

it('written down, the answer for the shop is shown', async () => {
  expect(await sign()).toBe('answer');
  expect(mockStore.value!.get()).toHaveLength(1);
});

it('not written down, there is no answer to show: it failed', async () => {
  mockDisk.full = true;
  expect(await sign()).toBe('failed');
  expect(mockStore.value!.get()).toHaveLength(0);
});
