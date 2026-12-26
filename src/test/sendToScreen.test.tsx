/**
 * 2-3 ① 送り先 drawn with the real token list and send draft, stand-ins for the wallet and the router: every way in
 * (typed, picked, pasted) is held to the same checks (audit L10); a pasted request for another network is asked about
 * first (audit L29). A valid address is not called correct, and one that looks like a known address without being it
 * is said in red (audit M16; PoC docs/security/poc/tests/ts/browser/m16-recipient.test.tsx, expectation reversed).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { getAddress, type Address } from 'viem';

import type { Contact } from '@/core/contacts/contacts';
import type { SendRecord } from '@/core/history/history';
import { customToken, findToken } from '@/core/tokens/registry';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
import { LOOKALIKE_LINE } from '@/components/wallet/RecipientNote';
import { groupedLines } from '@/core/contacts/lookalike';
import { addressCheck } from '@/wallet/addressCheck';
import { forgetPairs } from '@/wallet/lookalikeMemory';
import { sendDraft } from '@/wallet/sendDraft';
import { getTokenStore, NO_TOKEN_PREFS, removeToken, setTokenShown } from '@/wallet/tokenState';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const JPYC = findToken('ethereum:JPYC')!.address!;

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
  return { ...actual, getHistoryStore: () => ({ get: () => mockHistory.list, subscribe: () => () => {}, update: jest.fn() }) };
});

// eslint-disable-next-line import/first
import SendToScreen from '@/app/send/index';

const sentTo = (to: Address): SendRecord => ({ hash: `0x${'ab'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:ETH', from: ME, to, amount: String(10n ** 18n), at: 1, status: 'confirmed' });

const open = async () => {
  await renderWithTheme(<SendToScreen />);
  await act(async () => {});
};
const typeTo = async (text: string) => {
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText('送り先のアドレス'), text);
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  getTokenStore().update(() => NO_TOKEN_PREFS);
  sendDraft.reset();
  mockBook.list = [];
  mockHistory.list = [];
  mockClipboard.text = '';
});

describe('the recipient is never the payer nor a token contract, however it comes (audit L10)', () => {
  it.each([
    ['shown', () => {}],
    ['hidden', () => setTokenShown('ethereum:JPYC', false)],
    ['taken off the list', () => removeToken('ethereum:JPYC')],
  ])("typed: a %s token's contract is refused", async (_label, arrange) => {
    arrange();
    await open();
    await typeTo(JPYC);
    expect(screen.getByText('通貨そのもののアドレスです。送り先ではありません')).toBeTruthy();
    fireEvent.press(screen.getByText('つぎへ'));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("typed: a major token's contract the owner did not add is refused (A4-L49), and that of the token a request asked for (A2-I11)", async () => {
    const asked = customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18);
    sendDraft.set({ tokenId: asked.id, asked: { token: asked, registered: false } });
    await open();
    for (const contract of ['0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', asked.address!]) {
      await typeTo(contract);
      expect(screen.getByText('通貨そのもののアドレスです。送り先ではありません')).toBeTruthy();
      fireEvent.press(screen.getByText('つぎへ'));
    }
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("typed: the payer's own address is refused", async () => {
    await open();
    await typeTo(ME.toLowerCase());
    expect(screen.getByText('自分のアドレスです')).toBeTruthy();
  });

  it("picked: a recent recipient that is a token taken off the list does not go on", async () => {
    removeToken('ethereum:JPYC');
    mockHistory.list = [sentTo(JPYC)];
    await open();
    await act(async () => {
      // さいきん送った相手 shows an address whole, by fours (audit A2-L2, D126).
      fireEvent.press(screen.getByText(groupedLines(JPYC)[0]));
    });
    expect(mockPush).not.toHaveBeenCalled();
    expect(sendDraft.get().to).toBeNull();
  });

  it('pasted: a payment link to the payer or to a hidden token is refused, and nothing is filled in', async () => {
    setTokenShown('ethereum:JPYC', false);
    await open();
    for (const [text, said] of [
      [`ethereum:${ME}?value=1`, '自分のアドレスです'],
      [`ethereum:${JPYC}?value=1`, '通貨そのもののアドレスです。送り先ではありません'],
    ]) {
      mockClipboard.text = text;
      await act(async () => {
        fireEvent.press(screen.getByText('貼り付ける'));
      });
      expect(mockToast).toHaveBeenLastCalledWith(said);
    }
    expect(mockPush).not.toHaveBeenCalled();
    expect(sendDraft.get().to).toBeNull();
  });
});

describe('a pasted request for another network asks before switching (audit L29)', () => {
  const QUESTION = 'この支払いは異なるネットワークで求められています。\n支払いが求めるネットワーク：Base\nこちらが設定してるネットワーク：Ethereum\nネットワークを切り替えて支払いますか？';
  const SHOP = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

  beforeEach(() => getSettingsStore().set('network', 'ethereum'));

  const paste = async () => {
    mockClipboard.text = `ethereum:${SHOP}@8453?value=1000`;
    await act(async () => {
      fireEvent.press(screen.getByText('貼り付ける'));
    });
  };

  it('やめる: nothing changes, nothing opens, nothing is said', async () => {
    await open();
    await paste();
    expect(screen.getByText(QUESTION)).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('やめる'));
    });
    expect(getSettingsStore().get('network')).toBe('ethereum');
    expect(sendDraft.get().to).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('切り替えて支払う: the network is switched and the amount opens, without the old toast', async () => {
    await open();
    await paste();
    await act(async () => {
      fireEvent.press(screen.getByText('切り替えて支払う'));
    });
    expect(getSettingsStore().get('network')).toBe('base');
    expect(sendDraft.get()).toMatchObject({ to: SHOP, tokenId: 'base:ETH', amount: 1000n });
    expect(mockPush).toHaveBeenCalledWith('/send/amount');
    expect(mockToast).not.toHaveBeenCalled();
  });
});

describe('what is said under the recipient (audit M16)', () => {
  const REAL = getAddress('0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc');
  // The same "0x3C44" and "93BC", in the same letter case, and a different middle: the short forms are the same.
  const FAKE = (() => {
    for (let i = 0; ; i++) {
      const a = getAddress(`0x3c44${i.toString(16).padStart(32, 'd')}93bc`);
      if (a.slice(0, 6) === REAL.slice(0, 6) && a.slice(-4) === REAL.slice(-4)) return a;
    }
  })();
  const contact = (address: Address, name: string): Contact => ({ id: name, address, name, icon: 'user', color: 'blue', trusted: false, createdAt: 0 });
  const SWAP = LOOKALIKE_LINE;

  afterEach(() => addressCheck.reset());
  beforeEach(() => forgetPairs());

  it('a valid address no one knows: not called correct, but said to be outside the address book, in grey', async () => {
    await open();
    await typeTo(FAKE);
    expect(screen.queryByText('正しいアドレスです')).toBeNull();
    expect(screen.getByText('アドレス帳にないアドレスです。')).toBeTruthy();
    expect(screen.queryByText(/頭と尻尾が同じ/)).toBeNull();
  });

  it('like someone sent to before: red, taking neither side (audit A2-L2, D126), both addresses whole by fours, 中身の違うアドレス in bold', async () => {
    mockHistory.list = [sentTo(REAL)];
    await open();
    await typeTo(FAKE);
    expect(screen.getByText(SWAP)).toBeTruthy();
    const bold = screen.getByText('中身の違うアドレス');
    expect(bold.props.style).toMatchObject({ fontWeight: '900' });
    // Neither is called the swap, and the one paid before is not shown by its head and tail alone (which both share).
    expect(screen.queryByText(/すり替え|最近の送り先/)).toBeNull();
    expect(screen.getByText('このアドレス')).toBeTruthy();
    expect(screen.getByText('前に送ったアドレス')).toBeTruthy();
    for (const line of [...groupedLines(FAKE), ...groupedLines(REAL)]) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.queryByText('アドレス帳にないアドレスです。')).toBeNull();
    // It can still be sent to: the next screens ask more (the whole address, and Face ID or the PIN).
    fireEvent.press(screen.getByText('つぎへ'));
    expect(mockPush).toHaveBeenCalledWith('/send/amount');
  });

  it('like a contact: named by the contact; the contact itself is green with its name', async () => {
    mockBook.list = [contact(REAL, 'お店')];
    await open();
    await typeTo(FAKE);
    expect(screen.getByText(SWAP)).toBeTruthy();
    expect(screen.getByText('アドレス帳の「お店」')).toBeTruthy();
    // (Its name is also in the address book listed below.)
    expect(screen.getAllByText('お店')).toHaveLength(1);
    // Once warned about, the pair stays one while the app is open (audit A2-L2, D126): the contact itself is red now
    // too, naming the other as a warned one, never green with its name.
    await typeTo(REAL);
    expect(screen.getAllByText('お店')).toHaveLength(1);
    expect(screen.getByText(SWAP)).toBeTruthy();
    expect(screen.getByText('もう一つのアドレス')).toBeTruthy();
    // Before any warning (a new start of the app), the contact is green with its name.
    await act(async () => forgetPairs());
    expect(screen.getAllByText('お店')).toHaveLength(2);
    expect(screen.queryByText(/頭と尻尾が同じ/)).toBeNull();
  });

  it('like one of the own accounts, once the vault has given that address', async () => {
    const OWN = getAddress(`0x7099${'0'.repeat(32)}79c8`);
    await open();
    await typeTo(OWN);
    expect(screen.getByText('アドレス帳にないアドレスです。')).toBeTruthy();
    await act(async () => addressCheck.mark(['a1'], []));
    expect(screen.getByText(SWAP)).toBeTruthy();
    expect(screen.getByText('あなたのアカウント「メイン」')).toBeTruthy();
  });

  it('someone sent to before, like no one else: grey, as before', async () => {
    mockHistory.list = [sentTo(REAL)];
    await open();
    await typeTo(REAL);
    expect(screen.getByText('アドレス帳にないアドレスです。')).toBeTruthy();
  });
});
