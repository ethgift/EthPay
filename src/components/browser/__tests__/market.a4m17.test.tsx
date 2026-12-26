/**
 * A4-M17 and A4-M18 (the security review of 2026-12-23) on the sheet: OpenSea's bulk transfer, and an order at Seaport
 * that takes the owner's NFTs, said 「このサイトの操作を実行しますか？」 in blue, and nowhere what left or who got it.
 * A sale says that it is one, with what comes back for it. A4-L128: an order put up by a call reads as its signature does.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, riskOf, type Decoded } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';
import { majorTokens } from '@/core/tokens/majorList';
import { renderWithTheme } from '@/test/render';
import { confirmQuestion } from '@/wallet/requestFlow';

import { RequestSheet } from '../RequestSheet';

const mockSources = { contacts: [], history: [], own: [] };
const mockNone: never[] = [];
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => mockNone }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => mockNone }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }), getHistoryStore: () => ({ get: () => mockNone }) }));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const BUYER = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const ZERO = getAddress('0x0000000000000000000000000000000000000000');
const HELPER = getAddress('0x0000000000c2d145a2526bd8c716263bfebe1a72');
const SEAPORT = getAddress('0x0000000000000068f116a894984e2db1123eb395');
const APES = getAddress('0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d');
const WETH = getAddress('0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2');
const E18 = 10n ** 18n;
const B0 = `0x${'0'.repeat(64)}` as Hex;

const PARAMS = '(address offerer, address zone, (uint8 itemType, address token, uint256 id, uint256 start, uint256 end)[] offer, (uint8 itemType, address token, uint256 id, uint256 start, uint256 end, address recipient)[] consideration, uint8 orderType, uint256 startTime, uint256 endTime, bytes32 zoneHash, uint256 salt, bytes32 conduitKey, uint256 total) parameters';
const abi = parseAbi([
  'function bulkTransfer(((uint8 itemType, address token, uint256 identifier, uint256 amount)[] items, address recipient, bool validate)[] items, bytes32 conduitKey)',
  `function fulfillOrder((${PARAMS}, bytes signature) order, bytes32 key) payable`,
  `function validate((${PARAMS}, bytes signature)[] orders)`,
] as never);
const enc = (functionName: string, args: unknown[]) => encodeFunctionData({ abi, functionName, args } as never) as Hex;
const item = (itemType: number, token: Address, id: bigint, amount = 1n) => ({ itemType, token, id, start: amount, end: amount });
const order = (offerer: Address, offer: unknown[], consideration: unknown[]) => ({
  parameters: { offerer, zone: ZERO, offer, consideration, orderType: 0, startTime: 0n, endTime: 2n ** 40n, zoneHash: B0, salt: 1n, conduitKey: B0, total: BigInt(consideration.length) },
  signature: '0x',
});
const bulk = (n: number, weth = 0n) =>
  enc('bulkTransfer', [[{ items: [...Array.from({ length: n }, (_, i) => ({ itemType: 2, token: APES, identifier: BigInt(3743 + i), amount: 1n })), ...(weth ? [{ itemType: 1, token: WETH, identifier: 0n, amount: weth }] : [])], recipient: THIEF, validate: false }], B0]);

const read = (to: Hex, data: Hex, value = 0n) => withPayee(decodeTransaction({ to, value, data }), { to, value, data }, ME);
const show = async (decoded: Decoded) => {
  await renderWithTheme(
    <RequestSheet
      request={{ kind: 'sign', host: 'site.example', decoded, isTransaction: true, fee: null, feeSymbol: 'ETH', self: ME }}
      network={NETWORKS.ethereum}
      onApprove={() => {}}
      onReject={() => {}}
    />,
  );
  await act(async () => {});
};
const NOT_YOU = '受け取り先があなたではありません。この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます。';
const A_SALE = 'あなたの NFT が相手に渡ります。代わりに受け取る物を、よく確かめてください。';

beforeAll(() => void majorTokens('ethereum'));

describe('A4-M17: everything sent to a stranger by the market itself', () => {
  it('red: who gets it, whole, which NFTs, and how much of a token the app’s own list has', async () => {
    const d = read(HELPER, bulk(2, 5n * E18));
    expect(riskOf(d)).toBe('danger');
    await show(d);
    expect(screen.getByText('受け取り先')).toBeTruthy();
    expect(screen.getByLabelText(THIEF)).toBeTruthy();
    expect(screen.getByText(NOT_YOU)).toBeTruthy();
    expect(screen.getByText('出ていく量：NFT（3743 番）、NFT（3744 番）、5 WETH')).toBeTruthy();
    expect(screen.queryByText(/代わりに/)).toBeNull();
    expect(screen.queryByText(/読めません/)).toBeNull();
    expect(confirmQuestion({ decoded: d, isTransaction: true, networkId: 'ethereum', plain: 'サイトの依頼を確認します。', self: ME })).toMatch(/^受け取り先があなたではない操作をします。/);
    // Of what collection stands among the details; the numbers are on the sheet already.
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText(APES)).toBeTruthy();
    expect(screen.queryByText(/番号・量/)).toBeNull();
  });

  it('A4-J244: four NFTs before the coins: these are said too (a cut after four hid them)', async () => {
    await show(read(HELPER, bulk(4, 5000n * E18)));
    expect(screen.getByText('出ていく量：NFT（3743 番）、NFT（3744 番）、NFT（3745 番）、NFT（3746 番）、5,000 WETH')).toBeTruthy();
  });

  it('A4-J241: one number to two people: once, with how many in all; the same number of two collections is two NFTs', async () => {
    const to = (recipient: Address, items: [number, Address, bigint, bigint][]) => ({ items: items.map(([itemType, token, identifier, amount]) => ({ itemType, token, identifier, amount })), recipient, validate: false });
    await show(read(HELPER, enc('bulkTransfer', [[to(THIEF, [[3, APES, 7n, 500n], [3, WETH, 7n, 1n]]), to(BUYER, [[3, APES, 7n, 500n]])], B0])));
    expect(screen.getByText('出ていく量：NFT（7 番を 1000 個）、NFT（7 番）')).toBeTruthy();
  });

  it('A4-J245: one number in five parts: said above, and not again among the details', async () => {
    const part = { itemType: 3, token: APES, identifier: 7n, amount: 100n };
    await show(read(HELPER, enc('bulkTransfer', [[{ items: [part, part, part, part, part], recipient: THIEF, validate: false }], B0])));
    expect(screen.getByText('出ていく量：NFT（7 番を 500 個）')).toBeTruthy();
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText(APES)).toBeTruthy();
    expect(screen.queryByText(/番号・量/)).toBeNull();
  });

  it('many: how many there are, and each number among the details', async () => {
    await show(read(HELPER, bulk(20)));
    expect(screen.getByText('出ていく量：NFT 20 種類')).toBeTruthy();
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText('番号・量 20')).toBeTruthy();
    expect(screen.getByText('3762・1')).toBeTruthy();
  });
});

describe('A4-M18: an order at Seaport', () => {
  const fulfil = (offers: unknown[]) => read(SEAPORT, enc('fulfillOrder', [order(BUYER, offers, [{ ...item(2, APES, 8n), recipient: BUYER }]), B0]));

  it('for nothing: as anything sent to someone else', async () => {
    await show(fulfil([]));
    expect(screen.getByText(NOT_YOU)).toBeTruthy();
    expect(screen.getByText('出ていく量：NFT（8 番）')).toBeTruthy();
    expect(screen.queryByText(/代わりに/)).toBeNull();
  });

  it('a sale: red, said to be one, with what comes back for it', async () => {
    const d = fulfil([item(1, WETH, 0n, 3n * E18)]);
    expect(riskOf(d)).toBe('danger');
    await show(d);
    expect(screen.getByLabelText(BUYER)).toBeTruthy();
    expect(screen.getByText(A_SALE)).toBeTruthy();
    expect(screen.queryByText(NOT_YOU)).toBeNull();
    expect(screen.getByText('出ていく量：NFT（8 番）')).toBeTruthy();
    expect(screen.getByText('代わりに受け取る量：3 WETH')).toBeTruthy();
  });

  it('a sale for something the app does not know: it says so', async () => {
    await show(fulfil([item(1, THIEF, 0n, 3n * E18)]));
    expect(screen.getByText(A_SALE)).toBeTruthy();
    expect(screen.getByText('代わりに何を受け取るのかは読めません。')).toBeTruthy();
  });

  it('A4-L128: an order of the owner’s own, put up by a call, reads as its signature does', async () => {
    const d = read(SEAPORT, enc('validate', [[order(ME, [item(2, APES, 8n)], [])]]));
    expect(riskOf(d)).toBe('danger');
    await show(d);
    expect(screen.getByText(/署名すると、売り買いの注文が出されます。.*あなたの NFT かお金が出ていきます。/)).toBeTruthy();
    expect(screen.queryByText('受け取り先')).toBeNull();
  });
});
