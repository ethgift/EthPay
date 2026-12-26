/**
 * 「手数料はお店」 (docs/EIP7702.md §8) on the screens: the register shows its QR first and the ordinary one on a
 * button, reads the customer's answer and asks the person at the register only over the cap (release condition 10);
 * the customer's screen refuses an account with something left (D153, offering 「残った鍵を消す」), signs on the swipe, counts the
 * signature toward the 24 hours at once and shows the answer; the shop's settings set the cap behind Face ID or the PIN.
 * The chain is stood in for; on a copy of mainnet: src/core/sponsored/__tests__/sponsored.anvil.test.ts.
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { encodeAbiParameters, encodeEventTopics, erc20Abi, getAddress, keccak256, pad, recoverTypedDataAddress, toHex, type Address, type Hex, type Log } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { recoverAuthorizationAddress } from 'viem/utils';

import PayScreen from '@/app/register/pay';
import ShopSetupScreen from '@/app/register/setup';
import SponsoredAnswerScreen from '@/app/sponsored-answer';
import SponsoredPayScreen from '@/app/sponsored-pay';
import { groupedLines } from '@/core/contacts/lookalike';
import type { SendRecord } from '@/core/history/history';
import type { Shop, ShopEntry } from '@/core/shop/shop';
import type { AccountRead } from '@/core/sponsored/account';
import { CALIBUR, ENTRY_POINT_V08, ENTRY_POINTS } from '@/core/sponsored/calibur';
import { batchTypedData, executeData, MAY_ARRIVE_MS, paymentBatch, type Order } from '@/core/sponsored/payment';
import { encodeSponsoredAnswer, parseSponsoredAnswer, parseSponsorRequest } from '@/core/sponsored/qr';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { getActivityStore } from '@/wallet/activityStore';
import { registerOrder } from '@/wallet/registerOrder';
import { release, reserve } from '@/wallet/reserved';
import { scanResult } from '@/wallet/shopChain';
import { shopSession } from '@/wallet/shopState';
import { sponsorDraft } from '@/wallet/sponsoredPay';
import { answerOf, resetSponsoredWatches, watchSigned } from '@/wallet/sponsoredWatch';
import { answersRead } from '@/wallet/sponsoredSend';
import { markUnlocked } from '@/wallet/unlockClock';
import { clockNow, setClockSource } from '@/core/guard/clock';
import { secureStorage } from '@/core/vault/secureStorage';

const mockRouter = { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), replace: jest.fn() };
const mockParams: { value: Record<string, string> } = { value: {} };
jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: (...a: unknown[]) => mockRouter.push(...a),
    back: () => mockRouter.back(),
    dismissTo: (...a: unknown[]) => mockRouter.dismissTo(...a),
    replace: (...a: unknown[]) => mockRouter.replace(...a),
    canGoBack: () => true,
  }),
  useLocalSearchParams: () => mockParams.value,
  useFocusEffect: () => {},
  usePreventRemove: () => {},
}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
// The Keychain, where the register keeps the fees lost on sends that brought no money (D159).
jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('@/wallet/features', () => ({ SHOP: true, SHOP_CONTRACT: false, AI_EXTENSIONS: false, COUPON_HANDOVER: true, REPORT_CONTACT: null }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
// A QR code stands in as the text it carries.
jest.mock('@/components/wallet/QrCode', () => {
  const { Text } = jest.requireActual('react-native') as typeof import('react-native');
  return { QrCode: ({ value, token }: { value: string; token?: { symbol: string } }) => <Text testID="qr" accessibilityHint={token ? `mark ${token.symbol}` : 'mark gem'}>{value}</Text> };
});
const qrText = () => String(screen.getByTestId('qr').props.children);

// Keys made here and thrown away; made-up addresses: no real funds.
const SHOP_KEY = generatePrivateKey();
const ME = privateKeyToAccount(SHOP_KEY).address;
const CUSTOMER_KEY = generatePrivateKey();
const CUSTOMER = privateKeyToAccount(CUSTOMER_KEY).address;
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const SHOP_ID = '1111111111111111';
const e18 = (n: number) => BigInt(n) * 10n ** 18n;

const mockShop = { value: null as Shop | null, list: [] as ShopEntry[], of: null as Shop | null, listeners: new Set<() => void>() };
const shopList = () => {
  if (mockShop.of !== mockShop.value) {
    mockShop.of = mockShop.value;
    mockShop.list = mockShop.value ? [{ id: SHOP_ID, shop: mockShop.value, createdAt: 0, updatedAt: 0, payee: ME }] : [];
  }
  return mockShop.list;
};
const mockHistory: { list: SendRecord[]; listeners: Set<() => void> } = { list: [], listeners: new Set() };
jest.mock('@/wallet/protectedStores', () => ({
  getShopsStore: () => ({
    get: () => shopList(),
    tampered: () => false,
    held: () => [],
    release() {},
    update(fn: (v: ShopEntry[]) => ShopEntry[]) {
      const next = fn(shopList());
      mockShop.value = next[0]?.shop ?? null;
      mockShop.listeners.forEach((l) => l());
      return next;
    },
    subscribe(l: () => void) {
      mockShop.listeners.add(l);
      return () => mockShop.listeners.delete(l);
    },
  }),
}));
// (The list of transactions, in memory.)
jest.mock('@/store/settings', () => ({ ...jest.requireActual('@/store/settings/drivers'), useSetting: (key: string) => [key === 'displayCurrency' ? 'jpy' : true, jest.fn()] }));

jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({
    accounts: { accounts: [{ id: 'a1', address: mockWho.address, name: 'わたし' }, ...mockWho.others], activeId: 'a1', wallets: [] },
    activeStatus: 'ok',
    withSigningKey: async (_id: string, fn: (key: Hex) => Promise<unknown>) => fn(mockWho.key),
  }),
}));
/** Whose phone this is: the register's or the customer's. */
const mockWho = { address: ME as Address, key: SHOP_KEY as Hex, others: [] as { id: string; address: Address; name: string }[] };
const mockAuthorize = jest.fn(async (_question: string) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => (question: string) => mockAuthorize(question) }));
jest.mock('@/wallet/authorizeContext', () => ({
  ...jest.requireActual('@/wallet/authorizeContext'),
  useAuthorize: () => (question: string) => mockAuthorize(question),
}));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => 'パスワード認証' }));
jest.mock('@/wallet/tokenPicture', () => ({ useTokenPicture: () => null }));

const mockNetwork = { id: 'ethereum', name: 'Ethereum', chain: { id: 1 }, rpcs: [] };
const mockTokens = [
  { id: 'ethereum:ETH', network: 'ethereum', symbol: 'ETH', note: '', decimals: 18, address: null, mark: 'Ξ' },
  { id: 'ethereum:JPYC', network: 'ethereum', symbol: 'JPYC', note: '', decimals: 18, address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', mark: '¥' },
];
/** The chain, as these screens ask it. */
/** The public RPCs that are asked besides: none unless a test says so. */
const mockPublic: unknown[] = [];
const mockChain = { maxFeePerGas: 10n ** 9n, balance: e18(5000), seq: 0n, blockTime: 1_900_000_000n, txCount: 3 };
const mockClient = {
  estimateFeesPerGas: async () => ({ maxFeePerGas: mockChain.maxFeePerGas, maxPriorityFeePerGas: 10n ** 8n }),
  readContract: async ({ functionName }: { functionName: string }) => {
    const read = mockRead.value instanceof Error ? null : mockRead.value;
    if (functionName === 'keyCount') return BigInt(read?.keys.length ?? 0);
    if (functionName === 'ENTRY_POINT') return read?.entryPointChanged ? ENTRY_POINTS[1] : ENTRY_POINT_V08;
    return functionName === 'balanceOf' ? mockChain.balance : mockChain.seq;
  },
  getBlock: async () => ({ timestamp: mockChain.blockTime, number: 100n }),
  getTransactionCount: async () => mockChain.txCount,
  getCode: async () => undefined,
  getLogs: async () => [],
};
jest.mock('@/wallet/chainState', () => ({
  useNetwork: () => [mockNetwork, jest.fn()],
  useTokens: () => mockTokens,
  getClient: () => mockClient,
  getHistoryStore: () => ({
    get: () => mockHistory.list,
    update: (fn: (l: SendRecord[]) => SendRecord[]) => {
      mockHistory.list = fn(mockHistory.list);
      mockHistory.listeners.forEach((l) => l());
    },
    subscribe: (l: () => void) => {
      mockHistory.listeners.add(l);
      return () => mockHistory.listeners.delete(l);
    },
  }),
}));
/** Addresses the owner knows (contacts, own accounts, past recipients): none unless a test says so. */
const mockKnown: { value: unknown[] } = { value: [] };
jest.mock('@/wallet/knownRecipients', () => ({ useKnownAddresses: () => mockKnown.value }));
/** Other endpoints, one each (opinions): by default two that say what the usual one says. */
const mockOpinions: { value: ((chain: { id: number }) => unknown[]) | null } = { value: null };
jest.mock('@/wallet/opinions', () => ({
  opinions: (n: { chain: { id: number } }) => (mockOpinions.value ? mockOpinions.value(n.chain) : [0, 1].map(() => ({ ...mockClient, chain: n.chain }))),
  publicOpinions: () => mockPublic,
}));
jest.mock('@/wallet/tokenState', () => ({ findAnyToken: (id: string) => mockTokens.find((x: { id: string }) => x.id === id), allTokens: () => mockTokens, shownTokens: () => mockTokens }));
jest.mock('@/wallet/extensionState', () => ({
  networkOfChain: (chainId: number) => (chainId === 1 ? mockNetwork : chainId === 11_155_111 ? { ...mockNetwork, id: 'sepolia', name: 'Sepolia', chain: { id: 11_155_111 } } : null),
}));
jest.mock('@/core/tokens/registry', () => ({ ...jest.requireActual('@/core/tokens/registry'), nativeToken: () => mockTokens[0] }));
/** 'starting': the watch for the money has not begun yet (its first look has not come back). */
const mockComing: { value: { amount: bigint; token: unknown }[] } = { value: [] };
const mockOthers: { value: { amount: bigint }[] } = { value: [] };
const mockWatchPhase: { value: 'starting' | 'waiting' | 'confirming' } = { value: 'waiting' };
jest.mock('@/wallet/shopState', () => ({
  ...jest.requireActual('@/wallet/shopState'),
  usePaymentWatch: () => ({ phase: mockWatchPhase.value, confirmations: mockWatchPhase.value === 'confirming' ? { have: 1, need: 2 } : null, gone: false, single: false, found: null, others: mockOthers.value, offline: false, earlier: [], again: [], coming: mockComing.value }),
}));
jest.mock('@/wallet/couponSend', () => ({ couponQuestion: jest.fn(), usePayerKind: () => 'plain', useCouponSend: () => ({ phase: { kind: 'idle' }, to: null, signed: false, send: jest.fn() }) }));
/** 1 ETH = 3,000 USD, 1 USD = 150 JPY. */
const mockPrices = { value: { ethUsd: 3000n * 10n ** 8n, eurUsd: 11n * 10n ** 7n, jpyUsd: 666_667n } as { ethUsd: bigint | null; eurUsd: bigint | null; jpyUsd: bigint | null } };
jest.mock('@/wallet/prices', () => ({ ...jest.requireActual('@/wallet/prices'), pricesNow: async () => mockPrices.value }));
const mockNeedsAuth = { value: false };
jest.mock('@/wallet/spending', () => ({ needsAuthNow: () => mockNeedsAuth.value, sentAt: () => ({ at: Date.now() }) }));

/** What the screens ask the guard against other apps' windows for (audit A4-L76): the kind of screen, while it is on. */
const mockSurfaces: string[] = [];
jest.mock('@/core/guard/protect', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    ...jest.requireActual('@/core/guard/protect'),
    useProtectedSurface: (name: string, active = true) =>
      React.useEffect(() => {
        if (!active) return;
        mockSurfaces.push(name);
        return () => void mockSurfaces.splice(mockSurfaces.indexOf(name), 1);
      }, [name, active]),
  };
});
/** The register's checks of the answer, and its sending: what a test says. The fee each send is quoted with: mockFee. */
const mockPrepare = jest.fn();
jest.mock('@/core/sponsored/submit', () => ({ ...jest.requireActual('@/core/sponsored/submit'), prepareSponsored: (...a: unknown[]) => mockPrepare(...a) }));
const mockFee = { maxFee: 10n ** 14n };
const mockSent: unknown[] = [];
/**
 * What came of each send, by its hash (a new one each time): by default in a block with the order's Transfer. `logs:
 * []` is a transaction that went through and paid nothing (D159).
 */
const mockResult: { value: (hash: Hex) => unknown } = { value: () => null };
jest.mock('@/wallet/shopTx', () => ({
  useShopTx: () => ({
    phase: { kind: 'idle' },
    run: async (tx: unknown, ask: string | null | ((fee: { maxFee: bigint }) => Promise<string | null>), _on?: unknown, _proof?: unknown, signed?: (record: string, hash: Hex) => void, _go?: unknown, brings?: (r: unknown) => Promise<boolean | null>) => {
      const question = typeof ask === 'function' ? await ask(mockFee) : ask;
      if (question !== null && !(await mockAuthorize(question))) return { ok: false, reason: 'cancelled' };
      mockSent.push(tx);
      const hash: Hex = `0x${mockSent.length.toString(16).padStart(64, '0')}`;
      signed?.(`r${mockSent.length}`, hash);
      const result = mockResult.value(hash) as { ok: boolean; logs?: Log[] };
      // Asked of the receipt before the send is let go, as the real one does (audit A4-L139).
      if (result.ok && (await brings?.({ transactionHash: hash, status: 'success', logs: result.logs })) === null) return { ok: false, reason: 'slow', hash, doubted: true };
      return result;
    },
  }),
}));
/** What the customer's wallet reads of the account. */
const mockRead: { value: AccountRead | Error } = { value: new Error('unset') };
jest.mock('@/core/sponsored/account', () => ({
  ...jest.requireActual('@/core/sponsored/account'),
  readAccount: async () => {
    if (mockRead.value instanceof Error) throw mockRead.value;
    return mockRead.value;
  },
}));

const domain = { name: 'Calibur', version: '1.0.0', chainId: 1, verifyingContract: CUSTOMER, salt: pad(CALIBUR.address, { size: 32 }) };
const plainRead = (over: Partial<AccountRead> = {}): AccountRead => ({ delegation: { kind: 'none' }, seq: 0n, domain, keys: [], entryPointChanged: false, spenders: [], tooMany: false, ...over });
const shop = (over: Partial<Shop> = {}): Shop => ({ version: 1, name: 'ことり珈琲', chainId: 1, token: JPYC, items: [], feeCap: { currency: 'jpy', value: '5000000000' }, locked: false, ...over });
const ORDER: Order = { chainId: 1, token: JPYC, amount: e18(1050), shop: ME };
/** The receipt's log of the order's money: JPYC from the customer to the shop, the order's amount. */
const paidLog = (to: Address = ME, value = ORDER.amount) =>
  ({
    address: JPYC,
    topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from: CUSTOMER, to } }),
    data: encodeAbiParameters([{ type: 'uint256' }], [value]),
    blockNumber: 101n,
    logIndex: 0,
    removed: false,
  }) as unknown as Log;
const paidResult = (hash: Hex) => ({ ok: true, hash, logs: [paidLog()], blockNumber: 101n });

const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};
const settle = () => act(async () => {});

afterAll(() => resetSponsoredWatches());

beforeEach(async () => {
  jest.clearAllMocks();
  mockAuthorize.mockImplementation(async () => true);
  mockWho.address = ME;
  mockWho.key = SHOP_KEY;
  mockWho.others = [];
  mockShop.value = shop();
  mockParams.value = { id: SHOP_ID, amount: e18(1050).toString() };
  mockHistory.list = [];
  mockKnown.value = [];
  resetSponsoredWatches();
  mockSent.length = 0;
  mockResult.value = paidResult;
  mockFee.maxFee = 10n ** 14n;
  mockChain.maxFeePerGas = 10n ** 9n;
  mockChain.seq = 0n;
  mockPrices.value = { ethUsd: 3000n * 10n ** 8n, eurUsd: 11n * 10n ** 7n, jpyUsd: 666_667n };
  mockNeedsAuth.value = false;
  mockRead.value = plainRead();
  sponsorDraft.set(null);
  answersRead.clear();
  mockWatchPhase.value = 'waiting';
  mockComing.value = [];
  mockOthers.value = [];
  shopSession.close();
  mockChain.blockTime = 1_900_000_000n;
  mockOpinions.value = null;
  mockPublic.length = 0;
  markUnlocked(clockNow());
  await secureStorage.delete(`sponsoredLost.v1.1.${ME.toLowerCase()}`);
  await act(async () => shopSession.close());
});

describe('the register: 「手数料はお店」 first', () => {
  it('shows its QR for the order first, and the ordinary one on the button', async () => {
    await renderWithTheme(<PayScreen />);
    expect(screen.getByText('①お客さまに\n請求情報を読み取ってもらう')).toBeTruthy();
    expect(screen.getByText('EthPay専用のQRです。')).toBeTruthy();
    expect(screen.getByText('手数料はお店負担')).toBeTruthy();
    expect(screen.getByText('②お客さまの支払いQRを読み取る')).toBeTruthy();
    // The register's name goes with the order (2026-12-16): the customer's screen shows it.
    expect(parseSponsorRequest(qrText())).toEqual({ ...ORDER, name: 'ことり珈琲' });
    await press(screen.getByLabelText('お客さま負担に切り替える'));
    expect(screen.getByText('手数料はお客さま負担')).toBeTruthy();
    expect(screen.queryByText('EthPay専用のQRです。')).toBeNull();
    expect(screen.queryByText('②お客さまの支払いQRを読み取る')).toBeNull();
    expect(screen.getByText('お客さまの支払いを待っています')).toBeTruthy();
    expect(qrText()).toMatch(/^ethereum:/);
    await press(screen.getByLabelText('お店負担に切り替える'));
    expect(parseSponsorRequest(qrText())).toEqual({ ...ORDER, name: 'ことり珈琲' });
  });

  it('shows only the ordinary QR when the shop has not turned it on, for an order in ETH, or on another chain', async () => {
    mockShop.value = shop({ feeCap: undefined });
    await renderWithTheme(<PayScreen />);
    expect(qrText()).toMatch(/^ethereum:/);
    expect(screen.queryByLabelText('お店負担に切り替える')).toBeNull();
    expect(screen.queryByText('手数料はお客さま負担')).toBeNull();
    mockShop.value = shop({ token: null });
    await renderWithTheme(<PayScreen />);
    expect(qrText()).toMatch(/^ethereum:/);
  });

  it('says what the order is for from the menu, and nothing for a typed amount (2026-12-16)', async () => {
    const menu = shop({ items: [{ id: 'i1', name: 'コーヒー', price: '500000000000000000000' }, { id: 'i2', name: 'ケーキ', price: '50000000000000000000' }] });
    mockShop.value = menu;
    await act(async () => {
      shopSession.open(SHOP_ID, menu);
      shopSession.setCart({ i1: 2, i2: 1 });
    });
    await renderWithTheme(<PayScreen />);
    expect(screen.getByText('コーヒー ×2、ケーキの代金')).toBeTruthy();
    await act(async () => shopSession.close());
    mockShop.value = shop();
    await renderWithTheme(<PayScreen />);
    expect(screen.queryByText(/の代金$/)).toBeNull();
  });

  it('shows where the money goes with its network, and opens the accounts to switch; a held register says to close it first (2026-12-16)', async () => {
    await renderWithTheme(<PayScreen />);
    expect(screen.getByText('受け取り先')).toBeTruthy();
    // The address (0x + 8 … 8) and the network, small on one line; the switch is a round button with no words.
    expect(screen.getByText(`${ME.slice(0, 10)}…${ME.slice(-8)}・Ethereum`)).toBeTruthy();
    // Large text takes a second line, nothing of it is cut (audit A4, C323).
    expect(screen.getByText(`${ME.slice(0, 10)}…${ME.slice(-8)}・Ethereum`).props.numberOfLines).toBeUndefined();
    expect(screen.queryByText('ほかのアカウントに切り替える')).toBeNull();
    await press(screen.getByLabelText('ほかのアカウントに切り替える'));
    expect(mockRouter.push).toHaveBeenCalledWith('/manage/wallets');
    const held = shop({ locked: true });
    mockShop.value = held;
    await act(async () => shopSession.open(SHOP_ID, held));
    await renderWithTheme(<PayScreen />);
    mockRouter.push.mockClear();
    await press(screen.getByLabelText('ほかのアカウントに切り替える'));
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalledWith('アカウントの切り替えは、レジを閉じてからできます');
  });

  it('says after a switch of the receiving address that a payment by the earlier QR does not show here (audit A4-L73)', async () => {
    const line = '前の QR を読んだお客さまには、読み直してもらってください。前の受け取り先に、ふつうの QR で届いた分は、ここには出ません。';
    const view = await renderWithTheme(<PayScreen />);
    expect(screen.queryByText(line)).toBeNull();
    // Another account chosen while the QR is up (the screen stays under the accounts screen).
    mockWho.address = CUSTOMER;
    await press(screen.getByLabelText('お客さま負担に切り替える'));
    expect(qrText()).toContain(CUSTOMER);
    expect(screen.getAllByText(line)).toHaveLength(1);
    // Switched back: the watch began anew there too, so it stays said.
    mockWho.address = ME;
    await press(screen.getByLabelText('お店負担に切り替える'));
    expect(parseSponsorRequest(qrText())).toMatchObject({ shop: ME });
    expect(screen.getAllByText(line)).toHaveLength(1);
    // The next order's screen has shown no other QR.
    await view.unmount();
    await renderWithTheme(<PayScreen />);
    expect(screen.queryByText(line)).toBeNull();
  });

  it('opens the scanner for the customer’s answer', async () => {
    await renderWithTheme(<PayScreen />);
    await press(screen.getByText('②お客さまの支払いQRを読み取る'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/scan', params: { want: 'signed' } });
  });

  it('says beforehand when a first payment would already be over the cap', async () => {
    // 150,000 gas at 100 gwei: 0.015 ETH, 6,750 円, over 50 円.
    mockChain.maxFeePerGas = 10n ** 11n;
    await renderWithTheme(<PayScreen />);
    await settle();
    expect(screen.getByText('いまは手数料が高く、上限をこえそうです。送る前に、パスワード認証で確かめます。')).toBeTruthy();
  });

  it('C300 (audit A4): counts what a first payment takes on the chain as it is: 150,000 now, 520,000 once a new account costs gas of its own', async () => {
    const line = 'いまは手数料が高く、上限をこえそうです。送る前に、パスワード認証で確かめます。';
    const client = mockClient as { estimateGas?: () => Promise<bigint> };
    const before = client.estimateGas;
    // 0.5 gwei: 150,000 gas are 34 円, under the 50 円; 520,000 are 117 円.
    mockChain.maxFeePerGas = 5n * 10n ** 8n;
    try {
      client.estimateGas = async () => 21_000n;
      const view = await renderWithTheme(<PayScreen />);
      await settle();
      expect(screen.queryByText(line)).toBeNull();
      await view.unmount();
      client.estimateGas = async () => 207_391n;
      await renderWithTheme(<PayScreen />);
      await settle();
      expect(screen.getByText(line)).toBeTruthy();
    } finally {
      client.estimateGas = before;
    }
  });

  it('A4-I50: with the price of ETH unknown, says that the fee is not known, not that it is high', async () => {
    mockPrices.value = { ethUsd: null, eurUsd: null, jpyUsd: null };
    await renderWithTheme(<PayScreen />);
    await settle();
    expect(screen.getByText('いまは手数料がいくらになるか分かりません。送る前に、パスワード認証で確かめることがあります。')).toBeTruthy();
    expect(screen.queryByText(/上限をこえそうです/)).toBeNull();
  });

  it('A4-I50: the same when the chain’s fee could not be read', async () => {
    const read = mockClient.estimateFeesPerGas;
    mockClient.estimateFeesPerGas = async () => {
      throw new Error('offline');
    };
    try {
      await renderWithTheme(<PayScreen />);
      await settle();
    } finally {
      mockClient.estimateFeesPerGas = read;
    }
    expect(screen.getByText('いまは手数料がいくらになるか分かりません。送る前に、パスワード認証で確かめることがあります。')).toBeTruthy();
  });

  const answer = { chainId: 1, from: CUSTOMER, nonce: 0n, deadline: 1_900_000_600n, signature: `0x${'ab'.repeat(65)}` as Hex, cleanup: { keys: [], spenders: [], resetEntryPoint: false } };
  const scanned = async () => {
    await act(async () => scanResult.set({ kind: 'signed', answer }));
    await settle();
  };
  const prepared = { ok: true, prepared: { tx: { from: ME, to: CUSTOMER, value: 0n, data: '0x34fcd5be' }, batch: {}, digest: `0x${'ee'.repeat(32)}`, sendBy: { boot: 'another', ms: 0 } } };

  it('release condition 10: under the cap, sends on the scan alone; nothing is asked', async () => {
    mockPrepare.mockResolvedValue(prepared);
    await renderWithTheme(<PayScreen />);
    await scanned();
    expect(mockPrepare).toHaveBeenCalledWith(mockClient, ME, ORDER, answer, { shownAt: mockChain.blockTime });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSent).toEqual([prepared.prepared.tx]);
    expect(screen.getByText('送りました。入金を確かめています')).toBeTruthy();
  });

  it('release condition 10: over the cap, the person at the register is asked; 送らない sends nothing', async () => {
    mockPrepare.mockResolvedValue(prepared);
    // 0.0002 ETH = 90 円, over 50 円.
    mockFee.maxFee = 2n * 10n ** 14n;
    mockAuthorize.mockImplementation(async () => false);
    await renderWithTheme(<PayScreen />);
    await scanned();
    expect(mockAuthorize).toHaveBeenCalledWith(expect.stringContaining('上限（50 円）をこえています'));
    expect(mockSent).toEqual([]);
    expect(screen.getByText('送りませんでした。お客さまには、ふつうのQRコードで払ってもらってください。')).toBeTruthy();
  });

  it('release condition 10: with no price to compare, asks too', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockPrices.value = { ethUsd: null, eurUsd: null, jpyUsd: null };
    await renderWithTheme(<PayScreen />);
    await scanned();
    expect(mockAuthorize).toHaveBeenCalledWith(expect.stringContaining('0.0001 ETH'));
    // A4-I50: what is asked is that it could not be compared, not that it is over.
    expect(mockAuthorize).toHaveBeenCalledWith(expect.stringContaining('上限（50 円）とくらべられません'));
    expect(mockSent).toHaveLength(1);
  });

  it('says why an answer is refused, and sends nothing', async () => {
    mockPrepare.mockResolvedValue({ ok: false, reason: 'mismatch' });
    await renderWithTheme(<PayScreen />);
    await scanned();
    expect(screen.getByText('この会計の署名ではありません。お客さまに、このレジのQRコードを読み取り直してもらってください。')).toBeTruthy();
    expect(mockSent).toEqual([]);
  });
});

describe('A3B-M1: the register takes an answer for this order only', () => {
  const answer = { chainId: 1, from: CUSTOMER, nonce: 0n, deadline: 1_900_000_600n, signature: `0x${'ab'.repeat(65)}` as Hex, cleanup: { keys: [], spenders: [], resetEntryPoint: false } };
  const scanned = async (a = answer) => {
    await act(async () => scanResult.set({ kind: 'signed', answer: a }));
    await settle();
  };
  const prepared = { ok: true, prepared: { tx: { from: ME, to: CUSTOMER, value: 0n, data: '0x34fcd5be' }, batch: {}, digest: `0x${'ee'.repeat(32)}`, sendBy: { boot: 'another', ms: 0 } } };
  const MISMATCH = 'この会計の署名ではありません。お客さまに、このレジのQRコードを読み取り直してもらってください。';

  it('gives the chain’s time when this order’s QR first went up, not when the answer came', async () => {
    mockPrepare.mockResolvedValue(prepared);
    await renderWithTheme(<PayScreen />);
    await settle();
    const shownAt = mockChain.blockTime;
    mockChain.blockTime += 200n;
    await scanned();
    expect(mockPrepare).toHaveBeenCalledWith(mockClient, ME, ORDER, answer, { shownAt });
  });

  it('the PoC: an answer told 送らない for one order is not taken for the next one of the same amount', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockFee.maxFee = 2n * 10n ** 14n;
    mockAuthorize.mockImplementation(async () => false);
    const first = await renderWithTheme(<PayScreen />);
    await scanned();
    expect(screen.getByText('送りませんでした。お客さまには、ふつうのQRコードで払ってもらってください。')).toBeTruthy();
    shopSession.nextOrder();
    await first.unmount();

    // The next order, the same amount: the photographed answer is read again.
    mockAuthorize.mockImplementation(async () => true);
    mockPrepare.mockClear();
    const second = await renderWithTheme(<PayScreen />);
    await scanned();
    expect(second.getByText(MISMATCH)).toBeTruthy();
    expect(mockPrepare).not.toHaveBeenCalled();
    expect(mockSent).toEqual([]);
  });

  it.each([
    ['refused', { ok: false, reason: 'refused' }],
    ['offline', { ok: false, reason: 'offline' }],
  ])('an answer refused (%s) for one order is not taken for another', async (_, r) => {
    mockPrepare.mockResolvedValue(r);
    const first = await renderWithTheme(<PayScreen />);
    await scanned();
    shopSession.nextOrder();
    await first.unmount();
    mockPrepare.mockResolvedValue(prepared);
    mockPrepare.mockClear();
    const second = await renderWithTheme(<PayScreen />);
    await scanned();
    expect(second.getByText(MISMATCH)).toBeTruthy();
    expect(mockPrepare).not.toHaveBeenCalled();
  });

  it('the same order may read it again (no connection the first time), and a new answer for the next order is taken', async () => {
    mockPrepare.mockResolvedValueOnce({ ok: false, reason: 'offline' }).mockResolvedValue(prepared);
    const first = await renderWithTheme(<PayScreen />);
    await scanned();
    expect(screen.getByText('ネットワークにつながりませんでした。もう一度読み取ってください。')).toBeTruthy();
    await scanned();
    expect(mockSent).toHaveLength(1);
    shopSession.nextOrder();
    await first.unmount();
    // The customer signs anew for the next order: a new deadline.
    await renderWithTheme(<PayScreen />);
    await scanned({ ...answer, nonce: 1n, deadline: answer.deadline + 30n });
    expect(mockSent).toHaveLength(2);
  });

  it('with no connection when the QR went up, the chain’s time is read when the answer comes', async () => {
    mockPrepare.mockResolvedValue(prepared);
    const getBlock = mockClient.getBlock;
    mockClient.getBlock = async () => {
      throw new Error('offline');
    };
    try {
      await renderWithTheme(<PayScreen />);
      await settle();
    } finally {
      mockClient.getBlock = getBlock;
    }
    mockChain.blockTime += 20n;
    await scanned();
    expect(mockPrepare).toHaveBeenCalledWith(mockClient, ME, ORDER, answer, { shownAt: mockChain.blockTime });
  });
});

describe('D159 (A3B-L7): a send that brought no money is said to be one at once', () => {
  const answer = { chainId: 1, from: CUSTOMER, nonce: 0n, deadline: 1_900_000_600n, signature: `0x${'ab'.repeat(65)}` as Hex, cleanup: { keys: [], spenders: [], resetEntryPoint: false } };
  const scanned = async () => {
    await act(async () => scanResult.set({ kind: 'signed', answer }));
    await settle();
  };
  const prepared = { ok: true, prepared: { tx: { from: ME, to: CUSTOMER, value: 0n, data: '0x34fcd5be' }, batch: {}, digest: `0x${'ee'.repeat(32)}`, sendBy: { boot: 'another', ms: 0 } } };
  const NO_MONEY = 'お金は届きませんでした。ふつうのQRで払ってもらってください。';
  const SENT = '送りました。入金を確かめています';

  it('the PoC: in its block and gone through, without the order’s Transfer (the delegation skipped): no money, never 送りました', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = (hash) => ({ ok: true, hash, logs: [], blockNumber: 101n });
    await renderWithTheme(<PayScreen />);
    await scanned();
    expect(mockSent).toHaveLength(1);
    expect(screen.getByText(NO_MONEY)).toBeTruthy();
    expect(screen.queryByText(SENT)).toBeNull();
    // The register still waits for the customer's money (paid with the ordinary QR, it is seen as ever).
    expect(screen.getByText('お客さまの支払いを待っています')).toBeTruthy();
  });

  it.each([
    ['to another address', () => paidLog(CUSTOMER)],
    ['of another amount', () => paidLog(ME, ORDER.amount - 1n)],
    ['of another token', () => ({ ...paidLog(), address: getAddress('0xbad0000000000000000000000000000000000bad') }) as Log],
  ])('a Transfer %s is not the money', async (_, made) => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = (hash) => ({ ok: true, hash, logs: [made()], blockNumber: 101n });
    await renderWithTheme(<PayScreen />);
    await scanned();
    expect(screen.getByText(NO_MONEY)).toBeTruthy();
  });

  it('with the order’s Transfer: waits for the money as before', async () => {
    mockPrepare.mockResolvedValue(prepared);
    await renderWithTheme(<PayScreen />);
    await scanned();
    expect(screen.getByText(SENT)).toBeTruthy();
    expect(screen.queryByText(NO_MONEY)).toBeNull();
  });

  it('one RPC that leaves the logs out is not believed when another has the Transfer (the customer must not pay twice)', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = (hash) => ({ ok: true, hash, logs: [], blockNumber: 101n });
    mockPublic.push(
      { ...mockClient, getTransactionReceipt: async () => Promise.reject(new Error('down')) },
      { ...mockClient, getTransactionReceipt: async ({ hash }: { hash: Hex }) => ({ transactionHash: hash, status: 'success', logs: [paidLog()] }) },
    );
    await renderWithTheme(<PayScreen />);
    await scanned();
    expect(screen.getByText(SENT)).toBeTruthy();
  });

  it('another RPC’s receipt is not taken for another transaction, nor when turned back', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = (hash) => ({ ok: true, hash, logs: [], blockNumber: 101n });
    mockPublic.push(
      { ...mockClient, getTransactionReceipt: async () => ({ transactionHash: `0x${'99'.repeat(32)}`, status: 'success', logs: [paidLog()] }) },
      { ...mockClient, getTransactionReceipt: async ({ hash }: { hash: Hex }) => ({ transactionHash: hash, status: 'reverted', logs: [paidLog()] }) },
    );
    await renderWithTheme(<PayScreen />);
    await scanned();
    expect(screen.getByText(NO_MONEY)).toBeTruthy();
  });
});

describe('D159 (A3B-L7): a day’s cap on the fees paid for sends that brought no money', () => {
  const answer = { chainId: 1, from: CUSTOMER, nonce: 0n, deadline: 1_900_000_600n, signature: `0x${'ab'.repeat(65)}` as Hex, cleanup: { keys: [], spenders: [], resetEntryPoint: false } };
  const scanned = async (a = answer) => {
    await act(async () => scanResult.set({ kind: 'signed', answer: a }));
    await settle();
  };
  /** An order each, one after another, each with an answer of its own: what was sent for the one before is still on its way. */
  let orders = 0;
  const nextOrders = async (n: number) => {
    for (let i = 0; i < n; i++) {
      await act(async () => shopSession.nextOrder());
      await screen.unmount();
      await renderWithTheme(<PayScreen />);
      await scanned({ ...answer, deadline: answer.deadline + BigInt(++orders) });
    }
  };
  const prepared = { ok: true, prepared: { tx: { from: ME, to: CUSTOMER, value: 0n, data: '0x34fcd5be' }, batch: {}, digest: `0x${'ee'.repeat(32)}`, sendBy: { boot: 'another', ms: 0 } } };
  const noMoney = (hash: Hex) => ({ ok: true, hash, logs: [], blockNumber: 101n, fee: 1n });
  // The shop's cap is 50 円; each send is quoted at most 0.0001 ETH (45 円); the day's cap is 250 円.
  const DAY = 'この 24 時間に、お金が届かなかった支払いの手数料が、上限（250 円）をこえます。お店が払って送りますか？';

  it('the PoC, the same QR again and again: five go on the scan alone, the sixth asks first; 送らない sends nothing', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = noMoney;
    await renderWithTheme(<PayScreen />);
    for (let i = 0; i < 5; i++) await scanned();
    expect(mockSent).toHaveLength(5);
    expect(mockAuthorize).not.toHaveBeenCalled();
    mockAuthorize.mockImplementation(async () => false);
    await scanned();
    expect(mockAuthorize).toHaveBeenCalledWith(DAY);
    expect(mockSent).toHaveLength(5);
    expect(screen.getByText('送りませんでした。お客さまには、ふつうのQRコードで払ってもらってください。')).toBeTruthy();
  });

  it('counted by the most each was signed to pay, not by what an RPC says it cost; Face ID or the PIN lets it go', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = noMoney;
    await renderWithTheme(<PayScreen />);
    for (let i = 0; i < 6; i++) await scanned();
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockSent).toHaveLength(6);
    // Past the cap, every further send asks.
    await scanned();
    expect(mockAuthorize).toHaveBeenCalledTimes(2);
  });

  it('a send turned back in its block counts too', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = (hash) => ({ ok: false, reason: 'reverted', hash });
    await renderWithTheme(<PayScreen />);
    for (let i = 0; i < 6; i++) await scanned();
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).toHaveBeenCalledWith(DAY);
  });

  it('A4-L18: one the usual RPC says was turned back, and no other says so: no 「払ってもらってください」, but its fee counts', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = (hash) => ({ ok: false, reason: 'slow', hash, doubted: true });
    await renderWithTheme(<PayScreen />);
    await scanned();
    expect(screen.getByText('送りました。ブロックに入るのを待っています')).toBeTruthy();
    expect(screen.queryByText(/ふつうのQRコードで払ってもらってください/)).toBeNull();
    await nextOrders(5);
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).toHaveBeenCalledWith(DAY);
  });

  it('payments whose money came count nothing; nor does one never sent', async () => {
    mockPrepare.mockResolvedValue(prepared);
    await renderWithTheme(<PayScreen />);
    await nextOrders(8);
    expect(mockSent).toHaveLength(8);
    expect(mockAuthorize).not.toHaveBeenCalled();
    mockResult.value = (hash) => ({ ok: false, reason: 'send', hash });
    await nextOrders(8);
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it('is kept across orders, screens and customers: a new answer on the next order still asks', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = noMoney;
    const first = await renderWithTheme(<PayScreen />);
    for (let i = 0; i < 5; i++) await scanned();
    shopSession.nextOrder();
    await first.unmount();
    await renderWithTheme(<PayScreen />);
    await scanned({ ...answer, from: getAddress('0x00000000000000000000000000000000000c0ffe'), deadline: answer.deadline + 30n });
    expect(mockAuthorize).toHaveBeenCalledWith(DAY);
  });

  it('one RPC that shows the money another left out does not take the fee off the day’s count', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = noMoney;
    mockPublic.push({ ...mockClient, getTransactionReceipt: async ({ hash }: { hash: Hex }) => ({ transactionHash: hash, status: 'success', logs: [paidLog()] }) });
    await renderWithTheme(<PayScreen />);
    await nextOrders(5);
    expect(screen.getByText('送りました。入金を確かめています')).toBeTruthy();
    await nextOrders(1);
    expect(mockAuthorize).toHaveBeenCalledWith(DAY);
  });

  it('over the shop’s cap for one payment, that question comes first (asked once)', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = noMoney;
    await renderWithTheme(<PayScreen />);
    for (let i = 0; i < 5; i++) await scanned();
    mockFee.maxFee = 2n * 10n ** 14n;
    await scanned();
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).toHaveBeenCalledWith(expect.stringContaining('上限（50 円）をこえています'));
  });
});

describe('the register: what the person at it sees while something it sent may still arrive (audit A4 C266, C275)', () => {
  const answer = { chainId: 1, from: CUSTOMER, nonce: 0n, deadline: 1_900_000_600n, signature: `0x${'ab'.repeat(65)}` as Hex, cleanup: { keys: [], spenders: [], resetEntryPoint: false } };
  const prepared = { ok: true, prepared: { tx: { from: ME, to: CUSTOMER, value: 0n, data: '0x34fcd5be' }, batch: {}, digest: `0x${'ee'.repeat(32)}`, sendBy: { boot: 'another', ms: 0 } } };
  const scanned = async (a = answer) => {
    await act(async () => scanResult.set({ kind: 'signed', answer: a }));
    await settle();
  };
  const EARLIER = '前に送った取引が、まだ入るかもしれません。入金を待ってください。払い直してもらわないでください。';
  const SCAN = '②お客さまの支払いQRを読み取る';

  it('until the watch for the money has begun, no answer is read and none is sent; the QR is up already (J17)', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockWatchPhase.value = 'starting';
    await renderWithTheme(<PayScreen />);
    await settle();
    expect(parseSponsorRequest(qrText())).toEqual({ ...ORDER, name: 'ことり珈琲' });
    expect(screen.getByRole('button', { name: SCAN })).toBeDisabled();
    await scanned();
    expect(mockSent).toEqual([]);
    // Begun: the same answer is taken.
    mockWatchPhase.value = 'waiting';
    await act(async () => shopSession.setCart({ x: 1 }));
    expect(screen.getByRole('button', { name: SCAN })).toBeEnabled();
    await scanned();
    expect(mockSent).toHaveLength(1);
  });

  it('no answer is read while the payment that came is being confirmed (audit A4 J24)', async () => {
    mockWatchPhase.value = 'confirming';
    await renderWithTheme(<PayScreen />);
    expect(screen.getByText('支払いが届きました。確かめています（1 / 2）')).toBeTruthy();
    expect(screen.getByRole('button', { name: SCAN })).toBeDisabled();
  });

  it('while the answer is checked, sent, or waits its turn, that alone is said (audit A4 J27)', async () => {
    let checked: (r: unknown) => void = () => {};
    mockPrepare.mockImplementation(() => new Promise((ok) => (checked = ok)));
    let sent: (r: unknown) => void = () => {};
    mockResult.value = () => new Promise((ok) => (sent = ok));
    await renderWithTheme(<PayScreen />);
    await scanned();
    const alone = (text: string) => {
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.queryByText('お客さまの支払いを待っています')).toBeNull();
      expect(screen.getAllByLabelText('待っています')).toHaveLength(1);
    };
    alone('お客さまの署名を確かめています');
    await act(async () => checked(prepared));
    alone('送っています');
    await act(async () => sent({ ok: false, reason: 'send', turn: true }));
    alone('前の取引が入るのを待っています');
  });

  it('the ordinary QR says so too, and nothing there asks to pay another way', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = (hash) => ({ ok: false, reason: 'slow', hash });
    await renderWithTheme(<PayScreen />);
    await scanned();
    expect(screen.getByText('送りました。ブロックに入るのを待っています')).toBeTruthy();
    // One thing said once: not also 「お客さまの支払いを待っています」.
    expect(screen.queryByText('お客さまの支払いを待っています')).toBeNull();
    await press(screen.getByLabelText('お客さま負担に切り替える'));
    expect(screen.getByText(EARLIER)).toBeTruthy();
    await press(screen.getByLabelText('お店負担に切り替える'));
    expect(screen.getByText('送りました。ブロックに入るのを待っています')).toBeTruthy();
  });

  it('and on the ordinary QR, once it is known that the money came, though the watch missed it (audit A4-J94)', async () => {
    let ms = 1_000;
    setClockSource({ wall: () => Date.now(), mono: () => ({ boot: 'b', ms }) });
    try {
      mockPrepare.mockResolvedValue(prepared);
      mockResult.value = (hash) => ({ ok: false, reason: 'slow', hash });
      const shows = { getTransactionReceipt: async ({ hash }: { hash: Hex }) => ({ transactionHash: hash, status: 'success', logs: [paidLog()] }) };
      mockPublic.push(shows);
      mockOpinions.value = (chain) => [{ ...mockClient, chain }, { ...mockClient, chain, ...shows }];
      await renderWithTheme(<PayScreen />);
      await scanned();
      await press(screen.getByLabelText('お客さま負担に切り替える'));
      expect(screen.getByText(EARLIER)).toBeTruthy();
      ms += MAY_ARRIVE_MS + 5_000;
      const { id } = registerOrder.get()!;
      await act(async () => registerOrder.update(id, { watch: { state: null, misses: 0, noCoin: false, single: false, read: ms } }));
      await settle();
      expect(screen.getByText('送りました。入金を確かめています')).toBeTruthy();
      expect(screen.queryByText('お客さまの支払いを待っています')).toBeNull();
      expect(screen.queryByText(EARLIER)).toBeNull();
      // And back: the same is said once.
      await press(screen.getByLabelText('お店負担に切り替える'));
      expect(screen.getAllByText('送りました。入金を確かめています')).toHaveLength(1);
    } finally {
      setClockSource(null);
    }
  });

  it('what may still come from the order before is said with its amount, and only once when the same customer is read (audit A4 J23)', async () => {
    const COMING = '前の会計の支払いが、まだ届くかもしれません：450 JPYC。同じお客さまには、はっきりするまで待ってもらってください。';
    mockComing.value = [{ amount: e18(450), token: mockTokens[1] }];
    const data = executeData(paymentBatch({ account: CUSTOMER, order: { ...ORDER, amount: e18(450) }, seq: 0n, deadline: 1n }), answer.signature);
    getActivityStore().update(() => [{ id: 'before', network: 'ethereum', from: ME, fn: 'お店', site: null, at: Date.now(), state: 'sent', nonce: 1, hashes: [`0x${'9'.repeat(64)}`], kind: 'shop', call: { to: CUSTOMER, value: '0', data } }]);
    try {
      await renderWithTheme(<PayScreen />);
      expect(screen.getByText(COMING)).toBeTruthy();
      await scanned();
      expect(mockSent).toEqual([]);
      expect(screen.getByText(EARLIER)).toBeTruthy();
      expect(screen.queryByText(COMING)).toBeNull();
      // On the ordinary QR as well.
      await press(screen.getByLabelText('お客さま負担に切り替える'));
      expect(screen.getByText(COMING)).toBeTruthy();
    } finally {
      getActivityStore().update(() => []);
    }
  });

  it('no answer to the sending: said as not known, never as not sent (C286)', async () => {
    mockPrepare.mockResolvedValue(prepared);
    mockResult.value = (hash) => ({ ok: false, reason: 'unknown', hash });
    await renderWithTheme(<PayScreen />);
    await scanned();
    expect(screen.getByText('送れたか、まだ確かめられません。入金を待っています。')).toBeTruthy();
    expect(screen.queryByText(/送れませんでした/)).toBeNull();
  });

  /** The floating part: what stands above the content, whatever is scrolled. */
  const floating = (text: string | RegExp) => {
    let at = screen.getByText(text).parent;
    while (at && !(at.props.pointerEvents === 'box-none' && typeof at.props.onLayout === 'function')) at = at.parent;
    return at;
  };

  it('what came of the answer stands right above ②, in view without scrolling (C266)', async () => {
    mockPrepare.mockResolvedValue({ ok: false, reason: 'refused' });
    await renderWithTheme(<PayScreen />);
    await scanned();
    const line = floating('このままでは通りません（お客さまの残高など）。ふつうのQRコードで払ってもらってください。');
    expect(line).not.toBeNull();
    expect(floating(SCAN)).toBe(line);
    // Once.
    expect(screen.getAllByText(/このままでは通りません/)).toHaveLength(1);
  });

  it('only the newest line floats; where the QR would not fit whole beside it, it stands in the page (audit A4 J48)', async () => {
    const REFUSED = 'このままでは通りません（お客さまの残高など）。ふつうのQRコードで払ってもらってください。';
    const COMING = /^前の会計の支払いが、まだ届くかもしれません：450 JPYC/;
    const OTHERS = 'ちがう金額の入金がありました：7 JPYC';
    mockComing.value = [{ amount: e18(450), token: mockTokens[1] }];
    mockOthers.value = [{ amount: e18(7) }];
    mockPrepare.mockResolvedValue({ ok: false, reason: 'refused' });
    const laid = (el: ReturnType<typeof screen.getByTestId>, height: number) => act(async () => void fireEvent(el, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 312, height } } }));
    const floats = (text: string | RegExp) => {
      expect(screen.getAllByText(text)).toHaveLength(1);
      return floating(text) !== null;
    };
    /** The order of the page, from the top. */
    const page = (...parts: string[]) => {
      const drawn = JSON.stringify(screen.toJSON());
      const at = parts.map((x) => drawn.indexOf(x));
      expect(Math.min(...at)).toBeGreaterThan(0);
      expect(at).toEqual([...at].sort((x, y) => x - y));
    };
    await renderWithTheme(<PayScreen />);
    // Without an answer read, what came is the newest.
    expect([floats(OTHERS), floats(COMING), floats(SCAN)]).toEqual([true, false, true]);
    await scanned();
    expect([floats(REFUSED), floats(OTHERS), floats(COMING), floats(SCAN)]).toEqual([true, false, false, true]);
    page('請求情報を読み取ってもらう', 'ちがう金額の入金', 'まだ届くかも', '"pay-qr"');
    // A phone of 640: the QR, 280 with its frame, still fits between the bar and three lines of text.
    await laid(screen.getByText(SCAN), 62);
    await laid(screen.getByText(REFUSED), 101);
    await laid(screen.getByTestId('pay-screen'), 640);
    expect([floats(REFUSED), floats(SCAN)]).toEqual([true, true]);
    // Larger text: it would not, and the red one goes first in the page. What is measured there does not send it back.
    await laid(screen.getByText(REFUSED), 210);
    expect([floats(REFUSED), floats(SCAN)]).toEqual([false, true]);
    await laid(screen.getByText(REFUSED), 210);
    expect(floats(REFUSED)).toBe(false);
    page('請求情報を読み取ってもらう', 'このままでは通りません', 'ちがう金額の入金', 'まだ届くかも', '"pay-qr"');
    // A split screen: ② alone would lie over the QR. It stands under it, with what came of the answer right above.
    await laid(screen.getByTestId('pay-screen'), 390);
    expect([floats(REFUSED), floats(SCAN)]).toEqual([false, false]);
    page('ちがう金額の入金', 'まだ届くかも', '"pay-qr"', 'このままでは通りません', '②お客さまの支払いQR', '受け取り先');
    await laid(screen.getByTestId('pay-screen'), 844);
    expect([floats(REFUSED), floats(COMING), floats(SCAN)]).toEqual([true, false, true]);
    // On the ordinary QR nothing came of an answer: what is left stands above the QR.
    await press(screen.getByLabelText('お客さま負担に切り替える'));
    await laid(screen.getByTestId('pay-screen'), 390);
    expect([floats(OTHERS), floats(COMING)]).toEqual([false, false]);
    page('ちがう金額の入金', 'まだ届くかも', '"pay-qr"');
  });
});

describe('the customer: one signature, and the answer for the register', () => {
  const opening = async (read: AccountRead | Error = plainRead()) => {
    mockWho.address = CUSTOMER;
    mockWho.key = CUSTOMER_KEY;
    mockRead.value = read;
    // The chain's newest block, a few seconds behind the phone.
    mockChain.blockTime = BigInt(Math.floor(Date.now() / 1000)) - 5n;
    sponsorDraft.set(ORDER);
    await renderWithTheme(<SponsoredPayScreen />);
    await settle();
  };

  it('shows the amount, the address it goes to and that the shop pays the fee; the swipe signs and the answer comes up', async () => {
    await opening();
    expect(screen.getByLabelText('1,050 JPYC')).toBeTruthy();
    // Shortened on the screen (0x + 8 … 8, 2026-12-16, the owner); whole for screen readers.
    expect(screen.getByText(`${ME.slice(0, 10)}…${ME.slice(-8)}・Ethereum`)).toBeTruthy();
    // The end of it stays with large text (audit A4, C323).
    expect(screen.getByText(`${ME.slice(0, 10)}…${ME.slice(-8)}・Ethereum`).props.numberOfLines).toBeUndefined();
    expect(screen.getByLabelText(`${ME} Ethereum`)).toBeTruthy();
    expect(screen.getByText('ネットワーク手数料は、お店が払います')).toBeTruthy();
    expect(screen.getByText('支払い先')).toBeTruthy();
    expect(screen.getByText('作成したQRコードはお店以外に見られないようにご注意ください。')).toBeTruthy();
    // The sentence signed to is asked in the PIN sheet, not written on the screen (2026-12-16).
    expect(screen.queryByText('1,050JPYCの支払いを許可する署名です。')).toBeNull();
    expect(screen.queryByText('消して払う')).toBeNull();
    // Other apps' windows kept off the swipe (audit A4-L76).
    expect(mockSurfaces).toContain('confirm');

    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    const a = parseSponsoredAnswer(qrText())!;
    expect(a).toMatchObject({ chainId: 1, from: CUSTOMER, nonce: 0n, deadline: mockChain.blockTime + 600n });
    // The delegation goes with the first payment, for the account's next number.
    expect(a.authorization?.nonce).toBe(mockChain.txCount);
    // The signature is the customer's, over exactly the register's order.
    const batch = paymentBatch({ account: CUSTOMER, order: ORDER, seq: 0n, deadline: a.deadline, cleanup: a.cleanup });
    expect(await recoverTypedDataAddress({ ...batchTypedData(domain, batch), signature: a.signature })).toBe(CUSTOMER);
    // Counted toward the 24 hours at once, not listed as a send.
    expect(mockHistory.list).toEqual([expect.objectContaining({ kind: 'signed', to: ME, amount: e18(1050).toString(), tokenId: 'ethereum:JPYC' })]);
    expect(screen.getByText('お店が送るのを待っています')).toBeTruthy();
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it('2026-12-16: the register’s name large under 支払い先, said to be the shop’s own word until this address was paid', async () => {
    mockWho.address = CUSTOMER;
    mockWho.key = CUSTOMER_KEY;
    mockChain.blockTime = BigInt(Math.floor(Date.now() / 1000)) - 5n;
    sponsorDraft.set({ ...ORDER, name: 'ことり珈琲' });
    await renderWithTheme(<SponsoredPayScreen />);
    await settle();
    expect(screen.getByText('ことり珈琲')).toBeTruthy();
    expect(screen.getByText(`${ME.slice(0, 10)}…${ME.slice(-8)}・Ethereum`)).toBeTruthy();
    expect(screen.getByText('はじめて払うお店です。名前は、お店が自分でつけたものです')).toBeTruthy();

    mockHistory.list = [{ hash: `0x${'6'.repeat(64)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: CUSTOMER, to: ME, amount: '1', at: Date.now() - 3 * 86_400_000, status: 'confirmed' } as never];
    sponsorDraft.set({ ...ORDER, name: 'ことり珈琲' });
    await renderWithTheme(<SponsoredPayScreen />);
    await settle();
    expect(screen.getByText('ことり珈琲')).toBeTruthy();
    expect(screen.queryByText('はじめて払うお店です。名前は、お店が自分でつけたものです')).toBeNull();
  });

  it.each([
    ['a signature the shop never used', { kind: 'signed' }],
    ['a site’s allowance', { kind: 'allowance', fromSite: true }],
    ['a send a site asked for', { fromSite: true }],
    ['a row in doubt', { doubt: true }],
    ['a send not in a block yet', { status: 'pending' }],
  ])('A4-I131: %s is no payment: the name is still said to be the shop’s own word', async (_label, over) => {
    mockWho.address = CUSTOMER;
    mockWho.key = CUSTOMER_KEY;
    mockChain.blockTime = BigInt(Math.floor(Date.now() / 1000)) - 5n;
    mockHistory.list = [{ hash: `0x${'6'.repeat(64)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: CUSTOMER, to: ME, amount: '1', at: Date.now() - 3 * 86_400_000, status: 'confirmed', ...over } as never];
    sponsorDraft.set({ ...ORDER, name: '市役所の窓口' });
    await renderWithTheme(<SponsoredPayScreen />);
    await settle();
    expect(screen.getByText('はじめて払うお店です。名前は、お店が自分でつけたものです')).toBeTruthy();
  });

  it('A4-I86: the register’s name is kept with the signature, for the payment’s row in the history', async () => {
    await opening();
    sponsorDraft.set({ ...ORDER, name: 'ことり珈琲' });
    await renderWithTheme(<SponsoredPayScreen />);
    await settle();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(mockHistory.list.find((x) => x.kind === 'signed')?.sponsored).toMatchObject({ seq: '0', name: 'ことり珈琲' });
  });

  it('question 2 of the emulator check: the answer QR is there at once, under no entering animation that could stop on a blank first frame', async () => {
    await opening();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    for (let n = screen.getByTestId('qr').parent; n; n = n.parent) expect(n.props.entering).toBeUndefined();
  });

  it('2026-12-16: the answer is called the payment QR, and carries the token’s mark and colour, not the gem', async () => {
    await opening();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(screen.getByText('支払いQRコードです。\nお店の人に読み取ってもらってください。')).toBeTruthy();
    expect(screen.getByText('この署名は、10分間のみ有効です。')).toBeTruthy();
    expect(screen.getByText('ネットワーク手数料はお店負担です。')).toBeTruthy();
    expect(screen.getByTestId('qr').props.accessibilityHint).toBe('mark JPYC');
  });

  it('A4-I31: a signature that lives an hour, as the endpoint’s block time was ahead, is not said to live ten minutes', async () => {
    const until = '{time} まで使えます。お店が送らなかったと言っても、それまでは払い直さないでください。'.replace('{time}', '');
    await opening(plainRead({ delegation: { kind: 'calibur' } }));
    mockChain.blockTime = BigInt(Math.floor(Date.now() / 1000) + 50 * 60);
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(screen.queryByText('この署名は、10分間のみ有効です。')).toBeNull();
    expect(screen.getAllByText(new RegExp(until))).toHaveLength(1);
    // Said once, also while closing is asked.
    await press(screen.getByLabelText(/とじる|閉じる|close/i));
    expect(screen.getAllByText(new RegExp(until))).toHaveLength(1);
  });

  it('2026-12-16: closed before the register read it, the payment QR opens again from the home card', async () => {
    await opening(plainRead({ delegation: { kind: 'calibur' } }));
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    const text = qrText();
    await press(screen.getByLabelText(/とじる|閉じる|close/i));
    expect(screen.getByText('とじても、ウォレットの画面の「お店への支払いが進行中です」から、もう一度出せます。')).toBeTruthy();
    const digest = mockHistory.list.find((x) => x.kind === 'signed')!.hash;
    expect(answerOf(digest)).toBe(text);

    mockParams.value = { digest };
    await renderWithTheme(<SponsoredAnswerScreen />);
    expect(qrText()).toBe(text);
    expect(screen.getByTestId('qr').props.accessibilityHint).toBe('mark JPYC');
    expect(screen.getByText('お店が送るのを待っています')).toBeTruthy();
    expect(screen.getByText(/この署名は .+ まで使えます。/)).toBeTruthy();

    // A signature this run of the app does not know (or a made-up link): nothing to show.
    mockParams.value = { digest: `0x${'0'.repeat(64)}` };
    await renderWithTheme(<SponsoredAnswerScreen />);
    expect(screen.getByText('この支払いQRコードは、もう出せません。')).toBeTruthy();
    expect(screen.queryByTestId('qr')).toBeNull();
    mockParams.value = { digest: 'nonsense' };
    await renderWithTheme(<SponsoredAnswerScreen />);
    expect(screen.getByText('この支払いQRコードは、もう出せません。')).toBeTruthy();
  });

  it('A4-L84: opened again after its time, before the chain has said what came of it: no QR, and that it is being checked', async () => {
    const digest = `0x${'7'.repeat(64)}` as const;
    const order = { chainId: 1, token: JPYC, amount: 5n, shop: ME };
    mockHistory.list = [{ hash: digest, network: 'ethereum', tokenId: 'ethereum:JPYC', from: CUSTOMER, to: ME, amount: '5', at: Date.now() - 12 * 60_000, status: 'confirmed', kind: 'signed', sponsored: { seq: '0', deadline: '1' } }];
    watchSigned({ order, token: mockTokens[0] as never, from: CUSTOMER, digest, seq: 0n, deadline: 1n });
    mockParams.value = { digest };
    await renderWithTheme(<SponsoredAnswerScreen />);
    expect(screen.getByText('期限が切れました。お店に届いたかどうかを確かめています。')).toBeTruthy();
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(screen.queryByText('お店が送るのを待っています')).toBeNull();
  });

  describe('A4-I182, A4-I183: the shop never read the answer, and its ten minutes are over', () => {
    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
      setClockSource({ wall: () => Date.now(), mono: () => ({ boot: 'test', ms: Date.now() }) });
      markUnlocked(clockNow());
    });
    afterEach(() => {
      jest.useRealTimers();
      setClockSource(null);
    });
    const run = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
    /**
     * The phone's clocks and the chain's go on by `s` seconds. Of the timers only the last eight run, in which the watch
     * looks twice (the ring on the screen is drawn 60 times a second).
     */
    const pass = async (s: number) => {
      jest.setSystemTime(Date.now() + (s - 8) * 1000);
      mockChain.blockTime += BigInt(s);
      await run(8_000);
    };
    const signed = async () => {
      await swipeToConfirm('支払いQRコードを作成');
      await settle();
      expect(screen.getByTestId('qr')).toBeTruthy();
    };
    const OVER = /^期限が切れました。お店には届いていません。/;
    const ASKED = 'とじても、ウォレットの画面の「お店への支払いが進行中です」から、もう一度出せます。';

    it('it says that the shop did not get it, and no longer beside it that the shop can still send that one', async () => {
      await opening(plainRead({ delegation: { kind: 'calibur' } }));
      await signed();
      await pass(612);
      expect(screen.getByText(OVER)).toBeTruthy();
      expect(mockHistory.list[0].status).toBe('failed');
      expect(screen.queryByTestId('twin-warning')).toBeNull();
      mockAuthorize.mockClear();
      await signed();
      expect(mockAuthorize).not.toHaveBeenCalled();
    });

    it('while no public RPC can say so either: not said, and the next one is asked about as a second payment (audit A4 C367)', async () => {
      const down = async () => Promise.reject(new Error('offline'));
      mockPublic.push({ getBlock: down }, { getBlock: down });
      try {
        await opening(plainRead({ delegation: { kind: 'calibur' } }));
        await signed();
        await pass(612);
        expect(screen.getByText('期限が切れました。お店に届いたかどうかを確かめています。')).toBeTruthy();
        await run(16_000);
        expect(screen.queryByText(OVER)).toBeNull();
        expect(screen.getByText('この署名は使えなくなりました。お店の人に、入金を確かめてもらってください。')).toBeTruthy();
        expect(within(screen.getByTestId('twin-warning')).getByText(/^同じ相手に先ほど送金しています。 （10分前、1,050 JPYC）/)).toBeTruthy();
        mockAuthorize.mockClear();
        await signed();
        expect(mockAuthorize).toHaveBeenCalledTimes(1);
      } finally {
        mockPublic.length = 0;
      }
    });

    it('another signature the shop can still send is said all the same', async () => {
      await opening(plainRead({ delegation: { kind: 'calibur' } }));
      await signed();
      await pass(300);
      const other: SendRecord = { hash: `0x${'5'.repeat(64)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: CUSTOMER, to: ME, amount: '1', at: Date.now(), status: 'confirmed', kind: 'signed', sponsored: { seq: '0', deadline: String(Math.floor(Date.now() / 1000) + 600) } };
      await act(async () => {
        mockHistory.list = [other, ...mockHistory.list];
        mockHistory.listeners.forEach((l) => l());
      });
      await pass(312);
      expect(screen.getByText(OVER)).toBeTruthy();
      expect(within(screen.getByTestId('twin-warning')).getByText(/お店がまだ送れます（あと 5 分）/)).toBeTruthy();
    });

    it('the sheet of とじる that was up then does not come over the next answer', async () => {
      await opening(plainRead({ delegation: { kind: 'calibur' } }));
      await signed();
      await press(screen.getByLabelText(/とじる|閉じる|close/i));
      expect(screen.getByText(ASKED)).toBeTruthy();
      await pass(612);
      expect(screen.getByText(OVER)).toBeTruthy();
      await signed();
      expect(screen.queryByText(ASKED)).toBeNull();
      // Nor is the owner taken away from it.
      expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    });

    it('とじる pressed as it runs out: the screen closes, as was meant', async () => {
      await opening(plainRead({ delegation: { kind: 'calibur' } }));
      await signed();
      // The watch has just looked, and looks again four seconds on: past the ten minutes.
      await pass(597);
      await press(screen.getByLabelText(/とじる|閉じる|close/i));
      mockChain.blockTime += 60n;
      await run(3_950);
      await press(screen.getByRole('button', { name: 'とじる' }));
      expect(mockRouter.dismissTo).not.toHaveBeenCalled();
      await run(60);
      expect(screen.queryByTestId('qr')).toBeNull();
      expect(mockRouter.dismissTo).toHaveBeenCalledWith('/');
    });
  });

  it('A4-I89: with a second address in the wallet, the screen and the question say which one pays', async () => {
    mockWho.others = [{ id: 'a2', address: ME, name: 'ちょきん箱' }];
    mockNeedsAuth.value = true;
    await opening();
    const ends = `${CUSTOMER.slice(0, 6)} ・・ ${CUSTOMER.slice(-4)}`;
    expect(screen.getByText('あなた')).toBeTruthy();
    // Not held to one line, which cut the address's end with large text (J34).
    expect(screen.getByText(`わたし　${ends}`).props.numberOfLines).toBeUndefined();
    expect(screen.getByTestId('payer').props.accessibilityLabel).toBe(`あなた わたし ${CUSTOMER}`);
    expect(screen.queryByText(/ちょきん箱/)).toBeNull();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(mockAuthorize).toHaveBeenCalledWith(`「わたし」（${CUSTOMER.slice(0, 6)}…${CUSTOMER.slice(-4)}）で、1,050JPYCの支払いを許可する署名です。`);
    expect(parseSponsoredAnswer(qrText())?.from).toBe(CUSTOMER);
  });

  it('A4-I89: with one address there is no other to mean: the screen stays as simple as it was', async () => {
    await opening();
    expect(screen.queryByTestId('payer')).toBeNull();
    expect(screen.queryByText('あなた')).toBeNull();
  });

  it('asks Face ID or the PIN over 送金認証の設定, with the sentence it signs to', async () => {
    mockNeedsAuth.value = true;
    mockAuthorize.mockImplementation(async () => false);
    await opening();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(mockAuthorize).toHaveBeenCalledWith('1,050JPYCの支払いを許可する署名です。');
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(mockHistory.list).toEqual([]);
  });

  it('an account already on Calibur v1.0.0 signs no delegation', async () => {
    await opening(plainRead({ delegation: { kind: 'calibur' }, seq: 4n }));
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    const a = parseSponsoredAnswer(qrText())!;
    expect(a.authorization).toBeUndefined();
    expect(a.nonce).toBe(4n);
  });

  it('D157: a shop address that looks like one the owner knows: the red note, and Face ID or the PIN whatever the amount', async () => {
    const mid = ME.slice(10, -8).split('').map((ch) => (ch === 'a' ? 'b' : 'a')).join('');
    const known = getAddress(`${ME.slice(0, 10)}${mid}${ME.slice(-8)}`);
    mockKnown.value = [{ address: known, kind: 'contact', name: 'いつものお店' }];
    await opening();
    expect(screen.getByTestId('lookalike-warning')).toBeTruthy();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    // The reason first (audit A4, C267).
    expect(mockAuthorize).toHaveBeenCalledWith('似たアドレスに注意。1,050JPYCの支払いを許可する署名です。');
  });

  it('C267: the red and the yellow notice stand right above the swipe, not in what scrolls', async () => {
    const mid = ME.slice(10, -8).split('').map((ch) => (ch === 'a' ? 'b' : 'a')).join('');
    mockKnown.value = [{ address: getAddress(`${ME.slice(0, 10)}${mid}${ME.slice(-8)}`), kind: 'contact', name: 'いつものお店' }];
    mockHistory.list = [
      { hash: `0x${'5'.repeat(64)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: CUSTOMER, to: ME, amount: '1', at: Date.now() - 2 * 60_000, status: 'confirmed', kind: 'signed', sponsored: { seq: '0', deadline: '1' } },
    ];
    await opening();
    const box = screen.getByTestId('pay-warnings');
    expect(within(box).getByTestId('lookalike-warning')).toBeTruthy();
    expect(within(box).getByTestId('twin-warning')).toBeTruthy();
    expect(StyleSheet.flatten(box.props.style).maxHeight).toBeCloseTo(Dimensions.get('window').height / 3, 0);
    // Said once, and beside the swipe: the same parent holds both, and no other ScrollView does.
    expect(screen.getAllByText(/お店がまだ送れます（あと 8 分）/)).toHaveLength(1);
    for (let n = box.parent; n; n = n.parent) expect(String(n.type)).not.toMatch(/ScrollView/);
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(mockAuthorize).toHaveBeenCalledWith('似たアドレスに注意。2回払いかもしれません。1,050JPYCの支払いを許可する署名です。');
  });

  it('J31, J52: with a look-alike the shop’s address stands whole once: in the notice, or in the card of a shop without a name', async () => {
    const mid = ME.slice(10, -8).split('').map((ch) => (ch === 'a' ? 'b' : 'a')).join('');
    mockKnown.value = [{ address: getAddress(`${ME.slice(0, 10)}${mid}${ME.slice(-8)}`), kind: 'contact', name: 'いつものお店' }];
    await opening();
    const own = () => within(screen.getByTestId('lookalike-warning')).queryByLabelText(`このアドレス ${ME}`);
    // Without a name the address is all the shop's card has: whole there, by fours, and only the other one in the notice.
    expect(within(screen.getByTestId('shop-clear')).getByLabelText(`${ME} Ethereum`)).toHaveTextContent(`${groupedLines(ME).join(' ')} Ethereum`);
    expect(own()).toBeNull();
    expect(within(screen.getByTestId('lookalike-warning')).getByLabelText(/^アドレス帳の「いつものお店」 0x/)).toBeTruthy();
    await screen.unmount();
    mockWho.address = CUSTOMER;
    sponsorDraft.set({ ...ORDER, name: 'ことり珈琲' });
    await renderWithTheme(<SponsoredPayScreen />);
    await settle();
    expect(own()).toBeTruthy();
    expect(screen.queryByLabelText(`${ME} Ethereum`)).toBeNull();
    expect(within(screen.getByTestId('shop-clear')).getByText('Ethereum')).toBeTruthy();
  });

  it('J30: where the notice would leave no room for the amount and the shop, it goes with the swipe to the end of the page; back when there is room', async () => {
    mockHistory.list = [
      { hash: `0x${'5'.repeat(64)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: CUSTOMER, to: ME, amount: '1', at: Date.now() - 2 * 60_000, status: 'confirmed', kind: 'signed', sponsored: { seq: '0', deadline: '1' } },
    ];
    await opening();
    const laid = (el: ReturnType<typeof screen.getByTestId>, height: number) => act(async () => void fireEvent(el, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 332, height } } }));
    /** The nearest thing that scrolls around the notice is the page, with the shop in it too. */
    const inPage = () => {
      let n = screen.getByTestId('twin-warning').parent;
      while (n && !/ScrollView/.test(String(n.type))) n = n.parent;
      return !!n && within(n).queryByTestId('shop-clear') !== null;
    };
    await laid(screen.getByTestId('amount-clear'), 99);
    await laid(screen.getByTestId('twin-warning').parent!, 218);
    await laid(screen.getByText(/作成したQRコードはお店以外に/).parent!, 135);
    await laid(screen.getByTestId('pay-screen'), 844);
    expect(inPage()).toBe(false);
    // 360 × 640 with text at 200 %.
    await laid(screen.getByTestId('pay-screen'), 480);
    expect(inPage()).toBe(true);
    expect(screen.queryByTestId('pay-warnings')).toBeNull();
    expect(screen.getAllByTestId('twin-warning')).toHaveLength(1);
    const drawn = JSON.stringify(screen.toJSON());
    const order = ['"amount-clear"', '"shop-clear"', '"twin-warning"', '作成したQRコードはお店以外に'].map((x) => drawn.indexOf(x));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(0);
    // What was measured there does not send it back: no loop.
    await laid(screen.getByTestId('twin-warning').parent!, 218);
    expect(inPage()).toBe(true);
    await laid(screen.getByTestId('pay-screen'), 844);
    expect(inPage()).toBe(false);
    // Counted down to the end of the shop's name, with what stands above it in its card (J49).
    await laid(within(screen.getByTestId('shop-clear')).getByLabelText(`${ME} Ethereum`), 260);
    expect(inPage()).toBe(true);
    await laid(within(screen.getByTestId('shop-clear')).getByLabelText(`${ME} Ethereum`), 22);
    expect(inPage()).toBe(false);
    // Higher than a third of the screen, some of it would be out of sight right above the swipe: passed in the page (J49).
    await laid(screen.getByTestId('pay-screen'), 2000);
    await laid(screen.getByTestId('twin-warning').parent!, Math.floor(Dimensions.get('window').height / 3) + 1);
    expect(inPage()).toBe(true);
    await laid(screen.getByTestId('twin-warning').parent!, 218);
    expect(inPage()).toBe(false);
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(mockAuthorize).toHaveBeenCalled();
  });

  it('C267: with nothing to warn of, nothing stands above the swipe, and the question is as it was', async () => {
    await opening();
    expect(screen.queryByTestId('pay-warnings')).toBeNull();
  });

  it('D155 1: a signature to this shop it may still send: said, with the minutes left, and Face ID or the PIN', async () => {
    mockHistory.list = [
      { hash: `0x${'5'.repeat(64)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: CUSTOMER, to: ME, amount: '1', at: Date.now() - 2 * 60_000, status: 'confirmed', kind: 'signed', sponsored: { seq: '0', deadline: '1' } },
    ];
    await opening();
    expect(screen.getByText(/さっき『手数料はお店』で署名しました。お店がまだ送れます（あと 8 分）/)).toBeTruthy();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(mockAuthorize).toHaveBeenCalled();
  });

  it('A4-L72: a signature for another shop, made from another address of the wallet: said with its amount, and Face ID or the PIN', async () => {
    mockHistory.list = [
      { hash: `0x${'5'.repeat(64)}`, network: 'ethereum', tokenId: 'gone', from: ME, to: CUSTOMER, amount: '1', at: Date.now() - 2 * 60_000, status: 'confirmed', kind: 'signed', sponsored: { seq: '0', deadline: '1' } },
    ];
    await opening();
    expect(screen.getByText(/の支払いに署名しました。お店がまだ送れます（あと 8 分）。同じ買い物なら、2回払うことになります。/)).toBeTruthy();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(mockAuthorize).toHaveBeenCalled();
  });

  it('C278, J06: a signature given to a site, and a site’s transaction that waits its turn, count here too: Face ID or the PIN', async () => {
    const row = { network: 'ethereum' as const, tokenId: 'ethereum:JPYC', from: CUSTOMER, to: ME, amount: e18(5).toString(), at: Date.now() - 2 * 60_000 };
    mockHistory.list = [{ ...row, hash: `0x${'5'.repeat(64)}`, status: 'confirmed', kind: 'signed' }];
    await opening();
    expect(screen.getByTestId('twin-warning')).toBeTruthy();
    await screen.unmount();
    mockHistory.list = [];
    reserve('site', [{ ...row, hash: '0x', status: 'pending' }]);
    await opening();
    expect(screen.getByText(/（2分前、5 JPYC）/)).toBeTruthy();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(mockAuthorize).toHaveBeenCalled();
    await act(async () => release('site'));
  });

  it('D155 2: closing the answer before its deadline says until when it can be used, first', async () => {
    await opening(plainRead({ delegation: { kind: 'calibur' } }));
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(screen.getByTestId('qr')).toBeTruthy();
    await press(screen.getByLabelText(/とじる|閉じる|close/i));
    expect(screen.getByText(/この署名は .+ まで使えます。お店が送らなかったと言っても、それまでは払い直さないでください/)).toBeTruthy();
    // In a sheet from below, over whatever part of the screen was in view (audit A4, C267).
    expect(within(screen.getByTestId('sheet-scroll')).getByText(/それまでは払い直さないでください/)).toBeTruthy();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    await press(screen.getByText('もどる'));
    await waitFor(() => expect(screen.queryByTestId('sheet-scroll')).toBeNull());
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    expect(screen.getByTestId('qr')).toBeTruthy();
    await press(screen.getByLabelText(/とじる|閉じる|close/i));
    await press(screen.getAllByText('とじる').at(-1)!);
    await waitFor(() => expect(mockRouter.dismissTo).toHaveBeenCalledWith('/'));
  });

  const H1 = keccak256(toHex('a key left by another app'));
  const SPENDER = getAddress('0x00000000e20E49e6dCeE6e8283A0C090578F0fb9');
  const left = () => plainRead({ keys: [H1], spenders: [SPENDER], entryPointChanged: true });

  it.each([
    ['keys and an allowance', () => left()],
    ['a key', () => plainRead({ keys: [H1] })],
    ['an allowance', () => plainRead({ spenders: [SPENDER] })],
    ['the entry point moved (A3B-L1, D154)', () => plainRead({ entryPointChanged: true })],
    ['left by Calibur v1.1.0, now delegated to it', () => plainRead({ delegation: { kind: 'other', delegate: getAddress('0x000000009B1D0aF20D8C6d0A44e162d11F9b8f01') }, keys: [H1] })],
  ])('D153: with %s left, nothing is signed: the ordinary QR, and 「残った鍵を消す」 is offered', async (_, read) => {
    await opening(read());
    expect(screen.getByText('このアカウントには、前にほかのアプリで足された鍵や設定が残っているため、手数料をお店が払う支払いはできません。')).toBeTruthy();
    expect(screen.getByText('お店の人に、ふつうのQRコードに切り替えてもらってください。')).toBeTruthy();
    expect(screen.getByText('残った鍵を消す')).toBeTruthy();
    expect(screen.queryByLabelText('支払いQRコードを作成')).toBeNull();
    expect(screen.queryByText('消して払う')).toBeNull();
    expect(screen.queryByText('消さずに払う')).toBeNull();
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(mockHistory.list).toEqual([]);
  });

  it.each([
    ['a key', () => plainRead({ keys: [H1], spenders: null })],
    ['the entry point moved', () => plainRead({ entryPointChanged: true, spenders: null })],
  ])('Sepolia 2026-12-16: with %s left and no endpoint searching the account’s events that far (public RPCs only), the ordinary QR alone; 「残った鍵を消す」, which could only fail, is not offered', async (_, read) => {
    await opening(read());
    expect(screen.getByText('このQRでは払えません')).toBeTruthy();
    expect(screen.getByText('このアカウントには、前にほかのアプリで足された鍵や設定が残っているため、手数料をお店が払う支払いはできません。')).toBeTruthy();
    expect(screen.getByText('お店の人に、ふつうのQRコードに切り替えてもらってください。')).toBeTruthy();
    expect(screen.queryByText('残った鍵を消す')).toBeNull();
    expect(screen.queryByText(/このアカウントから取引を送って消せます/)).toBeNull();
    expect(screen.queryByLabelText('支払いQRコードを作成')).toBeNull();
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(mockHistory.list).toEqual([]);
  });

  it('D153: on Calibur v1.0.0 already, keys are its own: paid as usual, nothing removed', async () => {
    await opening(plainRead({ delegation: { kind: 'calibur' }, keys: [H1], seq: 3n }));
    expect(screen.queryByText('残った鍵を消す')).toBeNull();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    const a = parseSponsoredAnswer(qrText())!;
    expect(a.cleanup).toEqual({ keys: [], spenders: [], resetEntryPoint: false });
    expect(a.authorization).toBeUndefined();
  });

  it('cannot be paid this way, and says to ask for the ordinary QR: a contract, another code at Calibur’s address, too much left, too little money', async () => {
    const { NotPayable } = jest.requireActual('@/core/sponsored/account');
    await opening(new NotPayable('contract'));
    expect(screen.getByText('このアカウントでは、手数料をお店が払う支払いはできません。')).toBeTruthy();
    expect(screen.getByText('お店の人に、ふつうのQRコードに切り替えてもらってください。')).toBeTruthy();
    await opening(new NotPayable('delegate-code'));
    expect(screen.getByText('いまは、手数料をお店が払う支払いができません。')).toBeTruthy();
    await opening(plainRead({ tooMany: true }));
    expect(screen.getByText(/多く残っていて/)).toBeTruthy();
    mockChain.balance = e18(10);
    await opening();
    expect(screen.getByText('残高が足りません。')).toBeTruthy();
    mockChain.balance = e18(5000);
  });

  it('reads a register’s answer only as a whole (the QR the customer shows is checked again by the register)', () => {
    const text = encodeSponsoredAnswer({ chainId: 1, from: CUSTOMER, nonce: 0n, deadline: 1n, signature: `0x${'ab'.repeat(65)}`, cleanup: { keys: [], spenders: [], resetEntryPoint: false } });
    expect(parseSponsoredAnswer(text)).not.toBeNull();
    expect(parseSponsoredAnswer(`${text}&x=1`)).toBeNull();
  });
});

describe('A3B-L2 and A3B-L3: the customer’s deadline and delegation, against the phone’s clock and other endpoints', () => {
  const OFFLINE = 'ネットワークにつながりませんでした。電波のよいところで、もう一度ためしてください。';
  const opening = async (read: AccountRead = plainRead()) => {
    mockWho.address = CUSTOMER;
    mockWho.key = CUSTOMER_KEY;
    mockRead.value = read;
    sponsorDraft.set(ORDER);
    await renderWithTheme(<SponsoredPayScreen />);
    await settle();
  };
  const nowS = () => BigInt(Math.floor(Date.now() / 1000));

  it('A3B-L2, the PoC: an endpoint that says its newest block is ten years ahead gives no ten-year signature', async () => {
    mockChain.blockTime = nowS() + 10n * 365n * 86_400n;
    await opening();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    const a = parseSponsoredAnswer(qrText())!;
    // The phone's clock + 2 minutes + 10 minutes, at most.
    expect(a.deadline).toBeLessThanOrEqual(nowS() + 3600n + 600n);
    expect(a.deadline).toBeGreaterThan(nowS() + 600n);
  });

  it('A3B-L2: an honest block (a few seconds behind the phone) gives its own time + 10 minutes, as before', async () => {
    mockChain.blockTime = nowS() - 12n;
    await opening();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(parseSponsoredAnswer(qrText())!.deadline).toBe(mockChain.blockTime + 600n);
  });

  it('A3B-L2: with the phone’s clock set since the unlock, nothing is signed (as with no connection)', async () => {
    mockChain.blockTime = nowS();
    markUnlocked(null);
    await opening();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(screen.getByText(OFFLINE)).toBeTruthy();
    expect(mockHistory.list).toEqual([]);
  });

  const lying = (over: { keyCount?: bigint; fails?: boolean }) => (chain: { id: number }) => [
    { ...mockClient, chain },
    {
      ...mockClient,
      chain,
      readContract: async (a: { functionName: string }) => {
        if (over.fails) throw new Error('offline');
        return a.functionName === 'keyCount' && over.keyCount !== undefined ? over.keyCount : mockClient.readContract(a);
      },
      getCode: async () => {
        if (over.fails) throw new Error('offline');
        return undefined;
      },
    },
  ];

  it('A3B-L3, the PoC: the usual endpoint says "no keys", another says one: no delegation is signed', async () => {
    mockChain.blockTime = nowS();
    mockOpinions.value = lying({ keyCount: 1n });
    await opening();
    // Nothing was asked of the customer: the read said nothing was left.
    expect(screen.queryByText('消して払う')).toBeNull();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(screen.getByText(OFFLINE)).toBeTruthy();
    expect(mockHistory.list).toEqual([]);
  });

  it('A3B-L3: fewer than two other endpoints answer: no delegation is signed', async () => {
    mockChain.blockTime = nowS();
    mockOpinions.value = lying({ fails: true });
    await opening();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(screen.getByText(OFFLINE)).toBeTruthy();
  });

  it('A3B-L3: an account on Calibur v1.0.0 already signs no delegation, and other endpoints are not asked', async () => {
    mockChain.blockTime = nowS();
    mockOpinions.value = lying({ fails: true });
    await opening(plainRead({ delegation: { kind: 'calibur' }, seq: 2n }));
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    expect(parseSponsoredAnswer(qrText())!.nonce).toBe(2n);
  });
});

describe('Sepolia, in a development build (the owner, 2026-12-14)', () => {
  const SEPOLIA = 11_155_111;

  it('the register’s QR names Sepolia, and the customer signs for Sepolia alone', async () => {
    mockShop.value = shop({ chainId: SEPOLIA });
    await renderWithTheme(<PayScreen />);
    const order = parseSponsorRequest(qrText())!;
    expect(order).toEqual({ ...ORDER, chainId: SEPOLIA, name: 'ことり珈琲' });

    mockWho.address = CUSTOMER;
    mockWho.key = CUSTOMER_KEY;
    mockRead.value = plainRead({ domain: { ...domain, chainId: SEPOLIA } });
    sponsorDraft.set(order);
    await renderWithTheme(<SponsoredPayScreen />);
    await settle();
    await swipeToConfirm('支払いQRコードを作成');
    await settle();
    const a = parseSponsoredAnswer(qrText())!;
    expect(a.chainId).toBe(SEPOLIA);
    const auth = { address: CALIBUR.address, chainId: SEPOLIA, nonce: a.authorization!.nonce, r: a.authorization!.r, s: a.authorization!.s, yParity: a.authorization!.yParity };
    expect(await recoverAuthorizationAddress({ authorization: auth })).toBe(CUSTOMER);
    expect(await recoverAuthorizationAddress({ authorization: { ...auth, chainId: 1 } })).not.toBe(CUSTOMER);
  });
});

describe('the shop’s settings: the fee cap', () => {
  it('a レジ on Ethereum sets its cap after Face ID or the PIN; 使わない turns it off', async () => {
    mockShop.value = shop({ feeCap: undefined });
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.getByText('手数料はお店')).toBeTruthy();
    await press(screen.getByLabelText('1回の手数料の上限 使わない を変える'));
    for (const d of ['8', '0']) await press(screen.getByLabelText(d));
    await press(screen.getByText('パスワード認証で保存'));
    expect(mockAuthorize).toHaveBeenCalledWith('お客さまの手数料を、1回 80 円 まで、確かめずにお店が払うようにします。');
    expect(mockShop.value?.feeCap).toEqual({ currency: 'jpy', value: '8000000000' });

    // Lower: nothing asked.
    mockAuthorize.mockClear();
    await press(screen.getByLabelText('1回の手数料の上限 80 円 を変える'));
    await press(screen.getByLabelText('1文字消す'));
    await press(screen.getByText('保存'));
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockShop.value?.feeCap).toEqual({ currency: 'jpy', value: '800000000' });

    await press(screen.getByLabelText('1回の手数料の上限 8 円 を変える'));
    await press(screen.getByText('使わない'));
    expect(mockShop.value?.feeCap).toBeUndefined();
  });

  it('raising it, when Face ID or the PIN is refused, changes nothing', async () => {
    mockAuthorize.mockImplementation(async () => false);
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByLabelText('1回の手数料の上限 50 円 を変える'));
    await press(screen.getByLabelText('0'));
    await press(screen.getByText('パスワード認証で保存'));
    expect(mockShop.value?.feeCap).toEqual({ currency: 'jpy', value: '5000000000' });
  });

  it('is not offered on another chain', async () => {
    mockShop.value = shop({ chainId: 31337, feeCap: undefined });
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.queryByText('手数料はお店')).toBeNull();
  });
});
