/**
 * 2-4 送金の確認 drawn with the real send draft, token list and settings; stand-ins for the wallet, the chain, Face ID
 * and the router. The network is always named, and a token of another network is never sent on this one (audit L29).
 * Nothing to send is home, not a form; once a send was tried, leaving goes home, never back to the filled form (L9).
 * A token that is not registered is named as its own say, and always asks Face ID or the PIN (M15). Someone the owner
 * does not know is shown whole, to be compared; an address that looks like a known one always asks (M16).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { getAddress, type Address, type Hex } from 'viem';

import type { Contact } from '@/core/contacts/contacts';
import { parseHistory, type SendRecord } from '@/core/history/history';
import { customToken, findToken } from '@/core/tokens/registry';
import { createJsonStore } from '@/store/jsonStore';
import { getSettingsStore } from '@/store/settings';
import { memoryDriver } from '@/store/settings/drivers';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { addressCheck } from '@/wallet/addressCheck';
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

describe('the network on the confirm screen (audit L29)', () => {
  it('is always named', async () => {
    getSettingsStore().set('network', 'base');
    sendDraft.set({ to: SHOP, tokenId: 'base:ETH', amount: 10n ** 15n });
    await open();
    expect(screen.getByLabelText('Base')).toBeTruthy();
    expect(screen.getByText('スワイプで送る')).toBeTruthy();
  });

  it('a token of another network is never offered for sending on this one', async () => {
    sendDraft.set({ to: SHOP, tokenId: 'polygon:JPYC', amount: 10n ** 18n });
    await open();
    expect(screen.queryByText('スワイプで送る')).toBeNull();
  });
});

describe('what is left of a send (audit L9)', () => {
  it('come to with nothing to send: home at once, never a form', async () => {
    await open();
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('送る内容がありません')).toBeNull();
    expect(screen.queryByText('スワイプで送る')).toBeNull();
  });

  it('before the swipe, the back button goes back as ever', async () => {
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
    await open();
    expect(mockGuard.on).toBe(false);
    expect(mockClose).not.toHaveBeenCalled();
  });

  it('while 送っています is shown, the back button goes home, not to the amount', async () => {
    mockSendNow.mockImplementation(() => new Promise(() => {}));
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
    await open();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(screen.getByText('送っています')).toBeTruthy();
    expect(mockGuard.on).toBe(true);
    await act(async () => {
      mockGuard.prevented!();
    });
    expect(mockGuard.on).toBe(false);
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it('after it was sent, the back button and ホームへ both go home', async () => {
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
    await open();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(screen.getByText('送りました')).toBeTruthy();
    expect(mockGuard.on).toBe(true);
    await act(async () => {
      fireEvent.press(screen.getByText('ホームへ'));
    });
    expect(mockGuard.on).toBe(false);
    expect(mockClose).toHaveBeenCalledTimes(1);
  });
});

describe('a currency a payment request asked for (audit M15)', () => {
  // A contract the app does not list (a public development address, no real funds).
  const OTHER = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;

  it('an added one whose row was changed outside the app: its smallest unit too, and asked every time (audit A4-L30)', async () => {
    // USDC (6 decimals) with 8 written into the row: 1,000 USDC reads as 10.
    const token = { ...customToken('ethereum', OTHER, 'USDC', 8, { noImage: true }), unsure: true as const };
    getTokenStore().update(() => ({ ...NO_TOKEN_PREFS, custom: [token] }));
    sendDraft.set({ to: SHOP, tokenId: token.id, amount: 1_000_000_000n });
    await open();
    expect(screen.getAllByText(/1000000000（0x5FbD ・・ 0aa3 のトークンの最小単位）/).length).toBeGreaterThan(0);
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockAuthorize).toHaveBeenCalledWith(expect.stringContaining('最小単位'), undefined, { high: true });
  });

  it('A4-J200: the record of an added token keeps what it was called; one of the app’s own list needs none', async () => {
    const token = customToken('ethereum', OTHER, 'SPT', 6, { noImage: true });
    getTokenStore().update(() => ({ ...NO_TOKEN_PREFS, custom: [token] }));
    for (const [tokenId, named] of [[token.id, { symbol: 'SPT', decimals: 6 }], ['ethereum:JPYC', undefined]] as const) {
      sendDraft.set({ to: SHOP, tokenId, amount: 2_500_000n });
      await open();
      await swipeToConfirm('スワイプで送る');
      await act(async () => {});
      expect(mockStores.history.get()[0]).toMatchObject({ tokenId, amount: '2500000' });
      expect(mockStores.history.get()[0].named).toEqual(named);
      mockStores.history.update(() => []);
      await screen.unmount();
    }
  });

  it('one that is not registered: named as its own say, and Face ID or the PIN whatever the amount', async () => {
    const token = customToken('ethereum', OTHER, 'SPT', 6, { noImage: true });
    sendDraft.set({ to: SHOP, tokenId: token.id, amount: 2_500_000n, asked: { token, registered: false } });
    await open();
    expect(screen.getByText('自称「SPT」')).toBeTruthy();
    // Its amount in the smallest unit too, with the contract, on the screen and in what is confirmed (audit A2-L33, D128).
    expect(screen.getByText('2500000（0x5FbD ・・ 0aa3 のトークンの最小単位）')).toBeTruthy();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockAuthorize).toHaveBeenCalledWith('2.5 自称「SPT」 を送金します。量は 2500000（0x5FbD ・・ 0aa3 のトークンの最小単位）です。', undefined, { high: true });
    expect(mockSendNow).toHaveBeenCalledTimes(1);
    expect(mockSendNow.mock.calls[0][0]).toMatchObject({ tx: { to: OTHER, value: 0n } });
    // Kept as what it called itself (audit A4-J200).
    expect(mockStores.history.get()[0].named).toEqual({ symbol: 'SPT', decimals: 6, claimed: true });
  });

  it('a hidden one is the owner\'s own: the usual rule', async () => {
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:JPYC', amount: 10n ** 18n, asked: { token: findToken('ethereum:JPYC')!, registered: true } });
    await open();
    expect(screen.getByText('JPYC')).toBeTruthy();
    expect(screen.queryByTestId('smallest-units')).toBeNull();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSendNow).toHaveBeenCalledTimes(1);
  });

  it('a listed one taken off the list (its decimals the app\'s own): no smallest unit, the usual words (D128)', async () => {
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:JPYC', amount: 10n ** 18n, asked: { token: findToken('ethereum:JPYC')!, registered: false } });
    mockNeedsAuth.value = true;
    await open();
    expect(screen.queryByTestId('smallest-units')).toBeNull();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockAuthorize).toHaveBeenCalledWith('1 JPYC を送金します。', undefined, { high: true });
  });
});

describe('who the recipient is (audit M16)', () => {
  // The same "0x3C44" and "93BC" as SHOP, in the same letter case, and a different middle.
  const FAKE = (() => {
    for (let i = 0; ; i++) {
      const a = getAddress(`0x3c44${i.toString(16).padStart(32, 'd')}93bc`);
      if (a.slice(0, 6) === SHOP.slice(0, 6) && a.slice(-4) === SHOP.slice(-4)) return a;
    }
  })();
  const sentTo = (to: Address): SendRecord => ({ hash: HASH, network: 'ethereum', tokenId: 'ethereum:ETH', from: mockWallet.accounts.accounts[0].address as Address, to, amount: String(10n ** 18n), at: 1, status: 'confirmed' });
  const FIRST = 'はじめて送る相手です。アドレス全体を、相手が見せているものと一文字ずつ比べてください。';
  const lines = (a: Address) => [`0x${a.slice(2, 6)} ${a.slice(6, 10)} ${a.slice(10, 14)} ${a.slice(14, 18)} ${a.slice(18, 22)}`, `${a.slice(22, 26)} ${a.slice(26, 30)} ${a.slice(30, 34)} ${a.slice(34, 38)} ${a.slice(38, 42)}`];

  afterEach(() => addressCheck.reset());

  it('someone new: the whole address by fours on two lines, and the first-time note; the usual rule for Face ID', async () => {
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
    await open();
    expect(lines(SHOP)).toEqual(['0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC']);
    // Each of the two lines stays one line (on a narrow screen it is made smaller, not wrapped into uneven pieces).
    for (const l of lines(SHOP)) expect(screen.getByText(l).props).toEqual(expect.objectContaining({ numberOfLines: 1, adjustsFontSizeToFit: true }));
    expect(screen.getByText(FIRST)).toBeTruthy();
    expect(screen.queryByText(/最初と最後の4文字/)).toBeNull();
    expect(screen.queryByText(' ・・ ')).toBeNull();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it('A4-I186: a trifle sent to them a moment ago: not called the first time beside 「先ほど送金しています」, still to be compared', async () => {
    mockStores.history.update(() => [{ ...sentTo(SHOP), amount: '1000', at: Date.now() - 8 * 60_000 }]);
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
    await open();
    expect(screen.getByTestId('twin-warning')).toBeTruthy();
    expect(screen.queryByText(/はじめて送る相手/)).toBeNull();
    expect(screen.getByText('アドレス全体を、相手が見せているものと一文字ずつ比べてください。')).toBeTruthy();
    expect(screen.getByText(lines(SHOP)[0])).toBeTruthy();
  });

  it('someone sent to before: the short form, no note', async () => {
    mockStores.history.update(() => [sentTo(SHOP)]);
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
    await open();
    expect(screen.getByText(' ・・ ')).toBeTruthy();
    expect(screen.queryByText(/はじめて送る相手/)).toBeNull();
    expect(screen.queryByText(lines(SHOP)[0])).toBeNull();
  });

  it('one of the own accounts, once the vault has given it, is not someone new', async () => {
    const OWN = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
    mockWallet.accounts.accounts.push({ id: 'a2', name: 'サブ', address: OWN });
    try {
      addressCheck.mark(['a2'], []);
      sendDraft.set({ to: OWN, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
      await open();
      expect(screen.queryByText(/はじめて送る相手/)).toBeNull();
      expect(screen.getByText(' ・・ ')).toBeTruthy();
    } finally {
      mockWallet.accounts.accounts.pop();
    }
  });

  it('like someone sent to: the two whole addresses differ, said in red, and Face ID or the PIN whatever the amount', async () => {
    mockStores.history.update(() => [sentTo(SHOP)]);
    sendDraft.set({ to: FAKE, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
    await open();
    // The short forms are the same; the whole ones are not.
    expect(`${FAKE.slice(0, 6)}${FAKE.slice(-4)}`).toBe(`${SHOP.slice(0, 6)}${SHOP.slice(-4)}`);
    expect(lines(FAKE)).not.toEqual(lines(SHOP));
    for (const l of lines(FAKE)) expect(screen.getByText(l)).toBeTruthy();
    expect(screen.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
    expect(screen.getByText('前に送ったアドレス')).toBeTruthy();
    // To compare the whole address is said once, in red (the owner's rule D3 of 2026-12-23).
    expect(screen.queryByText(FIRST)).toBeNull();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockAuthorize).toHaveBeenCalledWith(expect.any(String), undefined, { high: true });
  });

  it('like a contact: named by the contact', async () => {
    mockStores.contacts.update(() => [{ id: 'c1', address: SHOP, name: 'お店', icon: 'user', color: 'blue', trusted: true, createdAt: 0 }]);
    sendDraft.set({ to: FAKE, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
    await open();
    expect(screen.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
    expect(screen.getByText('アドレス帳の「お店」')).toBeTruthy();
  });
});

describe('a look-alike paid once no longer turns the warning round (audit A2-L2, D126)', () => {
  // V: the swap's address, with the same head and tail as SHOP (R, the real one).
  const V = (() => {
    for (let i = 0; ; i++) {
      const a = getAddress(`0x3c44${i.toString(16).padStart(32, 'e')}93bc`);
      if (a.slice(0, 6) === SHOP.slice(0, 6) && a.slice(-4) === SHOP.slice(-4)) return a;
    }
  })();
  const paid = (to: Address, patch: Partial<SendRecord> = {}): SendRecord => ({
    hash: HASH,
    network: 'ethereum',
    tokenId: 'ethereum:ETH',
    from: mockWallet.accounts.accounts[0].address as Address,
    to,
    amount: String(10n ** 17n),
    at: 1,
    status: 'confirmed',
    ...patch,
  });
  const FIRST = 'はじめて送る相手です。アドレス全体を、相手が見せているものと一文字ずつ比べてください。';
  const LINE = '頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。';

  it('V paid once from the send screens, then R: red without calling either the swap; then V again in the same run: red too, whole, and Face ID or the PIN (it went through in the short form before)', async () => {
    mockStores.history.update(() => [paid(V)]);
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
    const first = await renderWithTheme(<ConfirmScreen />);
    await act(async () => {});
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(screen.getByText('前に送ったアドレス')).toBeTruthy();
    expect(screen.queryByText(/すり替え/)).toBeNull();
    await act(async () => first.unmount());

    sendDraft.reset();
    sendDraft.set({ to: V, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
    await open();
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(screen.getByText('もう一つのアドレス')).toBeTruthy();
    expect(screen.queryByText(' ・・ ')).toBeNull();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockAuthorize).toHaveBeenCalledWith(expect.any(String), undefined, { high: true });
  });

  it('a send still on its way, a trifle, or one a site asked for: not someone sent to (first-time note, the whole address); and R then is first-time too, red only after a trifle from the send screen (A4-L48)', async () => {
    for (const rec of [paid(V, { status: 'pending' }), paid(V, { amount: '1' }), paid(V, { fromSite: true })]) {
      mockStores.history.update(() => [rec]);
      sendDraft.reset();
      sendDraft.set({ to: V, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
      const v = await renderWithTheme(<ConfirmScreen />);
      await act(async () => {});
      expect(screen.getByText(FIRST)).toBeTruthy();
      expect(screen.queryByText(' ・・ ')).toBeNull();
      await act(async () => v.unmount());
      sendDraft.reset();
      sendDraft.set({ to: SHOP, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
      const r = await renderWithTheme(<ConfirmScreen />);
      await act(async () => {});
      expect(!!screen.queryByText(LINE)).toBe(rec.status === 'confirmed' && !rec.fromSite);
      expect(!!screen.queryByText(FIRST)).toBe(!screen.queryByText(LINE));
      await act(async () => r.unmount());
      // The warning on R remembers the pair while the app is open; the next round starts anew.
      forgetPairs();
    }
  });

  it('A4-L48: paid in USDC only, the recipient stays first-time and its look-alike is red', async () => {
    mockStores.history.update(() => [paid(SHOP, { tokenId: 'ethereum:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', amount: '5000000000' })]);
    sendDraft.set({ to: SHOP, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
    const r = await renderWithTheme(<ConfirmScreen />);
    await act(async () => {});
    expect(screen.getByText(FIRST)).toBeTruthy();
    expect(screen.queryByText(LINE)).toBeNull();
    await act(async () => r.unmount());
    sendDraft.set({ to: V, tokenId: 'ethereum:ETH', amount: 10n ** 15n });
    await open();
    expect(screen.getByText(LINE)).toBeTruthy();
    expect(screen.getByText('前に送ったアドレス')).toBeTruthy();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockAuthorize).toHaveBeenCalledWith(expect.any(String), undefined, { high: true });
  });
});
