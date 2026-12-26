/**
 * A2-L38 (docs/security/AUDIT_2026-12-11.md), from its PoC F06-04-code (lateScanRealRouter), with a stand-in router: a
 * payment QR for a token the app does not list is read from the token's contract first, which can take long (a slow
 * RPC, or a contract whose name()/symbol()/decimals() are slow on purpose), and nothing on screen says so. An answer
 * that came after the owner had closed the scanner wrote the request's recipient over the send begun since, and opened
 * the amount screen by itself. It now counts only while the scanner is still up and no new send was begun. The real
 * ScanScreen, applyPaymentText and network question; the camera and the token's reads are stood in for (every read
 * answers when the test says, the public RPCs' too: audit A2-L33).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
import { sendDraft } from '@/wallet/sendDraft';
import { getTokenStore, NO_TOKEN_PREFS } from '@/wallet/tokenState';

// Public development addresses (Hardhat/Foundry), no real funds.
const FRIEND = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
const SHOP = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
/** A contract the app does not list. */
const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const REQUEST = `ethereum:${TOKEN}@1/transfer?address=${SHOP}&uint256=5000000`;

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => ({}) }));
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => '' }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
const mockWallet = { accounts: { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' } };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/shopState', () => ({ useShopSession: () => ({ held: false }) }));
const mockCamera: { read: ((text: string) => void) | null } = { read: null };
jest.mock('@/components/scan/QrScanner', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    QrScanner: (p: { onRead: (text: string) => void; message: string | null }) => {
      mockCamera.read = p.onRead;
      return p.message ? <Text>{p.message}</Text> : null;
    },
  };
});
jest.mock('@/wallet/chainState', () => ({ ...jest.requireActual('@/wallet/chainState'), getClient: () => ({}) }));
/** Every read of a token's contract waits until the test answers it. */
const mockReads: ((info: unknown) => void)[] = [];
jest.mock('@/core/tokens/info', () => ({
  readTokenInfo: () =>
    new Promise((resolve) => {
      mockReads.push(resolve);
    }),
}));
/**
 * The network question: the real sheet, unless a test holds it (`held`). Then only the test answers it, as a sheet
 * would be answered after its screen was closed.
 */
const mockQuestion: { held: boolean; answer: ((yes: boolean) => void) | null } = { held: false, answer: null };
jest.mock('@/components/wallet/NetworkSwitchSheet', () => {
  const actual = jest.requireActual('@/components/wallet/NetworkSwitchSheet');
  return {
    useSwitchQuestion: () => {
      const real = actual.useSwitchQuestion();
      if (!mockQuestion.held) return real;
      return {
        sheet: null,
        ask: () =>
          new Promise<boolean>((answer) => {
            mockQuestion.answer = answer;
          }),
      };
    },
  };
});

// eslint-disable-next-line import/first
import ScanScreen from '@/app/scan';

const read = async (text: string) => {
  await act(async () => {
    mockCamera.read!(text);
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
/** Home's QR button (start() of (tabs)/index.tsx): a new send, in the currency of the card showing. */
const startSend = () => {
  sendDraft.reset();
  sendDraft.set({ tokenId: 'ethereum:JPYC' });
};

beforeEach(() => {
  jest.clearAllMocks();
  getSettingsStore().set('network', 'ethereum');
  getTokenStore().update(() => NO_TOKEN_PREFS);
  mockReads.length = 0;
  mockQuestion.held = false;
  mockQuestion.answer = null;
  startSend();
});

describe('a payment QR whose token is still being read (audit A2-L38)', () => {
  it('closed meanwhile, and a new send to a friend begun: the late answer changes nothing of it', async () => {
    await renderWithTheme(<ScanScreen />);
    await read(REQUEST);
    expect(mockReads.length).toBeGreaterThan(0); // being read; nothing on screen says so
    await screen.unmount(); // ×
    // A new send from home, and a friend picked on 送り先 (next() of send/index.tsx).
    startSend();
    sendDraft.set({ to: FRIEND });
    await answerReads();
    expect(sendDraft.get()).toMatchObject({ to: FRIEND, tokenId: 'ethereum:JPYC', amount: null });
    expect(sendDraft.get().asked).toBeUndefined();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('closed meanwhile, nothing else done: the draft stays as it was and nothing opens', async () => {
    await renderWithTheme(<ScanScreen />);
    await read(REQUEST);
    await screen.unmount();
    await answerReads();
    expect(sendDraft.get()).toEqual({ to: null, tokenId: 'ethereum:JPYC', amount: null });
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('still open when the answer comes: the amount screen opens with the request, as before', async () => {
    await renderWithTheme(<ScanScreen />);
    await read(REQUEST);
    await answerReads();
    expect(sendDraft.get()).toMatchObject({
      to: SHOP,
      tokenId: `ethereum:${TOKEN.toLowerCase()}`,
      amount: 5_000_000n,
      requested: true,
      asked: { token: { symbol: 'PT', decimals: 6 }, registered: false },
    });
    expect(mockRouter.replace).toHaveBeenCalledWith('/send/amount');
  });
});

describe('a payment QR for another network, once the scanner is closed (audit A2-L38)', () => {
  it('the network question answered yes after the scanner was closed: the network, the draft and the screens stay', async () => {
    mockQuestion.held = true;
    await renderWithTheme(<ScanScreen />);
    await read(`ethereum:${SHOP}@8453?value=1000`);
    expect(mockQuestion.answer).not.toBeNull();
    await screen.unmount();
    await act(async () => mockQuestion.answer!(true));
    await settle();
    expect(getSettingsStore().get('network')).toBe('ethereum');
    expect(sendDraft.get()).toEqual({ to: null, tokenId: 'ethereum:JPYC', amount: null });
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('a token still being read when the scanner was closed: the question is not asked, and nothing changes', async () => {
    mockQuestion.held = true;
    await renderWithTheme(<ScanScreen />);
    await read(`ethereum:${TOKEN}@8453/transfer?address=${SHOP}&uint256=5000000`);
    expect(mockReads.length).toBeGreaterThan(0);
    await screen.unmount();
    await answerReads();
    expect(mockQuestion.answer).toBeNull();
    expect(getSettingsStore().get('network')).toBe('ethereum');
    expect(sendDraft.get()).toEqual({ to: null, tokenId: 'ethereum:JPYC', amount: null });
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('the scanner still open: the question is asked once the token is read, and 切り替えて支払う opens the amount, as before', async () => {
    await renderWithTheme(<ScanScreen />);
    await read(`ethereum:${TOKEN}@8453/transfer?address=${SHOP}&uint256=5000000`);
    await answerReads();
    expect(screen.getByText(/ネットワークを切り替えて支払いますか/)).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('切り替えて支払う'));
    });
    await settle();
    expect(getSettingsStore().get('network')).toBe('base');
    expect(sendDraft.get()).toMatchObject({ to: SHOP, tokenId: `base:${TOKEN.toLowerCase()}`, amount: 5_000_000n });
    expect(mockRouter.replace).toHaveBeenCalledWith('/send/amount');
  });
});

describe('the scanner says it is reading, and やめる stops it (audit A2-L38, D129)', () => {
  const wait = (ms: number) =>
    act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });

  it('a read longer than 0.3 s: 「読んでいます…」 and 「やめる」; やめる drops the late answer, and the same QR still in view is not read again', async () => {
    await renderWithTheme(<ScanScreen />);
    await read(REQUEST);
    expect(screen.queryByText('読んでいます…')).toBeNull();
    await wait(350);
    expect(screen.getByText('読んでいます…')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('やめる'));
    });
    expect(screen.queryByText('読んでいます…')).toBeNull();
    await answerReads();
    expect(sendDraft.get()).toEqual({ to: null, tokenId: 'ethereum:JPYC', amount: null });
    expect(mockRouter.replace).not.toHaveBeenCalled();
    const asked = mockReads.length;
    await read(REQUEST);
    expect(mockReads.length).toBe(asked);
  });

  it('after やめる the next QR is taken at once, while the read given up has not ended (review of D129)', async () => {
    await renderWithTheme(<ScanScreen />);
    await read(REQUEST);
    await wait(350);
    await act(async () => {
      fireEvent.press(screen.getByText('やめる'));
    });
    // The read given up is still waiting (mockReads not answered); a plain address goes through.
    expect(mockReads.length).toBeGreaterThan(0);
    await read(`ethereum:${FRIEND}@1`);
    expect(sendDraft.get().to).toBe(FRIEND);
    expect(mockRouter.replace).toHaveBeenCalledWith('/send/amount');
    // Its late end changes nothing.
    await answerReads();
    expect(sendDraft.get().to).toBe(FRIEND);
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
  });

  it('the read given up ending late does not let a third QR in while the second is still being read (review of D129)', async () => {
    await renderWithTheme(<ScanScreen />);
    await read(REQUEST);
    const first = mockReads.length;
    await wait(350);
    await act(async () => {
      fireEvent.press(screen.getByText('やめる'));
    });
    // Another request for the token: read again, and still being read.
    await read(`ethereum:${TOKEN}@1/transfer?address=${SHOP}&uint256=6000000`);
    expect(mockReads.length).toBeGreaterThan(first);
    await wait(350);
    // The first read ends now: the second's 「読んでいます…」 stays, and a third QR seen meanwhile is not taken.
    await act(async () => {
      for (const answer of mockReads.splice(0, first)) answer({ address: TOKEN, name: 'Point', symbol: 'PT', decimals: 6 });
    });
    await settle();
    expect(screen.getByText('読んでいます…')).toBeTruthy();
    await read(`ethereum:${FRIEND}@1`);
    expect(sendDraft.get().to).toBeNull();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    // The second one's answer opens the amount with it.
    await answerReads();
    expect(sendDraft.get()).toMatchObject({ to: SHOP, amount: 6_000_000n });
    expect(mockRouter.replace).toHaveBeenCalledTimes(1);
  });

  it('a read that ends within 0.3 s shows nothing, and the amount screen opens as before', async () => {
    await renderWithTheme(<ScanScreen />);
    await read(REQUEST);
    await answerReads();
    await wait(350);
    expect(screen.queryByText('読んでいます…')).toBeNull();
    expect(mockRouter.replace).toHaveBeenCalledWith('/send/amount');
  });
});
