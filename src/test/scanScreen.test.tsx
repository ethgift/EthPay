/**
 * 7-3 QRの読み取り with the camera stood in for: a payment QR for another network is asked about before the wallet
 * moves there (audit L29), and is never sent to the payer's own address (audit L10).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
import { scanResult } from '@/wallet/shopChain';
import { sendDraft } from '@/wallet/sendDraft';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SHOP = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const QUESTION = 'この支払いは異なるネットワークで求められています。\n支払いが求めるネットワーク：Base\nこちらが設定してるネットワーク：Ethereum\nネットワークを切り替えて支払いますか？';

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() };
const mockParams: { value: Record<string, string> } = { value: {} };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => mockParams.value }));
/** The build's switches, read when used: a test may set them as in a release with the register (レジ on, お店 off). */
const mockFeatures = { SHOP: true, SHOP_CONTRACT: true };
jest.mock('@/wallet/features', () => ({
  get SHOP() {
    return mockFeatures.SHOP;
  },
  get SHOP_CONTRACT() {
    return mockFeatures.SHOP_CONTRACT;
  },
  AI_EXTENSIONS: false,
  COUPON_HANDOVER: true,
  REPORT_CONTACT: null,
}));
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => '' }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
const mockWallet = { accounts: { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' } };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (s: string) => mockToast(s) }) }));
jest.mock('@/wallet/shopState', () => ({ useShopSession: () => ({ held: false }) }));
const mockCamera: { read: ((text: string) => void) | null } = { read: null };
jest.mock('@/components/scan/QrScanner', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    QrScanner: (p: { onRead: (text: string) => void; message: string | null; title: string }) => {
      mockCamera.read = p.onRead;
      return (
        <>
          <Text>{p.title}</Text>
          {p.message ? <Text>{p.message}</Text> : null}
        </>
      );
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

beforeEach(() => {
  jest.clearAllMocks();
  mockParams.value = {};
  mockFeatures.SHOP = true;
  mockFeatures.SHOP_CONTRACT = true;
  getSettingsStore().set('network', 'ethereum');
  sendDraft.reset();
});

describe('the scanner and a payment QR for another network (audit L29)', () => {
  it('asks first; やめる changes nothing, and the same QR still in view is not asked about again', async () => {
    await renderWithTheme(<ScanScreen />);
    await read(`ethereum:${SHOP}@8453?value=1000`);
    expect(screen.getByText(QUESTION)).toBeTruthy();
    // While the question is open, the camera reading the code again asks nothing more.
    await read(`ethereum:${SHOP}@8453?value=1000`);
    expect(screen.getAllByText(QUESTION)).toHaveLength(1);
    await act(async () => {
      fireEvent.press(screen.getByText('やめる'));
    });
    await read(`ethereum:${SHOP}@8453?value=1000`);
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(getSettingsStore().get('network')).toBe('ethereum');
    expect(sendDraft.get().to).toBeNull();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('切り替えて支払う switches the network and opens the amount', async () => {
    await renderWithTheme(<ScanScreen />);
    await read(`ethereum:${SHOP}@8453?value=1000`);
    await act(async () => {
      fireEvent.press(screen.getByText('切り替えて支払う'));
    });
    expect(getSettingsStore().get('network')).toBe('base');
    expect(mockRouter.replace).toHaveBeenCalledWith('/send/amount');
    expect(mockToast).not.toHaveBeenCalled();
  });
});

describe('the scanner never pays the payer (audit L10)', () => {
  it("refuses a QR of the account's own address", async () => {
    await renderWithTheme(<ScanScreen />);
    await read(`ethereum:${ME}?value=1000`);
    expect(screen.getByText('自分のアドレスです')).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });
});

// (The first release has neither: D16 of 2026-12-24, registerHidden.d16.test.tsx.)
describe('a release with the register: レジ on, お店 (contract shops) off', () => {
  beforeEach(() => {
    mockFeatures.SHOP_CONTRACT = false;
    scanResult.set(null);
  });

  it("reads a customer's address for the register's coupon and hands it back, not to the send screens (audit R2-L18)", async () => {
    mockParams.value = { want: 'address' };
    await renderWithTheme(<ScanScreen />);
    expect(screen.getByText('相手のQRを枠に入れる')).toBeTruthy();
    await read(`ethereum:${SHOP}`);
    expect(scanResult.get()).toEqual({ kind: 'address', address: SHOP });
    expect(mockRouter.back).toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(sendDraft.get().to).toBeNull();
  });

  it('says so when what it read is not an address', async () => {
    mockParams.value = { want: 'address' };
    await renderWithTheme(<ScanScreen />);
    await read('hello');
    expect(screen.getByText('アドレスのQRではありません')).toBeTruthy();
    expect(scanResult.get()).toBeNull();
  });

  it("does not take a contract shop's asks (a staff phone, a shop to join): it is the ordinary scanner", async () => {
    mockParams.value = { want: 'till' };
    await renderWithTheme(<ScanScreen />);
    expect(screen.getByText('QRを枠に入れる')).toBeTruthy();
    expect(screen.queryByText('店員の端末のQRを枠に入れる')).toBeNull();
  });

  it('with the register off too, the address ask is not taken either', async () => {
    mockFeatures.SHOP = false;
    mockParams.value = { want: 'address' };
    await renderWithTheme(<ScanScreen />);
    expect(screen.getByText('QRを枠に入れる')).toBeTruthy();
  });
});

/**
 * EthPay's own QRs begin with `ethpay:`. The first release goes without the register (D16), and is still on phones on the
 * day a register shows its 「手数料はお店」 QR to one: what it says of a QR it does not know was to be chosen beforehand.
 */
describe("the scanner and one of EthPay's own QRs", () => {
  const UPDATE = 'この版の EthPay では読めないQRです。アプリを新しくすると、読めることがあります。';
  const UNREADABLE = 'EthPay で読めないQRです';
  /** What a register and a customer's phone show, and what a contract shop does: their first words are enough here. */
  const REGISTER = 'ethpay:sponsor?v=1&c=1';
  const ANSWER = 'ethpay:signed?v=1&c=1';
  const CONTRACT_SHOP = ['ethpay:pay?v=1&c=1', 'ethpay:till?v=1', 'ethpay:join?v=1&c=1'];
  const LATER = ['ethpay:split?v=1', ' ETHPAY:SPLIT?V=1\n', 'ethpay:'];

  const says = async (text: string, words: string) => {
    await renderWithTheme(<ScanScreen />);
    await read(text);
    expect(screen.getByText(words)).toBeTruthy();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(sendDraft.get().to).toBeNull();
  };

  it.each([REGISTER, ANSWER, ...CONTRACT_SHOP, ...LATER])('a release says of %p that an update may read it', async (text) => {
    mockFeatures.SHOP = mockFeatures.SHOP_CONTRACT = false;
    await says(text, UPDATE);
  });

  it.each(['hello', 'https://ethpay.dev/', 'ethpayx:sponsor?v=1', `bitcoin:${SHOP}`, `ethereum:${SHOP.slice(0, -1)}`])('but not of %p, which no version reads', async (text) => {
    mockFeatures.SHOP = mockFeatures.SHOP_CONTRACT = false;
    await says(text, UNREADABLE);
  });

  it.each([...CONTRACT_SHOP, ...LATER])('a release with the register says the same of %p', async (text) => {
    mockFeatures.SHOP_CONTRACT = false;
    await says(text, UPDATE);
  });

  it("no update reads a customer's answer for a phone that did not ask for it, where the register is on", async () => {
    await says(ANSWER, UNREADABLE);
  });

  it("a register's QR that is broken is still called that where the register is on", async () => {
    await says(REGISTER, 'このお店のQRは、読めませんでした');
  });
});
