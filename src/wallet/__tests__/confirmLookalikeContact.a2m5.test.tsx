/**
 * Audit A2-M5 on the real confirm screen (2-4) with the real needsAuthNow (src/wallet/spending.ts not stood in for),
 * the owner having set a 24-hour amount of 1 ETH. A 4+4 look-alike of an address paid before, saved as a contact,
 * was shown by its short form with no red line, and a send under the amount went with the swipe alone. Now it is held
 * to the look-alike rule like any other (D91): the red line, the whole address by fours under the contact's name, and
 * Face ID / the PIN whatever the amount, 「認証なしOK」 or not. A contact that looks like nothing else is as before.
 * (PoC docs/security/poc/2026-12-11/tests/F06-01-code/confirmLookalikeContact.test.tsx, expectation reversed.)
 */
import { act, screen } from '@testing-library/react-native';
import { getAddress, type Address, type Hex } from 'viem';

import type { Contact } from '@/core/contacts/contacts';
import { groupedLines } from '@/core/contacts/lookalike';
import { safeClockNow } from '@/core/guard/clock';
import { parseHistory, type SendRecord } from '@/core/history/history';
import type { Limits } from '@/core/limits/limits';
import { createJsonStore } from '@/store/jsonStore';
import { getSettingsStore } from '@/store/settings';
import { memoryDriver } from '@/store/settings/drivers';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { sendDraft } from '@/wallet/sendDraft';
import { getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';
import { markUnlocked } from '@/wallet/unlockClock';
import { forgetPairs } from '@/wallet/lookalikeMemory';

// Public development addresses (Hardhat/Foundry), no real funds.
const REAL = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const OTHER = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as Address;
const HASH = `0x${'cd'.repeat(32)}` as Hex;
// The same "0x3C44" and "93BC" as REAL, in the same letter case, and a different middle.
const FAKE = (() => {
  for (let i = 0; ; i++) {
    const a = getAddress(`0x3c44${i.toString(16).padStart(32, '7')}93bc`);
    if (a.slice(0, 6) === REAL.slice(0, 6) && a.slice(-4) === REAL.slice(-4)) return a;
  }
})();

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, usePreventRemove: () => () => {} }));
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
jest.mock('@/wallet/useCloseSend', () => ({ useCloseSend: () => jest.fn(), useEndSend: () => jest.fn() }));
jest.mock('@/wallet/feeQuote', () => ({ ...jest.requireActual('@/wallet/feeQuote'), guardedQuote: async () => ({ gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 21000n, likelyFee: 21000n }) }));
const mockStores = {
  history: null as unknown as ReturnType<typeof createJsonStore<SendRecord[]>>,
  contacts: null as unknown as ReturnType<typeof createJsonStore<Contact[]>>,
  limits: {} as Limits,
};
jest.mock('@/wallet/chainState', () => ({ ...jest.requireActual('@/wallet/chainState'), getClient: () => ({}), getHistoryStore: () => mockStores.history }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => mockStores.contacts,
  getLimitsStore: () => ({ get: () => mockStores.limits, subscribe: () => () => {} }),
}));
const mockSendNow = jest.fn();
jest.mock('@/wallet/txActivity', () => ({ sendNow: (...a: unknown[]) => mockSendNow(...a), useActivity: () => [] }));
jest.mock('@/wallet/outcome', () => ({ waitAndSettle: async () => 'confirmed' }));

// eslint-disable-next-line import/first
import ConfirmScreen from '@/app/send/confirm';

const FIRST = 'はじめて送る相手です。アドレス全体を、相手が見せているものと一文字ずつ比べてください。';
const sentTo = (to: Address): SendRecord => ({ hash: HASH, network: 'ethereum', tokenId: 'ethereum:ETH', from: mockWallet.accounts.accounts[0].address as Address, to, amount: String(10n ** 18n), at: 1, status: 'confirmed' });
const contact = (address: Address, trusted: boolean): Contact => ({ id: 'c1', address, name: '相手 1', icon: 'user', color: 'blue', trusted, createdAt: 2 });

beforeEach(() => {
  forgetPairs();
  jest.clearAllMocks();
  // Unlocked a moment ago on the clock nobody can set: the 24-hour window is trusted (spending.trustedNow).
  markUnlocked(safeClockNow());
  mockStores.history = createJsonStore(memoryDriver(), 'history.v1', parseHistory);
  mockStores.contacts = createJsonStore(memoryDriver(), 'contacts', () => [] as Contact[]);
  // The owner set 1 ETH as the amount that goes with the swipe alone in 24 hours: this 0.1 ETH is under it.
  mockStores.limits = { 'ethereum:ETH': (10n ** 18n).toString() };
  getTokenStore().update(() => NO_TOKEN_PREFS);
  getSettingsStore().set('network', 'ethereum');
  sendDraft.reset();
  mockSendNow.mockImplementation(async (p: { record: (h: Hex) => void }) => {
    p.record(HASH);
    return { id: 'x', hash: HASH, raw: '0x02', nonce: 7, outcome: 'accepted', errors: [] };
  });
  // The owner paid REAL once before.
  mockStores.history.update(() => [sentTo(REAL)]);
});

const open = async (to: Address) => {
  sendDraft.set({ to, tokenId: 'ethereum:ETH', amount: 10n ** 17n });
  await renderWithTheme(<ConfirmScreen />);
  await act(async () => {});
};
const swipe = async () => {
  await swipeToConfirm('スワイプで送る');
  await act(async () => {});
};

describe('a look-alike of an address paid before, saved as a contact (audit A2-M5)', () => {
  it.each([false, true])('red, the whole address under its name, and Face ID / the PIN under the amount (認証なしOK: %s)', async (trusted) => {
    mockStores.contacts.update(() => [contact(FAKE, trusted)]);
    await open(FAKE);
    expect(screen.getByTestId('lookalike-warning')).toBeTruthy();
    expect(screen.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
    expect(screen.getByText('前に送ったアドレス')).toBeTruthy();
    // The contact's name, and the whole address by fours to be compared, not the short form.
    expect(screen.getByText('相手 1')).toBeTruthy();
    expect(screen.getByLabelText(FAKE)).toBeTruthy();
    for (const line of groupedLines(FAKE)) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText(' ・・ ')).toBeNull();
    // Known (saved by the owner), so not called someone new.
    expect(screen.queryByText(FIRST)).toBeNull();
    await swipe();
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).toHaveBeenCalledWith('0.1 ETH を送金します。', undefined, { high: true });
    expect(mockSendNow).toHaveBeenCalledTimes(1);
    expect(mockAuthorize.mock.invocationCallOrder[0]).toBeLessThan(mockSendNow.mock.invocationCallOrder[0]);
  });

  it('the real address paid before: red too, naming the contact it looks like, and Face ID / the PIN', async () => {
    mockStores.contacts.update(() => [contact(FAKE, false)]);
    await open(REAL);
    expect(screen.getByTestId('lookalike-warning')).toBeTruthy();
    expect(screen.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
    expect(screen.getByText('アドレス帳の「相手 1」')).toBeTruthy();
    await swipe();
    expect(mockAuthorize).toHaveBeenCalledWith('0.1 ETH を送金します。', undefined, { high: true });
    expect(mockSendNow).toHaveBeenCalledTimes(1);
  });
});

describe('a contact that looks like no other known address', () => {
  it('as before: its name, the short form, no red line, and under the amount the swipe alone sends', async () => {
    mockStores.contacts.update(() => [contact(OTHER, false)]);
    await open(OTHER);
    expect(screen.queryByTestId('lookalike-warning')).toBeNull();
    expect(screen.queryByText(/頭と尻尾が同じ/)).toBeNull();
    expect(screen.queryByText(FIRST)).toBeNull();
    expect(screen.getByText('相手 1')).toBeTruthy();
    expect(screen.getByText(' ・・ ')).toBeTruthy();
    expect(screen.getByText(OTHER)).toBeTruthy();
    await swipe();
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSendNow).toHaveBeenCalledTimes(1);
  });
});
