/**
 * A4-M15 (the security review of 2026-12-23) on the sheet: Polygon's USDT sent to someone else on another network by its
 * own bridge said 「サイトの操作で 1 POL 出ていきます」 and 「中身をすべては読み解けない操作です」, and nothing of who
 * receives. An account of another kind of network is longer than an address, and stands there whole. A4-L137: an
 * allowance through PancakeSwap's Permit2, with the contract it is at among the details.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, pad, parseAbi, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, riskOf, type Decoded } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';
import { renderWithTheme } from '@/test/render';
import { confirmQuestion } from '@/wallet/requestFlow';

import { PAYEE_FAR_RAW, RequestSheet } from '../RequestSheet';

const mockSources = { contacts: [], history: [], own: [] };
const mockNone: never[] = [];
const mockTokens = [{ id: 'usde', symbol: 'USDe', name: 'USDe', decimals: 18, address: '0x4c9EDD5852cd905f086C759E8383e09bff1E68B3', network: 'polygon' }];
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => mockNone }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => mockTokens }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }), getHistoryStore: () => ({ get: () => mockNone }) }));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const USDT_BRIDGE = getAddress('0x6BA10300f0DC58B7a1e4c0e41f5daBb7D7829e13');
const USDE = getAddress('0x4c9EDD5852cd905f086C759E8383e09bff1E68B3');
/** Circle's USDC on Solana. */
const SOLANA = '0xc6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61' as Hex;
const E18 = 10n ** 18n;
const FAR = '別のネットワークのアドレスに届きます。あなたのアドレスかどうかは、EthPay では分かりません。受け取り先の全体を、あなたのアドレスと見比べてください。';

const abi = parseAbi([
  'function send((uint32 network, bytes32 to, uint256 amount, uint256 least, bytes options, bytes compose, bytes command) p, (uint256 coin, uint256 token) fee, address refund)',
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'function redeemForBtc(bytes to, uint256 amount)',
  'function multicall(bytes[] data)',
]);
const send = (to: Hex, network = 30101) => encodeFunctionData({ abi, functionName: 'send', args: [{ network, to: pad(to), amount: 5_000n * E18, least: 0n, options: '0x', compose: '0x', command: '0x' }, { coin: E18, token: 0n }, ME] });
const read = (to: Hex, data: Hex, value = 0n): Decoded => withPayee(decodeTransaction({ to, value, data }), { to, value, data }, ME);
const ask = (decoded: Decoded) => confirmQuestion({ decoded, isTransaction: true, networkId: 'polygon', plain: 'plain', self: ME });

async function show(decoded: Decoded) {
  await renderWithTheme(
    <RequestSheet
      request={{ kind: 'sign', host: 'app.example', self: ME, decoded, isTransaction: true, fee: { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n }, feeSymbol: 'POL' }}
      requestKey={1}
      network={NETWORKS.polygon}
      onApprove={() => {}}
      onReject={() => {}}
    />,
  );
  await act(async () => {});
}

describe("A4-M15: a token's own bridge, on the sheet", () => {
  it('to someone else: who receives, whole, and that the app cannot tell how much', async () => {
    const d = read(USDT_BRIDGE, send(THIEF), E18);
    expect(riskOf(d)).toBe('danger');
    await show(d);
    expect(screen.getByText('受け取り先')).toBeTruthy();
    expect(screen.getByLabelText(THIEF)).toBeTruthy();
    const said = '受け取り先があなたではありません。この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます。';
    expect(screen.getByText(`${said}ただし、いっしょに出ていく POL は、受け取り先ではなく 0x6BA1 ・・ 9e13 に届きます。`)).toBeTruthy();
    expect(screen.getByText('受け取り先にどれだけ届くのかは読めません。')).toBeTruthy();
    await screen.unmount();
    // More coin than the fee: where the coin itself is bridged, that is theirs.
    await show(read(USDT_BRIDGE, send(THIEF), 2n * E18));
    expect(screen.getByText(said)).toBeTruthy();
    // (The coin first, which the title has.)
    expect(ask(d)).toMatch(/^1 POL が出ていく操作をします。受け取り先があなたではない操作をします。0x[Bb][Aa][Dd]0…0[Bb][Aa][Dd] が受け取ります。/);
  });

  it('the token in the list sends itself: how much of it', async () => {
    await show(read(USDE, send(THIEF), E18));
    expect(screen.getByText(/出ていく量：5,000 USDe/)).toBeTruthy();
    expect(screen.queryByText(/どれだけ届くのかは読めません/)).toBeNull();
  });

  it('to an account of another kind of network: all of it as its wallets show it, in lines of five groups', async () => {
    const d = read(USDT_BRIDGE, send(SOLANA, 30168), E18);
    await show(d);
    const written = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    expect(screen.getByLabelText(written)).toHaveTextContent(written.match(/.{1,4}/g)!.join(' ').replace(/ /g, ''), { normalizer: (s: string) => s.replace(/\s/g, '') } as never);
    // It may be the owner's own there: not said to be someone else's (A4-J172).
    expect(screen.getByText(new RegExp(FAR))).toBeTruthy();
    expect(screen.queryByText(/受け取り先があなたではありません/)).toBeNull();
    // Whole in the question for the PIN too: its ends alone can be anybody's (A4-J178).
    expect(ask(d)).toContain(`別のネットワークのアドレスに届く操作をします。${written} が受け取ります。`);
    await screen.unmount();
    // Several there: none of them is said to be someone else's.
    const other = pad('0x01', { dir: 'right' });
    const both = read(USDT_BRIDGE, encodeFunctionData({ abi, functionName: 'multicall', args: [[send(SOLANA, 30168), send(other, 30168)]] }));
    expect(ask(both)).toContain(`別のネットワークのアドレスに届く操作をします。${written} など 2 人が受け取ります。`);
    await show(both);
    expect(screen.getByText(new RegExp(FAR))).toBeTruthy();
  });

  it('A4-J180: where the app cannot write the address as its wallets do, it does not ask to compare it', async () => {
    const d = read(USDT_BRIDGE, send(SOLANA, 30343), E18);
    await show(d);
    expect(screen.getByLabelText(SOLANA)).toBeTruthy();
    expect(screen.getByText(new RegExp(PAYEE_FAR_RAW))).toBeTruthy();
    expect(screen.queryByText(new RegExp(FAR))).toBeNull();
  });

  it("A4-J178: the owner's own first bytes written before somebody's address: the red words, and all of it", async () => {
    const dressed = `${ME.slice(0, 26)}${THIEF.slice(2)}`.toLowerCase() as Hex;
    const d = read(USDT_BRIDGE, send(dressed, 30184), E18);
    await show(d);
    expect(screen.getByText(/受け取り先があなたではありません/)).toBeTruthy();
    expect(screen.queryByText(new RegExp(FAR))).toBeNull();
    expect(screen.getByLabelText(dressed)).toBeTruthy();
    expect(ask(d)).toContain(`受け取り先があなたではない操作をします。${dressed} が受け取ります。`);
  });

  it('A4-J172: LBTC turned back into bitcoin: the bitcoin address, to be compared with the owner’s own', async () => {
    const LBTC = getAddress('0x8236a87084f8B84306f72007F36F2618A5634494');
    const out = encodeFunctionData({ abi, functionName: 'redeemForBtc', args: ['0x0014751e76e8199196d454941c45d1b3a323f1433bd6', 10n ** 8n] });
    const d = read(LBTC, out);
    expect(riskOf(d)).toBe('danger');
    await show(d);
    expect(screen.getByText(FAR)).toBeTruthy();
    const shown = screen.getByLabelText('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4');
    expect(shown).toHaveTextContent('bc1q w508 d6qe jxtd g4y5r3za rvar y0c5 xw7k v8f3t4');
    expect(ask(d)).toMatch(/^別のネットワークのアドレスに届く操作をします。bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4 が受け取ります。/);
    // Several calls: the same, while all of them go there.
    await screen.unmount();
    const twice = encodeFunctionData({ abi, functionName: 'multicall', args: [[out, out]] });
    await show(read(LBTC, twice));
    expect(screen.getByText(new RegExp(FAR))).toBeTruthy();
    await screen.unmount();
    // One of them to somebody else on this network: that is said.
    const mixed = encodeFunctionData({ abi, functionName: 'multicall', args: [[out, send(THIEF)]] });
    await show(read(LBTC, mixed));
    expect(screen.queryByText(new RegExp(FAR))).toBeNull();
    expect(screen.getByText(/受け取り先があなたではない操作です。2 人が受け取ります。/)).toBeTruthy();
  });

  it('to oneself: the ordinary sheet', async () => {
    const d = read(USDT_BRIDGE, send(ME), E18);
    expect(riskOf(d)).toBe('caution');
    await show(d);
    expect(screen.queryByText('受け取り先')).toBeNull();
    expect(screen.getByText('中身をすべては読み解けない操作です。よく知っているサイトのときだけ実行してください。')).toBeTruthy();
  });
});

describe("A4-L137: an allowance through another Permit2 than Uniswap's", () => {
  it('names who may use the tokens; the contract stands among the details', async () => {
    const PANCAKE = getAddress('0x31c2F6fcFf4F8759b3Bd5Bf0e1084A055615c768');
    const d = read(PANCAKE, encodeFunctionData({ abi, functionName: 'approve', args: [USDE, THIEF, 2n ** 160n - 1n, 2 ** 40] }));
    await show(d);
    expect(screen.getByText('使えるようになる相手')).toBeTruthy();
    expect(screen.queryByText('コントラクト')).toBeNull();
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText('コントラクト')).toBeTruthy();
    expect(screen.getByText(PANCAKE)).toBeTruthy();
  });
});
