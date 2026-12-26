import { act, fireEvent, screen } from '@testing-library/react-native';
import type { Address } from 'viem';

import RegisterScreen from '@/app/register/index';
import PayScreen from '@/app/register/pay';
import ShopSetupScreen from '@/app/register/setup';
import ShopPayScreen from '@/app/shop-pay';
import type { Kind, ShopOnChain } from '@/core/shop/contract/chain';
import type { PayPayload } from '@/core/shop/contract/payload';
import type { Shop, ShopEntry } from '@/core/shop/shop';
import { renderWithTheme } from '@/test/render';
import { OrderNotMade, type ChainRead, type MenuUpdate, type OrderWatch, type ShopView } from '@/wallet/shopChain';
import type { PayCheck, PayPhase, Ready } from '@/wallet/shopPay';
import { shopSession } from '@/wallet/shopState';

/**
 * コントラクトの形のお店 (docs/SHOP_CONTRACT.md) drawn with stand-ins for
 * the chain and the keys: what the person at the register and the customer
 * are shown, and what the buttons do. The checks themselves are tested
 * where they live (wallet/__tests__/shopPay.test.ts, core/shop/contract).
 */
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
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));

const SHOP_ID = '1111111111111111';
const mockShop = { value: null as Shop | null, list: [] as ShopEntry[], listeners: new Set<() => void>() };
const setShop = (s: Shop | null) => {
  mockShop.value = s;
  mockShop.list = s ? [{ id: SHOP_ID, shop: s, createdAt: 0, updatedAt: 0 }] : [];
};
jest.mock('@/wallet/protectedStores', () => ({
  getShopsStore: () => ({
    get: (): ShopEntry[] => mockShop.list,
    tampered: () => false,
    held: (): string[] => [],
    update: (fn: (v: ShopEntry[]) => ShopEntry[]) => {
      mockShop.list = fn(mockShop.list);
      mockShop.value = mockShop.list[0]?.shop ?? null;
      mockShop.listeners.forEach((l) => l());
    },
    subscribe(l: () => void) {
      mockShop.listeners.add(l);
      return () => mockShop.listeners.delete(l);
    },
  }),
  getKnownShopsStore: () => ({ get: () => [], update: jest.fn(), tampered: () => false, subscribe: () => () => {} }),
}));
jest.mock('@/store/settings', () => ({ useSetting: () => [true, jest.fn()] }));
// (The app's database is not there in a test: what the transaction hook keeps is kept nowhere.)
jest.mock('@/wallet/appDriver', () => ({ driverPersists: () => false, appDriver: () => ({ get: () => null, set: () => {}, delete: () => {} }) }));

const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const CONTRACT = '0x1111111111111111111111111111111111111111' as Address;
const TILL = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;

jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { accounts: [{ id: 'a1', address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', name: 'わたし' }], activeId: 'a1', wallets: [] } }),
}));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => 'パスワード認証' }));
jest.mock('@/wallet/tokenPicture', () => ({ useTokenPicture: () => null }));

const mockNetwork = { id: 'local', name: 'ローカル（開発用）', chain: { id: 31337 } };
const mockTokens = [
  { id: 'local:ETH', network: 'local', symbol: 'ETH', note: '', decimals: 18, address: null, mark: 'Ξ' },
  { id: 'local:JPYC', network: 'local', symbol: 'JPYC', note: '', decimals: 18, address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', mark: '¥' },
];
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [mockNetwork, jest.fn()], useTokens: () => mockTokens, getClient: () => ({}) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => mockTokens, shownTokens: () => mockTokens }));
jest.mock('@/wallet/extensionState', () => ({ networkOfChain: (chainId: number) => (chainId === 31337 ? mockNetwork : null) }));
jest.mock('@/core/tokens/registry', () => ({ ...jest.requireActual('@/core/tokens/registry'), nativeToken: () => mockTokens[0] }));
jest.mock('@/wallet/features', () => ({ SHOP: true, SHOP_CONTRACT: true, COUPON_HANDOVER: true, AI_EXTENSIONS: false, REPORT_CONTACT: null }));
jest.mock('@/wallet/tillKeys', () => ({ deleteTillKey: jest.fn(async () => {}) }));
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

const kind = (id: number, name: string): Kind => ({ id, name, transferable: false, stopped: false, expiresAt: 0 });
const onChain = (over: Partial<ShopOnChain> = {}): ShopOnChain => ({
  name: 'ことり珈琲',
  owner: ME,
  pendingOwner: '0x0000000000000000000000000000000000000000',
  pendingPayout: '0x0000000000000000000000000000000000000000',
  payoutReadyAt: 0,
  ownerReadyAt: 0,
  payout: ME,
  closed: false,
  tokens: [JPYC],
  tills: [{ till: 1, signer: TILL }],
  kinds: [kind(1, 'スタンプ'), kind(2, '100円引き')],
  orderCount: 3,
  menu: { version: 0, block: 0n, hash: `0x${'00'.repeat(32)}` },
  ...over,
});
const mockScanned: Record<string, (r: unknown) => void> = {};
const mockMenu: { value: MenuUpdate } = { value: { phase: 'none' } };
const mockView: { value: ChainRead<ShopView>; mine: Address | null } = { value: { data: null, status: 'loading', refresh: jest.fn() }, mine: TILL };
const viewOf = (shop: ShopOnChain | null, verified = true): ChainRead<ShopView> => ({ data: { verified, shop, rules: [] }, status: 'ok', refresh: jest.fn() });
const mockOrder: { made: (PayPayload & { text: string }) | null; fails?: Error; calls: unknown[]; watch: OrderWatch } = { made: null, calls: [], watch: { phase: 'waiting', order: null, paid: null, offline: false, single: false, confirmations: null, gone: false, othersPaid: [] } };
jest.mock('@/wallet/shopChain', () => ({
  ...jest.requireActual('@/wallet/shopChain'),
  useShopView: () => mockView.value,
  useTillAddress: () => mockView.mine,
  useMenuUpdate: () => mockMenu.value,
  useScanned: (kind: string, take: (r: unknown) => void) => {
    mockScanned[kind] = take;
  },
  makeOrder: async (p: unknown) => {
    mockOrder.calls.push(p);
    if (mockOrder.fails) throw mockOrder.fails;
    if (!mockOrder.made) throw new Error('no key');
    return mockOrder.made;
  },
  useOrderWatch: () => mockOrder.watch,
  useShopPayDraft: () => mockPay.payload,
  shopPayDraft: { set: jest.fn(), get: () => null, subscribe: () => () => {} },
}));

const mockPay: { payload: PayPayload | null; check: PayCheck; phase: PayPhase; pay: jest.Mock } = { payload: null, check: { kind: 'loading' }, phase: { kind: 'idle' }, pay: jest.fn() };
jest.mock('@/wallet/shopPay', () => ({
  ...jest.requireActual('@/wallet/shopPay'),
  useShopPay: () => ({ check: mockPay.check, phase: mockPay.phase, pay: mockPay.pay, recheck: jest.fn(), busy: false }),
}));
jest.mock('@/wallet/shopTx', () => ({
  ...jest.requireActual('@/wallet/shopTx'),
  useFeeQuote: () => ({ fee: { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n }, error: false }),
}));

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
  contract: { address: CONTRACT, till: 1, role: 'owner', offs: { '2': e18(100) }, owner: ME, payout: ME },
  locked: false,
  ...over,
});
const payload: PayPayload = {
  kind: 'pay',
  chainId: 31337,
  shop: CONTRACT,
  ticket: { id: 77n, till: 1, token: JPYC, amount: 950n * 10n ** 18n, uses: [{ kind: 2, amount: 1n }], deadline: 1_800_000_600 },
  signature: `0x${'ab'.repeat(65)}`,
};

const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};
const shownText = () => JSON.stringify(screen.toJSON());

beforeEach(async () => {
  jest.clearAllMocks();
  setShop(shop());
  mockParams.value = { id: SHOP_ID };
  mockView.value = viewOf(onChain());
  mockView.mine = TILL;
  mockMenu.value = { phase: 'none' };
  mockOrder.made = { ...payload, text: 'ethpay:pay?v=1&test' };
  mockOrder.calls = [];
  mockOrder.fails = undefined;
  mockOrder.watch = { phase: 'waiting', order: null, paid: null, offline: false, single: false, confirmations: null, gone: false, othersPaid: [] };
  mockPay.payload = payload;
  mockPay.check = { kind: 'loading' };
  mockPay.phase = { kind: 'idle' };
  await act(async () => shopSession.close());
});

describe('the register of a contract shop', () => {
  it('rings up while this phone is one of the shop’s tills', async () => {
    await renderWithTheme(<RegisterScreen />);
    await press(screen.getByLabelText(/コーヒー/));
    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/register/pay', params: { id: SHOP_ID, amount: e18(450) } });
    expect(screen.queryByText(/登録されていません/)).toBeNull();
  });

  it('does not ring up on a phone the contract does not list, and says why', async () => {
    mockView.mine = ME;
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText(/この端末は、お店の端末として登録されていません/)).toBeTruthy();
    await press(screen.getByLabelText(/コーヒー/));
    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('stops when the payout is not the one this phone agreed to, shows the new one in full, and lets the owner go on after checking (audit R2-L15)', async () => {
    const ATTACKER = '0xBAd0000000000000000000000000000000000Bad';
    setShop(shop({ contract: { address: CONTRACT, till: 1, role: 'owner', owner: ME, payout: ME } }));
    mockView.value = viewOf(onChain({ payout: ATTACKER }));
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText(/お店のお金の届け先が、この端末が知っているアドレスから変わっています/)).toBeTruthy();
    expect(screen.getByText(new RegExp(`いま：${ATTACKER}`))).toBeTruthy();
    await press(screen.getByLabelText(/コーヒー/));
    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).not.toHaveBeenCalled();
    await press(screen.getByText('この届け先で会計を続ける'));
    expect(mockShop.list[0].shop.contract?.payout).toBe(ATTACKER);
  });

  it('a staff phone is told to ask the owner and join again; the owner changing is a stop too', async () => {
    const ATTACKER = '0xBad0000000000000000000000000000000000baD';
    setShop(shop({ contract: { address: CONTRACT, till: 1, role: 'staff', owner: ME, payout: ME } }));
    mockView.value = viewOf(onChain({ owner: ATTACKER }));
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText(/このお店の持ち主が、この端末が知っているアカウントから変わっています/)).toBeTruthy();
    expect(screen.getByText(/お店の持ち主に確かめてください/)).toBeTruthy();
    expect(screen.queryByText('この持ち主で会計を続ける')).toBeNull();
  });

  it('stops for a shop saved before its owner and payout were kept, shows both in full, and lets the owner take them (audit R2-L15)', async () => {
    const OTHER = '0xBAd0000000000000000000000000000000000Bad';
    setShop(shop({ contract: { address: CONTRACT, till: 1, role: 'owner' } }));
    mockView.value = viewOf(onChain({ payout: OTHER }));
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText(/この端末は、このお店の持ち主とお金の届け先を、まだ確かめていません/)).toBeTruthy();
    expect(screen.getByText(`持ち主：${ME}（わたし）\n届け先：${OTHER}（このウォレットのアドレスではありません）`)).toBeTruthy();
    await press(screen.getByLabelText(/コーヒー/));
    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).not.toHaveBeenCalled();
    await press(screen.getByText('この持ち主と届け先で会計を続ける'));
    expect(mockShop.list[0].shop.contract).toMatchObject({ owner: ME, payout: OTHER });
    expect(screen.queryByText(/まだ確かめていません/)).toBeNull();
  });

  it('a staff phone with such a shop is told to ask the owner, and cannot take them itself; nor can another account', async () => {
    setShop(shop({ contract: { address: CONTRACT, till: 1, role: 'staff' } }));
    const first = await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText(/まだ確かめていません/)).toBeTruthy();
    expect(screen.getByText(`持ち主：${ME}\n届け先：${ME}`)).toBeTruthy();
    expect(screen.getByText(/お店の持ち主に、この持ち主と届け先で正しいか確かめてください/)).toBeTruthy();
    expect(screen.queryByText('この持ち主と届け先で会計を続ける')).toBeNull();
    await first.unmount();
    setShop(shop({ contract: { address: CONTRACT, till: 1, role: 'owner' } }));
    mockView.value = viewOf(onChain({ owner: '0xBad0000000000000000000000000000000000baD' }));
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText('持ち主のアカウントに切り替えて、確かめてください。')).toBeTruthy();
    expect(screen.queryByText('この持ち主と届け先で会計を続ける')).toBeNull();
  });

  describe('a staff phone whose owner published another menu (audit L22)', () => {
    const take = jest.fn(() => true);
    const due = (): MenuUpdate => ({
      phase: 'due',
      version: 2,
      hash: `0x${'aa'.repeat(32)}`,
      menu: { items: [], offs: {} },
      changes: {
        items: [
          { kind: 'price', name: 'コーヒー', from: 450n * 10n ** 18n, to: 10n ** 18n },
          { kind: 'added', name: 'ドリンク › ほうじ茶', price: 320n * 10n ** 18n },
          { kind: 'removed', name: 'ケーキ', price: 600n * 10n ** 18n },
        ],
        offs: [{ kind: 2, from: 100n * 10n ** 18n, to: 950n * 10n ** 18n }],
      },
      take,
    });
    beforeEach(() => {
      take.mockClear();
      setShop(shop({ contract: { address: CONTRACT, till: 1, role: 'staff', owner: ME, payout: ME, menuVersion: 1 } }));
    });

    it('rings up neither menu until staff have seen the changes and taken the new one', async () => {
      mockMenu.value = due();
      await renderWithTheme(<RegisterScreen />);
      expect(screen.getByText(/お店の新しいメニューが届きました。変わった所を確かめるまで、会計を止めます/)).toBeTruthy();
      await press(screen.getByLabelText(/コーヒー/));
      await press(screen.getByText('QRコードを出す'));
      expect(mockRouter.push).not.toHaveBeenCalled();
      await press(screen.getByText('変わった所を見る'));
      expect(screen.getByText('新しいメニュー')).toBeTruthy();
      expect(screen.getByText('450 JPYC → 1 JPYC')).toBeTruthy();
      expect(screen.getByText('ドリンク › ほうじ茶')).toBeTruthy();
      expect(screen.getByText('320 JPYC')).toBeTruthy();
      expect(screen.getByText('なくなる品物')).toBeTruthy();
      // (The old menu, still on the screen behind the sheet, shows it too.)
      expect(screen.getAllByText('600 JPYC')).toHaveLength(2);
      // The coupon's name, as the chain has it.
      expect(screen.getByText('100円引き')).toBeTruthy();
      expect(screen.getByText('−100 JPYC → −950 JPYC')).toBeTruthy();
      expect(take).not.toHaveBeenCalled();
      await press(screen.getByText('このメニューで会計を始める'));
      expect(take).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('新しいメニュー')).toBeNull();
    });

    it('stops while the new menu is read, and when it cannot be read, offers to read again', async () => {
      mockMenu.value = { phase: 'reading' };
      const first = await renderWithTheme(<RegisterScreen />);
      expect(screen.getByText(/お店の新しいメニューを読んでいます/)).toBeTruthy();
      await press(screen.getByLabelText(/コーヒー/));
      await press(screen.getByText('QRコードを出す'));
      expect(mockRouter.push).not.toHaveBeenCalled();
      await first.unmount();
      const retry = jest.fn();
      mockMenu.value = { phase: 'unreadable', retry };
      await renderWithTheme(<RegisterScreen />);
      expect(screen.getByText(/お店の新しいメニューを読めませんでした/)).toBeTruthy();
      await press(screen.getByText('もう一度読む'));
      expect(retry).toHaveBeenCalledTimes(1);
    });

    it('the QR screen makes no ticket for an order rung up from the old menu', async () => {
      mockParams.value = { id: SHOP_ID, amount: e18(450) };
      mockView.value = viewOf(onChain({ menu: { version: 2, block: 5n, hash: `0x${'aa'.repeat(32)}` } }));
      await renderWithTheme(<PayScreen />);
      await act(async () => {});
      expect(mockOrder.calls).toHaveLength(0);
      expect(screen.getByText(/お店のメニューが新しくなりました。この会計は前のメニューのものなので、QRコードを出しません/)).toBeTruthy();
    });
  });

  it('says so at the counter when a new payout is waiting (audit L17)', async () => {
    mockView.value = viewOf(onChain({ pendingPayout: '0xBad0000000000000000000000000000000000baD', payoutReadyAt: 1_800_000_000 }));
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText(/お金の届け先を 0xBad0000000000000000000000000000000000baD に変える手続きが始まっています/)).toBeTruthy();
  });

  it('does not ring up for a contract the factory did not make, or a closed shop', async () => {
    mockView.value = viewOf(null, false);
    const first = await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText(/本物かどうか確かめられませんでした/)).toBeTruthy();
    await first.unmount();
    mockView.value = viewOf(onChain({ closed: true }));
    await renderWithTheme(<RegisterScreen />);
    expect(screen.getByText(/お店を閉じています/)).toBeTruthy();
  });

  it('takes the customer’s coupons off the total and passes them on to the ticket', async () => {
    await renderWithTheme(<RegisterScreen />);
    await press(screen.getByLabelText(/コーヒー/));
    await press(screen.getByLabelText(/ケーキ/));
    await press(screen.getByText('クーポンを使う'));
    // Only the kind the shop gave an amount to can be handed in at the register.
    expect(screen.queryByLabelText('スタンプを 1 点ふやす')).toBeNull();
    await press(screen.getByLabelText('100円引きを 1 点ふやす'));
    expect(shopSession.get().uses).toEqual({ '2': 1 });
    expect(screen.getByText(/クーポン −100 JPYC/)).toBeTruthy();
    await press(screen.getByText('QRコードを出す'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/register/pay', params: { id: SHOP_ID, amount: e18(950), uses: '2x1' } });
  });

  it('a new order starts without the last customer’s coupons', async () => {
    await act(async () => shopSession.open(SHOP_ID, shop()));
    await act(async () => shopSession.setUses({ '2': 1 }));
    await act(async () => shopSession.clearCart());
    expect(shopSession.get().uses).toEqual({});
  });
});

describe('the payment of a contract shop, at the register', () => {
  beforeEach(() => {
    // An order with no coupons in or out: the QR comes straight away (one with coupons asks who pays, below).
    mockParams.value = { id: SHOP_ID, amount: e18(950) };
  });

  it('signs a ticket for exactly this order and shows it as a QR for EthPay', async () => {
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(mockOrder.calls).toEqual([{ entryId: SHOP_ID, network: mockNetwork, shop: CONTRACT, till: 1, token: JPYC, amount: 950n * 10n ** 18n, uses: [], payer: null }]);
    expect(screen.getByText(/EthPay で読み取ってください/)).toBeTruthy();
    expect(screen.getByText(/お客さまの支払いを待っています/)).toBeTruthy();
  });

  it('an order with coupons names the customer who may pay it, read from their QR (audit L19)', async () => {
    const CUSTOMER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
    mockParams.value = { id: SHOP_ID, amount: e18(950), uses: '2x1' };
    mockOrder.made = { ...payload, ticket: { ...payload.ticket, payer: CUSTOMER }, text: 'ethpay:pay?v=1&test' };
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText(/クーポンが付く会計です/)).toBeTruthy();
    expect(mockOrder.calls).toHaveLength(0);
    await press(screen.getByText('お客さまのQRを読み取る'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/scan', params: { want: 'address' } });
    await act(async () => mockScanned.address({ kind: 'address', address: CUSTOMER }));
    await act(async () => {});
    expect(mockOrder.calls).toEqual([{ entryId: SHOP_ID, network: mockNetwork, shop: CONTRACT, till: 1, token: JPYC, amount: 950n * 10n ** 18n, uses: [{ kind: 2, amount: 1n }], payer: CUSTOMER }]);
    expect(screen.getByText(/0x7099・・・79C8 だけが払えます/)).toBeTruthy();
  });

  it('an order that gives coupons by the shop’s rules asks too; the person at the register may go on without', async () => {
    mockView.value = { ...viewOf(onChain()), data: { verified: true, shop: onChain(), rules: [{ kind: 1, min: 1n, per: 0n, fixedAmount: 1n, each: 0n, cap: 0n }] } };
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText(/クーポンが付く会計です/)).toBeTruthy();
    await press(screen.getByText('読み取らずにQRを出す'));
    expect(mockOrder.calls).toEqual([expect.objectContaining({ payer: null })]);
    expect(screen.getByText(/EthPay で読み取ってください/)).toBeTruthy();
  });

  it('says 受け取りました only when the contract’s own record has the order', async () => {
    mockOrder.watch = { phase: 'checking', order: { amount: 1n, blockNumber: 5n, till: 1, seq: 4 }, paid: null, offline: false, single: false, confirmations: null, gone: false, othersPaid: [] };
    const first = await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText('支払いを確かめています')).toBeTruthy();
    expect(screen.queryByText('受け取りました')).toBeNull();
    await first.unmount();

    mockOrder.watch = { phase: 'paid', order: { amount: 950n * 10n ** 18n, blockNumber: 5n, till: 1, seq: 4 }, paid: null, offline: false, single: false, confirmations: null, gone: false, othersPaid: [] };
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText('受け取りました')).toBeTruthy();
    expect(screen.getByText(/会計 4 番・端末 1/)).toBeTruthy();
  });

  it('a payment in a block, but not under enough of them, is said as still being checked (audit L20)', async () => {
    mockOrder.watch = { phase: 'checking', order: { amount: 950n * 10n ** 18n, blockNumber: 5n, till: 1, seq: 4 }, paid: null, offline: false, single: false, confirmations: { have: 1, need: 2 }, gone: false, othersPaid: [] };
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText('支払いが届きました。確かめています（1 / 2）')).toBeTruthy();
    expect(screen.queryByText('受け取りました')).toBeNull();
  });

  it('says so in red when a payment it said was received went away', async () => {
    mockOrder.watch = { phase: 'paid', order: { amount: 950n * 10n ** 18n, blockNumber: 5n, till: 1, seq: 4 }, paid: null, offline: false, single: false, confirmations: null, gone: true, othersPaid: [] };
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText(/さっきの支払いが取り消されました/)).toBeTruthy();
  });

  it('a ticket that is paid is done with as soon as it is seen paid, however the screen is left', async () => {
    await act(async () => shopSession.open(SHOP_ID, shop()));
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(shopSession.get().issued.map((t) => t.id)).toEqual([77n]);
    mockOrder.watch = { phase: 'paid', order: { amount: 950n * 10n ** 18n, blockNumber: 5n, till: 1, seq: 4 }, paid: null, offline: false, single: false, confirmations: null, gone: false, othersPaid: [] };
    // (Anything that draws the screen again: here, the register's own state.)
    await act(async () => shopSession.setUses({}));
    await act(async () => {});
    // Not waiting for 「つぎの会計へ」: the next order must never find this ticket again.
    expect(shopSession.get().issued).toEqual([]);
  });

  it('shows a payment made on an earlier QR, lets the person at the register take it for this order, and forgets it when the screen is left', async () => {
    await act(async () => shopSession.open(SHOP_ID, shop()));
    await act(async () => shopSession.issue({ id: 70n, deadline: 1_900_000_000, amount: 950n * 10n ** 18n, till: 1 }));
    mockOrder.watch = { phase: 'waiting', order: null, paid: null, offline: false, single: false, confirmations: null, gone: false, othersPaid: [{ id: 70n, amount: 950n * 10n ** 18n }] };
    const view = await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText(/前に出したQRコードで、支払いがありました：950 JPYC/)).toBeTruthy();
    expect(screen.queryByText('受け取りました')).toBeNull();
    await press(screen.getByText('この支払いで会計をすませる'));
    expect(screen.getByText('受け取りました')).toBeTruthy();
    expect(screen.getByText('前に出したQRコードでの支払いです')).toBeTruthy();
    await view.unmount();
    // The earlier ticket is done with; this order's own ticket was not paid and can still be: it stays watched.
    expect(shopSession.get().issued.map((t) => t.id)).toEqual([77n]);
  });

  it('a payment on a QR of an order before this one is shown, but is not offered as this customer’s', async () => {
    await act(async () => shopSession.open(SHOP_ID, shop()));
    await act(async () => shopSession.issue({ id: 70n, deadline: 1_900_000_000, amount: 950n * 10n ** 18n, till: 1 }));
    await act(async () => shopSession.nextOrder());
    mockOrder.watch = { phase: 'waiting', order: null, paid: null, offline: false, single: false, confirmations: null, gone: false, othersPaid: [{ id: 70n, amount: 950n * 10n ** 18n }] };
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText(/前の会計のQRコードです/)).toBeTruthy();
    expect(screen.queryByText('この支払いで会計をすませる')).toBeNull();
  });

  it('says so when the record under this order’s number is not this order’s payment', async () => {
    mockOrder.watch = { phase: 'mismatch', order: { amount: 1n, blockNumber: 5n, till: 2, seq: 4 }, paid: null, offline: false, single: false, confirmations: null, gone: false, othersPaid: [] };
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText('受け取っていません')).toBeTruthy();
    expect(screen.queryByText('受け取りました')).toBeNull();
  });

  it('keeps the screen on while its QR can be paid, until a minute past its deadline; not when paid, run out or before the QR (audit A2-L71, D147)', async () => {
    const first = await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText(/お客さまの支払いを待っています/)).toBeTruthy();
    expect(mockAwake.until).toBe(1_800_000_600 * 1000 + 60_000);
    await first.unmount();
    expect(mockAwake.until).toBeNull();

    for (const phase of ['paid', 'expired', 'mismatch'] as const) {
      mockOrder.watch = { phase, order: { amount: 950n * 10n ** 18n, blockNumber: 5n, till: 1, seq: 4 }, paid: null, offline: false, single: false, confirmations: null, gone: false, othersPaid: [] };
      const view = await renderWithTheme(<PayScreen />);
      await act(async () => {});
      expect(mockAwake.until).toBeNull();
      await view.unmount();
    }

    // Asking who pays, before any QR: the screen goes dark as usual.
    mockOrder.watch = { phase: 'waiting', order: null, paid: null, offline: false, single: false, confirmations: null, gone: false, othersPaid: [] };
    mockParams.value = { id: SHOP_ID, amount: e18(950), uses: '2x1' };
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText(/クーポンが付く会計です/)).toBeTruthy();
    expect(mockAwake.until).toBeNull();
    // Several renders: slow when the machine is busy.
  }, 15_000);

  it('makes a new ticket for the same order once the old one has run out', async () => {
    mockOrder.watch = { phase: 'expired', order: null, paid: null, offline: false, single: false, confirmations: null, gone: false, othersPaid: [] };
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText('期限が切れました')).toBeTruthy();
    await press(screen.getByText('QRコードを出し直す'));
    expect(mockOrder.calls).toHaveLength(2);
  });

  it('refuses an order with coupons the shop does not take at the register, and says so when the phone has no key', async () => {
    mockParams.value = { id: SHOP_ID, amount: e18(950), uses: '1x1' };
    const first = await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText('お支払いの内容がありません。')).toBeTruthy();
    expect(mockOrder.calls).toHaveLength(0);
    await first.unmount();

    mockParams.value = { id: SHOP_ID, amount: e18(950) };
    mockOrder.made = null;
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText(/署名の鍵がありません/)).toBeTruthy();
  });

  it('makes no QR when the payout is not the one this phone agreed to (audit R2-L15)', async () => {
    setShop(shop({ contract: { address: CONTRACT, till: 1, role: 'owner', owner: ME, payout: ME } }));
    mockView.value = viewOf(onChain({ payout: '0xBad0000000000000000000000000000000000baD' }));
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(mockOrder.calls).toHaveLength(0);
    expect(screen.getByText(/いま：0xBad0000000000000000000000000000000000baD/)).toBeTruthy();
  });

  it('makes no QR for a shop whose owner and payout were never confirmed on this phone (audit R2-L15)', async () => {
    setShop(shop({ contract: { address: CONTRACT, till: 1, role: 'staff' } }));
    mockParams.value = { id: SHOP_ID, amount: e18(950) };
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(mockOrder.calls).toHaveLength(0);
    expect(screen.getByText(new RegExp(`まだ確かめていません。確かめるまで、会計を止めます。\\s+持ち主：${ME}\\s+届け先：${ME}`))).toBeTruthy();
  });

  it('makes no QR without the chain clock, or when it is far from the phone clock, and says which (audit L21)', async () => {
    mockParams.value = { id: SHOP_ID, amount: e18(950) };
    mockOrder.fails = new OrderNotMade('clock');
    const first = await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText(/スマホの時計が、チェーンの時刻と大きくずれています/)).toBeTruthy();
    expect(screen.queryByText(/署名の鍵がありません/)).toBeNull();
    await first.unmount();

    mockOrder.fails = new OrderNotMade('offline');
    await renderWithTheme(<PayScreen />);
    await act(async () => {});
    expect(screen.getByText(/QRコードを作れませんでした/)).toBeTruthy();
    mockOrder.fails = undefined;
    await press(screen.getByText('QRコードを出し直す'));
    expect(screen.getByText(/EthPay で読み取ってください/)).toBeTruthy();
  });
});

describe('お店に支払う, the customer’s screen', () => {
  const ready = (over: Partial<Ready> = {}): PayCheck => ({
    kind: 'ready',
    ready: {
      network: mockNetwork as never,
      token: mockTokens[1] as never,
      view: { name: 'ことり珈琲', payout: ME, closed: false, accepted: true, tillSigner: TILL, paid: false, rules: [], kinds: [], held: new Map(), payerHasCode: false, now: 1_800_000_000 },
      reward: [{ kind: 1, amount: 1n }],
      kinds: new Map([[1, kind(1, 'スタンプ')], [2, kind(2, '100円引き')]]),
      known: undefined,
      lookalike: undefined,
      route: 'approve',
      permit: null,
      allowance: 0n,
      ...over,
    },
  });

  it('offers nothing to swipe while the shop is being checked, or when the order is refused', async () => {
    const first = await renderWithTheme(<ShopPayScreen />);
    expect(screen.getByText('お店を確かめています')).toBeTruthy();
    expect(screen.queryByText('スワイプで支払う')).toBeNull();
    await first.unmount();

    mockPay.check = { kind: 'refused', reason: 'signature', name: 'ことり珈琲' };
    await renderWithTheme(<ShopPayScreen />);
    expect(screen.getByText('払えません')).toBeTruthy();
    expect(screen.getByText(/お店に登録された端末のものではありません/)).toBeTruthy();
    expect(screen.queryByText('スワイプで支払う')).toBeNull();
  });

  it('shows the shop, that it is new to this wallet, the amount, the coupons in and out, and who gets the fee', async () => {
    mockPay.check = ready();
    await renderWithTheme(<ShopPayScreen />);
    expect(screen.getByText('ことり珈琲')).toBeTruthy();
    expect(screen.getByText(/はじめて払うお店です/)).toBeTruthy();
    expect(screen.getByLabelText('950 JPYC')).toBeTruthy();
    expect(screen.getByText(/この支払いで使うクーポン/)).toBeTruthy();
    expect(screen.getByText('100円引き')).toBeTruthy();
    expect(screen.getByText('もらえる予定のクーポン')).toBeTruthy();
    expect(screen.getByText('スタンプ')).toBeTruthy();
    expect(screen.getByText(/ネットワーク手数料.*運営は受け取りません/)).toBeTruthy();
    // The allowance is said in plain words, for exactly the amount.
    expect(screen.getByText(/取引を 2 回送ります.*ちょうど 950 JPYC を動かす許可/)).toBeTruthy();
    expect(screen.getByText('スワイプで支払う')).toBeTruthy();
  });

  it('warns when a name the wallet knows is at another address', async () => {
    mockPay.check = ready({ lookalike: { chainId: 31337, address: '0x3333333333333333333333333333333333333333', name: 'ことり珈琲', firstAt: 1, lastAt: 1, count: 2 } });
    await renderWithTheme(<ShopPayScreen />);
    expect(screen.getByText(/同じ名前のお店に、別のアドレス.*にせのお店かもしれません/)).toBeTruthy();
  });

  it('says a known shop is known', async () => {
    mockPay.check = ready({ known: { chainId: 31337, address: CONTRACT, name: 'ことり珈琲', firstAt: 1, lastAt: 1, count: 4 } });
    await renderWithTheme(<ShopPayScreen />);
    expect(screen.getByText('前に 4 回払ったお店です')).toBeTruthy();
  });

  it('says the name a shop had when it was paid before under another, in red, and shows no mark (audit L18)', async () => {
    mockPay.check = ready({ formerName: 'やさしい店' });
    await renderWithTheme(<ShopPayScreen />);
    expect(screen.getByText(/前は『やさしい店』という名前でした。/)).toBeTruthy();
    expect(screen.getByText('前に払った時とは、名前がちがいます')).toBeTruthy();
    expect(screen.queryByText(/回払ったお店です/)).toBeNull();
  });

  it('after the payment shows what was paid and the coupons that came', async () => {
    mockPay.check = ready();
    mockPay.phase = { kind: 'done', hash: `0x${'cd'.repeat(32)}`, outcome: { payer: ME, coupons: [{ kind: 1, amount: 1n }], couponsSkipped: false } };
    await renderWithTheme(<ShopPayScreen />);
    expect(screen.getByText('支払いました')).toBeTruthy();
    expect(screen.getByText('もらったクーポン')).toBeTruthy();
    expect(screen.getByText('クーポンを見る')).toBeTruthy();
  });

  it('when only the allowance is out and slow, does not say the payment was sent, and keeps the swipe', async () => {
    mockPay.check = ready();
    mockPay.phase = { kind: 'slow', hash: `0x${'cd'.repeat(32)}`, step: 'allow' };
    await renderWithTheme(<ShopPayScreen />);
    expect(screen.getByText(/支払いは、まだ済んでいません/)).toBeTruthy();
    expect(screen.getByText('スワイプで支払う')).toBeTruthy();
    expect(screen.queryByText('送りました')).toBeNull();
    expect(screen.queryByText('支払いました')).toBeNull();
  });

  it('when the payment itself is out and slow, says so and offers to look again, not to pay again', async () => {
    mockPay.check = ready();
    mockPay.phase = { kind: 'slow', hash: `0x${'cd'.repeat(32)}`, step: 'pay' };
    await renderWithTheme(<ShopPayScreen />);
    expect(screen.getByText('送りました')).toBeTruthy();
    expect(screen.getByText('もう一度たしかめる')).toBeTruthy();
    expect(screen.queryByText('スワイプで支払う')).toBeNull();
  });

  it('a payment held by geth behind the account\'s earlier transaction says it waits, not 送れませんでした (D161)', async () => {
    mockPay.check = ready();
    mockPay.phase = { kind: 'failed', reason: 'send', step: 'pay', turn: true };
    const first = await renderWithTheme(<ShopPayScreen />);
    expect(screen.getByText('前の取引が入るのを待っています')).toBeTruthy();
    expect(screen.queryByText(/送れませんでした/)).toBeNull();
    await first.unmount();

    mockPay.phase = { kind: 'failed', reason: 'send', step: 'pay' };
    await renderWithTheme(<ShopPayScreen />);
    expect(screen.getByText(/送れませんでした/)).toBeTruthy();
    expect(screen.queryByText('前の取引が入るのを待っています')).toBeNull();
  });

  it('never calls a coupon anything but a coupon', async () => {
    mockPay.check = ready();
    await renderWithTheme(<ShopPayScreen />);
    expect(shownText()).not.toMatch(/NFT|トークン化|売る|出品/);
  });
});

describe('making a shop', () => {
  it('making an お店 is its own screen: it says a contract is put on the chain, and goes on to the screen that puts it there', async () => {
    mockParams.value = { kind: 'shop' };
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.getByText('お店をつくる')).toBeTruthy();
    expect(screen.getByText(/お店のコントラクトを、チェーンに 1 つ置きます/)).toBeTruthy();
    // The two kinds are not chosen between here any more.
    expect(screen.queryByText('お店の形')).toBeNull();
    await act(async () => {
      fireEvent.changeText(screen.getByLabelText('お店の名前'), 'ことり珈琲');
    });
    await press(screen.getByLabelText('JPYC'));
    await press(screen.getByText('つぎへ'));
    expect(mockRouter.replace).toHaveBeenCalledWith({ pathname: '/register/open', params: { name: 'ことり珈琲', token: 'local:JPYC' } });
  });

  it('the settings of a contract shop lead to its contract, and do not offer the hand-sent coupon or another token', async () => {
    await renderWithTheme(<ShopSetupScreen />);
    expect(screen.getByText('お店の設定')).toBeTruthy();
    expect(screen.getByText(/コントラクト（名前・端末・記録）/)).toBeTruthy();
    // The coupons are one tap from the settings, and so is the screen shown to customers.
    await press(screen.getByLabelText(/^クーポン（ポイントやスタンプも）/));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/register/coupons', params: { id: SHOP_ID } });
    await press(screen.getByText('レジをひらく'));
    expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/register', params: { id: SHOP_ID } });
    expect(screen.queryByText('支払いのあと')).toBeNull();
    expect(screen.queryByLabelText(/受け取るトークン .* を変える/)).toBeNull();
  });
});
