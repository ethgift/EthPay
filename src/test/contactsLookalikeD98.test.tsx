/**
 * D98 (audit A2-M5): a look-alike of an address the owner knows is caught at the address book's entrance. The add
 * sheet says so in red with both addresses whole by fours, and goes on only through 「アドレス全体を確かめて登録する」;
 * what is confirmed names the whole address by fours, every time. The recents tab shows each address whole and marks
 * look-alikes (whose 登録 opens the add sheet); the edit sheet shows the address by fours, and a look-alike cannot be
 * 認証なしOK. Real ContactsScreen, ContactSheet, RecipientNote and lookalike code; stand-ins for Face ID/PIN, the
 * router, the clipboard, the toast and the wallet.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { getAddress, type Address, type Hex } from 'viem';

import type { Contact } from '@/core/contacts/contacts';
import { grouped, groupedLines } from '@/core/contacts/lookalike';
import { parseHistory, type SendRecord } from '@/core/history/history';
import { createJsonStore } from '@/store/jsonStore';
import { memoryDriver } from '@/store/settings/drivers';
import { renderWithTheme } from '@/test/render';
import { forgetPairs } from '@/wallet/lookalikeMemory';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const REAL = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const OTHER = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as Address;
const HASH = `0x${'cd'.repeat(32)}` as Hex;
// The same "0x3C44" and "93BC" as REAL, in the same letter case, and a different middle.
const FAKE = (() => {
  for (let i = 0; ; i++) {
    const a = getAddress(`0x3c44${i.toString(16).padStart(32, 'e')}93bc`);
    if (a.slice(0, 6) === REAL.slice(0, 6) && a.slice(-4) === REAL.slice(-4)) return a;
  }
})();
const LINE = '頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。';
const CHECK = 'アドレス全体を確かめて登録する';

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
  return { appDriver: () => driver, driverPersists: () => false };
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
const paid = (to: Address, network: SendRecord['network'] = 'ethereum'): SendRecord => ({
  hash: HASH,
  network,
  tokenId: `${network}:JPYC`,
  from: ME,
  to,
  // 1,000 JPYC: a send that makes someone known (KNOWN_AFTER, D126).
  amount: String(1000n * 10n ** 18n),
  at: 1,
  status: 'confirmed',
});
const contact = (address: Address, name: string, trusted: boolean): Contact => ({ id: name, address, name, icon: 'user', color: 'blue', trusted, createdAt: 0 });
const open = async () => {
  await renderWithTheme(<ContactsScreen />);
  await act(async () => {});
};
const pasteInSheet = async (address: Address) => {
  mockClipboard.text = address;
  await press(screen.getByText('アドレスを追加'));
  await press(screen.getByText('貼り付ける'));
};

beforeEach(() => {
  forgetPairs();
  jest.clearAllMocks();
  mockStores.history = createJsonStore(memoryDriver(), 'history.v1', parseHistory);
  mockStores.contacts = createJsonStore(memoryDriver(), 'contacts', () => [] as Contact[]);
});

describe('the add sheet (D98)', () => {
  it("a major token's contract is not taken into the book (audit A4-L49)", async () => {
    await open();
    await pasteInSheet('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
    expect(screen.getByText('通貨そのもののアドレスです。送り先ではありません')).toBeTruthy();
  });

  it('a look-alike of an address paid before: red, both addresses whole by fours, and only 「アドレス全体を確かめて登録する」 goes on; what is confirmed names the whole address', async () => {
    // Paid on Polygon: the recents tab of Ethereum does not offer it, but it is known.
    mockStores.history.update(() => [paid(REAL, 'polygon')]);
    await open();
    await pasteInSheet(FAKE);
    expect(screen.getByTestId('add-lookalike')).toBeTruthy();
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(screen.getByText('このアドレス')).toBeTruthy();
    expect(screen.getByText('前に送ったアドレス')).toBeTruthy();
    for (const line of [...groupedLines(FAKE), ...groupedLines(REAL)]) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText('つぎへ')).toBeNull();
    await press(screen.getByText(CHECK));
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).toHaveBeenCalledWith(`${grouped(FAKE)} をアドレス帳に登録します。`, undefined, { high: true });
    expect(grouped(FAKE)).toMatch(/^0x3C44 [0-9A-Fa-f]{4}( [0-9A-Fa-f]{4}){8}$/);
    expect(mockStores.contacts.get()).toEqual([expect.objectContaining({ address: FAKE })]);
  });

  it('like a contact too: named by it', async () => {
    mockStores.contacts.update(() => [contact(REAL, 'お店', false)]);
    await open();
    await pasteInSheet(FAKE);
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(screen.getByText('アドレス帳の「お店」')).toBeTruthy();
    expect(screen.getByText(CHECK)).toBeTruthy();
  });

  it('an address like no other: no red, つぎへ as before; the whole address in what is confirmed', async () => {
    mockStores.history.update(() => [paid(REAL, 'polygon')]);
    await open();
    await pasteInSheet(OTHER);
    expect(screen.queryByTestId('add-lookalike')).toBeNull();
    expect(screen.queryByText(CHECK)).toBeNull();
    await press(screen.getByText('つぎへ'));
    expect(mockAuthorize).toHaveBeenCalledWith('0x90F7 9bf6 EB2c 4f87 0365 E785 982E 1f10 1E93 b906 をアドレス帳に登録します。', undefined, { high: true });
  });
});

describe('the recents tab (D98)', () => {
  it('each address whole by fours; a look-alike row is marked, and its 登録 opens the add sheet in red instead of asking at once', async () => {
    mockStores.contacts.update(() => [contact(REAL, 'お店', false)]);
    mockStores.history.update(() => [paid(FAKE), paid(OTHER)]);
    await open();
    await press(screen.getByText('さいきん送った相手'));
    // 「登録」 is below the address, which keeps the whole width (audit A4-C271).
    for (const add of screen.getAllByText('登録')) expect(StyleSheet.flatten(add.parent!.parent!.props.style)?.flexDirection).toBeUndefined();
    for (const line of [...groupedLines(FAKE), ...groupedLines(OTHER)]) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText(/・・/)).toBeNull();
    expect(screen.getAllByText('よく似たアドレスがあります')).toHaveLength(1);
    await press(screen.getByLabelText(`${FAKE} を登録`));
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(screen.getByText(CHECK)).toBeTruthy();
  });

  it('an unmarked row is registered at once, the whole address in what is confirmed', async () => {
    mockStores.history.update(() => [paid(OTHER)]);
    await open();
    await press(screen.getByText('さいきん送った相手'));
    expect(screen.queryByText('よく似たアドレスがあります')).toBeNull();
    await press(screen.getByLabelText(`${OTHER} を登録`));
    expect(mockAuthorize).toHaveBeenCalledWith(`${grouped(OTHER)} をアドレス帳に登録します。`, undefined, { high: true });
  });
});

describe('the edit sheet (D98)', () => {
  it('a look-alike contact: the address by fours; 認証なしOK off and cannot be turned on; saved off; not marked 認証なしOK in the list', async () => {
    mockStores.history.update(() => [paid(REAL)]);
    mockStores.contacts.update(() => [contact(FAKE, '相手 1', true)]);
    await open();
    expect(screen.queryByText('認証なしOK')).toBeNull();
    await press(screen.getByText('相手 1'));
    for (const line of groupedLines(FAKE)) expect(screen.getByText(line)).toBeTruthy();
    const sw = screen.getByRole('switch', { name: '認証なしOK' });
    expect(sw).not.toBeChecked();
    expect(sw).toBeDisabled();
    expect(screen.getByText('よく似たアドレスがあるので、オンにできません。')).toBeTruthy();
    await press(screen.getByText('パスワード認証で保存'));
    expect(mockStores.contacts.get()[0].trusted).toBe(false);
  });

  it('a contact like no other: 認証なしOK as before', async () => {
    mockStores.contacts.update(() => [contact(OTHER, '息子', true)]);
    await open();
    expect(screen.getByText('認証なしOK')).toBeTruthy();
    await press(screen.getByText('息子'));
    const sw = screen.getByRole('switch', { name: '認証なしOK' });
    expect(sw).toBeChecked();
    expect(sw).not.toBeDisabled();
    expect(screen.queryByText('よく似たアドレスがあるので、オンにできません。')).toBeNull();
    await press(screen.getByText('パスワード認証で保存'));
    expect(mockStores.contacts.get()[0].trusted).toBe(true);
  });
});

describe('the edit sheet starts from what is saved (audit A4-I120)', () => {
  it.each([
    ['on', false],
    ['off', true],
  ])('認証なしOK turned %s and not saved: opened again, it shows the saved one', async (_l, saved) => {
    mockStores.contacts.update(() => [contact(OTHER, 'さくら', saved)]);
    await open();
    await press(screen.getByText('さくら'));
    const trust = () => screen.getByRole('switch', { name: '認証なしOK' });
    await press(trust());
    expect((trust().props.accessibilityState as { checked: boolean }).checked).toBe(!saved);
    mockAuthorize.mockResolvedValueOnce(false);
    await press(screen.getByText('パスワード認証で保存'));
    expect(mockStores.contacts.get()[0].trusted).toBe(saved);
    await press(screen.getAllByText('さくら')[0]);
    expect((trust().props.accessibilityState as { checked: boolean }).checked).toBe(saved);
  });
});
