import { act, fireEvent, screen, within } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import ShopsScreen from '@/app/(tabs)/shop';
import RegisterScreen from '@/app/register/index';
import PayScreen from '@/app/register/pay';
import ShopSetupScreen from '@/app/register/setup';
import type { FeeQuote } from '@/core/chain/fees';
import type { Shop, ShopEntry } from '@/core/shop/shop';
import { ICON } from '@/test/jpeg';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import type { CouponPhase } from '@/wallet/couponSend';
import { provideRegisterIconStorage, registerIcon, setRegisterIcon } from '@/wallet/registerIconState';
import type { PaymentWatch } from '@/wallet/shopState';
import { payKey, registerOrder } from '@/wallet/registerOrder';
import { scanResult } from '@/wallet/shopChain';
import { shopSession } from '@/wallet/shopState';

/**
 * お店のレジ drawn with stand-ins for what is under it (the saved shop, the
 * chain, the router, Face ID): what the person at the register is shown,
 * and what each button does.
 */
const mockRouter = { push: jest.fn(), back: jest.fn(), dismissTo: jest.fn(), replace: jest.fn() };
/** What is done when the screen is being left (「戻る」, the edge swipe) while it is held: null when it is not. */
const mockGuard: { prevented: (() => void) | null } = { prevented: null };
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
  usePreventRemove: (on: boolean, prevented: () => void) => {
    if (on) mockGuard.prevented = prevented;
  },
}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
/** The build's switches, read when used: the last block sets them as in a release with the register (レジ on, お店 off). */
const mockFeatures = { SHOP_CONTRACT: true };
jest.mock('@/wallet/features', () => ({
  SHOP: true,
  // Also read while the modules load, before mockFeatures is set: on, as in a development build.
  get SHOP_CONTRACT() {
    return mockFeatures?.SHOP_CONTRACT ?? true;
  },
  AI_EXTENSIONS: false,
  COUPON_HANDOVER: true,
  REPORT_CONTACT: null,
}));

/** The photo the owner chooses for a レジ's icon (docs/SHOP.md): whatever a test says. */
const mockPick: { result: string | null | 'failed' } = { result: null };
jest.mock('@/wallet/pickRegisterIcon', () => ({ pickRegisterIcon: async () => mockPick.result }));

const mockToast = { show: jest.fn() };
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (text: string) => mockToast.show(text) }) }));

/** The saved list holds at most one shop here: `mockShop.value`, under the id `SHOP_ID`. */
const SHOP_ID = '1111111111111111';
const mockShop = {
  value: null as Shop | null,
  id: '1111111111111111',
  tampered: false,
  /** Which ones were held apart, when it is not simply this one (audit A4-I49). */
  heldIds: undefined as string[] | undefined,
  /** The address the register was started with (audit R2-M3). */
  payee: undefined as string | undefined,
  /** The phone has no room left. */
  full: false,
  listeners: new Set<() => void>(),
  // The list is built once per shop, so that reading it twice gives the same list (a store's snapshot).
  made: { of: null as Shop | null, id: '', payee: undefined as string | undefined, list: [] as ShopEntry[] },
  list(): ShopEntry[] {
    const m = mockShop.made;
    if (m.of !== mockShop.value || m.id !== mockShop.id || m.payee !== mockShop.payee)
      mockShop.made = {
        of: mockShop.value,
        id: mockShop.id,
        payee: mockShop.payee,
        list: mockShop.value ? [{ id: mockShop.id, shop: mockShop.value, createdAt: 0, updatedAt: 0, ...(mockShop.payee ? { payee: mockShop.payee } : null) }] : [],
      };
    return mockShop.made.list;
  },
};
jest.mock('@/wallet/protectedStores', () => ({
  movedHere: () => false,
  getShopsStore: () => ({
    get: (): ShopEntry[] => mockShop.list(),
    tampered: () => mockShop.tampered,
    // A tampered list here is this one shop held apart (audit L31): released by the owner's look.
    held: (): string[] => mockShop.heldIds ?? (mockShop.tampered ? [mockShop.id] : []),
    release() {
      mockShop.tampered = false;
      mockShop.heldIds = undefined;
      mockShop.listeners.forEach((l) => l());
    },
    update(fn: (v: ShopEntry[]) => ShopEntry[]) {
      if (mockShop.full) throw new Error('Error code 13: database or disk is full');
      const next = fn(mockShop.list());
      mockShop.value = next[0]?.shop ?? null;
      mockShop.id = next[0]?.id ?? mockShop.id;
      mockShop.payee = next[0]?.payee;
      mockShop.tampered = false;
      mockShop.listeners.forEach((l) => l());
      return next;
    },
    remove(id: string) {
      this.update((l) => l.filter((e) => e.id !== id));
      mockShop.heldIds = undefined;
    },
    subscribe(l: () => void) {
      mockShop.listeners.add(l);
      return () => mockShop.listeners.delete(l);
    },
  }),
}));
jest.mock('@/store/settings', () => ({ ...jest.requireActual('@/store/settings/drivers'), useSetting: () => [true, jest.fn()] }));

const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const STAMP = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512' as Address;

jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { accounts: [{ id: 'a1', address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', name: 'わたし' }], activeId: 'a1', wallets: [] }, activeStatus: 'ok' }),
}));
const mockAuthorize = jest.fn(async (_question: string) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => (question: string) => mockAuthorize(question) }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => 'パスワード認証' }));
jest.mock('@/wallet/tokenPicture', () => ({ useTokenPicture: () => null }));

const mockNetwork = { id: 'local', name: 'ローカル（開発用）', chain: { id: 31337 } };
const mockTokens = [
  { id: 'local:ETH', network: 'local', symbol: 'ETH', note: '', decimals: 18, address: null, mark: 'Ξ' },
  { id: 'local:JPYC', network: 'local', symbol: 'JPYC', note: '', decimals: 18, address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', mark: '¥' },
  { id: 'local:0xe7f1', network: 'local', symbol: 'STAMP', note: '', decimals: 0, address: '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512', mark: 'S' },
];
/** Tokens the owner keeps off Home, and ones taken off the wallet's list (or changed outside the app), by symbol. */
const mockHidden = new Set<string>();
const mockGone = new Set<string>();
const mockAll = () => mockTokens.filter((x) => !mockGone.has(x.symbol));
const mockShown = () => mockAll().filter((x) => !mockHidden.has(x.symbol));
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [mockNetwork, jest.fn()], useTokens: () => mockShown(), getClient: () => ({}) }));
/** A major token the owner has not added (majorList), on this chain for the tests. */
const MAJOR = '0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0' as Address;
jest.mock('@/core/tokens/majorList', () => ({ ...jest.requireActual('@/core/tokens/majorList'), majorContracts: () => new Set(['0x9fe46736679d2d9a65f0992f2272de9f3c7fa6e0']) }));
jest.mock('@/wallet/tokenState', () => ({
  allTokens: () => mockAll(),
  shownTokens: () => mockShown(),
  everyToken: () => mockTokens,
  checkSendTo: jest.requireActual('@/wallet/tokenState').checkSendTo,
}));
jest.mock('@/wallet/extensionState', () => ({ networkOfChain: (chainId: number) => (chainId === 31337 ? mockNetwork : null) }));
jest.mock('@/core/tokens/registry', () => ({ ...jest.requireActual('@/core/tokens/registry'), nativeToken: () => mockTokens[0] }));

/** The watch and the coupon send are whatever a test says they are. */
const mockWatch: { value: PaymentWatch; args: unknown[] } = { value: { phase: 'waiting', confirmations: null, gone: false, single: false, found: null, others: [], offline: false, earlier: [], again: [], coming: [] }, args: [] };
jest.mock('@/wallet/shopState', () => ({
  ...jest.requireActual('@/wallet/shopState'),
  usePaymentWatch: (...args: unknown[]) => {
    mockWatch.args = args;
    return mockWatch.value;
  },
}));
const mockCoupon: { phase: CouponPhase; send: jest.Mock; args: unknown; payer: 'checking' | 'plain' | 'code' | 'unknown'; fee: FeeQuote | null; signedTo: Address | null } = { phase: { kind: 'idle' }, send: jest.fn(), args: null, payer: 'plain', fee: null, signedTo: null };
jest.mock('@/wallet/couponSend', () => ({
  couponQuestion: jest.requireActual('@/wallet/couponSend').couponQuestion,
  usePayerKind: () => mockCoupon.payer,
  useCouponSend: (args: { to: Address | null }) => {
    mockCoupon.args = args;
    return { phase: mockCoupon.phase, to: mockCoupon.signedTo ?? args.to, signed: mockCoupon.signedTo !== null, send: mockCoupon.send, fee: mockCoupon.fee, feeError: false, estimateAgain: jest.fn(), question: 'クーポン 2 STAMP を配ります。' };
  },
}));
// The coupon's fee row: no 30 days of fees are read here, so it has no colour.
jest.mock('@/wallet/feeRatio', () => ({ useFeeLevel: () => ({ level: null }) }));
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
/** The screen kept on while a payment is waited for (D147): the limit, while the screen draws it; else null. */
const mockAwake: { until: number | null } = { until: null };
jest.mock('@/components/shop/StayAwake', () => {
  const actual = jest.requireActual('@/components/shop/StayAwake');
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    ...actual,
    StayAwake: ({ until }: { until: number }) => {
      React.useEffect(() => {
        mockAwake.until = until;
        return () => {
          mockAwake.until = null;
        };
      }, [until]);
      return null;
    },
  };
});

const e18 = (n: number) => (BigInt(n) * 10n ** 18n).toString();
const shop = (over: Partial<Shop> = {}): Shop => ({
  version: 1,
  name: 'ことり珈琲',
  chainId: 31337,
  token: JPYC,
  items: [
    { id: 'aaaaaaaa', name: 'コーヒー', price: e18(450) },
    { id: 'bbbbbbbb', name: 'ケーキ', price: e18(600) },
  ],
  locked: false,
  ...over,
});
const HASH = `0x${'ab'.repeat(32)}` as Hex;
/** A coupon handed out for payments of 1,000 JPYC or more: the owner sets the least for each token (D143). */
const COUPON = { token: STAMP, amount: '2', mins: { [JPYC.toLowerCase()]: e18(1000) } };

const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};

const type = async (el: Parameters<typeof fireEvent.changeText>[0], text: string) => {
  await act(async () => {
    fireEvent.changeText(el, text);
  });
};

beforeEach(async () => {
  jest.clearAllMocks();
  mockFeatures.SHOP_CONTRACT = true;
  mockAuthorize.mockImplementation(async () => true);
  mockShop.value = null;
  mockShop.id = SHOP_ID;
  mockShop.tampered = false;
  mockShop.heldIds = undefined;
  // Started before with the address in use: the payee sheet is not in the way (its own test below).
  mockShop.payee = ME;
  mockShop.listeners.clear();
  mockParams.value = { id: SHOP_ID };
  mockWatch.value = { phase: 'waiting', confirmations: null, gone: false, single: false, found: null, others: [], offline: false, earlier: [], again: [], coming: [] };
  mockCoupon.phase = { kind: 'idle' };
  mockCoupon.payer = 'plain';
  mockCoupon.fee = null;
  mockCoupon.signedTo = null;
  mockHidden.clear();
  mockGone.clear();
  await act(async () => shopSession.close());
});

describe('the register: where the money goes (audit R2-M3)', () => {
  it('shows the receiving address with its name before it starts, and keeps it', async () => {
    mockShop.payee = undefined;
    mockShop.value = shop();
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText('この受け取り先で始めます')).toBeTruthy();
    // Two registers at one address both take one payment (audit A4-L83).
    expect(screen.getByText('レジ1台ごとに、ちがうアドレスを使ってください。')).toBeTruthy();
    expect(screen.getByText('わたし')).toBeTruthy();
    expect(screen.getByText('0xf39F d6e5 … fFb9 2266')).toBeTruthy();
    await press(screen.getByText('この受け取り先で始める'));
    expect(mockShop.payee).toBe(ME);
    expect(screen.queryByText('この受け取り先で始めます')).toBeNull();
  });

  it('says so when the address in use is not the one it was started with', async () => {
    mockShop.payee = ALICE;
    mockShop.value = shop();
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText('受け取り先が前と違います。前は0x70997970…17dc79C8でした。')).toBeTruthy();
    await press(screen.getByText('この受け取り先で始める'));
    expect(mockShop.payee).toBe(ME);
  });

  it('on a phone with no room it does not start, and says why (audit A4-J221)', async () => {
    mockShop.payee = undefined;
    mockShop.value = shop();
    await renderWithTheme(<RegisterScreen />);
    mockShop.full = true;
    await press(screen.getByText('この受け取り先で始める'));
    mockShop.full = false;
    expect(mockToast.show).toHaveBeenLastCalledWith('空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。');
    expect(screen.getByText('この受け取り先で始めます')).toBeTruthy();
  });
});

describe('the register', () => {
  it('says so when the shop is no longer there', async () => {
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText('このお店は、もうありません。')).toBeTruthy();
  });

  it('adds up what is tapped, and shows the QR for the total', async () => {
    mockShop.value = shop();
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByLabelText('合計 0 JPYC')).toBeTruthy();

    await press(screen.getByLabelText(/^コーヒー 450 JPYC/));
    await press(screen.getByLabelText(/^コーヒー 450 JPYC/));
    await press(screen.getByLabelText(/^ケーキ 600 JPYC/));
    expect(screen.getByLabelText('合計 1,500 JPYC。会計の内容を見る')).toBeTruthy();
    expect(screen.getByText('3 点の合計 ›')).toBeTruthy();

    await press(screen.getByLabelText('コーヒーを 1 点へらす'));
    expect(screen.getByLabelText('合計 1,050 JPYC。会計の内容を見る')).toBeTruthy();

    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/register/pay', params: { id: SHOP_ID, amount: e18(1050) } });

    await press(screen.getByText('会計をやり直す'));
    expect(screen.getByLabelText('合計 0 JPYC')).toBeTruthy();
  });

  it('goes down through groups to an item, shows how many are inside each, and lists the whole order', async () => {
    mockShop.value = shop({
      items: [
        {
          id: 'd0000000',
          name: 'ドリンク',
          children: [{ id: 'd1000000', name: 'ホット', children: [{ id: 'aaaaaaaa', name: 'ほうじ茶', price: e18(300) }] }],
        },
        { id: 'bbbbbbbb', name: 'ケーキ', price: e18(600) },
      ],
    });
    await renderWithTheme(<RegisterScreen />);
    await press(screen.getByLabelText('ドリンクをひらく'));
    await press(screen.getByLabelText('ホットをひらく'));
    expect(screen.getByText('ドリンク › ホット')).toBeTruthy();
    await press(screen.getByLabelText(/^ほうじ茶 300 JPYC/));
    await press(screen.getByLabelText(/^ほうじ茶 300 JPYC/));

    await press(screen.getByLabelText('ひとつ上にもどる'));
    expect(screen.getByLabelText('ホットをひらく。この中に 2 点')).toBeTruthy();
    await press(screen.getByLabelText('ひとつ上にもどる'));
    expect(screen.getByLabelText('ドリンクをひらく。この中に 2 点')).toBeTruthy();
    await press(screen.getByLabelText(/^ケーキ 600 JPYC/));

    // The order, wherever in the menu its lines are.
    await press(screen.getByLabelText('合計 1,200 JPYC。会計の内容を見る'));
    expect(screen.getByText('会計の内容')).toBeTruthy();
    await press(screen.getByLabelText('ほうじ茶を 1 点ふやす'));
    expect(screen.getByLabelText('合計 1,500 JPYC。会計の内容を見る')).toBeTruthy();
    await press(screen.getByText('とじる'));

    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/register/pay', params: { id: SHOP_ID, amount: e18(1500) } });
  });

  it('with no menu, takes a typed amount', async () => {
    mockShop.value = shop({ items: [] });
    await renderWithTheme(<RegisterScreen />);
    for (const d of ['1', '2', '0']) await press(screen.getByLabelText(d));
    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/register/pay', params: { id: SHOP_ID, amount: e18(120) } });
  });

  it('with no menu, on a short phone: the keys give way to what stands above them (audit A4, C268)', async () => {
    mockShop.value = shop({ items: [], more: [STAMP] });
    await renderWithTheme(<RegisterScreen />);
    const key = () => ([screen.getByLabelText('5').props.style].flat(Infinity) as { height?: number }[]).reduce((h, s) => s?.height ?? h, 0);
    expect(key()).toBe(64);
    await act(async () => {
      const lay = (testID: string, height: number) => (screen.getByTestId(testID).props.onLayout as (e: unknown) => void)({ nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } });
      lay('register-amount-page', 460 + 18);
      lay('register-amount-top', 102);
      lay('register-amount-typed', 110);
    });
    expect(key()).toBeLessThan(64);
    expect(key()).toBeGreaterThanOrEqual(44);
    // All of it fits: what is above, the two gaps and the four rows of keys.
    expect(screen.getByTestId('register-amount-page').props.scrollEnabled).toBe(false);
  });

  const SETTINGS = { pathname: '/register/setup', params: { id: SHOP_ID } };

  it('an unlocked register goes back to its settings with the × or the pill, with nothing asked', async () => {
    mockShop.value = shop();
    await renderWithTheme(<RegisterScreen />);
    expect(shopSession.get().held).toBe(false);
    expect(screen.queryByText('レジを閉じる')).toBeNull();
    await press(screen.getByLabelText('閉じる'));
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockRouter.dismissTo).toHaveBeenCalledWith(SETTINGS);
  });

  it('an unlocked register names the settings it goes back to', async () => {
    mockShop.value = shop();
    await renderWithTheme(<RegisterScreen />);
    await press(screen.getByText('レジの設定'));
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockRouter.dismissTo).toHaveBeenCalledWith(SETTINGS);
  });

  it('a locked shop holds the register: it is only closed after Face ID or the PIN', async () => {
    mockShop.value = shop({ locked: true });
    await renderWithTheme(<RegisterScreen />);
    expect(shopSession.get().held).toBe(true);

    mockAuthorize.mockImplementation(async () => false);
    await press(screen.getByLabelText('認証して閉じる'));
    expect(mockAuthorize).toHaveBeenCalledWith('レジを閉じます。');
    expect(shopSession.get().held).toBe(true);
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();

    mockAuthorize.mockImplementation(async () => true);
    await press(screen.getByLabelText('認証して閉じる'));
    expect(shopSession.get().held).toBe(false);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith(SETTINGS);
  });

  it('a locked register says in words how it is left, and that way asks first', async () => {
    mockShop.value = shop({ locked: true });
    await renderWithTheme(<RegisterScreen />);
    // No way to the settings that goes around the question.
    expect(screen.queryByText('レジの設定')).toBeNull();
    mockAuthorize.mockImplementation(async () => false);
    await press(screen.getByText('レジを閉じる'));
    expect(mockAuthorize).toHaveBeenCalledWith('レジを閉じます。');
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    expect(shopSession.get().held).toBe(true);
    mockAuthorize.mockImplementation(async () => true);
    await press(screen.getByText('レジを閉じる'));
    expect(shopSession.get().held).toBe(false);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith(SETTINGS);
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('a レジ with several tokens asks which one the order is paid in, and prices the menu in it', async () => {
    // The coffee has a price in STAMP (no decimals) too; the cake has none.
    mockShop.value = shop({ more: [STAMP], items: [{ id: 'aaaaaaaa', name: 'コーヒー', price: e18(450), prices: { [STAMP.toLowerCase()]: '3' } }, { id: 'bbbbbbbb', name: 'ケーキ', price: e18(600) }] });
    await renderWithTheme(<RegisterScreen />);
    await press(screen.getByLabelText(/^コーヒー 450 JPYC/));
    await press(screen.getByLabelText(/^ケーキ 600 JPYC/));
    expect(screen.getByLabelText('合計 1,050 JPYC。会計の内容を見る')).toBeTruthy();

    // The same order in the other token: the cake is not sold in it, and the order cannot go out as it stands.
    await press(screen.getByLabelText('STAMP'));
    expect(shopSession.get().token).toBe(STAMP.toLowerCase());
    expect(screen.getByLabelText('合計 3 STAMP。会計の内容を見る')).toBeTruthy();
    expect(screen.getByText('「ケーキ」は、STAMP の値段がありません')).toBeTruthy();
    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).not.toHaveBeenCalled();

    await press(screen.getByLabelText('ケーキを 1 点へらす'));
    expect(screen.queryByText(/^「ケーキ」は/)).toBeNull();
    // The cake is still on the menu, marked as not sold in this token, and cannot be added.
    expect(screen.getByLabelText('ケーキ。STAMP の値段がありません')).toBeDisabled();
    await press(screen.getByLabelText(/^コーヒー 3 STAMP/));
    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/register/pay', params: { id: SHOP_ID, amount: '6', token: STAMP.toLowerCase() } });
  });

  it('a typed amount is in the token chosen, and starts again when another is chosen', async () => {
    mockShop.value = shop({ items: [], more: [STAMP] });
    await renderWithTheme(<RegisterScreen />);
    for (const d of ['1', '2']) await press(screen.getByLabelText(d));
    await press(screen.getByLabelText('STAMP'));
    await press(screen.getByLabelText('7'));
    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/register/pay', params: { id: SHOP_ID, amount: '7', token: STAMP.toLowerCase() } });
  });

  it('the same amount typed again while the order before is not finished: asks which it is (audit A4 C252)', async () => {
    mockShop.value = shop({ items: [], more: [STAMP] });
    mockParams.value = { id: SHOP_ID };
    await act(async () => shopSession.open(SHOP_ID, mockShop.value!));
    await act(async () => registerOrder.begin(payKey('local', ME, STAMP, 7n)));
    const before = registerOrder.get()!.id;
    await renderWithTheme(<RegisterScreen />);
    await press(screen.getByLabelText('STAMP'));
    await press(screen.getByLabelText('7'));
    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(screen.getByText('さっきと同じ金額です')).toBeTruthy();
    await press(screen.getByText('さっきの会計を続ける'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/register/pay', params: { id: SHOP_ID, amount: '7', token: STAMP.toLowerCase() } });
    expect(registerOrder.get()).toMatchObject({ id: before, ended: false });

    // The register comes up empty again.
    await screen.unmount();
    await renderWithTheme(<RegisterScreen />);
    await press(screen.getByLabelText('STAMP'));
    await press(screen.getByLabelText('7'));
    await press(screen.getByText('QRコードを出す'));
    await press(screen.getByText('新しい会計にする'));
    expect(registerOrder.get()).toMatchObject({ id: before, ended: true });
  });

  it('a レジ with one token, or a further token the wallet no longer lists, asks nothing', async () => {
    mockShop.value = shop();
    await renderWithTheme(<RegisterScreen />);
    expect(screen.queryByLabelText('受け取るトークン')).toBeNull();
    mockShop.value = shop({ more: [ALICE] });
    await renderWithTheme(<RegisterScreen />);
    expect(screen.queryByLabelText('受け取るトークン')).toBeNull();
  });

  it('says so when the shop names a token the wallet does not list, or was edited outside the app', async () => {
    mockShop.value = shop({ token: ALICE });
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText(/受け取るトークンが、ウォレットのトークンにありません/)).toBeTruthy();

    mockShop.value = shop();
    mockShop.tampered = true;
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText(/アプリの外で書き換えられたようです/)).toBeTruthy();
  });
});

describe('the payment', () => {
  const paying = async (over: Partial<Shop> = {}) => {
    mockShop.value = shop(over);
    mockParams.value = { id: SHOP_ID, amount: e18(1050) };
    return renderWithTheme(<PayScreen />);
  };

  it('waits for the token the register chose, and refuses one the shop does not take', async () => {
    mockShop.value = shop({ more: [STAMP] });
    mockParams.value = { id: SHOP_ID, amount: '6', token: STAMP.toLowerCase() };
    await renderWithTheme(<PayScreen />);
    expect(screen.getByLabelText('6 STAMP')).toBeTruthy();
    expect(mockWatch.args.slice(1)).toEqual([expect.any(String), STAMP, 6n]);

    // The amount is a number of that token's units: it is never read as the main token's instead.
    mockShop.value = shop();
    await renderWithTheme(<PayScreen />);
    expect(screen.getByText('お支払いの内容がありません。')).toBeTruthy();
    expect(screen.queryByText('お客さまの支払いを待っています')).toBeNull();
    expect(mockWatch.args[0]).toBeNull();
  });

  it('watches for exactly the total, to the wallet itself, in the shop token', async () => {
    await paying();
    expect(screen.getByLabelText('1,050 JPYC')).toBeTruthy();
    expect(screen.getByText('お客さまの支払いを待っています')).toBeTruthy();
    expect(mockWatch.args).toEqual([mockNetwork, ME, JPYC, BigInt(e18(1050))]);
  });

  it('shows the ordinary QR only once the watch has begun (audit A4-L82): what is paid before that is never found', async () => {
    mockWatch.value = { ...mockWatch.value, phase: 'starting', offline: true };
    await paying();
    expect(screen.queryByTestId('pay-qr')).toBeNull();
    // Said once, in the QR's place: no 「つながるまで待ちます」 and no 「お客さまの支払いを待っています」 beside it.
    expect(screen.getByText('つながったら QR を出します')).toBeTruthy();
    expect(screen.queryByText(/ネットワークにつながりません/)).toBeNull();
    expect(screen.queryByText('お客さまの支払いを待っています')).toBeNull();
    // Connected, and cut off again later: the QR stays, and what is paid meanwhile is found.
    mockWatch.value = { ...mockWatch.value, phase: 'waiting', offline: false };
    await paying();
    expect(screen.getByTestId('pay-qr')).toBeTruthy();
    expect(screen.queryByText('つながったら QR を出します')).toBeNull();
    mockWatch.value = { ...mockWatch.value, offline: true };
    await paying();
    expect(screen.getByTestId('pay-qr')).toBeTruthy();
    expect(screen.getByText(/ネットワークにつながりません/)).toBeTruthy();
  });

  it('says when another amount came in, and when the chain does not answer', async () => {
    mockWatch.value = { phase: 'waiting', confirmations: null, gone: false, single: false, found: null, others: [{ hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1000)) }], offline: true, earlier: [], again: [], coming: [] };
    await paying();
    expect(screen.getByText(/ちがう金額の入金がありました：1,000 JPYC/)).toBeTruthy();
    expect(screen.getByText(/ネットワークにつながりません/)).toBeTruthy();
  });

  it('says apart what came for the order before (audit A4 C276)', async () => {
    mockWatch.value = { ...mockWatch.value, earlier: [{ hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }] };
    await paying();
    expect(screen.getByText('前の会計の支払いが、いま届きました：1,050 JPYC')).toBeTruthy();
    expect(screen.getByText('お客さまの支払いを待っています')).toBeTruthy();
    expect(screen.queryByText('受け取りました')).toBeNull();
  });

  it('left while a payment is being confirmed, it asks once, and goes back only when told to (audit A4 C252)', async () => {
    mockWatch.value = { ...mockWatch.value, phase: 'confirming', confirmations: { have: 1, need: 2 } };
    mockGuard.prevented = null;
    const view = await paying();
    await act(async () => mockGuard.prevented!());
    expect(screen.getByText('支払いを確かめているところです')).toBeTruthy();
    await press(screen.getByText('この画面で待つ'));
    expect(mockRouter.back).not.toHaveBeenCalled();
    await act(async () => mockGuard.prevented!());
    mockGuard.prevented = null;
    await press(screen.getByText('レジにもどる'));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    // Nothing holds it any more.
    expect(mockGuard.prevented).toBeNull();
    await view.unmount();
  });

  it('left while nothing has come, it just goes (audit A4 C252)', async () => {
    mockGuard.prevented = null;
    await paying();
    expect(mockGuard.prevented).toBeNull();
  });

  it('found while the question is up: 「つぎの会計へ」 works (audit A4 C252)', async () => {
    mockWatch.value = { ...mockWatch.value, phase: 'confirming', confirmations: { have: 1, need: 2 } };
    await paying();
    await act(async () => mockGuard.prevented!());
    mockWatch.value = { ...mockWatch.value, phase: 'found', confirmations: null, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) } };
    // The register's session changes: the same screen is drawn again.
    await act(async () => shopSession.setCart({ bbbbbbbb: 1 }));
    await press(screen.getByText('つぎの会計へ'));
    expect(mockRouter.dismissTo).toHaveBeenCalledTimes(1);
  });

  it('「戻る」 from 受け取りました is 「つぎの会計へ」, and waits while a coupon goes out (audit A4 C252)', async () => {
    mockWatch.value = { ...mockWatch.value, phase: 'found', found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) } };
    await act(async () => shopSession.setCart({ aaaaaaaa: 1 }));
    mockCoupon.phase = { kind: 'waiting', hash: HASH };
    const view = await paying({ coupon: COUPON });
    await act(async () => mockGuard.prevented!());
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    expect(shopSession.get().cart).toEqual({ aaaaaaaa: 1 });
    mockCoupon.phase = { kind: 'done', hash: HASH };
    await view.unmount();
    await renderWithTheme(<PayScreen />);
    await act(async () => mockGuard.prevented!());
    expect(mockRouter.dismissTo).toHaveBeenCalledWith({ pathname: '/register', params: { id: SHOP_ID } });
    expect(shopSession.get().cart).toEqual({});
  });

  it('says when the same amount came more than once, and from whom (audit A4 C277)', async () => {
    mockWatch.value = { ...mockWatch.value, phase: 'found', found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, again: [{ hash: HASH, payer: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC', block: 6n, amount: BigInt(e18(1050)) }] };
    await paying();
    expect(screen.getByText('同じ額の入金が、ほかに 1 件ありました（0x3C44・・・93BC から）。お客さまに確かめてください。')).toBeTruthy();
  });

  it('refuses an amount that is not a positive whole number', async () => {
    mockShop.value = shop();
    mockParams.value = { id: SHOP_ID, amount: '-5' };
    await renderWithTheme(<PayScreen />);
    expect(screen.getByText('お支払いの内容がありません。')).toBeTruthy();
    expect(mockWatch.args[3]).toBeNull();
  });

  it('turns to 受け取りました, and goes on to the next order with an empty register', async () => {
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    await act(async () => shopSession.setCart({ aaaaaaaa: 1 }));
    await paying();
    expect(screen.getByText('受け取りました')).toBeTruthy();
    expect(screen.getByText('0x7099・・・79C8 から')).toBeTruthy();
    expect(screen.queryByText('クーポン')).toBeNull();
    await press(screen.getByText('つぎの会計へ'));
    expect(shopSession.get().cart).toEqual({});
    expect(mockRouter.dismissTo).toHaveBeenCalledWith({ pathname: '/register', params: { id: SHOP_ID } });
  });

  it('hands the coupon to whoever paid, on the swipe', async () => {
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    await paying({ coupon: COUPON });
    expect(screen.getByText('2 STAMP')).toBeTruthy();
    expect(mockCoupon.args).toMatchObject({ to: ALICE, amount: 2n, token: { symbol: 'STAMP' } });
    await swipeToConfirm('スワイプで配る');
    expect(mockCoupon.send).toHaveBeenCalledTimes(1);
    expect(mockCoupon.send).toHaveBeenCalledWith({ via: 'swipe' });
  });

  it('keeps other apps’ windows off while a coupon can be handed out, and not on the QR (audit A4-L76)', async () => {
    const qr = await paying({ coupon: COUPON });
    expect(mockSurfaces).toEqual([]);
    await qr.unmount();
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    const card = await paying({ coupon: COUPON });
    expect(mockSurfaces).toEqual(['confirm']);
    await card.unmount();
    expect(mockSurfaces).toEqual([]);
  });

  it('shows what handing it out costs before the swipe, and has it worked out only for a coupon that can go (audit A4-L75)', async () => {
    mockShop.value = shop({ coupon: { ...COUPON, perDay: 5 }, feeCap: undefined });
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    mockParams.value = { id: SHOP_ID, amount: e18(1050) };
    mockCoupon.fee = { gas: 60_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 2n * 10n ** 16n, likelyFee: 18_800_000_000_000_000n };
    await renderWithTheme(<PayScreen />);
    expect(mockCoupon.args).toMatchObject({ estimate: true, perDay: 5 });
    expect(screen.getByText('約 0.0188 ETH')).toBeTruthy();
    // Under the least payment: nothing goes, and no fee is worked out or shown.
    mockShop.value = shop({ coupon: { ...COUPON, mins: { [JPYC.toLowerCase()]: e18(100_000) } } });
    await renderWithTheme(<PayScreen />);
    expect(mockCoupon.args).toMatchObject({ estimate: false });
    expect(screen.queryByText('約 0.0188 ETH')).toBeNull();
  });

  it('shows how the coupon went, and does not go on while it is being sent', async () => {
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    mockCoupon.phase = { kind: 'sending' };
    await paying({ coupon: COUPON });
    expect(screen.getByText('配っています')).toBeTruthy();
    await press(screen.getByText('つぎの会計へ'));
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();

    mockCoupon.phase = { kind: 'done', hash: HASH };
    await paying({ coupon: COUPON });
    expect(screen.getByText('配りました')).toBeTruthy();

    mockCoupon.phase = { kind: 'failed', reason: 'send' };
    await paying({ coupon: COUPON });
    expect(screen.getByText(/二重には配られません/)).toBeTruthy();
    expect(screen.getByLabelText('スワイプで配る')).toBeTruthy();

    mockCoupon.phase = { kind: 'failed', reason: 'fee' };
    await paying({ coupon: COUPON });
    expect(screen.getByText(/手数料のための残高が足りないようです/)).toBeTruthy();

    // Not in a block yet: no check mark, and a way to look again (audit R2-L19).
    mockCoupon.phase = { kind: 'slow', hash: HASH };
    await paying({ coupon: COUPON });
    expect(screen.getByText('送りました。まだ確定していません')).toBeTruthy();
    await press(screen.getByText('もう一度確かめる'));
    expect(mockCoupon.send).toHaveBeenCalled();
  });

  it('says a payment that went through is being checked until it is in enough blocks, with no QR change and no coupon (audit H4)', async () => {
    mockWatch.value = { phase: 'confirming', confirmations: { have: 1, need: 2 }, gone: false, single: false, found: null, others: [], offline: false, earlier: [], again: [], coming: [] };
    await paying({ coupon: COUPON });
    expect(screen.getByText('支払いが届きました。確かめています（1 / 2）')).toBeTruthy();
    expect(screen.queryByText('受け取りました')).toBeNull();
    expect(screen.queryByLabelText('スワイプで配る')).toBeNull();
  });

  it('says in red when a payment it said was received went away, and hands out no coupon for it (audit L20)', async () => {
    mockWatch.value = { phase: 'found', confirmations: null, gone: true, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    await paying({ coupon: COUPON });
    expect(screen.getByText(/さっきの支払いが取り消されました/)).toBeTruthy();
    expect(screen.getByText('支払いが取り消されたので、クーポンは配れません。')).toBeTruthy();
    expect(screen.queryByLabelText('スワイプで配る')).toBeNull();
  });

  it('that red card comes first, on a screen that scrolls: a coupon below never lies over it (audit A4 C321)', async () => {
    mockWatch.value = { ...mockWatch.value, phase: 'found', gone: true, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) } };
    await paying({ coupon: COUPON });
    const drawn = JSON.stringify(screen.toJSON());
    expect(drawn).toContain('RCTScrollView');
    const at = (text: string) => drawn.indexOf(`"children":["${text}`);
    expect(at('さっきの支払いが取り消されました')).toBeGreaterThan(-1);
    expect(at('さっきの支払いが取り消されました')).toBeLessThan(at('受け取りました'));
    expect(at('受け取りました')).toBeLessThan(at('クーポン'));
  });

  it('keeps the screen on only while the QR is up, for five minutes that the button lengthens by five (audit A2-L71, D147)', async () => {
    const start = Date.now();
    const first = await paying();
    expect(screen.getByText('お客さまの支払いを待っています')).toBeTruthy();
    expect(mockAwake.until).toBeGreaterThanOrEqual(start + 5 * 60_000);
    expect(mockAwake.until).toBeLessThan(start + 6 * 60_000);
    expect(screen.getByText('あと 5 分で、画面がふつうどおり暗くなります')).toBeTruthy();
    const until = mockAwake.until!;
    await press(screen.getByText('画面を点けたままにする'));
    expect(mockAwake.until).toBe(until + 5 * 60_000);
    expect(screen.getByText('あと 10 分で、画面がふつうどおり暗くなります')).toBeTruthy();
    await first.unmount();
    expect(mockAwake.until).toBeNull();

    // 受け取りました, and a screen that shows no QR: not kept on.
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    const paid = await paying({ coupon: COUPON });
    expect(screen.getByText('受け取りました')).toBeTruthy();
    expect(mockAwake.until).toBeNull();
    await paid.unmount();
    mockWatch.value = { phase: 'no-coin', confirmations: null, gone: false, single: false, found: null, others: [], offline: false, earlier: [], again: [], coming: [] };
    await paying();
    expect(mockAwake.until).toBeNull();
    // Several renders: slow when the machine is busy.
  }, 15_000);

  it('past the limit, says the screen goes dark as usual, and the button keeps it on five minutes from then (D147)', async () => {
    jest.useFakeTimers({ now: 2_000_000_000_000, doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      await paying();
      await act(async () => {
        jest.advanceTimersByTime(5 * 60_000 + 5_000);
      });
      expect(screen.getByText('画面は、ふつうどおり暗くなります')).toBeTruthy();
      await press(screen.getByText('画面を点けたままにする'));
      expect(mockAwake.until).toBe(Date.now() + 5 * 60_000);
      await act(async () => {
        jest.advanceTimersByTime(0);
      });
      expect(screen.getByText('あと 5 分で、画面がふつうどおり暗くなります')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
    // Several renders: slow when the machine is busy.
  }, 15_000);

  it('shows no QR for the coin at an address with code (audit H4)', async () => {
    mockWatch.value = { phase: 'no-coin', confirmations: null, gone: false, single: false, found: null, others: [], offline: false, earlier: [], again: [], coming: [] };
    await paying();
    expect(screen.getByText(/の支払いを確かめられません。トークンで受け取ってください。/)).toBeTruthy();
    expect(screen.queryByText('お客さまの支払いを待っています')).toBeNull();
  });

  it('says when only one RPC was asked', async () => {
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: true, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    await paying();
    expect(screen.getByText('（1 つの接続先だけで確かめました）')).toBeTruthy();
  });

  it('hands out no coupon for a payment under the least the shop set, or with no least at all (audit R2-L16, A2-L61)', async () => {
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    await paying({ coupon: { ...COUPON, mins: { [JPYC.toLowerCase()]: e18(2000) } } });
    expect(screen.getByText('クーポンは、2,000 JPYC 以上の支払いに配ります。')).toBeTruthy();
    expect(screen.queryByLabelText('スワイプで配る')).toBeNull();

    await paying({ items: [], coupon: { token: STAMP, amount: '2' } });
    expect(screen.getByText(/いちばん少ない支払いが決まっていないので/)).toBeTruthy();
    expect(screen.queryByLabelText('スワイプで配る')).toBeNull();

    // A menu does not stand in for the least (D143): with none set, 1,050 JPYC gets no coupon, though items cost 450.
    await paying({ coupon: { token: STAMP, amount: '2' } });
    expect(screen.getByText(/いちばん少ない支払いが決まっていないので/)).toBeTruthy();
    expect(screen.queryByLabelText('スワイプで配る')).toBeNull();

    await paying({ coupon: COUPON });
    expect(screen.getByLabelText('スワイプで配る')).toBeTruthy();
    expect(mockCoupon.args).toMatchObject({ perDay: 0, held: false });
  });

  it('a payment in a further token gets no coupon until the owner sets that token\'s least (audit A2-L61, D143)', async () => {
    mockShop.value = shop({ more: [null], coupon: COUPON });
    mockParams.value = { id: SHOP_ID, amount: '7', token: 'native' };
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: 7n }, others: [], offline: false, earlier: [], again: [], coming: [] };
    await renderWithTheme(<PayScreen />);
    expect(screen.getByText(/いちばん少ない支払いが決まっていないので/)).toBeTruthy();
    expect(screen.queryByLabelText('スワイプで配る')).toBeNull();

    mockShop.value = shop({ more: [null], coupon: { ...COUPON, mins: { ...COUPON.mins, native: '5' } } });
    await renderWithTheme(<PayScreen />);
    expect(screen.getByLabelText('スワイプで配る')).toBeTruthy();
  });

  it('does not send the coupon to a payer with code; asks for the customer’s own address (audit R2-L18)', async () => {
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    mockCoupon.payer = 'code';
    await paying({ coupon: COUPON });
    expect(screen.getByText(/^クーポンの送り先を確かめてください。払ったアドレスはコントラクト/)).toBeTruthy();
    expect(screen.queryByLabelText('スワイプで配る')).toBeNull();
    expect(mockCoupon.args).toMatchObject({ to: null });
    await press(screen.getByText('お客さまのQRを読み取る'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/scan', params: { want: 'address' } });

    const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
    await act(async () => scanResult.set({ kind: 'address', address: BOB }));
    expect(screen.getByText('送り先：0x3C44・・・93BC（読み取ったアドレス）')).toBeTruthy();
    expect(screen.getByLabelText('スワイプで配る')).toBeTruthy();
    expect(mockCoupon.args).toMatchObject({ to: BOB });
  });

  describe('the recipient that was read (audit A4 C364, C365)', () => {
    const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
    const TO_BOB = '送り先：0x3C44・・・93BC（読み取ったアドレス）';
    const paidByContract = async () => {
      mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
      mockCoupon.payer = 'code';
      await paying({ coupon: COUPON });
    };

    it.each<CouponPhase>([{ kind: 'idle' }, { kind: 'failed', reason: 'send' }])('can be read again while nothing is signed (%j); one refused then leaves none', async (phase) => {
      mockCoupon.phase = phase;
      await paidByContract();
      expect(screen.queryByText('読み直す')).toBeNull();
      await act(async () => scanResult.set({ kind: 'address', address: BOB }));
      mockRouter.push.mockClear();
      await press(screen.getByText('読み直す'));
      expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/scan', params: { want: 'address' } });
      await act(async () => scanResult.set({ kind: 'address', address: ME }));
      expect(screen.getByText('自分のアドレスです')).toBeTruthy();
      expect(screen.getByText('お客さまのQRを読み取る')).toBeTruthy();
      expect(screen.queryByText(TO_BOB)).toBeNull();
      expect(screen.queryByLabelText('スワイプで配る')).toBeNull();
      expect(mockCoupon.args).toMatchObject({ to: null });
    });

    it('is not asked for again once the coupon is signed, also after the lock: it stands there once, with how it went', async () => {
      mockCoupon.signedTo = BOB;
      for (const [phase, said] of [
        [{ kind: 'sending' }, '配っています'],
        [{ kind: 'slow', hash: HASH }, 'もう一度確かめる'],
        [{ kind: 'done', hash: HASH }, '配りました'],
      ] as [CouponPhase, string][]) {
        mockCoupon.phase = phase;
        await paidByContract();
        expect(screen.getAllByText(TO_BOB)).toHaveLength(1);
        expect(screen.getByText(said)).toBeTruthy();
        expect(screen.queryByText('お客さまのQRを読み取る')).toBeNull();
        expect(screen.queryByText('読み直す')).toBeNull();
      }
      expect(mockCoupon.send).not.toHaveBeenCalled();
    });

    it('is not said, nor to be read again, when an ordinary address paid', async () => {
      await paidByContract();
      mockCoupon.payer = 'plain';
      await paying({ coupon: COUPON });
      expect(screen.getByLabelText('スワイプで配る')).toBeTruthy();
      expect(screen.queryByText(/^送り先：/)).toBeNull();
      expect(screen.queryByText('読み直す')).toBeNull();
    });
  });

  it('takes no address a send would refuse: a token’s own contract, this register’s own, zero (audit A4-I83)', async () => {
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    mockCoupon.payer = 'code';
    await paying({ coupon: COUPON });
    for (const [address, said] of [
      [STAMP, '通貨そのもののアドレスです。送り先ではありません'],
      [JPYC, '通貨そのもののアドレスです。送り先ではありません'],
      // On no list of this wallet's, but one the app knows (audit A4 J13).
      [MAJOR, '通貨そのもののアドレスです。送り先ではありません'],
      [ME, '自分のアドレスです'],
      ['0x0000000000000000000000000000000000000000', 'このアドレスには送れません'],
    ] as [Address, string][]) {
      await act(async () => scanResult.set({ kind: 'address', address }));
      expect(screen.getByText(said)).toBeTruthy();
      expect(screen.queryByLabelText('スワイプで配る')).toBeNull();
      expect(mockCoupon.args).toMatchObject({ to: null });
    }
    // Another can be read, and is taken; who paid goes along for the hour between two coupons.
    expect(screen.getByText('お客さまのQRを読み取る')).toBeTruthy();
    const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
    await act(async () => scanResult.set({ kind: 'address', address: BOB }));
    expect(screen.queryByText('このアドレスには送れません')).toBeNull();
    expect(screen.getByLabelText('スワイプで配る')).toBeTruthy();
    expect(mockCoupon.args).toMatchObject({ to: BOB, payer: ALICE });
  });

  it('asks for the customer’s address when the payer could not be looked at, and waits while it is', async () => {
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    mockCoupon.payer = 'checking';
    await paying({ coupon: COUPON });
    expect(screen.getByText('送り先を確かめています')).toBeTruthy();
    mockCoupon.payer = 'unknown';
    await paying({ coupon: COUPON });
    expect(screen.getByText(/払ったアドレスを確かめられませんでした/)).toBeTruthy();
    expect(screen.queryByLabelText('スワイプで配る')).toBeNull();
  });

  it('hands out nothing when nobody can be named as the payer', async () => {
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: null, payer: null, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    await paying({ coupon: COUPON });
    expect(screen.getByText(/送り主がわからないので/)).toBeTruthy();
    expect(screen.queryByLabelText('スワイプで配る')).toBeNull();
  });
});

describe('the shop settings', () => {
  it('makes a レジ from a name and a token, locked to begin with, and opens its settings', async () => {
    mockParams.value = { kind: 'till' };
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.getByText('レジをつくる')).toBeTruthy();
    await type(screen.getByLabelText('レジの名前'), ' ことり珈琲 ');
    await press(screen.getByLabelText('JPYC'));
    await press(screen.getByText('つくる'));
    expect(mockShop.value).toEqual({ version: 1, name: 'ことり珈琲', chainId: 31337, token: JPYC, items: [], locked: true });
    expect(mockShop.id).toMatch(/^[0-9a-f]{16}$/);
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/register/setup', params: { id: mockShop.id } });
  });

  it('makes a レジ that takes several tokens: the first one chosen is the main one', async () => {
    mockParams.value = { kind: 'till' };
    await renderWithTheme(<ShopSetupScreen />);
    await type(screen.getByLabelText('レジの名前'), 'ことり珈琲');
    await press(screen.getByLabelText('JPYC'));
    await press(screen.getByLabelText('STAMP'));
    await press(screen.getByLabelText('ETH'));
    // Chosen and taken back: it is not kept.
    await press(screen.getByLabelText('STAMP'));
    await press(screen.getByText('つくる'));
    expect(mockShop.value).toEqual({ version: 1, name: 'ことり珈琲', chainId: 31337, token: JPYC, more: [null], items: [], locked: true });
  });

  it('adds and takes away a further token in the settings; the menu stays, a price in a token taken away goes', async () => {
    mockShop.value = shop();
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByLabelText('ほかにも受け取るトークン なし を変える'));
    expect(screen.getByText(/自動では換算しません/)).toBeTruthy();
    await press(screen.getByLabelText('STAMP'));
    expect(mockShop.value?.more).toEqual([STAMP]);
    expect(mockShop.value?.items).toHaveLength(2);
    await press(screen.getByText('とじる'));
    expect(screen.getByLabelText('ほかにも受け取るトークン STAMP を変える')).toBeTruthy();
    // The menu says what each item costs in the further token, or that it has no price there.
    expect(screen.getAllByText('STAMP 値段なし')).toHaveLength(2);

    mockShop.value = shop({ more: [STAMP], items: [{ id: 'aaaaaaaa', name: 'コーヒー', price: e18(450), prices: { [STAMP.toLowerCase()]: '3' } }] });
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.getByText('STAMP 3')).toBeTruthy();
    await press(screen.getByLabelText('ほかにも受け取るトークン STAMP を変える'));
    // (Its sheet waits for the first screen's to be gone: one at a time on an iPhone.)
    await press(await screen.findByLabelText('STAMP'));
    expect(mockShop.value).toEqual(shop({ items: [{ id: 'aaaaaaaa', name: 'コーヒー', price: e18(450) }] }));
  });

  it('asks an item\'s price in each token the レジ takes; a further token may be left unsold', async () => {
    mockShop.value = shop({ items: [], more: [STAMP, null] });
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByText('品物を足す'));
    await type(screen.getByLabelText('品物の名前'), '紅茶');
    await press(screen.getByText('つぎへ'));
    expect(screen.getByText('「紅茶」は JPYC でいくらですか？')).toBeTruthy();
    // The main token's price is needed.
    expect(screen.queryByText('JPYC では売らない')).toBeNull();
    for (const d of ['4', '0', '0']) await press(screen.getByLabelText(d));
    await press(screen.getByText('つぎへ'));
    expect(screen.getByText('「紅茶」は STAMP でいくらですか？')).toBeTruthy();
    await press(screen.getByLabelText('2'));
    await press(screen.getByText('つぎへ'));
    expect(screen.getByText('「紅茶」は ETH でいくらですか？')).toBeTruthy();
    await press(screen.getByText('ETH では売らない'));
    expect(mockShop.value?.items).toMatchObject([{ name: '紅茶', price: e18(400), prices: { [STAMP.toLowerCase()]: '2' } }]);

    // Changing it: the prices typed before are there, and one can be taken away.
    await press(screen.getByLabelText(/^紅茶 400 JPYC を変える/));
    await press(screen.getByText('つぎへ'));
    await press(screen.getByText('つぎへ'));
    await press(screen.getByText('STAMP では売らない'));
    await press(screen.getByText('ETH では売らない'));
    expect(mockShop.value?.items).toEqual([{ id: expect.any(String), name: '紅茶', price: e18(400) }]);
  });

  describe('a token kept off Home is still in the wallet (audit A4-L141)', () => {
    const PRICED = [{ id: 'aaaaaaaa', name: 'コーヒー', price: e18(450), prices: { [STAMP.toLowerCase()]: '3' } }];
    /** The name alone is changed: 「つぎへ」 through every price. */
    const rename = async (steps: number) => {
      await press(screen.getByLabelText(/^コーヒー 450 JPYC を変える/));
      await type(screen.getByLabelText('品物の名前'), 'ラテ');
      for (let i = 0; i < steps; i++) await press(screen.getByText('つぎへ'));
      await press(screen.getByText('保存する'));
    };

    it('the settings show it as the register uses it: the token it is paid in, the menu, the coupon and its rules', async () => {
      mockHidden.add('JPYC').add('STAMP');
      mockShop.value = shop({ more: [STAMP], items: PRICED, coupon: { ...COUPON, perDay: 5 } });
      await renderWithTheme(<ShopSetupScreen />);
      expect(screen.queryByText(/ウォレットに(ありません|ない)/)).toBeNull();
      expect(screen.getByLabelText('受け取るトークン JPYC・ローカル（開発用） を変える')).toBeTruthy();
      expect(screen.getByLabelText('ほかにも受け取るトークン STAMP を変える')).toBeTruthy();
      expect(screen.getByText('STAMP 3')).toBeTruthy();
      expect(screen.getByLabelText('クーポン 1回の支払いに 2 STAMP を変える')).toBeTruthy();
      expect(screen.getByText('1,000 JPYC 以上')).toBeTruthy();
      expect(screen.getByText('5 回まで')).toBeTruthy();
    });

    it('an item renamed keeps its price in it', async () => {
      mockHidden.add('STAMP');
      mockShop.value = shop({ more: [STAMP], items: PRICED });
      await renderWithTheme(<ShopSetupScreen />);
      await rename(2);
      expect(mockShop.value?.items).toEqual([{ ...PRICED[0], name: 'ラテ' }]);
    });

    it('it is offered only where this register uses it already, and can be taken off there', async () => {
      mockHidden.add('STAMP');
      mockShop.value = shop();
      await renderWithTheme(<ShopSetupScreen />);
      await press(screen.getByLabelText('ほかにも受け取るトークン なし を変える'));
      expect(screen.getByLabelText('ETH')).toBeTruthy();
      expect(screen.queryByLabelText('STAMP')).toBeNull();
      await press(screen.getByText('とじる'));
      await press(screen.getByLabelText('クーポン 配らない を変える'));
      expect(await screen.findByLabelText('JPYC')).toBeTruthy();
      expect(screen.queryByLabelText('STAMP')).toBeNull();
      await press(screen.getByText('キャンセル'));

      await act(async () => {
        mockShop.value = shop({ more: [STAMP], items: PRICED });
        mockShop.listeners.forEach((l) => l());
      });
      await press(screen.getByLabelText('ほかにも受け取るトークン STAMP を変える'));
      await press(await screen.findByLabelText('STAMP'));
      expect(mockShop.value).toEqual(shop({ items: [{ id: 'aaaaaaaa', name: 'コーヒー', price: e18(450) }] }));
    });

    it('one the wallet no longer has is still said to be missing, and an item renamed keeps its price in it', async () => {
      mockGone.add('STAMP');
      mockShop.value = shop({ more: [null, STAMP], items: [{ ...PRICED[0], prices: { native: '7', [STAMP.toLowerCase()]: '3' } }] });
      await renderWithTheme(<ShopSetupScreen />);
      expect(screen.getByLabelText('ほかにも受け取るトークン ETH、ウォレットにないもの を変える')).toBeTruthy();
      // The one that is asked can still be left unsold.
      await press(screen.getByLabelText(/^コーヒー 450 JPYC を変える/));
      await type(screen.getByLabelText('品物の名前'), 'ラテ');
      await press(screen.getByText('つぎへ'));
      await press(screen.getByText('つぎへ'));
      await press(screen.getByText('ETH では売らない'));
      expect(mockShop.value?.items).toEqual([{ ...PRICED[0], name: 'ラテ' }]);
    });
  });

  it('starts the screen shown to customers from the settings, and says what the lock will do', async () => {
    mockShop.value = shop({ locked: true });
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.getByText('レジの設定')).toBeTruthy();
    expect(screen.getByText(/お客さんに見せる画面です。ひらくと、.+をするまで出られません。/)).toBeTruthy();
    await press(screen.getByText('レジをひらく'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/register', params: { id: SHOP_ID } });
  });

  it('adds a line to the menu: its name, then its price', async () => {
    mockShop.value = shop({ items: [] });
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByText('品物を足す'));
    await type(screen.getByLabelText('品物の名前'), '紅茶');
    await press(screen.getByText('つぎへ'));
    for (const d of ['4', '0', '0']) await press(screen.getByLabelText(d));
    await press(screen.getByText('保存する'));
    expect(mockShop.value?.items).toMatchObject([{ name: '紅茶', price: e18(400) }]);
    expect(mockShop.value?.items[0].id).toMatch(/^[0-9a-f]{16}$/);
  });

  it("the buttons under a price or a coupon's amount are in that currency's colour with its sign, not the app's gem (the owner's request of 2026-12-11)", async () => {
    const inCurrency = (name: string) => {
      const button = screen.getByRole('button', { name });
      expect(within(button).getByTestId('button-coin', { includeHiddenElements: true })).toBeTruthy();
      expect(within(button).queryByTestId('button-gem', { includeHiddenElements: true })).toBeNull();
    };
    mockShop.value = shop({ items: [], more: [STAMP] });
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByText('品物を足す'));
    await type(screen.getByLabelText('品物の名前'), '紅茶');
    await press(screen.getByText('つぎへ'));
    await press(screen.getByLabelText('4'));
    inCurrency('つぎへ');
    await press(screen.getByText('つぎへ'));
    await press(screen.getByLabelText('2'));
    inCurrency('保存する');
    await press(screen.getByText('保存する'));

    await press(screen.getByLabelText(/^クーポン 配らない/));
    await press(screen.getByLabelText('STAMP'));
    await press(screen.getByLabelText('3'));
    inCurrency('パスワード認証で保存');
    await press(screen.getByText('パスワード認証で保存'));
    await press(screen.getByLabelText(/クーポンを配る、いちばん少ない支払い（JPYC）/));
    await press(screen.getByLabelText('5'));
    inCurrency('パスワード認証で保存');
  });

  it('makes a group, goes into it and adds an item there; a group is removed with what is in it', async () => {
    mockShop.value = shop({ items: [] });
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByText('分類を足す'));
    await type(screen.getByLabelText('分類の名前'), 'ドリンク');
    await press(screen.getByText('保存する'));
    expect(mockShop.value?.items).toMatchObject([{ name: 'ドリンク', children: [] }]);

    await press(screen.getByLabelText('分類「ドリンク」をひらく'));
    await press(screen.getByText('品物を足す'));
    await type(screen.getByLabelText('品物の名前'), 'ほうじ茶');
    await press(screen.getByText('つぎへ'));
    for (const d of ['3', '0', '0']) await press(screen.getByLabelText(d));
    await press(screen.getByText('保存する'));
    expect(mockShop.value?.items).toMatchObject([{ name: 'ドリンク', children: [{ name: 'ほうじ茶', price: e18(300) }] }]);

    await press(screen.getByLabelText('分類「ドリンク」の名前を変える・消す'));
    await press(screen.getByText('この分類を消す'));
    expect(screen.getByText('中の 1 品も、いっしょに消えます。')).toBeTruthy();
    await press(screen.getByText('消す'));
    expect(mockShop.value?.items).toEqual([]);
  });

  it('takes the lock off only after Face ID or the PIN; putting it on asks nothing', async () => {
    mockShop.value = shop({ locked: true });
    await renderWithTheme(<ShopSetupScreen />);
    mockAuthorize.mockImplementation(async () => false);
    await press(screen.getByLabelText('レジの画面をロックする'));
    expect(mockShop.value?.locked).toBe(true);
    mockAuthorize.mockImplementation(async () => true);
    await press(screen.getByLabelText('レジの画面をロックする'));
    expect(mockShop.value?.locked).toBe(false);
    mockAuthorize.mockClear();
    await press(screen.getByLabelText('レジの画面をロックする'));
    expect(mockShop.value?.locked).toBe(true);
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it('sets a coupon of a token the wallet holds, after Face ID or the PIN', async () => {
    mockShop.value = shop();
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByLabelText(/^クーポン 配らない/));
    await press(screen.getByLabelText('STAMP'));
    await press(screen.getByLabelText('3'));
    await press(screen.getByText('パスワード認証で保存'));
    expect(mockAuthorize).toHaveBeenCalledWith('クーポンを、1回の支払いに 3 STAMP にします。');
    expect(mockShop.value?.coupon).toEqual({ token: STAMP, amount: '3' });
  });

  it('sets the least payment a coupon is handed out for, and the coupons a day on the swipe alone, after Face ID or the PIN (audit R2-L16, R2-L17)', async () => {
    mockShop.value = shop({ coupon: { token: STAMP, amount: '2' } });
    await renderWithTheme(<ShopSetupScreen />);
    // The cheapest item is no longer the least (D143).
    expect(screen.getByLabelText(/クーポンを配る、いちばん少ない支払い 決まっていません（配りません）/)).toBeTruthy();
    expect(screen.getByLabelText(/スワイプだけで配れる数（24時間） 毎回、パスワード認証が要ります/)).toBeTruthy();

    await press(screen.getByLabelText(/クーポンを配る、いちばん少ない支払い/));
    expect(screen.getByText('とても少ない支払いで、クーポンだけを持っていかれないようにします。決めていない時は、配りません。')).toBeTruthy();
    await press(screen.getByLabelText('5'));
    await press(screen.getByLabelText('0'));
    await press(screen.getByLabelText('0'));
    await press(screen.getByText('パスワード認証で保存'));
    expect(mockAuthorize).toHaveBeenLastCalledWith('クーポンを、500 JPYC 以上の支払いに配るようにします。');
    expect(mockShop.value?.coupon).toEqual({ token: STAMP, amount: '2', mins: { [JPYC.toLowerCase()]: e18(500) } });
    expect(screen.getByLabelText(/クーポンを配る、いちばん少ない支払い 500 JPYC 以上/)).toBeTruthy();

    await press(screen.getByLabelText(/スワイプだけで配れる数/));
    await press(screen.getByLabelText('3'));
    await press(screen.getByText('パスワード認証で保存'));
    expect(mockAuthorize).toHaveBeenLastCalledWith('クーポンを、24時間に 3 回まで、スワイプだけで配れるようにします。');
    expect(mockShop.value?.coupon).toEqual({ token: STAMP, amount: '2', mins: { [JPYC.toLowerCase()]: e18(500) }, perDay: 3 });

    // More than can be set (audit A4-L74): said, and not saved.
    mockAuthorize.mockClear();
    await press(screen.getByLabelText(/スワイプだけで配れる数/));
    await press(screen.getByLabelText('0'));
    await press(screen.getByLabelText('0'));
    expect(screen.getByText('決められるのは、100 回までです。')).toBeTruthy();
    await press(screen.getByText('保存'));
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockShop.value?.coupon?.perDay).toBe(3);
    await press(screen.getByText('キャンセル'));

    // Back to every time: that needs no confirmation.
    mockAuthorize.mockClear();
    await press(screen.getByLabelText(/スワイプだけで配れる数/));
    await press(screen.getByText('毎回、パスワード認証にする'));
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockShop.value?.coupon).toEqual({ token: STAMP, amount: '2', mins: { [JPYC.toLowerCase()]: e18(500) } });
  });

  it('a register without items has no least payment for a coupon until the owner sets one', async () => {
    mockShop.value = shop({ items: [], coupon: { token: STAMP, amount: '2' } });
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.getByLabelText(/クーポンを配る、いちばん少ない支払い 決まっていません（配りません）/)).toBeTruthy();
  });

  it('asks the least for each token the register takes, each after Face ID or the PIN; the menu changes nothing (audit A2-L61, D143)', async () => {
    mockShop.value = shop({ more: [null], coupon: COUPON });
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.getByLabelText(/クーポンを配る、いちばん少ない支払い（JPYC） 1,000 JPYC 以上/)).toBeTruthy();
    expect(screen.getByLabelText(/クーポンを配る、いちばん少ない支払い（ETH） 決まっていません（配りません）/)).toBeTruthy();

    // Without Face ID or the PIN, nothing is set.
    mockAuthorize.mockImplementation(async () => false);
    await press(screen.getByLabelText(/いちばん少ない支払い（ETH）/));
    expect(screen.getByText('ETH でいくら以上の支払いに、クーポンを配りますか？')).toBeTruthy();
    expect(screen.getByText(/受け取るトークンごとに決めます。決めていないトークンの支払いには、配りません。/)).toBeTruthy();
    await press(screen.getByLabelText('2'));
    await press(screen.getByText('パスワード認証で保存'));
    expect(mockShop.value?.coupon?.mins).toEqual(COUPON.mins);

    mockAuthorize.mockImplementation(async () => true);
    await press(screen.getByLabelText(/いちばん少ない支払い（ETH）/));
    await press(screen.getByLabelText('2'));
    await press(screen.getByText('パスワード認証で保存'));
    expect(mockAuthorize).toHaveBeenLastCalledWith('クーポンを、2 ETH 以上の支払いに配るようにします。');
    expect(mockShop.value?.coupon?.mins).toEqual({ ...COUPON.mins, native: e18(2) });

    // A cheap item asks nothing and lowers nothing.
    mockAuthorize.mockClear();
    await press(screen.getByText('品物を足す'));
    await type(screen.getByLabelText('品物の名前'), '水');
    await press(screen.getByText('つぎへ'));
    await press(screen.getByLabelText('1'));
    await press(screen.getByText('つぎへ'));
    await press(screen.getByLabelText('1'));
    await press(screen.getByText('保存する'));
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockShop.value?.coupon?.mins).toEqual({ ...COUPON.mins, native: e18(2) });
  });

  it('a shop edited outside the app is looked at and saved again', async () => {
    mockShop.value = shop({ locked: true });
    mockShop.tampered = true;
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByText('パスワード認証で確かめた'));
    expect(mockAuthorize).toHaveBeenCalled();
    expect(mockShop.tampered).toBe(false);
  });

  it('removes the shop after Face ID or the PIN', async () => {
    mockShop.value = shop();
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByText('レジを消す'));
    await press(screen.getByText('消す'));
    expect(mockAuthorize).toHaveBeenCalledWith('レジを消します。');
    expect(mockShop.value).toBeNull();
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/shop');
  });
});

describe('the list of shops', () => {
  it('offers the two things that can be made, each with its own button', async () => {
    await renderWithTheme(<ShopsScreen />);
    expect(screen.getByText(/お店か、レジを作って/)).toBeTruthy();
    await press(screen.getByLabelText('お店をつくる'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/register/setup', params: { kind: 'shop' } });
    await press(screen.getByLabelText('レジをつくる'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/register/setup', params: { kind: 'till' } });
  });

  it('lists a レジ under its own heading, and its card opens the settings, never the register', async () => {
    mockShop.value = shop({ coupon: { token: STAMP, amount: '2' } });
    await renderWithTheme(<ShopsScreen />);
    expect(screen.getByText('あなたのレジ')).toBeTruthy();
    expect(screen.queryByText('あなたのお店')).toBeNull();
    expect(screen.getByText('メニュー 2 品・クーポン 2 STAMP')).toBeTruthy();
    await press(screen.getByLabelText('ことり珈琲をひらく'));
    expect(mockRouter.push).toHaveBeenCalledTimes(1);
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/register/setup', params: { id: SHOP_ID } });
  });

  it('names every token a レジ takes on its card', async () => {
    mockShop.value = shop({ more: [STAMP, null] });
    await renderWithTheme(<ShopsScreen />);
    expect(screen.getByText('JPYC、STAMP、ETH・ローカル（開発用）')).toBeTruthy();
  });

  it('says what is wrong with a shop that cannot be run, and when the list was edited outside the app', async () => {
    mockShop.value = shop({ token: ALICE });
    mockShop.tampered = true;
    await renderWithTheme(<ShopsScreen />);
    expect(screen.getByText(/受け取るトークンが、ウォレットのトークンにありません/)).toBeTruthy();
    expect(screen.getByText(/アプリの外で書き換えられたようです/)).toBeTruthy();
  });
});

describe('A4-I49: what the red notice says after the list was changed outside the app', () => {
  const NOTICE = /アプリの外で書き換えられたようです/;
  const TAKEN_OUT = 'レジの設定が、アプリの外で書き換えられたようです。安全のため、クーポンと「手数料はお店」の設定を外し、ロックをかけました。下の内容を確かめて、要るものは入れ直してください。';
  const LIST_ONLY = 'レジの一覧が、アプリの外で書き換えられたようです。止めたものはありません。お店のタブで、作ったレジがそろっているか確かめてください。';
  /** A list that changed with no register held: each one there is as it was saved. */
  const listOnly = () => {
    mockShop.tampered = true;
    mockShop.heldIds = [];
  };
  /** Another register of the list was changed, not the one on the screen. */
  const anotherHeld = () => {
    mockShop.tampered = true;
    mockShop.heldIds = ['2222222222222222'];
  };

  it('the settings of the register that was changed: what was taken out, and gone at once after 「確かめた」', async () => {
    mockShop.value = shop({ locked: true });
    mockShop.tampered = true;
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.getByText(TAKEN_OUT)).toBeTruthy();
    await press(screen.getByText('パスワード認証で確かめた'));
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it('the settings when only the list changed: nothing is said to be stopped; the look clears it too', async () => {
    mockShop.value = shop({ coupon: COUPON });
    listOnly();
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.getByText(LIST_ONLY)).toBeTruthy();
    expect(screen.queryByText(TAKEN_OUT)).toBeNull();
    await press(screen.getByText('パスワード認証で確かめた'));
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(NOTICE)).toBeNull();
    // What the register is stays as it was.
    expect(mockShop.value?.coupon).toEqual(COUPON);
  });

  it('the settings and the screen of another register say nothing', async () => {
    mockShop.value = shop();
    anotherHeld();
    const settings = await renderWithTheme(<ShopSetupScreen />);
    expect(screen.queryByText(NOTICE)).toBeNull();
    await settings.unmount();
    await renderWithTheme(<RegisterScreen />);
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it('the screen shown to customers: only at the register that was changed', async () => {
    mockShop.value = shop();
    listOnly();
    const list = await renderWithTheme(<RegisterScreen />);
    expect(screen.queryByText(NOTICE)).toBeNull();
    await list.unmount();
    mockShop.heldIds = undefined;
    await renderWithTheme(<RegisterScreen />);
    expect(
      screen.getByText('レジの設定が、アプリの外で書き換えられたようです。安全のため、クーポンと「手数料はお店」の設定を外し、ロックをかけました。レジの設定で確かめて、要るものは入れ直してください。'),
    ).toBeTruthy();
  });

  it('the tab: the changed ones, or that one may be missing; gone once the owner has looked, without leaving the tab', async () => {
    mockShop.value = shop();
    mockShop.tampered = true;
    const held = await renderWithTheme(<ShopsScreen />);
    expect(screen.getByText(/変えられたレジは、安全のため、クーポンと「手数料はお店」の設定を外し、ロックをかけました。/)).toBeTruthy();
    await act(async () => {
      mockShop.tampered = false;
      mockShop.listeners.forEach((l) => l());
    });
    expect(screen.queryByText(NOTICE)).toBeNull();
    await held.unmount();
    listOnly();
    await renderWithTheme(<ShopsScreen />);
    expect(screen.getByText(/止めたものはありません。作ったレジがそろっているか確かめてください。/)).toBeTruthy();
    expect(screen.queryByText(/変えられたレジは/)).toBeNull();
  });
});

/**
 * A release that has the register: the simple one (レジ) with its coupons, while the contract shops (お店) stay held
 * behind SHOP_CONTRACT (the owner's decisions of 2026-12-12 and 2026-12-13). Nothing of a contract shop shows, and the
 * register still does all it does. The first release has neither (D16 of 2026-12-24: registerHidden.d16.test.tsx).
 */
describe('a release with the register: レジ on, お店 off', () => {
  beforeEach(() => {
    mockFeatures.SHOP_CONTRACT = false;
  });

  it('the list offers only a レジ to make, and no way to join a shop', async () => {
    await renderWithTheme(<ShopsScreen />);
    expect(screen.getByText(/^レジを作って/)).toBeTruthy();
    expect(screen.queryByLabelText('お店をつくる')).toBeNull();
    expect(screen.queryByText('お店に加わる・入れ直す')).toBeNull();
    await press(screen.getByLabelText('レジをつくる'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/register/setup', params: { kind: 'till' } });
  });

  it('adds up an order and shows the QR for the total', async () => {
    mockShop.value = shop();
    await renderWithTheme(<RegisterScreen />);
    await press(screen.getByLabelText(/^コーヒー 450 JPYC/));
    await press(screen.getByLabelText(/^ケーキ 600 JPYC/));
    expect(screen.getByLabelText('合計 1,050 JPYC。会計の内容を見る')).toBeTruthy();
    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/register/pay', params: { id: SHOP_ID, amount: e18(1050) } });
  });

  it('receives the payment and hands the coupon to whoever paid, on the swipe', async () => {
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    mockShop.value = shop({ coupon: COUPON });
    mockParams.value = { id: SHOP_ID, amount: e18(1050) };
    await renderWithTheme(<PayScreen />);
    expect(screen.getByText('受け取りました')).toBeTruthy();
    expect(mockCoupon.args).toMatchObject({ to: ALICE, amount: 2n, token: { symbol: 'STAMP' } });
    await swipeToConfirm('スワイプで配る');
    expect(mockCoupon.send).toHaveBeenCalledWith({ via: 'swipe' });
  });

  it("asks for the customer's own address when the payer has code, and takes the one scanned (audit R2-L18)", async () => {
    mockWatch.value = { phase: 'found', confirmations: null, gone: false, single: false, found: { hash: HASH, payer: ALICE, block: 5n, amount: BigInt(e18(1050)) }, others: [], offline: false, earlier: [], again: [], coming: [] };
    mockCoupon.payer = 'code';
    mockShop.value = shop({ coupon: COUPON });
    mockParams.value = { id: SHOP_ID, amount: e18(1050) };
    await renderWithTheme(<PayScreen />);
    await press(screen.getByText('お客さまのQRを読み取る'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/scan', params: { want: 'address' } });
    const BOB = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
    await act(async () => scanResult.set({ kind: 'address', address: BOB }));
    expect(mockCoupon.args).toMatchObject({ to: BOB });
    expect(screen.getByLabelText('スワイプで配る')).toBeTruthy();
  });

  it('makes a レジ from a name and a token, and opens its settings', async () => {
    mockParams.value = { kind: 'till' };
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.getByText('レジをつくる')).toBeTruthy();
    await type(screen.getByLabelText('レジの名前'), 'ことり珈琲');
    await press(screen.getByLabelText('JPYC'));
    await press(screen.getByText('つくる'));
    expect(mockShop.value).toEqual({ version: 1, name: 'ことり珈琲', chainId: 31337, token: JPYC, items: [], locked: true });
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/register/setup', params: { id: mockShop.id } });
  });

  it('sets a coupon of a token the wallet holds, after Face ID or the PIN', async () => {
    mockShop.value = shop();
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByLabelText(/^クーポン 配らない/));
    await press(screen.getByLabelText('STAMP'));
    await press(screen.getByLabelText('3'));
    await press(screen.getByText('パスワード認証で保存'));
    expect(mockAuthorize).toHaveBeenCalledWith('クーポンを、1回の支払いに 3 STAMP にします。');
    expect(mockShop.value?.coupon).toEqual({ token: STAMP, amount: '3' });
  });

  it('offers 「手数料はお店」 on Ethereum only: a レジ on Sepolia has it in a development build, never in a release (the owner, 2026-12-14)', async () => {
    const g = globalThis as unknown as { __DEV__: boolean };
    const dev = g.__DEV__;
    try {
      mockShop.value = shop({ chainId: 11_155_111 });
      g.__DEV__ = true;
      await renderWithTheme(<ShopSetupScreen />);
      expect(screen.getByText('手数料はお店')).toBeTruthy();
      g.__DEV__ = false;
      await renderWithTheme(<ShopSetupScreen />);
      expect(screen.queryByText('手数料はお店')).toBeNull();
      // The local chain, in neither.
      g.__DEV__ = true;
      mockShop.value = shop();
      await renderWithTheme(<ShopSetupScreen />);
      expect(screen.queryByText('手数料はお店')).toBeNull();
    } finally {
      g.__DEV__ = dev;
    }
  });
});

describe('the register icon (docs/SHOP.md)', () => {
  const kept = new Map<string, string>();
  const driver = { get: (k: string) => kept.get(k) ?? null, set: (k: string, v: string) => void kept.set(k, v), delete: (k: string) => void kept.delete(k) };
  beforeEach(() => {
    kept.clear();
    provideRegisterIconStorage(() => driver);
    mockPick.result = ICON;
  });
  afterAll(() => provideRegisterIconStorage(null));
  // The mark is decorative (its button or card carries the words), so it is hidden from screen readers.
  const shownIcon = () => screen.queryByTestId('register-icon', { includeHiddenElements: true });

  it('can be chosen while making a レジ, and is kept apart from the register itself', async () => {
    mockParams.value = { kind: 'till' };
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.getByText('アイコン（なくてもかまいません）')).toBeTruthy();
    await type(screen.getByLabelText('レジの名前'), 'ことり珈琲');
    await press(screen.getByLabelText('アイコンにする写真を選ぶ'));
    expect(shownIcon()).not.toBeNull();
    expect(screen.getByText('アイコンを外す')).toBeTruthy();
    await press(screen.getByLabelText('JPYC'));
    await press(screen.getByText('つくる'));
    expect(mockShop.value).toEqual({ version: 1, name: 'ことり珈琲', chainId: 31337, token: JPYC, items: [], locked: true });
    expect(registerIcon(mockShop.id)).toBe(ICON);
  });

  it('is not needed: a レジ made without one has none, and a photo that cannot be used says so', async () => {
    mockParams.value = { kind: 'till' };
    mockPick.result = 'failed';
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByText('写真から選ぶ'));
    expect(mockToast.show).toHaveBeenCalledWith('この写真は使えませんでした。ほかの写真を選んでください');
    expect(shownIcon()).toBeNull();
    await type(screen.getByLabelText('レジの名前'), 'ことり珈琲');
    await press(screen.getByLabelText('JPYC'));
    await press(screen.getByText('つくる'));
    expect(mockShop.value).not.toBeNull();
    expect(registerIcon(mockShop.id)).toBeNull();
  });

  it('is not offered when making an お店 (a contract shop)', async () => {
    mockParams.value = { kind: 'shop' };
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.queryByText('アイコン（なくてもかまいません）')).toBeNull();
  });

  it('is set, changed and taken away in the settings, with no Face ID or PIN', async () => {
    mockShop.value = shop();
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByLabelText('レジのアイコン なし を変える'));
    await press(screen.getByText('写真から選ぶ'));
    expect(registerIcon(SHOP_ID)).toBe(ICON);
    expect(mockToast.show).toHaveBeenLastCalledWith('保存しました');
    expect(screen.getByLabelText('レジのアイコン 写真 を変える')).toBeTruthy();
    expect(shownIcon()).not.toBeNull();
    await press(screen.getByLabelText('レジのアイコン 写真 を変える'));
    await press(screen.getByText('アイコンを外す'));
    expect(registerIcon(SHOP_ID)).toBeNull();
    expect(mockToast.show).toHaveBeenLastCalledWith('アイコンを外しました');
    expect(shownIcon()).toBeNull();
    expect(mockAuthorize).not.toHaveBeenCalled();
  });

  it('goes with the レジ when it is removed', async () => {
    mockShop.value = shop();
    await act(async () => setRegisterIcon(SHOP_ID, ICON));
    await renderWithTheme(<ShopSetupScreen />);
    await press(screen.getByText('レジを消す'));
    await press(screen.getByText('消す'));
    expect(mockShop.value).toBeNull();
    expect(registerIcon(SHOP_ID)).toBeNull();
  });

  it('stands for the レジ on its card in the list, and beside its name at the register', async () => {
    mockShop.value = shop();
    await act(async () => setRegisterIcon(SHOP_ID, ICON));
    await renderWithTheme(<ShopsScreen />);
    expect(shownIcon()).not.toBeNull();
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText('ことり珈琲')).toBeTruthy();
    expect(shownIcon()).not.toBeNull();
  });

  it('is never shown for an お店, and the list lets go of icons whose register is gone', async () => {
    mockShop.value = shop({ contract: { address: '0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0', till: 0, role: 'owner' }, items: [] });
    await act(async () => {
      setRegisterIcon(SHOP_ID, ICON);
      setRegisterIcon('2222222222222222', ICON);
    });
    await renderWithTheme(<ShopsScreen />);
    expect(shownIcon()).toBeNull();
    expect(registerIcon('2222222222222222')).toBeNull();
    expect(registerIcon(SHOP_ID)).toBe(ICON);
  });
});

