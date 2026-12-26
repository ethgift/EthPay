import { act, fireEvent, screen } from '@testing-library/react-native';
import type { Address } from 'viem';

import CouponShopsScreen from '@/app/coupons/index';
import CustomerCouponsScreen from '@/app/coupons/shop';
import ContractScreen from '@/app/register/contract';
import OwnerCouponsScreen from '@/app/register/coupons';
import JoinShopScreen from '@/app/register/join';
import OpenShopScreen from '@/app/register/open';
import ShopRecordsScreen from '@/app/register/records';
import type { TxRequest } from '@/core/chain/fees';
import { shopAddressOf, type Kind, type Rule, type ShopOnChain } from '@/core/shop/contract/chain';
import type { KnownShop } from '@/core/shop/contract/known';
import { encodeJoin } from '@/core/shop/contract/payload';
import type { Shop, ShopEntry } from '@/core/shop/shop';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import type { ChainRead, ScanResult, ShopView } from '@/wallet/shopChain';

/**
 * The owner's and the customer's other screens of a contract shop
 * (docs/SHOP_CONTRACT.md), drawn with stand-ins for the chain and the
 * keys: that each shows what the contract says, and that each button asks
 * the contract for exactly the change it names.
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
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
const mockToast = { show: jest.fn() };
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (text: string) => mockToast.show(text) }) }));

const SHOP_ID = '1111111111111111';
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const CONTRACT = '0x1111111111111111111111111111111111111111' as Address;
const TILL = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const STAFF = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const FRIEND = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as Address;

const mockShops = { list: [] as ShopEntry[], listeners: new Set<() => void>() };
const mockKnown = { list: [] as KnownShop[], listeners: new Set<() => void>() };
jest.mock('@/wallet/protectedStores', () => ({
  getShopsStore: () => ({
    get: (): ShopEntry[] => mockShops.list,
    tampered: () => false,
    held: (): string[] => [],
    update(fn: (v: ShopEntry[]) => ShopEntry[]) {
      mockShops.list = fn(mockShops.list);
      mockShops.listeners.forEach((l) => l());
      return mockShops.list;
    },
    subscribe(l: () => void) {
      mockShops.listeners.add(l);
      return () => mockShops.listeners.delete(l);
    },
  }),
  getKnownShopsStore: () => ({
    get: (): KnownShop[] => mockKnown.list,
    tampered: () => false,
    update(fn: (v: KnownShop[]) => KnownShop[]) {
      mockKnown.list = fn(mockKnown.list);
      mockKnown.listeners.forEach((l) => l());
      return mockKnown.list;
    },
    subscribe(l: () => void) {
      mockKnown.listeners.add(l);
      return () => mockKnown.listeners.delete(l);
    },
  }),
}));
jest.mock('@/store/settings', () => ({ useSetting: () => [true, jest.fn()] }));
// (The app's database is not there in a test: what the transaction hook keeps is kept nowhere.)
jest.mock('@/wallet/appDriver', () => ({ driverPersists: () => false, appDriver: () => ({ get: () => null, set: () => {}, delete: () => {} }) }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { accounts: [{ id: 'a1', address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', name: 'わたし' }], activeId: 'a1', wallets: [] } }),
}));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => 'パスワード認証' }));
jest.mock('@/wallet/tokenPicture', () => ({ useTokenPicture: () => null }));
jest.mock('@/wallet/features', () => ({ SHOP: true, SHOP_CONTRACT: true, COUPON_HANDOVER: true, AI_EXTENSIONS: false, REPORT_CONTACT: null }));

const mockNetwork = { id: 'local', name: 'ローカル（開発用）', chain: { id: 31337 }, rpcs: ['http://127.0.0.1:8545'] };
const mockTokens = [
  { id: 'local:ETH', network: 'local', symbol: 'ETH', note: '', decimals: 18, address: null, mark: 'Ξ' },
  { id: 'local:JPYC', network: 'local', symbol: 'JPYC', note: '', decimals: 18, address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', mark: '¥' },
];
const mockClient = { getCode: jest.fn(async () => '0x'), getBlockNumber: jest.fn(async () => 100n), getBlock: jest.fn(async () => ({ timestamp: 1_800_000_000n })) };
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [mockNetwork, jest.fn()], useTokens: () => mockTokens, getClient: () => mockClient }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => mockTokens, shownTokens: () => mockTokens }));
jest.mock('@/wallet/extensionState', () => ({ networkOfChain: (chainId: number) => (chainId === 31337 ? mockNetwork : null) }));
jest.mock('@/core/tokens/registry', () => ({ ...jest.requireActual('@/core/tokens/registry'), nativeToken: () => mockTokens[0] }));
const mockKeys = { adopted: [] as string[], replaced: 0 };
// A QR code stands in as the text it carries.
jest.mock('@/components/wallet/QrCode', () => {
  const { Text } = jest.requireActual('react-native') as typeof import('react-native');
  return { QrCode: ({ value }: { value: string }) => <Text testID="qr">{value}</Text> };
});
const qrText = () => String(screen.getByTestId('qr').props.children);
jest.mock('@/wallet/tillKeys', () => ({
  PENDING_TILL: 'pending',
  OPENING_TILL: 'opening',
  ensureTillKey: jest.fn(async () => '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'),
  // A new key each time the join screen asks (audit L23); the same address here, so that the contract can list it.
  replaceTillKey: jest.fn(async () => {
    mockKeys.replaced += 1;
    return '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
  }),
  adoptTillKey: jest.fn(async (from: string, id: string) => {
    mockKeys.adopted.push(`${from}>${id.length}`);
    return '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
  }),
  deleteTillKey: jest.fn(async () => {}),
}));

const kind = (id: number, name: string, over: Partial<Kind> = {}): Kind => ({ id, name, transferable: false, stopped: false, expiresAt: 0, ...over });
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
  kinds: [kind(1, 'スタンプ'), kind(2, '100円引き', { transferable: true })],
  orderCount: 3,
  menu: { version: 0, block: 0n, hash: `0x${'00'.repeat(32)}` },
  ...over,
});
const e18 = (n: number) => BigInt(n) * 10n ** 18n;
const rule: Rule = { kind: 1, min: e18(300), per: 0n, fixedAmount: 1n, each: 0n, cap: 0n };

const mockChain: {
  view: ChainRead<ShopView>;
  mine: Address | null;
  scanned: Partial<Record<ScanResult['kind'], (r: ScanResult) => void>>;
  factoryMade: boolean;
  shop: ShopOnChain;
  held: Map<number, bigint>;
  paid: unknown[];
  predicted?: Address;
} = { view: { data: null, status: 'loading', refresh: jest.fn() }, mine: TILL, scanned: {}, factoryMade: true, shop: onChain(), held: new Map(), paid: [] };
jest.mock('@/wallet/shopChain', () => ({
  ...jest.requireActual('@/wallet/shopChain'),
  useShopView: () => mockChain.view,
  useTillAddress: () => mockChain.mine,
  useScanned: (k: ScanResult['kind'], take: (r: ScanResult) => void) => {
    mockChain.scanned[k] = take;
  },
}));
jest.mock('@/core/shop/contract/chain', () => ({
  ...jest.requireActual('@/core/shop/contract/chain'),
  isFactoryShop: async () => mockChain.factoryMade,
  // What the RPC says; by default the address the phone works out itself.
  predictShop: async (_c: unknown, chainId: number, owner: Address, salt: `0x${string}`) =>
    mockChain.predicted ?? (jest.requireActual('@/core/shop/contract/chain') as typeof import('@/core/shop/contract/chain')).shopAddressOf(chainId, owner, salt),
  readShop: async () => mockChain.shop,
  readCoupons: async () => mockChain.held,
  readPaid: async () => mockChain.paid,
}));

/** Every transaction a screen asks for, and how it went. */
const mockTx: { asked: { tx: TxRequest; ask: string | null }[]; ok: boolean; noEvent?: boolean } = { asked: [], ok: true };
/** The factory's ShopCreated, as a transaction that makes a shop logs it (unless the test says it does not). */
function mockLogsOf(tx: TxRequest) {
  const viem = jest.requireActual('viem') as typeof import('viem');
  const { shopFactoryAbi } = jest.requireActual('@/core/shop/contract/abi') as typeof import('@/core/shop/contract/abi');
  const chain = jest.requireActual('@/core/shop/contract/chain') as typeof import('@/core/shop/contract/chain');
  if (mockTx.noEvent || tx.to !== chain.factoryFor(31337) || !tx.data) return [];
  const { args } = viem.decodeFunctionData({ abi: shopFactoryAbi, data: tx.data });
  const shop = chain.shopAddressOf(31337, tx.from, args[1] as `0x${string}`)!;
  const topics = viem.encodeEventTopics({ abi: shopFactoryAbi, eventName: 'ShopCreated', args: { shop, owner: tx.from } });
  return [{ address: tx.to, topics, data: '0x', blockNumber: 42n, transactionHash: `0x${'ab'.repeat(32)}`, logIndex: 0, blockHash: `0x${'cd'.repeat(32)}`, transactionIndex: 0, removed: false }];
}
jest.mock('@/wallet/shopTx', () => {
  const { useState } = jest.requireActual('react') as typeof import('react');
  return {
    ...jest.requireActual('@/wallet/shopTx'),
    useFeeQuote: (_n: unknown, tx: unknown) => ({ fee: tx ? { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n } : null, error: false }),
    useShopTx: () => {
      const [phase, setPhase] = useState<{ kind: string; hash?: string }>({ kind: 'idle' });
      return {
        phase,
        reset: () => {},
        run: async (tx: TxRequest, ask: string | null) => {
          mockTx.asked.push({ tx, ask });
          if (!mockTx.ok) {
            setPhase({ kind: 'failed' });
            return { ok: false, reason: 'send' };
          }
          setPhase({ kind: 'done', hash: '0xab' });
          return { ok: true, hash: '0xab', logs: mockLogsOf(tx), blockNumber: 42n };
        },
      };
    },
  };
});

const shop = (over: Partial<Shop> = {}): Shop => ({
  version: 1,
  name: 'ことり珈琲',
  chainId: 31337,
  token: JPYC,
  items: [{ id: 'aaaaaaaa', name: 'コーヒー', price: e18(450).toString() }],
  contract: { address: CONTRACT, till: 1, role: 'owner', offs: { '2': e18(100).toString() }, owner: ME, payout: ME },
  locked: false,
  ...over,
});
const viewOf = (s: ShopOnChain | null, rules: Rule[] = [], verified = true): ChainRead<ShopView> => ({ data: { verified, shop: s, rules }, status: 'ok', refresh: jest.fn() });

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
const swipe = (label: string) => swipeToConfirm(label);
const settle = () => act(async () => {});
const lastTx = () => mockTx.asked[mockTx.asked.length - 1];
/** The four-byte name of the function a transaction calls. */
const selector = (tx: TxRequest) => tx.data?.slice(0, 10);

beforeEach(() => {
  jest.clearAllMocks();
  mockShops.list = [{ id: SHOP_ID, shop: shop(), createdAt: 0, updatedAt: 0 }];
  mockKnown.list = [];
  mockParams.value = { id: SHOP_ID };
  Object.assign(mockChain, { view: viewOf(onChain(), [rule]), mine: TILL, scanned: {}, factoryMade: true, shop: onChain(), held: new Map(), paid: [] });
  mockTx.asked = [];
  mockTx.ok = true;
  mockTx.noEvent = false;
  mockChain.predicted = undefined;
  mockKeys.adopted = [];
  mockKeys.replaced = 0;
});

describe('お店のコントラクト', () => {
  it('shows what the contract says, once the factory has confirmed it', async () => {
    await renderWithTheme(<ContractScreen />);
    expect(screen.getByText(/本物のお店のコントラクトです/)).toBeTruthy();
    expect(screen.getByText(CONTRACT)).toBeTruthy();
    // Once among the contract's facts, once on the way to the records.
    expect(screen.getAllByText('3 件')).toHaveLength(2);
    expect(screen.getByText('端末 1（この端末）')).toBeTruthy();
  });

  it('says so, and offers no settings, for a contract the factory did not make', async () => {
    mockChain.view = viewOf(null, [], false);
    mockShops.list = [{ id: SHOP_ID, shop: shop({ contract: { address: CONTRACT, till: 1, role: 'staff' } }), createdAt: 0, updatedAt: 0 }];
    await renderWithTheme(<ContractScreen />);
    expect(screen.getByText(/確かめられませんでした。このお店では、会計をしないでください/)).toBeTruthy();
    expect(screen.queryByText('店員の端末を足す')).toBeNull();
  });

  it('lets the owner finish a shop that was saved but never reached the chain', async () => {
    mockChain.view = viewOf(null, [], false);
    mockShops.list = [{ id: SHOP_ID, shop: shop({ contract: { address: CONTRACT, till: 1, role: 'owner', salt: `0x${'ab'.repeat(32)}` } }), createdAt: 0, updatedAt: 0 }];
    await renderWithTheme(<ContractScreen />);
    await press(screen.getByText('お店を置く'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/register/open', params: { id: SHOP_ID } });
  });

  it('offers nothing to change to an account that is not the owner, or to a staff phone', async () => {
    mockChain.view = viewOf(onChain({ owner: FRIEND }), []);
    const first = await renderWithTheme(<ContractScreen />);
    expect(screen.getByText(/いまのアカウントは、このお店の持ち主ではありません/)).toBeTruthy();
    expect(screen.queryByText('店員の端末を足す')).toBeNull();
    expect(screen.queryByText('メニューを公開する')).toBeNull();
    await first.unmount();

    mockChain.view = viewOf(onChain(), []);
    mockShops.list = [{ id: SHOP_ID, shop: shop({ contract: { address: CONTRACT, till: 1, role: 'staff' } }), createdAt: 0, updatedAt: 0 }];
    await renderWithTheme(<ContractScreen />);
    expect(screen.getByText(/この端末は、店員の端末（端末 1）です/)).toBeTruthy();
    expect(screen.queryByText('メニューを公開する')).toBeNull();
  });

  it('registers a staff phone that was scanned under the next free number, then shows the QR for it', async () => {
    await renderWithTheme(<ContractScreen />);
    await press(screen.getByText('店員の端末を足す'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/scan', params: { want: 'till' } });
    await act(async () => mockChain.scanned.till?.({ kind: 'till', signer: STAFF, challenge: '0123456789abcdef' }));
    expect(screen.getByText('端末 2 として登録します。')).toBeTruthy();
    await type(screen.getByLabelText(/名前（なくてもよい/), 'ホール');
    await press(screen.getByText('つぎへ'));
    expect(await screen.findByText(/ネットワーク手数料.*運営は受け取りません/)).toBeTruthy();
    await swipe('スワイプで登録する');
    // setTill(2, staff)
    expect(lastTx().tx).toMatchObject({ from: ME, to: CONTRACT, value: 0n });
    expect(lastTx().tx.data).toContain(STAFF.slice(2).toLowerCase());
    expect(lastTx().ask).toBe('店員の端末を、端末 2 として登録します。');
    expect(mockShops.list[0].shop.contract?.tillNames).toEqual({ '2': 'ホール' });
    expect(await screen.findByText('店員の端末で読み取る')).toBeTruthy();
    // The shop's QR answers the staff phone's own, and says whose shop it is to be compared (audit L23).
    expect(qrText()).toBe(`ethpay:join?v=1&c=31337&s=${CONTRACT}&n=2&k=0123456789abcdef`);
    expect(screen.getByText(/持ち主：0xf39F d6e5 … fFb9 2266/)).toBeTruthy();
  });

  it('offers to register this phone when the contract does not list it', async () => {
    mockChain.mine = STAFF;
    await renderWithTheme(<ContractScreen />);
    expect(screen.getByText(/端末 1 として登録されていません/)).toBeTruthy();
    await press(screen.getByText('この端末を登録する'));
    await swipe('スワイプで登録する');
    expect(lastTx().tx.data).toContain(STAFF.slice(2).toLowerCase());
  });

  it('asks before publishing the menu, and says it cannot be taken back', async () => {
    await renderWithTheme(<ContractScreen />);
    await press(screen.getByLabelText(/メニューを公開する/));
    expect(screen.getByText(/だれでも読めて、あとから消せません/)).toBeTruthy();
    await swipe('スワイプで公開する');
    expect(lastTx().ask).toBe('お店のメニューを、チェーンに公開します。');
    expect(mockShops.list[0].shop.contract?.menuVersion).toBe(1);
  });

  it('closes the shop with one transaction', async () => {
    await renderWithTheme(<ContractScreen />);
    await act(async () => {
      fireEvent(screen.getByLabelText('支払いを受けつけない'), 'valueChange', true);
    });
    if (!screen.queryByText('お店を閉じますか？')) await press(screen.getByLabelText('支払いを受けつけない'));
    expect(screen.getByText('お店を閉じますか？')).toBeTruthy();
    await swipe('スワイプで閉じる');
    expect(lastTx().tx.to).toBe(CONTRACT);
  });

  it('shows a waiting change of the payout or the owner in red and in full, and lets the owner take it back (audit L17)', async () => {
    const ATTACKER = '0xBad0000000000000000000000000000000000baD';
    mockChain.view = viewOf(onChain({ pendingPayout: ATTACKER, payoutReadyAt: 1_800_000_000, pendingOwner: ATTACKER, ownerReadyAt: 1_800_000_000 }), [rule]);
    await renderWithTheme(<ContractScreen />);
    expect(screen.getByText(new RegExp(`お金の届け先を、${ATTACKER} に変える手続きが始まっています`))).toBeTruthy();
    expect(screen.getByText(new RegExp(`このお店を、${ATTACKER} に渡す手続きが始まっています`))).toBeTruthy();
    await press(screen.getAllByText('取り消す')[0]);
    expect(screen.getByText('届け先の変更を取り消しますか？')).toBeTruthy();
    await swipe('スワイプで取り消す');
    expect(selector(lastTx().tx)).toBe('0x7881be17'); // cancelPayout()
    expect(lastTx().tx.to).toBe(CONTRACT);
  });

  it('a staff phone sees a waiting change too, with nothing to press', async () => {
    mockShops.list = [{ id: SHOP_ID, shop: shop({ contract: { address: CONTRACT, till: 2, role: 'staff' } }), createdAt: 0, updatedAt: 0 }];
    mockChain.view = viewOf(onChain({ pendingPayout: '0xBad0000000000000000000000000000000000baD', payoutReadyAt: 1_800_000_000 }), [rule]);
    await renderWithTheme(<ContractScreen />);
    expect(screen.getByText(/お金の届け先を、0xBad0000000000000000000000000000000000baD に変える手続きが始まっています/)).toBeTruthy();
    expect(screen.queryByText('取り消す')).toBeNull();
  });
});

describe('クーポン, the owner’s screen', () => {
  it('lists the kinds and the rules in plain words', async () => {
    await renderWithTheme(<OwnerCouponsScreen />);
    expect(screen.getByText('スタンプ')).toBeTruthy();
    expect(screen.getByText(/人に渡せない・期限なし/)).toBeTruthy();
    expect(screen.getByText(/レジで 1 枚 −100 JPYC/)).toBeTruthy();
    expect(screen.getByText('300 JPYC 以上の支払いで、「スタンプ」を 1 枚')).toBeTruthy();
  });

  it('makes a kind that cannot be passed on unless the owner says so, and says it is fixed afterwards', async () => {
    await renderWithTheme(<OwnerCouponsScreen />);
    await press(screen.getByText('種類を足す'));
    await type(screen.getByLabelText(/名前（例/), 'ポイント');
    await press(screen.getByText('つぎへ'));
    expect(await screen.findByText('できない')).toBeTruthy();
    expect(screen.getByText(/作ったあとは、名前・人に渡せるかどうか・期限を変えられません/)).toBeTruthy();
    await swipe('スワイプで作る');
    expect(lastTx().ask).toBe('クーポン「ポイント」を作ります。');
    // addKind(name, transferable = false, expiresAt = 0): the two words after the selector's first argument offset.
    expect(lastTx().tx.data?.slice(10 + 64, 10 + 64 * 3)).toBe('0'.repeat(128));
  });

  it('adds a rule beside the ones there are, as the contract takes them', async () => {
    await renderWithTheme(<OwnerCouponsScreen />);
    await press(screen.getByText('決まりを足す'));
    await press(screen.getByLabelText('100円引き'));
    await type(screen.getByLabelText(/いくら以上の支払いで/), '1000');
    await press(screen.getByText('つぎへ'));
    expect(await screen.findByText('1,000 JPYC 以上の支払いで、「100円引き」を 1 枚')).toBeTruthy();
    await swipe('スワイプで決める');
    expect(lastTx().ask).toBe('クーポンを配る決まりを変えます。');
    expect(lastTx().tx.to).toBe(CONTRACT);
  });

  it('keeps what a coupon takes off at the register on the phone, with no transaction', async () => {
    await renderWithTheme(<OwnerCouponsScreen />);
    await press(screen.getByLabelText(/スタンプ 人に渡せない/));
    await type(screen.getByLabelText(/レジで 1 枚使うと、いくら引くか/), '50');
    await press(screen.getByText('保存する'));
    expect(mockShops.list[0].shop.contract?.offs).toEqual({ '1': e18(50).toString(), '2': e18(100).toString() });
    expect(mockTx.asked).toHaveLength(0);
  });

  it('gives by hand to an address, after asking', async () => {
    await renderWithTheme(<OwnerCouponsScreen />);
    await press(screen.getByLabelText(/スタンプ 人に渡せない/));
    await press(screen.getByText('手で配る'));
    await type(screen.getByLabelText(/相手のアドレス/), FRIEND);
    await type(screen.getByLabelText('枚数'), '3');
    await press(screen.getByText('つぎへ'));
    expect(await screen.findByText('スタンプ × 3')).toBeTruthy();
    await swipe('スワイプで配る');
    expect(lastTx().tx.data).toContain(FRIEND.slice(2).toLowerCase());
  });

  it('never calls a coupon anything else, and offers no price or sale', async () => {
    await renderWithTheme(<OwnerCouponsScreen />);
    expect(screen.queryByText(/NFT|売る|出品|販売/)).toBeNull();
  });
});

describe('お店を置く', () => {
  it('saves the shop with its key before the transaction goes out, and names this wallet as owner and payout', async () => {
    mockShops.list = [];
    mockChain.factoryMade = false;
    mockParams.value = { name: 'ことり珈琲', token: 'local:JPYC' };
    await renderWithTheme(<OpenShopScreen />);
    await settle();
    expect(screen.getByText(/運営は、鍵もお金も手数料も受け取りません/)).toBeTruthy();
    // The name and 8 + 8 characters (audit R2-M3).
    expect(screen.getByText(/あなた（『.+』0xf39F d6e5 … fFb9 2266）/)).toBeTruthy();
    await swipe('スワイプでお店を置く');
    expect(mockKeys.adopted).toEqual(['opening>16']);
    expect(lastTx().ask).toBe('お店「ことり珈琲」のコントラクトを置きます。');
    expect(mockShops.list).toHaveLength(1);
    const salt = mockShops.list[0].shop.contract!.salt!;
    expect(salt).toMatch(/^0x[0-9a-f]{64}$/);
    // At the address worked out on the phone, with who owns it and where its money goes (audit R2-L14).
    expect(mockShops.list[0].shop.contract).toMatchObject({ address: shopAddressOf(31337, ME, salt), till: 1, role: 'owner', fromBlock: 42, owner: ME, payout: ME });
    expect(screen.getByText('お店を置きました')).toBeTruthy();
  });

  it('sends nothing when the RPC names another address than the one worked out on the phone (audit R2-L14)', async () => {
    mockShops.list = [];
    mockChain.factoryMade = false;
    mockChain.predicted = '0xBad0000000000000000000000000000000000baD';
    mockParams.value = { name: 'ことり珈琲', token: 'local:JPYC' };
    await renderWithTheme(<OpenShopScreen />);
    await settle();
    expect(screen.getByText(/この端末で計算したお店のアドレスと合いません/)).toBeTruthy();
    await swipe('スワイプでお店を置く');
    expect(mockTx.asked).toHaveLength(0);
    expect(mockShops.list).toHaveLength(0);
  });

  it('does not say the shop was made when the factory did not log it for this account', async () => {
    mockShops.list = [];
    mockChain.factoryMade = false;
    mockTx.noEvent = true;
    mockParams.value = { name: 'ことり珈琲', token: 'local:JPYC' };
    await renderWithTheme(<OpenShopScreen />);
    await settle();
    await swipe('スワイプでお店を置く');
    expect(screen.queryByText('お店を置きました')).toBeNull();
    expect(screen.getByText(/このお店では、会計をしないでください/)).toBeTruthy();
    expect(mockShops.list[0].shop.contract?.fromBlock).toBeUndefined();
  });

  it('keeps the saved shop when the transaction does not go out, so that it can be finished later', async () => {
    mockShops.list = [];
    mockChain.factoryMade = false;
    mockTx.ok = false;
    mockParams.value = { name: 'ことり珈琲', token: 'local:JPYC' };
    await renderWithTheme(<OpenShopScreen />);
    await settle();
    await swipe('スワイプでお店を置く');
    expect(mockShops.list).toHaveLength(1);
    expect(screen.queryByText('お店を置きました')).toBeNull();
  });
});

describe('お店に加わる', () => {
  beforeEach(() => {
    mockShops.list = [];
    mockParams.value = {};
  });

  /** The random value the join screen's QR carries. */
  const challengeShown = () => /&k=([0-9a-f]{16})$/.exec(qrText())![1];

  it('shows the shop’s owner and payout in full before joining, and only joins a contract that lists this phone', async () => {
    mockChain.shop = onChain({ owner: FRIEND, payout: FRIEND, tills: [{ till: 1, signer: TILL }, { till: 2, signer: STAFF }] });
    await renderWithTheme(<JoinShopScreen />);
    await settle();
    await act(async () => mockChain.scanned.join?.({ kind: 'join', chainId: 31337, shop: CONTRACT, till: 2, challenge: challengeShown() }));
    expect(screen.getByText('このお店に加わりますか？')).toBeTruthy();
    expect(screen.getAllByText(FRIEND).length).toBe(2);
    await press(screen.getByText('加わる'));
    expect(mockKeys.adopted).toEqual(['pending>16']);
    expect(mockShops.list[0].shop).toMatchObject({ name: 'ことり珈琲', token: JPYC, contract: { address: CONTRACT, till: 2, role: 'staff' } });
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/shop');
  });

  it('does not join when the contract lists another phone under that number, or is not a shop contract', async () => {
    await renderWithTheme(<JoinShopScreen />);
    await settle();
    const k = challengeShown();
    await act(async () => mockChain.scanned.join?.({ kind: 'join', chainId: 31337, shop: CONTRACT, till: 1, challenge: k }));
    expect(screen.getByText(/この端末は、まだお店に登録されていません/)).toBeTruthy();
    mockChain.factoryMade = false;
    await act(async () => mockChain.scanned.join?.({ kind: 'join', chainId: 31337, shop: CONTRACT, till: 1, challenge: k }));
    expect(screen.getByText(/本物のお店のコントラクトか、確かめられませんでした/)).toBeTruthy();
    expect(mockShops.list).toHaveLength(0);
  });

  it('puts an owner’s own shop back on the phone by its address, as a till still to be registered', async () => {
    await renderWithTheme(<JoinShopScreen />);
    await settle();
    await type(screen.getByLabelText(/お店のコントラクトのアドレス/), CONTRACT);
    await press(screen.getByText('確かめる'));
    expect(screen.getByText('このお店を、この端末に足しますか？')).toBeTruthy();
    expect(screen.getByText('端末 2（このあと登録します）')).toBeTruthy();
    await press(screen.getByText('足す'));
    // With who owns it and where its money goes, as the chain said when it was added (audit R2-L15).
    expect(mockShops.list[0].shop.contract).toEqual({ address: CONTRACT, till: 2, role: 'owner', owner: ME, payout: ME });
    expect(mockRouter.dismissTo).toHaveBeenCalledWith({ pathname: '/register/contract', params: { id: mockShops.list[0].id } });
  });

  it('does not put back a shop that another account owns', async () => {
    mockChain.shop = onChain({ owner: FRIEND });
    await renderWithTheme(<JoinShopScreen />);
    await settle();
    await type(screen.getByLabelText(/お店のコントラクトのアドレス/), CONTRACT);
    await press(screen.getByText('確かめる'));
    expect(screen.getByText(/いまのアカウントは、このお店の持ち主ではありません/)).toBeTruthy();
    expect(mockShops.list).toHaveLength(0);
  });

  it('the QR this screen reads is the one the owner’s screen shows', () => {
    expect(encodeJoin({ chainId: 31337, shop: CONTRACT, till: 2, challenge: '0123456789abcdef' })).toBe(`ethpay:join?v=1&c=31337&s=${CONTRACT}&n=2&k=0123456789abcdef`);
  });

  it('does not join by a shop’s QR that does not answer this phone’s own (audit L23)', async () => {
    mockChain.shop = onChain({ owner: FRIEND, payout: FRIEND, tills: [{ till: 1, signer: TILL }, { till: 2, signer: STAFF }] });
    await renderWithTheme(<JoinShopScreen />);
    await settle();
    await act(async () => mockChain.scanned.join?.({ kind: 'join', chainId: 31337, shop: CONTRACT, till: 2, challenge: 'ffffffffffffffff' }));
    expect(screen.getByText(/この端末がいま出したQRコードに答えたものではありません/)).toBeTruthy();
    expect(screen.queryByText('このお店に加わりますか？')).toBeNull();
  });

  it('makes a new key for each visit, and puts its QR away once this phone goes on to read the shop’s', async () => {
    await renderWithTheme(<JoinShopScreen />);
    await settle();
    expect(mockKeys.replaced).toBe(1);
    const first = challengeShown();
    await press(screen.getByText('お店のQRを読み取る'));
    expect(screen.queryByTestId('qr')).toBeNull();
    await press(screen.getByText('QRコードを出し直す'));
    await settle();
    expect(mockKeys.replaced).toBe(2);
    expect(challengeShown()).not.toBe(first);
  });
});

describe('会計の記録', () => {
  it('lists the payments the contract recorded, with the till each came from', async () => {
    mockShops.list = [{ id: SHOP_ID, shop: shop({ contract: { address: CONTRACT, till: 1, role: 'owner', tillNames: { '2': 'ホール' }, fromBlock: 90 } }), createdAt: 0, updatedAt: 0 }];
    mockChain.paid = [
      { id: 1n, payer: FRIEND, till: 1, token: JPYC, amount: e18(450), seq: 1, blockNumber: 95n, hash: '0x01' },
      { id: 2n, payer: FRIEND, till: 2, token: JPYC, amount: e18(600), seq: 2, blockNumber: 96n, hash: '0x02' },
    ];
    await renderWithTheme(<ShopRecordsScreen />);
    await settle();
    expect(screen.getByText('600 JPYC')).toBeTruthy();
    expect(screen.getByText(/端末 2（ホール）/)).toBeTruthy();
    expect(screen.getByText(/JPYC の合計：1,050 JPYC/)).toBeTruthy();
    expect(screen.getByText('#2')).toBeTruthy();
  });
});

describe('お店のクーポン, the customer’s screens', () => {
  const known: KnownShop = { chainId: 31337, address: CONTRACT, name: 'ことり珈琲', firstAt: 1, lastAt: 2, count: 2 };

  it('lists the shops this wallet has paid, and keeps hidden ones apart', async () => {
    mockKnown.list = [known, { ...known, address: FRIEND, name: 'かくれ屋', hidden: true }];
    mockParams.value = {};
    await renderWithTheme(<CouponShopsScreen />);
    expect(screen.getByText('ことり珈琲')).toBeTruthy();
    expect(screen.queryByText('かくれ屋')).toBeNull();
    await press(screen.getByText('隠したお店（1）'));
    expect(screen.getByText('かくれ屋')).toBeTruthy();
    await press(screen.getByLabelText('かくれ屋 を戻す'));
    expect(mockKnown.list.find((k) => k.address === FRIEND)?.hidden).toBeUndefined();
  });

  it('shows the coupons held, and hands over only a kind the shop made transferable', async () => {
    mockKnown.list = [known];
    mockParams.value = { chain: '31337', address: CONTRACT };
    mockChain.held = new Map([[1, 4n], [2, 2n]]);
    await renderWithTheme(<CustomerCouponsScreen />);
    await settle();
    expect(screen.getByText('× 4')).toBeTruthy();
    await press(screen.getByLabelText(/スタンプ 4 枚/));
    expect(screen.getByText(/会計のときに、お店の人に/)).toBeTruthy();
    expect(screen.queryByText('人に渡す')).toBeNull();
    await press(screen.getByText('とじる'));

    await press(screen.getByLabelText(/100円引き 2 枚/));
    await press(screen.getByText('人に渡す'));
    await type(screen.getByLabelText(/相手のアドレス/), FRIEND);
    await type(screen.getByLabelText(/枚数/), '3');
    // No more than are held.
    expect(screen.getByText('つぎへ')).toBeDisabled();
    await type(screen.getByLabelText(/枚数/), '2');
    await press(screen.getByText('つぎへ'));
    expect(await screen.findByText(/渡したクーポンは、取り戻せません/)).toBeTruthy();
    await swipe('スワイプで渡す');
    expect(lastTx().tx).toMatchObject({ from: ME, to: CONTRACT, value: 0n });
    // safeTransferFrom(from, to, id, amount, data)
    expect(selector(lastTx().tx)).toBe('0xf242432a');
    expect(lastTx().ask).toBe('クーポン「100円引き」を 2 枚渡します。');
  });

  it('opens no shop the wallet has not paid, and none it hides', async () => {
    mockParams.value = { chain: '31337', address: CONTRACT };
    const first = await renderWithTheme(<CustomerCouponsScreen />);
    expect(screen.getByText('このお店は、見つかりませんでした。')).toBeTruthy();
    await first.unmount();
    mockKnown.list = [{ ...known, hidden: true }];
    await renderWithTheme(<CustomerCouponsScreen />);
    expect(screen.getByText('あなたが隠したお店です。')).toBeTruthy();
  });

  it('hides a shop from the list', async () => {
    mockKnown.list = [known];
    mockParams.value = { chain: '31337', address: CONTRACT };
    await renderWithTheme(<CustomerCouponsScreen />);
    await settle();
    await press(screen.getByText('このお店を隠す'));
    await press(screen.getByText('隠す'));
    expect(mockKnown.list[0].hidden).toBe(true);
  });
});
