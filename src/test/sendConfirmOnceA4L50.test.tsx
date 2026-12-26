/**
 * Audit A4-L50: the send confirmation starts one send however often its swipe says yes, by a mark of its own (as the
 * other payment screens have); given back only when nothing was sent (the owner said no). The swipe itself is
 * SwipeToConfirm.once.test.tsx.
 */
import { act } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import type { Contact } from '@/core/contacts/contacts';
import { parseHistory, type SendRecord } from '@/core/history/history';
import { createJsonStore } from '@/store/jsonStore';
import { getSettingsStore } from '@/store/settings';
import { memoryDriver } from '@/store/settings/drivers';
import { renderWithTheme } from '@/test/render';
import type { ConfirmProof } from '@/wallet/humanCheck';
import { sendDraft } from '@/wallet/sendDraft';
import { getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';
import { forgetPairs } from '@/wallet/lookalikeMemory';

// Public development addresses (Hardhat/Foundry), no real funds.
const SHOP = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const HASH = `0x${'ab'.repeat(32)}` as Hex;

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
/** What the screen asked of the guard against being left (the back button, a gesture, the phone's own back). */
const mockGuard: { on: boolean; prevented: (() => void) | null } = { on: false, prevented: null };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  usePreventRemove: (on: boolean, prevented: () => void) => {
    mockGuard.on = on;
    mockGuard.prevented = prevented;
    return () => {};
  },
}));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver: memory } = jest.requireActual('@/store/settings/drivers');
  const driver = memory();
  return { driverPersists: () => false, appDriver: () => driver };
});
const mockWallet = {
  accounts: { wallets: [], accounts: [{ id: 'a1', name: 'アドレス 1', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' },
  withSigningKey: jest.fn(),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet, getAccountsStore: () => ({ get: () => mockWallet.accounts, subscribe: () => () => {} }) }));
const mockAuthorize = jest.fn(async (_q: string, _a?: unknown, _o?: unknown) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/wallet/a11yGuard', () => ({ ...jest.requireActual('@/wallet/a11yGuard'), useStrictGuard: () => false }));
jest.mock('@/wallet/rpcTrust', () => ({ useRpcDisagreed: () => false }));
jest.mock('@/components/wallet/RpcBadge', () => ({ RpcBadge: () => null }));
const mockClose = jest.fn();
jest.mock('@/wallet/useCloseSend', () => ({ useCloseSend: () => mockClose, useEndSend: () => mockClose }));
jest.mock('@/wallet/feeQuote', () => ({ ...jest.requireActual('@/wallet/feeQuote'), guardedQuote: async () => ({ gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 21000n, likelyFee: 21000n }) }));
const mockStores = {
  history: null as unknown as ReturnType<typeof createJsonStore<SendRecord[]>>,
  contacts: null as unknown as ReturnType<typeof createJsonStore<Contact[]>>,
};
jest.mock('@/wallet/chainState', () => ({
  ...jest.requireActual('@/wallet/chainState'),
  getClient: () => ({}),
  getHistoryStore: () => mockStores.history,
}));
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => mockStores.contacts }));
const mockNeedsAuth = { value: false };
jest.mock('@/wallet/spending', () => ({ needsAuthNow: () => mockNeedsAuth.value, sentAt: () => ({ at: Date.now() }) }));
const mockSendNow = jest.fn();
jest.mock('@/wallet/txActivity', () => ({ sendNow: (...a: unknown[]) => mockSendNow(...a), useActivity: () => [] }));
jest.mock('@/wallet/outcome', () => ({ waitAndSettle: async () => 'confirmed' }));

/** The swipe's place: what the screen hands it, called by the test as often as it likes. */
const mockSwipe: { confirm: ((p: ConfirmProof) => void) | null } = { confirm: null };
jest.mock('@/components/motion/SwipeToConfirm', () => ({
  SwipeToConfirm: ({ onConfirm }: { onConfirm: (p: ConfirmProof) => void }) => {
    mockSwipe.confirm = onConfirm;
    return null;
  },
}));

// eslint-disable-next-line import/first
import ConfirmScreen from '@/app/send/confirm';

beforeEach(() => {
  forgetPairs();
  jest.clearAllMocks();
  mockStores.history = createJsonStore(memoryDriver(), 'history.v1', parseHistory);
  mockStores.contacts = createJsonStore(memoryDriver(), 'contacts', () => [] as Contact[]);
  mockNeedsAuth.value = false;
  getTokenStore().update(() => NO_TOKEN_PREFS);
  getSettingsStore().set('network', 'ethereum');
  sendDraft.reset();
  mockGuard.on = false;
  mockGuard.prevented = null;
  mockSendNow.mockImplementation(async (p: { record: (h: Hex) => void }) => {
    p.record(HASH);
    return { id: 'x', hash: HASH, raw: '0x02', nonce: 7, outcome: 'accepted', errors: [] };
  });
});

const open = async () => {
  await renderWithTheme(<ConfirmScreen />);
  await act(async () => {});
};

const swiped = () => mockSwipe.confirm!({ via: 'swipe' });

it('confirmed twice before the next draw: asked once, sent once', async () => {
  mockNeedsAuth.value = true;
  sendDraft.set({ to: SHOP, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
  await open();
  await act(async () => {
    swiped();
    swiped();
  });
  expect(mockAuthorize).toHaveBeenCalledTimes(1);
  expect(mockSendNow).toHaveBeenCalledTimes(1);
});

it('after a no it can be confirmed again', async () => {
  mockNeedsAuth.value = true;
  mockAuthorize.mockResolvedValueOnce(false);
  sendDraft.set({ to: SHOP, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
  await open();
  await act(async () => swiped());
  expect(mockSendNow).not.toHaveBeenCalled();
  await act(async () => swiped());
  expect(mockSendNow).toHaveBeenCalledTimes(1);
});
