/**
 * Audit A2-M5 on the site's sheet: a 4+4 look-alike of an address paid before, saved as a contact, was green with
 * its name and the short form, and went with the swipe alone. Now a site's transfer to it is held to the look-alike
 * rule like any other (D91): red, the whole address by fours in place of the name row, the red line, and Face ID or
 * the PIN whatever サイトの承認 says. The real address is red too. A contact like nothing else is as before.
 */
import { act, screen } from '@testing-library/react-native';
import { encodeFunctionData, erc20Abi, getAddress, type Address } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import type { Contact } from '@/core/contacts/contacts';
import { groupedLines } from '@/core/contacts/lookalike';
import { decodeTransaction } from '@/core/decode/decode';
import type { SendRecord } from '@/core/history/history';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { addressCheck } from '@/wallet/addressCheck';
import { confirmation } from '@/wallet/requestFlow';
import { markUnlocked } from '@/wallet/unlockClock';
import { clockNow } from '@/core/guard/clock';

import { ARM_MS, RequestSheet, type SheetRequest } from '../RequestSheet';
import { forgetPairs } from '@/wallet/lookalikeMemory';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockBook: { list: Contact[] } = { list: [] };
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockBook.list, subscribe: () => () => {} }),
  // サイトの承認 at its lightest: only the four of Settings ask, a look-alike among them (D28 of 2026-12-26).
  getSiteAuthStore: () => ({ get: () => 'never' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));
jest.mock('@/wallet/tokenState', () => ({
  allTokens: () => [{ id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 }],
}));
const mockHistory: { list: SendRecord[] } = { list: [] };
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => mockHistory.list, subscribe: () => () => {} }),
}));
const mockAccounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' };
jest.mock('@/wallet/WalletProvider', () => ({ getAccountsStore: () => ({ get: () => mockAccounts, subscribe: () => () => {} }) }));

const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
// Public development addresses (Hardhat/Foundry), no real funds.
const REAL = getAddress('0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc');
const OTHER = getAddress('0x90f79bf6eb2c4f870365e785982e1f101e93b906');
// The same "0x3C44" and "93BC", in the same letter case, and a different middle.
const FAKE = (() => {
  for (let i = 0; ; i++) {
    const a = getAddress(`0x3c44${i.toString(16).padStart(32, 'd')}93bc`);
    if (a.slice(0, 6) === REAL.slice(0, 6) && a.slice(-4) === REAL.slice(-4)) return a;
  }
})();
const short = (a: string) => `${a.slice(0, 6)} ・・ ${a.slice(-4)}`;
const FIRST = 'はじめて送る相手です。アドレス全体を、相手が見せているものと一文字ずつ比べてください。';
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
// 1,000 JPYC: a send that makes someone known (KNOWN_AFTER, D126).
const sentTo = (to: Address): SendRecord => ({ hash: `0x${'11'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: mockAccounts.accounts[0].address as Address, to, amount: String(1000n * 10n ** 18n), at: 1, status: 'confirmed' });
const saved = (address: Address, trusted = false): Contact => ({ id: 'c1', address, name: '相手 1', icon: 'user', color: 'blue', trusted, createdAt: 2 });

const transferTo = (to: Address) => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, 10n ** 21n] }) });

async function show(decoded: ReturnType<typeof decodeTransaction>) {
  const onApprove = jest.fn();
  const r: SheetRequest = { kind: 'sign', host: 'shop.example', decoded, isTransaction: true, fee, feeSymbol: 'ETH' };
  await renderWithTheme(<RequestSheet request={r} network={NETWORKS.ethereum} onApprove={onApprove} onReject={() => {}} />);
  await act(async () => {});
  return onApprove;
}

beforeEach(() => {
  // (Else every send is asked about.)
  markUnlocked(clockNow());
  forgetPairs();
  mockBook.list = [];
  // The owner paid REAL once before.
  mockHistory.list = [sentTo(REAL)];
  addressCheck.reset();
});

describe('a site pays a look-alike saved as a contact (audit A2-M5)', () => {
  it.each([false, true])('red, the whole address by fours in place of the name row, and what is handed on asks (認証なしOK: %s)', async (trusted) => {
    mockBook.list = [saved(FAKE, trusted)];
    const decoded = transferTo(FAKE);
    const onApprove = await show(decoded);
    expect(screen.queryByText(FAKE)).toBeNull();
    expect(screen.queryByText(short(FAKE), { exact: false })).toBeNull();
    expect(screen.getByLabelText(FAKE)).toBeTruthy();
    for (const line of groupedLines(FAKE)) expect(screen.getByText(line)).toBeTruthy();
    expect(screen.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
    expect(screen.getByText('前に送ったアドレス')).toBeTruthy();
    // Known (saved by the owner), so not called someone new.
    expect(screen.queryByText(FIRST)).toBeNull();
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ saw: { told: true, alike: true, red: true } }));
    const { saw } = onApprove.mock.calls[0][0];
    expect(confirmation({ decoded, saw, isTransaction: true, networkId: 'ethereum', plain: 'x' }).ask).toBe(true);
  });

  it('the real address paid before: red too, naming the contact it looks like', async () => {
    mockBook.list = [saved(FAKE)];
    const onApprove = await show(transferTo(REAL));
    expect(screen.getByLabelText(REAL)).toBeTruthy();
    expect(screen.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
    expect(screen.getByText('アドレス帳の「相手 1」')).toBeTruthy();
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ saw: { told: true, alike: true, red: true } }));
  });

  it('a contact like no other known address: its name, and below it the address, green', async () => {
    mockBook.list = [saved(OTHER)];
    const onApprove = await show(transferTo(OTHER));
    expect(screen.getByText('相手 1')).toBeTruthy();
    expect(screen.getByText(OTHER)).toBeTruthy();
    expect(screen.queryByText(/頭と尻尾が同じ/)).toBeNull();
    expect(screen.queryByText(FIRST)).toBeNull();
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ saw: { told: true, alike: false, red: false } }));
  });
});
