/**
 * Token sends inside a multicall on the sheet (audit A4-L52, A4-L62): how much of which token goes out in all, everyone
 * who receives it, and how many calls there are all the way in. A token with a multicall of its own (a Morpho vault's
 * shares) takes such calls; wrapped, the sends lost their amount, their token, and every recipient but one.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, maxUint256, parseAbi, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import type { Contact } from '@/core/contacts/contacts';
import { decodeTransaction } from '@/core/decode/decode';
import { setLanguage, type Language } from '@/i18n';
import { renderWithTheme } from '@/test/render';

import { RequestSheet } from '../RequestSheet';

const mockSources = { contacts: [] as Contact[], history: [], own: [] };
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => [] }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockSources.contacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
const mockVault = '0xbeef01735c132ada46aa9aa4c54623caa92a64cb';
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => [{ id: 'ethereum:steakUSDC', address: mockVault, symbol: 'steakUSDC', decimals: 18 }] }));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => [] }),
}));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [], opinions: () => [] }));

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const SHOP = getAddress('0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const VAULT = getAddress(mockVault);
const OTHER_TOKEN = getAddress('0x0000000000000000000000000000000000c0ffee');
const E18 = 10n ** 18n;
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi(['function transfer(address,uint256)', 'function approve(address,uint256)', 'function multicall(bytes[] data)']);
const send = (to: Hex, amount: bigint) => encodeFunctionData({ abi, functionName: 'transfer', args: [to, amount] });
const approve = (to: Hex, amount: bigint) => encodeFunctionData({ abi, functionName: 'approve', args: [to, amount] });
const multi = (...calls: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [calls] });
const NOT_READ = '0x12345678' as Hex;

async function show(data: Hex, p: { to?: Hex; value?: bigint; language?: Language } = {}) {
  await act(async () => setLanguage(p.language ?? 'ja'));
  await renderWithTheme(
    <RequestSheet
      request={{ kind: 'sign', host: 'app.example', self: ME, decoded: decodeTransaction({ to: p.to ?? VAULT, value: p.value, data }), isTransaction: true, fee, feeSymbol: 'ETH' }}
      requestKey={1}
      network={NETWORKS.ethereum}
      onApprove={() => {}}
      onReject={() => {}}
    />,
  );
  await act(async () => {});
}
const details = async () => {
  await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
};
beforeEach(() => {
  mockSources.contacts = [];
});
afterEach(() => act(async () => setLanguage('ja')));

const NEW_ONE = 'はじめて送る相手です。アドレス全体を、相手が見せているものと一文字ずつ比べてください。';
const NEW_TWO = 'はじめて送る相手が 2 人います。アドレス全体を、それぞれが見せているものと一文字ずつ比べてください。';

describe('A4-L62: token sends inside a multicall', () => {
  it.each<[string, Hex]>([
    ['wrapped once', multi(send(THIEF, 100_000n * E18))],
    ['wrapped twice', multi(multi(send(THIEF, 100_000n * E18)))],
  ])('one send, %s: titled as that send alone is, with who receives it', async (_name, data) => {
    await show(data);
    expect(screen.getByText('100,000 steakUSDC')).toBeTruthy();
    expect(screen.getByText(/を送りますか？/)).toBeTruthy();
    expect(screen.getByLabelText(THIEF)).toBeTruthy();
    expect(screen.getByText(NEW_ONE)).toBeTruthy();
    expect(screen.queryByText(/件の操作/)).toBeNull();
  });

  it('one send with other calls: how many come with it, and one that is not read', async () => {
    await show(multi(approve(SHOP, 5n), send(THIEF, 3n * E18), NOT_READ));
    expect(screen.getByText('3 steakUSDC')).toBeTruthy();
    expect(screen.getByText('ほかに 2 件の操作もいっしょに実行します。中身をすべては読み解けない操作です。よく知っているサイトのときだけ実行してください。')).toBeTruthy();
    // Yellow or blue as before, not red.
    expect(screen.getByLabelText('スワイプで実行する')).toBeTruthy();
  });

  it('several: how many, how much in all, and every new recipient whole', async () => {
    await show(multi(send(SHOP, 10n * E18), multi(send(THIEF, 100_000n * E18))));
    expect(screen.getByText(/2 件の送金で、合計/)).toBeTruthy();
    expect(screen.getByText('100,010 steakUSDC')).toBeTruthy();
    expect(screen.getByLabelText(SHOP)).toBeTruthy();
    expect(screen.getByLabelText(THIEF)).toBeTruthy();
    expect(screen.getByText(NEW_TWO)).toBeTruthy();
    expect(screen.getByText('それぞれの額は「くわしく見る」にあります。')).toBeTruthy();
    await details();
    expect(screen.getByText(`transfer ${SHOP} 10 steakUSDC`)).toBeTruthy();
    expect(screen.getByText(`transfer ${THIEF} 100,000 steakUSDC`)).toBeTruthy();
  });

  it('a known recipient is named beside the new one, and one paid twice is shown once', async () => {
    mockSources.contacts = [{ id: 'c1', address: SHOP, name: 'お店', icon: 'user', color: 'blue', trusted: false, createdAt: 0 }];
    await show(multi(send(SHOP, 10n * E18), send(THIEF, E18), send(THIEF, E18)));
    expect(screen.getByText('12 steakUSDC')).toBeTruthy();
    expect(screen.getByText(/お店/)).toBeTruthy();
    expect(screen.queryByLabelText(SHOP)).toBeNull();
    expect(screen.getAllByLabelText(THIEF)).toHaveLength(1);
    expect(screen.getByText(NEW_ONE)).toBeTruthy();
  });

  it('under a red call: what the sends move is in the warning', async () => {
    await show(multi(approve(THIEF, maxUint256), send(SHOP, 10n * E18), send(THIEF, E18)));
    expect(screen.getByText('steakUSDC 全部')).toBeTruthy();
    expect(screen.getByText('今の残高は分かりません。この相手が、いつでも全部を動かせるようになります。これから入る steakUSDC も同じです。ほかに 2 件の操作もいっしょに実行します。11 steakUSDC も出ていきます。')).toBeTruthy();
    expect(screen.getByLabelText(SHOP)).toBeTruthy();
    expect(screen.getByLabelText(THIEF)).toBeTruthy();
    expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();
  });

  it('of a token that cannot be read: red as alone, and still everyone who receives', async () => {
    await show(multi(send(SHOP, 10n), send(THIEF, 1n)), { to: OTHER_TOKEN });
    expect(screen.getByText('読めないトークンか NFT')).toBeTruthy();
    expect(screen.getByLabelText(SHOP)).toBeTruthy();
    expect(screen.getByLabelText(THIEF)).toBeTruthy();
    expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();
  });

  it('coin sent along is said too, in English as well', async () => {
    await show(multi(send(SHOP, E18), send(THIEF, E18), NOT_READ), { value: E18, language: 'en' });
    expect(screen.getByText('2 steakUSDC')).toBeTruthy();
    expect(screen.getByText('The amount of each is under “See details”. Also runs 1 other action with it. This action can’t be fully read. Only run it on sites you know well. Also goes out: 1 ETH.')).toBeTruthy();
  });
});

describe('A4-L52: a multicall in a multicall', () => {
  it('title, warning and list count its calls all the way in', async () => {
    await show(multi(multi(approve(SHOP, 5n), NOT_READ, approve(THIEF, 6n * E18))));
    expect(screen.getByText('3 件の操作')).toBeTruthy();
    expect(screen.getByText(/^それぞれの中身は「くわしく見る」にあります。/)).toBeTruthy();
    await details();
    for (const at of ['操作 1', '操作 1-1', '操作 1-2', '操作 1-3']) expect(screen.getByText(at)).toBeTruthy();
    expect(screen.getByText(`approve ${THIEF} 6 steakUSDC`)).toBeTruthy();
  });

  it('a red call inside: the others beside it are counted', async () => {
    await show(multi(multi(approve(THIEF, maxUint256), NOT_READ, approve(SHOP, 5n))));
    expect(screen.getByText(/ほかに 2 件の操作もいっしょに実行します。/)).toBeTruthy();
  });

  it('more calls than are listed: red, not read', async () => {
    const many = Array.from({ length: 32 }, () => NOT_READ);
    await show(multi(multi(...many), multi(...many)));
    expect(screen.getByText('中身を読み解けない、まとめた操作です。よく知らないサイトなら、ことわってください。')).toBeTruthy();
    expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();
  });
});
