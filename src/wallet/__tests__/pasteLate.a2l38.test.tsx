/**
 * A2-L38 (docs/security/AUDIT_2026-12-11.md), from its PoC F06-04-code (pasteLate): on 2-3 ① 送り先, a pasted payment
 * link for a token the app does not list is read from the token's contract first, and nothing on screen says so. When
 * the owner picked someone meanwhile, the late answer wrote the link's recipient over the one picked and pushed the
 * amount screen a second time. It now counts only while the screen is still up, the owner has not gone on from it
 * (picked someone, opened the scanner, pasted again) and no new send was begun. The real SendToScreen,
 * applyPaymentText and network question; router, clipboard, wallet, stores and the token's reads stood in for (as
 * src/test/sendToScreen.test.tsx; every read answers when the test says, the public RPCs' too: audit A2-L33).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { Address } from 'viem';

import type { Contact } from '@/core/contacts/contacts';
import type { SendRecord } from '@/core/history/history';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
import { sendDraft } from '@/wallet/sendDraft';
import { getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const FRIEND = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as Address;
const SHOP = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
/** A contract the app does not list. */
const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const LINK = `ethereum:${TOKEN}@1/transfer?address=${SHOP}&uint256=5000000`;

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() }) }));
const mockClipboard = { text: '' };
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => mockClipboard.text }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (s: string) => mockToast(s) }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
const mockWallet = { accounts: { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' } };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet, getAccountsStore: () => ({ get: () => mockWallet.accounts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/useCloseSend', () => ({ useCloseSend: () => () => {}, useEndSend: () => () => {} }));
const mockBook = { list: [] as Contact[] };
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockBook.list, subscribe: () => () => {} }) }));
const mockHistory = { list: [] as SendRecord[] };
jest.mock('@/wallet/chainState', () => {
  const actual = jest.requireActual('@/wallet/chainState');
  return { ...actual, getClient: () => ({}), getHistoryStore: () => ({ get: () => mockHistory.list, subscribe: () => () => {}, update: jest.fn() }) };
});
/** Every read of a token's contract waits until the test answers it. */
const mockReads: ((info: unknown) => void)[] = [];
jest.mock('@/core/tokens/info', () => ({
  readTokenInfo: () =>
    new Promise((resolve) => {
      mockReads.push(resolve);
    }),
}));

// eslint-disable-next-line import/first
import SendToScreen from '@/app/send/index';

const open = async () => {
  await renderWithTheme(<SendToScreen />);
  await act(async () => {});
};
const press = async (text: string) => {
  await act(async () => {
    fireEvent.press(screen.getByText(text));
  });
};
/** Lets every promise awaited by now settle. */
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
/** The token's contract answers, on every RPC asked. */
const answerReads = async () => {
  await act(async () => {
    for (const answer of mockReads.splice(0)) answer({ address: TOKEN, name: 'Point', symbol: 'PT', decimals: 6 });
  });
  await settle();
};
/** The recent friend, as 送り先 lists them. */
// さいきん送った相手 shows an address whole, by fours (audit A2-L2, D126): its first line.
const PICK_FRIEND = '0x90F7 9bf6 EB2c 4f87 0365';

beforeEach(() => {
  jest.clearAllMocks();
  getTokenStore().update(() => NO_TOKEN_PREFS);
  getSettingsStore().set('network', 'ethereum');
  mockReads.length = 0;
  // A send begun from home, in the currency of the card showing.
  sendDraft.reset();
  sendDraft.set({ tokenId: 'ethereum:JPYC' });
  mockBook.list = [];
  mockHistory.list = [{ hash: `0x${'ab'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: ME, to: FRIEND, amount: '1', at: 1, status: 'confirmed' }];
  mockClipboard.text = LINK;
});

describe('a pasted payment link whose token is still being read (audit A2-L38)', () => {
  it('the recent friend picked meanwhile: the late answer leaves the friend, and the amount screen opens once', async () => {
    await open();
    await press('貼り付ける');
    expect(mockReads.length).toBeGreaterThan(0); // being read; nothing on screen says so
    await press(PICK_FRIEND);
    expect(sendDraft.get().to).toBe(FRIEND);
    expect(mockPush).toHaveBeenCalledTimes(1);
    await answerReads();
    expect(sendDraft.get()).toMatchObject({ to: FRIEND, tokenId: 'ethereum:JPYC', amount: null });
    expect(sendDraft.get().asked).toBeUndefined();
    expect(mockPush.mock.calls).toEqual([['/send/amount']]);
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('QRを読む pressed meanwhile: the draft stays as it was, and only the scanner opens', async () => {
    await open();
    await press('貼り付ける');
    await press('QRを読む');
    await answerReads();
    expect(sendDraft.get()).toEqual({ to: null, tokenId: 'ethereum:JPYC', amount: null });
    expect(mockPush.mock.calls).toEqual([['/scan']]);
  });

  it("pasted again meanwhile (a friend's address): the first link's late answer is dropped", async () => {
    await open();
    await press('貼り付ける');
    mockClipboard.text = FRIEND;
    await press('貼り付ける');
    await answerReads();
    expect(screen.getByDisplayValue(FRIEND)).toBeTruthy();
    expect(sendDraft.get()).toEqual({ to: null, tokenId: 'ethereum:JPYC', amount: null });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('the screen gone meanwhile: nothing is written, opened or said', async () => {
    await open();
    await press('貼り付ける');
    await screen.unmount();
    await answerReads();
    expect(sendDraft.get()).toEqual({ to: null, tokenId: 'ethereum:JPYC', amount: null });
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('a link for another network, the friend picked meanwhile: the network question is not asked, and nothing changes', async () => {
    mockClipboard.text = `ethereum:${TOKEN}@8453/transfer?address=${SHOP}&uint256=5000000`;
    await open();
    await press('貼り付ける');
    await press(PICK_FRIEND);
    await answerReads();
    expect(screen.queryByText(/ネットワークを切り替えて支払いますか/)).toBeNull();
    expect(getSettingsStore().get('network')).toBe('ethereum');
    expect(sendDraft.get()).toMatchObject({ to: FRIEND, tokenId: 'ethereum:JPYC', amount: null });
    expect(mockPush.mock.calls).toEqual([['/send/amount']]);
  });

  it('nothing else done: the amount screen opens with the link, as before', async () => {
    await open();
    await press('貼り付ける');
    await answerReads();
    expect(sendDraft.get()).toMatchObject({
      to: SHOP,
      tokenId: `ethereum:${TOKEN.toLowerCase()}`,
      amount: 5_000_000n,
      requested: true,
      asked: { token: { symbol: 'PT', decimals: 6 }, registered: false },
    });
    expect(mockPush.mock.calls).toEqual([['/send/amount']]);
    expect(mockToast).not.toHaveBeenCalled();
  });
});

describe('送り先 says it is reading a pasted link, and やめる stops it (audit A2-L38, D129)', () => {
  const wait = (ms: number) =>
    act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });

  it('a read longer than 0.3 s: 「読んでいます…」 and 「やめる」; やめる drops the late answer, and nothing opens', async () => {
    await open();
    await press('貼り付ける');
    expect(screen.queryByText('読んでいます…')).toBeNull();
    await wait(350);
    expect(screen.getByText('読んでいます…')).toBeTruthy();
    await press('やめる');
    expect(screen.queryByText('読んでいます…')).toBeNull();
    await answerReads();
    expect(sendDraft.get()).toEqual({ to: null, tokenId: 'ethereum:JPYC', amount: null });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('pasted again after やめる: the first read ending leaves the second one\'s 「読んでいます…」 up (review of D129)', async () => {
    await open();
    await press('貼り付ける');
    const first = mockReads.length;
    await wait(350);
    await press('やめる');
    await press('貼り付ける');
    await wait(350);
    expect(screen.getByText('読んでいます…')).toBeTruthy();
    // Only the first paste's reads answer: the second is still being read.
    await act(async () => {
      for (const answer of mockReads.splice(0, first)) answer({ address: TOKEN, name: 'Point', symbol: 'PT', decimals: 6 });
    });
    await settle();
    expect(screen.getByText('読んでいます…')).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
    // The second one's answer: the mark goes, and the amount screen opens.
    await answerReads();
    expect(screen.queryByText('読んでいます…')).toBeNull();
    expect(mockPush).toHaveBeenCalledWith('/send/amount');
  });

  it('answered at once: nothing shown, and the amount screen opens as before', async () => {
    await open();
    await press('貼り付ける');
    await answerReads();
    await wait(350);
    expect(screen.queryByText('読んでいます…')).toBeNull();
    expect(mockPush).toHaveBeenCalledWith('/send/amount');
  });
});
