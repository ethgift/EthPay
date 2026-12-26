/**
 * A4-M14 and A4-L132 (the security review of 2026-12-23) on the sheet: a call on Ethereum that moves what the owner holds
 * on Base said "Ethereum", 「中身をすべては読み解けない操作です」, and nothing of who receives or how much; so did the
 * move of a validator's stake.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, riskOf, type Decoded } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';
import { renderWithTheme } from '@/test/render';
import { codeReadFor, withCode } from '@/wallet/codeRead';
import { confirmQuestion } from '@/wallet/requestFlow';

import { RequestSheet } from '../RequestSheet';

const mockSources = { contacts: [], history: [], own: [] };
const mockNone: never[] = [];
const mockBase = [{ id: 'usdc', symbol: 'USDC', name: 'USD Coin', decimals: 6, address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', network: 'base' }];
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => mockNone }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: (network: string) => (network === 'base' ? mockBase : mockNone) }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }), getHistoryStore: () => ({ get: () => mockNone }) }));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [], opinions: () => [] }));

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const BASE_PORTAL = getAddress('0x49048044D57e1C92A77f79988d21Fa8fAF74E97e');
const OP_PORTAL = getAddress('0xbEb5Fc579115071764c7423A4f12eDde41f106Ed');
const BASE_USDC = getAddress('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
const OTHER = getAddress('0x000000000000000000000000000000000000c0de');
const E18 = 10n ** 18n;

const abi = parseAbi([
  'function transfer(address,uint256)',
  'function approve(address,uint256)',
  'function setApprovalForAll(address,bool)',
  'function buy(uint256)',
  'function depositTransaction(address,uint256,uint64,bool,bytes)',
  'function transferFrom(address,address,uint256)',
  'function safeTransferFrom(address,address,uint256)',
  'function safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)',
]);
const transfer = encodeFunctionData({ abi, functionName: 'transfer', args: [THIEF, 5_000_000_000n] });
const approve = (amount: bigint) => encodeFunctionData({ abi, functionName: 'approve', args: [THIEF, amount] });
const portal = (to: Hex, value: bigint, data: Hex = '0x', makes = false) => encodeFunctionData({ abi, functionName: 'depositTransaction', args: [to, value, 100_000n, makes, data] });
const read = (to: Hex, data: Hex, value = 0n): Decoded => withPayee(decodeTransaction({ to, value, data }), { to, value, data }, ME);
const ask = (decoded: Decoded) => confirmQuestion({ decoded, isTransaction: true, networkId: 'ethereum', plain: 'plain', self: ME });

async function show(decoded: Decoded) {
  await renderWithTheme(
    <RequestSheet
      request={{ kind: 'sign', host: 'app.example', self: ME, decoded, isTransaction: true, fee: { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n }, feeSymbol: 'ETH' }}
      requestKey={1}
      network={NETWORKS.ethereum}
      onApprove={() => {}}
      onReject={() => {}}
    />,
  );
  await act(async () => {});
}
/** Every address that stands whole on the sheet, by fours. */
const whole = () => screen.queryAllByLabelText(/^0x[0-9a-fA-F]{40}$/).map((x) => x.props.accessibilityLabel);
const LAST = 'そこでは、もう確認は出ません。心当たりがなければ、ことわってください。';

describe('A4-M14: what a call does on another network is said', () => {
  it('a token held on Base: the network, how much, and who receives, whole and once', async () => {
    const d = read(BASE_PORTAL, portal(BASE_USDC, 0n, transfer));
    expect(riskOf(d)).toBe('danger');
    await show(d);
    expect(screen.getByRole('header')).toHaveTextContent('Base での操作を実行しますか？');
    expect(screen.getByText(`Base にあるあなたの 5,000 USDC が、受け取り先に送られます。${LAST}`)).toBeTruthy();
    expect(screen.getByText('受け取り先')).toBeTruthy();
    expect(whole()).toEqual([THIEF]);
    expect(screen.queryByText(/・・/)).toBeNull();
    // The network the transaction goes out on, and its fee, are said as ever.
    expect(screen.getByText('Ethereum')).toBeTruthy();
    expect(ask(d)).toMatch(/^Base にあるあなたのお金やトークンを動かす操作をします。相手は 0x[Bb][Aa][Dd]0…0[Bb][Aa][Dd] です。$/);
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText(BASE_USDC)).toBeTruthy();
    expect(screen.getByText(BASE_PORTAL)).toBeTruthy();
    // Not the amount again, in its smallest unit.
    expect(screen.queryByText('5000000000')).toBeNull();
    expect(screen.queryByText(THIEF)).toBeNull();
  });

  it('the ETH held on Base, without and with some sent along', async () => {
    await show(read(BASE_PORTAL, portal(THIEF, 3n * E18)));
    expect(screen.getByText(`Base にあるあなたの 3 ETH が、受け取り先に送られます。${LAST}`)).toBeTruthy();
    expect(whole()).toEqual([THIEF]);
    await screen.unmount();
    // All they get, in one amount, and how much of it was held there (audit A4-J59).
    await show(read(BASE_PORTAL, portal(THIEF, 3n * E18), E18));
    expect(screen.getByText(`Base で、受け取り先に 3 ETH が届きます。そのうち 2 ETH は、Base にあるあなたのお金です。${LAST}`)).toBeTruthy();
  });

  it('a deposit to someone else with one to three bytes of data is a payout, not "0 ETH held on Base" (audit A4-J59)', async () => {
    for (const data of ['0x00', '0x112233'] as Hex[]) {
      const d = read(BASE_PORTAL, portal(THIEF, E18, data), E18);
      expect(d).toMatchObject({ redFlag: 'payee', payee: THIEF });
      expect(riskOf(read(BASE_PORTAL, portal(ME, E18, data), E18))).toBe('caution');
      await show(d);
      expect(screen.getByText('受け取り先があなたではありません。この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます。')).toBeTruthy();
      expect(whole()).toEqual([THIEF]);
      expect(screen.queryByText(/にあるあなたの/)).toBeNull();
      await screen.unmount();
    }
    // Four bytes call a function.
    expect(read(BASE_PORTAL, portal(THIEF, E18, '0x11223344'), E18)).toMatchObject({ redFlag: 'elsewhere' });
  });

  it('an allowance taken back there lets nobody use anything, and a collection is named once (audit A4-J62)', async () => {
    const all = (approved: boolean) => encodeFunctionData({ abi, functionName: 'setApprovalForAll', args: [THIEF, approved] });
    for (const [to, data] of [
      [BASE_USDC, approve(0n)],
      [OTHER, all(false)],
    ] as [Hex, Hex][]) {
      const d = read(BASE_PORTAL, portal(to, 0n, data));
      await show(d);
      expect(screen.queryByText('使えるようになる相手')).toBeNull();
      expect(screen.getByText('実行される相手')).toBeTruthy();
      expect(whole()).toEqual([to]);
      expect(ask(d)).toBe('Base にあるあなたのお金やトークンを動かす操作をします。');
      await fireEvent.press(screen.getByText('くわしく見る'));
      expect(screen.queryByText(to)).toBeNull();
      expect(screen.queryByText('コレクション')).toBeNull();
      await screen.unmount();
    }
    // Given, the prompt names who gets it.
    expect(ask(read(BASE_PORTAL, portal(OTHER, 0n, all(true))))).toMatch(/相手は 0x[Bb][Aa][Dd]0…0[Bb][Aa][Dd] です。$/);
  });

  it('an allowance on Base: of all, of some, of a token the app does not list, and of a collection', async () => {
    const shown = async (d: Decoded, text: string) => {
      await show(d);
      expect(screen.getByText(`${text}${LAST}`)).toBeTruthy();
      expect(screen.getByText('使えるようになる相手')).toBeTruthy();
      expect(whole()).toEqual([THIEF]);
      await screen.unmount();
    };
    await shown(read(BASE_PORTAL, portal(BASE_USDC, 0n, approve(2n ** 256n - 1n))), 'Base にあるあなたの USDC を、いつでも全部動かせる許可が出ます。これから入る分も同じです。今の残高は分かりません。');
    await shown(read(BASE_PORTAL, portal(BASE_USDC, 0n, approve(100_000_000n))), 'Base にあるあなたの 100 USDC を、いつでも動かせる許可が出ます。');
    await shown(read(BASE_PORTAL, portal(OTHER, 0n, approve(7n))), 'Base にあるあなたのトークンを、いつでも動かせる許可が出ます。いくらかは分かりません。');
    const nfts = encodeFunctionData({ abi, functionName: 'setApprovalForAll', args: [THIEF, true] });
    await shown(read(BASE_PORTAL, portal(OTHER, 0n, nfts)), 'Base にあるあなたの NFT を、いつでも全部動かせる許可が出ます。これから入る分も同じです。今いくつ持っているかは分かりません。');
  });

  it('A4-J247: a token or an NFT moved there: which, or how much, in the warning or among the details, and not twice', async () => {
    const move = (functionName: string, ...args: unknown[]) => encodeFunctionData({ abi, functionName, args } as never) as Hex;
    const NOT_READ = 'Base で、中身をすべては読み解けない操作が、あなたの名前で実行されます。そこにあるお金やトークンが動くことがあります。いくら動くかは分かりません。';
    const sent = (what: string) => `Base にあるあなたの ${what} が、受け取り先に送られます。`;
    const cases: [Hex, Hex, string, string[]][] = [
      [BASE_USDC, move('transferFrom', ME, THIEF, 5_000_000_000n), sent('5,000 USDC'), []],
      [OTHER, move('transferFrom', ME, THIEF, 77n), NOT_READ, ['77']],
      [OTHER, move('safeTransferFrom', ME, THIEF, 3743n), sent('NFT（3743 番）'), []],
      [OTHER, move('safeBatchTransferFrom', ME, THIEF, [61n], [9n], '0x'), sent('NFT（61 番を 9 個）'), []],
      [OTHER, move('safeBatchTransferFrom', ME, THIEF, [61n, 62n], [1n, 9n], '0x'), sent('NFT 2 種類'), ['61・1', '62・9']],
      // Somebody else's, whom the owner may move for.
      [OTHER, move('safeTransferFrom', OP_PORTAL, THIEF, 3743n), NOT_READ, ['3743・1']],
    ];
    for (const [to, data, text, rows] of cases) {
      await show(read(BASE_PORTAL, portal(to, 0n, data)));
      expect(screen.getByText(`${text}${LAST}`)).toBeTruthy();
      expect(whole()).toEqual([THIEF]);
      await fireEvent.press(screen.getByText('くわしく見る'));
      expect(screen.queryAllByText(/^番号・量/)).toHaveLength(rows.length);
      for (const row of rows) expect(screen.getByText(row)).toBeTruthy();
      await screen.unmount();
    }
  });

  it('a call there that is not read, with coin of its own, and one that cannot be read at all', async () => {
    const d = read(BASE_PORTAL, portal(OTHER, 2n * E18, encodeFunctionData({ abi, functionName: 'buy', args: [1n] })), E18);
    await show(d);
    expect(
      screen.getByText(`1 ETH も出ていきます。Base で、中身をすべては読み解けない操作が、あなたの名前で実行されます。そこにあるお金やトークンが動くことがあります。Base にあるあなたの 1 ETH も出ていきます。ほかに何がいくら出ていくかは分かりません。${LAST}`),
    ).toBeTruthy();
    expect(screen.getByText('実行される相手')).toBeTruthy();
    expect(whole()).toEqual([OTHER]);
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText('実行される関数')).toBeTruthy();
    await screen.unmount();
    const broken = read(BASE_PORTAL, portal(OTHER, 0n, transfer).slice(0, 180) as Hex);
    await show(broken);
    expect(screen.getByText(/^Base で、中身をすべては読み解けない操作が、あなたの名前で実行されます。/)).toBeTruthy();
    expect(whole()).toEqual([]);
    expect(ask(broken)).toBe('Base にあるあなたのお金やトークンを動かす操作をします。');
  });

  it('a network the app cannot name: no name, and no amount of a token it does not know', async () => {
    const d = read(OP_PORTAL, portal(BASE_USDC, 0n, transfer));
    await show(d);
    expect(whole()).toEqual([THIEF]);
    expect(ask(d)).toMatch(/^別のネットワークにあるあなたのお金やトークンを動かす操作をします。相手は 0x/);
    expect(screen.getByRole('header')).toHaveTextContent('別のネットワークでの操作を実行しますか？');
    expect(screen.getByText(`別のネットワークで、あなたの名前の操作が実行されます。そこにあるお金やトークンが動くことがあります。いくら動くかは分かりません。${LAST}`)).toBeTruthy();
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText('5000000000')).toBeTruthy();
  });

  it('an ordinary deposit to oneself: the sheet of before', async () => {
    const d = read(BASE_PORTAL, portal(ME, E18), E18);
    expect(riskOf(d)).toBe('caution');
    await show(d);
    expect(screen.getByRole('header')).toHaveTextContent(/1 ETH 出ていきます/);
    expect(screen.getByText('中身をすべては読み解けない操作です。よく知っているサイトのときだけ実行してください。')).toBeTruthy();
  });

  it('coin to an address without code: the plain send it is, whatever its data says', () => {
    const d = read(THIEF, portal(ME, 9n * E18, transfer), E18);
    expect(d).toMatchObject({ redFlag: 'elsewhere' });
    expect(codeReadFor(d, ME)).toBe(THIEF);
    expect(withCode(d, ME, 'none')).toEqual({ kind: 'send-native', to: THIEF, value: E18 });
    expect(withCode(d, ME, 'code')).toBe(d);
  });
});

describe('A4-L132: the stake of a validator', () => {
  it('moved into another one: red, its key whole, and no function named', async () => {
    const [mine, theirs] = ['a1'.repeat(48), 'b2c3'.repeat(24)];
    const d = decodeTransaction({ to: '0x0000BBdDc7CE488642fb579F8B00f3a590007251', value: 1n, data: `0x${mine}${theirs}` });
    await show(d);
    expect(screen.getByRole('header')).toHaveTextContent('ステークの移動を実行しますか？');
    expect(screen.getByText('ステークした ETH を、別のバリデーターへ移します。移す先があなたのものでなければ、取り戻せません。いくらかは分かりません。< 0.000001 ETH も出ていきます。')).toBeTruthy();
    expect(screen.getByText('移す先のバリデーター')).toBeTruthy();
    expect(screen.getByLabelText(`0x${theirs}`)).toHaveTextContent(`0xb2c3 ${Array(23).fill('b2c3').join(' ')}`);
    // (The fee that the network asks for it goes along: the sheet has it last, too.)
    expect(ask(d)).toBe('ステークした ETH を、別のバリデーターへ移す操作をします。< 0.000001 ETH も出ていきます。');
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.queryByText('関数')).toBeNull();
  });
});
