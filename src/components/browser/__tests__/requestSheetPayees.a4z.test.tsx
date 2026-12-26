/**
 * Everyone who receives, on the sheet (audit A4-C280, A4-J05): a multicall that pays others stays one, each receiver is
 * whole, those the owner does not know first, and the coin sent along is said to go where it goes.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import type { Contact } from '@/core/contacts/contacts';
import { unknownFirst } from '@/core/contacts/lookalike';
import { decodeTransaction, type Decoded } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';
import { renderWithTheme } from '@/test/render';
import { confirmQuestion, spendRows } from '@/wallet/requestFlow';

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
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [{ id: 'ethereum:steakUSDC', address: mockVault, symbol: 'steakUSDC', decimals: 18 }] }));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => [] }),
}));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const SHOP = getAddress('0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const VAULT = getAddress(mockVault);
const E18 = 10n ** 18n;
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi(['function transfer(address,uint256)', 'function approve(address,uint256)', 'function redeem(uint256,address,address)', 'function multicall(bytes[] data)']);
const f = (functionName: 'transfer' | 'approve' | 'redeem', ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args } as never);
const redeem = (to: string, n = 5n) => f('redeem', n * E18, to, ME);
const multi = (...calls: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [calls] });
const read = (data: Hex, value?: bigint): Decoded => withPayee(decodeTransaction({ to: VAULT, value: value === undefined ? undefined : `0x${value.toString(16)}`, data }), { to: VAULT, data }, ME);

async function show(decoded: Decoded) {
  await renderWithTheme(
    <RequestSheet request={{ kind: 'sign', host: 'app.example', self: ME, decoded, isTransaction: true, fee, feeSymbol: 'ETH' }} requestKey={1} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />,
  );
  await act(async () => {});
}
const known = (address: Hex) => (mockSources.contacts = [{ id: 'c1', address, name: 'お店', icon: 'user', color: 'blue', trusted: false, createdAt: 0 }]);
const ask = (decoded: Decoded) => confirmQuestion({ decoded, isTransaction: true, networkId: 'ethereum', plain: 'plain', self: ME });
const labels = () => screen.getAllByLabelText(/^0x[0-9a-fA-F]{40}$/).map((x) => x.props.accessibilityLabel);
beforeEach(() => {
  mockSources.contacts = [];
});

const EVERYTHING = /この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます/;

describe('A4-C280: everyone who receives, on the sheet', () => {
  it('two receivers: both whole, the unknown one first, and no word that all goes to one', async () => {
    known(SHOP);
    const d = read(multi(redeem(SHOP), redeem(THIEF)));
    await show(d);
    expect(labels()).toEqual([THIEF, SHOP]);
    expect(screen.getByText('受け取り先があなたではない操作です。2 人が受け取ります。それぞれの中身は「くわしく見る」にあります。')).toBeTruthy();
    expect(screen.queryByText(EVERYTHING)).toBeNull();
    expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();
    const first = unknownFirst(d, [{ address: SHOP, kind: 'contact' }]);
    expect(ask(first)).toBe('受け取り先があなたではない操作をします。0xBAd0…0Bad など 2 人が受け取ります。');
  });

  it('a send beside it: still named, still counted, and never the title', async () => {
    const d = read(multi(f('transfer', SHOP, 3n * E18), redeem(THIEF)));
    await show(d);
    expect(labels()).toEqual([THIEF, SHOP]);
    expect(screen.getByText(/2 人が受け取ります。それぞれの中身は「くわしく見る」にあります。3 steakUSDC も出ていきます。$/)).toBeTruthy();
    expect(screen.queryByText(/を送りますか？/)).toBeNull();
    expect(ask(d)).toBe('受け取り先があなたではない操作をします。0xBAd0…0Bad など 2 人が受け取ります。3 steakUSDC も出ていきます。');
    const rows = spendRows({ from: ME, networkId: 'ethereum', decoded: d }, `0x${'11'.repeat(32)}`, { at: 0 });
    expect(rows.map((r) => [r.to, r.amount])).toEqual([
      [SHOP, (3n * E18).toString()],
      [THIEF, (5n * E18).toString()],
    ]);
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.getByText(`transfer ${SHOP} 3 steakUSDC`)).toBeTruthy();
  });

  it('the same person paid both ways is on the sheet once', async () => {
    await show(read(multi(f('transfer', THIEF, 3n * E18), redeem(THIEF))));
    expect(labels()).toEqual([THIEF]);
    expect(screen.getByText(/^受け取り先があなたではない操作が入っています。/)).toBeTruthy();
  });

  it('an allowance in it is still asked about, after who receives', () => {
    expect(ask(read(multi(f('approve', SHOP, 5n * E18), redeem(THIEF))))).toBe('受け取り先があなたではない操作をします。0xBAd0…0Bad が受け取ります。5 steakUSDC まで、0x9965…A4dc が使える許可を出します。');
  });

  it('one receiver alone, or as the only call of a multicall: the sentence of before', async () => {
    await show(read(multi(redeem(THIEF))));
    expect(screen.getByText(EVERYTHING)).toBeTruthy();
    expect(ask(read(redeem(THIEF)))).toBe('受け取り先があなたではない操作をします。0xBAd0…0Bad が受け取ります。');
  });

  it('withdrawals to the owner stay the sheet of today', async () => {
    await show(read(multi(redeem(ME), redeem(ME))));
    expect(screen.queryByText('受け取り先')).toBeNull();
    expect(screen.getByLabelText('スワイプで実行する')).toBeTruthy();
  });
});

describe('A4-J05: the coin sent along with a multicall that pays others', () => {
  it('is said to go to the contract called', async () => {
    await show(read(multi(redeem(THIEF)), E18));
    expect(screen.getByText('1 ETH')).toBeTruthy();
    expect(screen.getByText(/ただし、いっしょに出ていく ETH は、受け取り先ではなく 0xBEEF ・・ 64CB に届きます。/)).toBeTruthy();
    expect(screen.queryByText(/1 ETH も出ていきます/)).toBeNull();
  });
});
