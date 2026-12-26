/**
 * Audit A4-L60: a site that says 「お支払いに失敗しました。もう一度」 and asks for the same payment again got a sheet that
 * said 「はじめて送る相手です」 and nothing of the payment a minute before. It now says what the send screen says
 * (core/history/twin), in place of that note. The history is the real reading of the store's rows.
 */
import { act, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { encodeFunctionData, erc20Abi, getAddress, parseAbi, type Address, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, decodeTypedData, type Decoded } from '@/core/decode/decode';
import { clockNow } from '@/core/guard/clock';
import type { SendRecord } from '@/core/history/history';
import { renderWithTheme } from '@/test/render';
import { confirmation } from '@/wallet/requestFlow';
import { releaseAll, releaseOwn, reserve, reserveOwn } from '@/wallet/reserved';
import { markUnlocked } from '@/wallet/unlockClock';

import { RequestSheet, type SheetRequest } from '../RequestSheet';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockEmpty: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockEmpty, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'never' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));
jest.mock('@/wallet/tokenState', () => {
  const list = [{ id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 }];
  return { allTokens: () => list, findAnyToken: (id: string) => list.find((x) => x.id === id) };
});
const mockHistory: { list: SendRecord[] } = { list: [] };
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => mockHistory.list, subscribe: () => () => {} }),
}));
const mockAccounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' };
jest.mock('@/wallet/WalletProvider', () => ({ getAccountsStore: () => ({ get: () => mockAccounts, subscribe: () => () => {} }) }));

const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
// Public development addresses (Hardhat/Foundry), no real funds.
const ME = mockAccounts.accounts[0].address as Address;
const SHOP = getAddress('0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc');
const OTHER = getAddress('0x90f79bf6eb2c4f870365e785982e1f101e93b906');
const FIRST = /^はじめて送る相手です/;
const PAID = '同じ相手に先ほど送金しています。\n（1分前、5,000 JPYC）\nよろしいですか？';
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const AMOUNT = 5_000n * 10n ** 18n;

const paid = (over: Partial<SendRecord> = {}): SendRecord => ({
  hash: `0x${'11'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: ME, to: SHOP, amount: AMOUNT.toString(), at: Date.now() - 65_000, status: 'confirmed', fromSite: true, ...over,
});
const transferTo = (to: Address) => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, AMOUNT] }) });

async function show(decoded: Decoded, extra: Partial<Extract<SheetRequest, { kind: 'sign' }>> = {}) {
  const r: SheetRequest = { kind: 'sign', host: 'shop.example', decoded, isTransaction: true, fee, feeSymbol: 'ETH', self: ME, ...extra };
  await renderWithTheme(<RequestSheet request={r} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />);
  await act(async () => {});
}

beforeEach(() => {
  // Unlocked, the clock untouched since: else every send asks (audit A4-C313).
  markUnlocked(clockNow());
  mockHistory.list = [];
  releaseAll();
});

it('the same payment asked again: said to be paid a minute ago, in place of 「はじめて送る相手」; the whole address stays', async () => {
  mockHistory.list = [paid()];
  await show(transferTo(SHOP));
  expect(screen.getByText(PAID)).toBeTruthy();
  expect(screen.queryByText(FIRST)).toBeNull();
  expect(screen.getByLabelText(SHOP)).toBeTruthy();
});

it('no Face ID or PIN is forced by it: the owner\'s setting stays', async () => {
  mockHistory.list = [paid()];
  expect(confirmation({ decoded: transferTo(SHOP), saw: { told: true, alike: false }, isTransaction: true, networkId: 'ethereum', plain: 'x' }).ask).toBe(false);
});

it('someone the owner knows, paid a minute ago from the send screen: said too', async () => {
  mockHistory.list = [paid({ fromSite: undefined })];
  await show(transferTo(SHOP));
  expect(screen.getByText(PAID)).toBeTruthy();
});

it('a signed transfer (EIP-3009) counts, before and now', async () => {
  mockHistory.list = [paid({ kind: 'signed' })];
  const typed = {
    domain: { name: 'JPY Coin', version: '1', chainId: 1, verifyingContract: JPYC },
    primaryType: 'TransferWithAuthorization',
    types: { TransferWithAuthorization: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }] },
    message: { from: ME, to: SHOP, value: AMOUNT.toString(), validAfter: '0', validBefore: '9999999999', nonce: `0x${'22'.repeat(32)}` },
  };
  const decoded = decodeTypedData(JSON.stringify(typed));
  expect(decoded.kind).toBe('signed-transfer');
  await show(decoded, { isTransaction: false, fee: null });
  expect(screen.getByText(PAID)).toBeTruthy();
});

it('paid from another address of this wallet: said too, as on the send screen (audit A4-L72)', async () => {
  mockHistory.list = [paid({ from: OTHER })];
  await show(transferTo(SHOP));
  expect(screen.getByText(PAID)).toBeTruthy();
});

it('a 「手数料はお店」 signature that a shop can still send: said, and this recipient stays someone new', async () => {
  const at = Date.now() - 65_000;
  const sponsored = { seq: '1', deadline: String(Math.floor(at / 1000) + 600) };
  mockHistory.list = [paid({ to: OTHER, kind: 'signed', sponsored, status: 'pending', at, fromSite: undefined })];
  await show(transferTo(SHOP));
  expect(screen.getByText(/^さっき『手数料はお店』で 5,000 JPYC の支払いに署名しました。/)).toBeTruthy();
  expect(screen.getByText(FIRST)).toBeTruthy();
});

describe('J06: the first one is not written down yet', () => {
  const waiting = (over: Partial<SendRecord> = {}) => paid({ hash: '0x', status: 'pending', fromSite: undefined, ...over });

  it('a site\'s that waits its turn: said, in place of 「はじめて送る相手」, for as long as it waits', async () => {
    reserve('first', [waiting()]);
    await show(transferTo(SHOP));
    expect(screen.getByText(PAID)).toBeTruthy();
    expect(screen.queryByText(FIRST)).toBeNull();
    await act(async () => reserve('first', [waiting({ at: Date.now() - 45 * 60_000 })]));
    expect(screen.getByText(/（45分前、5,000 JPYC）/)).toBeTruthy();
    await act(async () => releaseAll());
    expect(screen.queryByTestId('twin-warning')).toBeNull();
    expect(screen.getByText(FIRST)).toBeTruthy();
  });

  it('an own send whose number is asked for: said', async () => {
    reserveOwn({ id: 'own', fn: '送金', row: waiting() });
    await show(transferTo(SHOP));
    expect(screen.getByText(PAID)).toBeTruthy();
    await act(async () => releaseOwn('own'));
    expect(screen.queryByTestId('twin-warning')).toBeNull();
  });

  it('an allowance that waits is no payment; and the request itself, once approved, is not on the sheet any more', async () => {
    reserve('first', [waiting({ kind: 'allowance' })]);
    const r: SheetRequest = { kind: 'sign', host: 'shop.example', decoded: transferTo(SHOP), isTransaction: true, fee, feeSymbol: 'ETH', self: ME };
    let asked!: (request: SheetRequest | null) => void;
    const Asked = () => {
      const [request, set] = useState<SheetRequest | null>(r);
      asked = set;
      return <RequestSheet request={request} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />;
    };
    await renderWithTheme(<Asked />);
    await act(async () => {});
    expect(screen.queryByTestId('twin-warning')).toBeNull();
    // web.tsx takes it off the sheet before it is handed over (hideForNow).
    await act(async () => {
      asked(null);
      reserve('this', [waiting()]);
    });
    expect(screen.queryByTestId('twin-warning')).toBeNull();
  });
});

it('two in one request, one of them paid a minute ago: only the other is called someone new', async () => {
  mockHistory.list = [paid()];
  const transfer = (to: Address): Hex => encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, AMOUNT] });
  await show(decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: parseAbi(['function multicall(bytes[] data)']), functionName: 'multicall', args: [[transfer(SHOP), transfer(OTHER)]] }) }));
  expect(screen.getByText(PAID)).toBeTruthy();
  expect(screen.getByText(FIRST)).toBeTruthy();
});

it('nothing is said for a payment to someone else, that failed, or half an hour ago', async () => {
  mockHistory.list = [paid({ to: OTHER }), paid({ status: 'failed' }), paid({ at: Date.now() - 31 * 60_000 })];
  await show(transferTo(SHOP));
  expect(screen.queryByTestId('twin-warning')).toBeNull();
  expect(screen.getByText(FIRST)).toBeTruthy();
});
