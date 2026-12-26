/**
 * What a multicall's sheet names (the security review of 2026-12-23, the check of its fixes): everyone a contract or a
 * shop's money is handed to, whichever call leads (J37); every token that goes to someone else (J38); nothing twice
 * (J40); and no button that opens an empty box (J39).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, type Hex, parseAbi, stringToHex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeMessage, decodeTransaction, type Decoded } from '@/core/decode/decode';
import { payeesToCheck, withPayee } from '@/core/decode/payee';
import { renderWithTheme } from '@/test/render';

import { RequestSheet } from '../RequestSheet';

const mockContacts = [{ id: 'c1', address: '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc', name: '自分の別の財布', icon: 'user', color: 'blue', trusted: false, createdAt: 0 }];
const mockSources = { contacts: mockContacts, history: [], own: [] };
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => [] }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
const mockJpyc = '0x431D5dfF03120AFA4bDf332c61A6e1766eF37BDB';
const mockUsdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:JPYC', address: mockJpyc, symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:USDC', address: mockUsdc, symbol: 'USDC', decimals: 6 },
  ],
}));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => [] }),
}));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [], opinions: () => [] }));

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const MINE = getAddress('0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const CONTRACT = getAddress('0x5fbdb2315678afecb367f032d93f642f64180aa3');
const E18 = 10n ** 18n;
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi([
  'function transferOwnership(address)',
  'function setPayout(address)',
  'function setApprovalForAll(address,bool)',
  'function withdrawTo(address to, address asset, uint256 amount)',
  'function withdraw(address asset, uint256 amount, address to)',
  'function redeem(uint256,address,address)',
  'function multicall(bytes[] data)',
]);
const f = (functionName: string, ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args } as never);
const multi = (...calls: Hex[]) => f('multicall', calls);
const read = (data: Hex): Decoded => withPayee(decodeTransaction({ to: CONTRACT, value: '0x0', data }), { to: CONTRACT, data }, ME);

async function show(decoded: Decoded, isTransaction = true) {
  await renderWithTheme(
    <RequestSheet request={{ kind: 'sign', host: 'app.example', self: ME, decoded, isTransaction, ...(isTransaction ? { fee, feeSymbol: 'ETH' } : null) } as never} requestKey={1} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />,
  );
  await act(async () => {});
}
const whole = () => screen.queryAllByLabelText(/^0x[0-9a-fA-F]{40}$/).map((x) => x.props.accessibilityLabel);

describe('A4-J37: everyone a contract or a shop’s money is handed to', () => {
  it('handed on twice: both whole, the last one, who keeps it, first', async () => {
    await show(read(multi(f('transferOwnership', MINE), f('transferOwnership', THIEF))));
    expect(screen.getAllByText('新しい持ち主')).toHaveLength(2);
    expect(whole()).toEqual([THIEF, MINE]);
  });

  it('behind an allowance that leads the sheet: the new owner is there all the same', async () => {
    await show(read(multi(f('setApprovalForAll', MINE, true), f('transferOwnership', THIEF))));
    expect(screen.getByText('NFT 全部')).toBeTruthy();
    expect(screen.getByText('新しい持ち主')).toBeTruthy();
    expect(whole()).toEqual([THIEF]);
  });

  it('a shop’s money too, and in a multicall in the multicall; the same one twice is there once', async () => {
    await show(read(multi(f('transferOwnership', MINE), multi(f('setPayout', THIEF), f('transferOwnership', MINE)))));
    expect(screen.getByText('新しい持ち主')).toBeTruthy();
    expect(screen.getByText('新しい届け先')).toBeTruthy();
    // (Whom the owner does not know before a contact, in whatever order the site has them: D8 of 2026-12-24.)
    expect(whole()).toEqual([THIEF, MINE]);
  });

  it('alone: as before', async () => {
    await show(read(f('transferOwnership', THIEF)));
    expect(screen.getByText('新しい持ち主')).toBeTruthy();
    expect(whole()).toEqual([THIEF]);
  });
});

describe('A4-J38: every token that goes to someone else', () => {
  const comet = (token: string, amount: bigint) => f('withdrawTo', THIEF, token, amount);
  const aave = (token: string, amount: bigint) => f('withdraw', token, amount, THIEF);

  it.each([
    ['Compound III', comet],
    ['Aave', aave],
  ])('%s, two tokens in one multicall: both amounts, and nothing said to be unread', async (_name, of) => {
    const d = read(multi(of(mockJpyc, E18), of(mockUsdc, 90_000_000_000n)));
    expect(d).toMatchObject({ redFlag: 'payee', payee: THIEF });
    expect(d).not.toHaveProperty('more');
    await show(d);
    expect(screen.getByText('出ていく量：1 JPYC、90,000 USDC')).toBeTruthy();
    expect(screen.queryByText(/どれだけ届くのかは読めません/)).toBeNull();
  });

  it('the amounts of one token are added up, between others too', async () => {
    await show(read(multi(comet(mockJpyc, E18), comet(mockUsdc, 5_000_000n), comet(mockJpyc, 2n * E18))));
    expect(screen.getByText('出ていく量：3 JPYC、5 USDC')).toBeTruthy();
  });

  it('a vault’s shares and a token beside them: what is not listed is said not to be read', async () => {
    const d = read(multi(f('redeem', 5n * E18, THIEF, ME), aave(mockUsdc, 1_000_000n)));
    expect(d).toMatchObject({ payee: THIEF, shares: 5n * E18, takes: [{ token: mockUsdc, amount: 1_000_000n }] });
    await show(d);
    expect(screen.getByText('出ていく量：1 USDC')).toBeTruthy();
    expect(screen.getByText('受け取り先にどれだけ届くのかは読めません。')).toBeTruthy();
  });

  it('nothing of it is asked of the chain a second time', () => {
    const data = multi(comet(mockJpyc, E18), comet(mockUsdc, 1n));
    expect(payeesToCheck(read(data), { to: CONTRACT, data }, ME)).toBeNull();
  });
});

describe('nothing twice, and no empty box', () => {
  it('J40: how many the calls are is in the title only', async () => {
    await show(read(multi(f('withdraw', mockUsdc, 1n, ME), f('withdraw', mockJpyc, 1n, ME))));
    expect(screen.getAllByText(/2 件の操作/)).toHaveLength(1);
    expect(screen.getByText(/^それぞれの中身は「くわしく見る」にあります。/)).toBeTruthy();
  });

  it('J39: a message whose words are all on the sheet has no くわしく見る', async () => {
    await show(decodeMessage(stringToHex('こんにちは'), 'app.example'), false);
    expect(screen.getByText('こんにちは')).toBeTruthy();
    expect(screen.queryByText('くわしく見る')).toBeNull();
  });

  it('…and anything with more to tell still has it', async () => {
    await show(read(multi(f('transferOwnership', THIEF))));
    await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
    expect(screen.getByText('操作 1')).toBeTruthy();
  });
});
