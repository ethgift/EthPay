/**
 * Audit A2-M5: a 4+4 look-alike of an address the owner paid before (here on another network, so the recents tab of
 * the current network does not offer it), saved through the address book's add sheet, was green with a name and
 * 'known' for sites, and the real address was the one called a swap. A contact is no longer taken out of the
 * look-alike test (D91): both are red, each named as like the other, while both are known. A contact that
 * looks like no other known address is green with its name, as before.
 * (PoC docs/security/poc/2026-12-11/tests/F06-01-impact/addressBookLookalike.test.tsx, expectation reversed.) Real
 * ContactsScreen, RecipientNote, lookalike and requestFlow code; stand-ins only for Face ID/PIN, the router, the
 * clipboard, the toast and the wallet.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { getAddress, type Address, type Hex } from 'viem';

import { RecipientNote } from '@/components/wallet/RecipientNote';
import type { Contact } from '@/core/contacts/contacts';
import { knownAddresses, recipientKind } from '@/core/contacts/lookalike';
import type { Decoded } from '@/core/decode/decode';
import { parseHistory, type SendRecord } from '@/core/history/history';
import { createJsonStore } from '@/store/jsonStore';
import { memoryDriver } from '@/store/settings/drivers';
import { renderWithTheme } from '@/test/render';
import { recipientRisk, RECIPIENT_RISK } from '@/wallet/requestFlow';
import { forgetPairs } from '@/wallet/lookalikeMemory';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const REAL = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const OTHER = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as Address;
const JPYC = '0x431D5dfF03120AFA4bDf332c61A6e1766eF37BDB' as Address;
const HASH = `0x${'cd'.repeat(32)}` as Hex;
// The same "0x3C44" and "93BC" as REAL, in the same letter case, and a different middle.
const FAKE = (() => {
  for (let i = 0; ; i++) {
    const a = getAddress(`0x3c44${i.toString(16).padStart(32, 'e')}93bc`);
    if (a.slice(0, 6) === REAL.slice(0, 6) && a.slice(-4) === REAL.slice(-4)) return a;
  }
})();

const mockAuthorize = jest.fn(async (_prompt: string, _action?: unknown, _opts?: unknown) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => 'パスワード認証' }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
const mockClipboard = { text: '' };
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => mockClipboard.text) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver: memory } = jest.requireActual('@/store/settings/drivers');
  const driver = memory();
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('@/wallet/WalletProvider', () => {
  const accounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' };
  return { useWallet: () => ({ accounts }), getAccountsStore: () => ({ get: () => accounts, subscribe: () => () => {} }) };
});
const mockStores = {
  history: null as unknown as ReturnType<typeof createJsonStore<SendRecord[]>>,
  contacts: null as unknown as ReturnType<typeof createJsonStore<Contact[]>>,
};
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  return { useNetwork: () => [NETWORKS.ethereum, () => {}], useTokens: () => [], getHistoryStore: () => mockStores.history };
});
const mockNoLimits = {};
const mockNoHeld: Contact[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({
    get: () => mockStores.contacts.get(),
    update: (fn: (l: Contact[]) => Contact[]) => mockStores.contacts.update(fn),
    subscribe: (l: () => void) => mockStores.contacts.subscribe(l),
    held: () => mockNoHeld,
    tampered: () => false,
    release: jest.fn(),
    dropHeld: jest.fn(),
  }),
  getLimitsStore: () => ({ get: () => mockNoLimits, subscribe: () => () => {} }),
}));

// eslint-disable-next-line import/first
import ContactsScreen from '@/app/manage/contacts';

const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};
const sources = () => ({ contacts: mockStores.contacts.get(), history: mockStores.history.get(), own: [] as { address: Address; name?: string }[] });
const transferTo = (to: Address): Decoded => ({ kind: 'send-token', token: JPYC, to, amount: 10n ** 18n });
const SWAP = /頭と尻尾が同じで、/;

/** Through the real add sheet: アドレスを追加 → 貼り付ける → つぎへ, Face ID / the PIN passed. */
const addThroughSheet = async (address: Address, button = 'つぎへ') => {
  mockClipboard.text = address;
  const view = await renderWithTheme(<ContactsScreen />);
  await press(screen.getByText('アドレスを追加'));
  await press(screen.getByText('貼り付ける'));
  await press(screen.getByText(button));
  expect(mockAuthorize).toHaveBeenCalledTimes(1);
  expect(mockStores.contacts.get()).toEqual([expect.objectContaining({ address, name: '相手 1' })]);
  await act(async () => {
    view.unmount();
  });
};

const note = async (address: Address) => {
  const view = await renderWithTheme(<RecipientNote address={address} known={knownAddresses(sources())} />);
  await act(async () => {});
  return view;
};

beforeEach(() => {
  forgetPairs();
  jest.clearAllMocks();
  mockStores.history = createJsonStore(memoryDriver(), 'history.v1', parseHistory);
  mockStores.contacts = createJsonStore(memoryDriver(), 'contacts', () => [] as Contact[]);
  // The owner paid REAL once from this app, on Polygon. The wallet is now on Ethereum.
  mockStores.history.update(() => [{ hash: HASH, network: 'polygon', tokenId: 'polygon:JPYC', from: ME, to: REAL, amount: String(1000n * 10n ** 18n), at: 1, status: 'confirmed' }]);
});

it('a look-alike saved through the add sheet stays red and is never called by its name in green; the real one is red too', async () => {
  // Said at the entrance since D98: the add sheet goes on only through 「アドレス全体を確かめて登録する」.
  await addThroughSheet(FAKE, 'アドレス全体を確かめて登録する');

  // The saved look-alike: still a look-alike of the address paid before, and red for sites.
  expect(recipientKind(FAKE, knownAddresses(sources()))).toMatchObject({ kind: 'lookalike', like: { address: REAL, kind: 'sent' } });
  expect(RECIPIENT_RISK[recipientRisk(transferTo(FAKE), sources())]).toBe('danger');
  const fakeNote = await note(FAKE);
  expect(fakeNote.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
  expect(fakeNote.getByText('前に送ったアドレス')).toBeTruthy();
  expect(fakeNote.queryByText('相手 1')).toBeNull();
  await act(async () => {
    fakeNote.unmount();
  });

  // The real address: red too, named as like the saved one.
  expect(RECIPIENT_RISK[recipientRisk(transferTo(REAL), sources())]).toBe('danger');
  const realNote = await note(REAL);
  expect(realNote.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
  expect(realNote.getByText('アドレス帳の「相手 1」')).toBeTruthy();
});

it('a contact that looks like no other known address: green with its name, and safe for sites, as before', async () => {
  await addThroughSheet(OTHER);

  expect(recipientKind(OTHER, knownAddresses(sources()))).toEqual({ kind: 'known' });
  expect(RECIPIENT_RISK[recipientRisk(transferTo(OTHER), sources())]).toBe('safe');
  const view = await note(OTHER);
  expect(view.getByText('相手 1')).toBeTruthy();
  expect(view.queryByText(SWAP)).toBeNull();
  expect(view.queryByText('アドレス帳にないアドレスです。')).toBeNull();
});
