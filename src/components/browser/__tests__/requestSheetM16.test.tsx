/**
 * Audit M16 on the site's sheet: an ERC-20 transfer to a "poisoned" address (the same first 4 and last 4 characters
 * as someone the owner paid, a different middle) was green, with only the short form, the same for both. Now someone
 * new is yellow and shown whole with the first-time note; a look-alike is red, named, and always asks Face ID or the
 * PIN (PoC docs/security/poc/tests/ts/browser/m16-recipient.test.tsx, expectation reversed). The known addresses come
 * from the real stores here: contacts, sends from this app, and own accounts.
 */
import { act, screen } from '@testing-library/react-native';
import { encodeFunctionData, erc20Abi, getAddress, type Address } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import type { Contact } from '@/core/contacts/contacts';
import { decodeTransaction, riskOf } from '@/core/decode/decode';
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
// Public development address (Hardhat/Foundry), no real funds.
const REAL = getAddress('0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc');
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

const transferTo = (to: Address) => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, 10n ** 21n] }) });

async function show(decoded: ReturnType<typeof decodeTransaction>, extra: Partial<Extract<SheetRequest, { kind: 'sign' }>> = {}) {
  const onApprove = jest.fn();
  const r: SheetRequest = { kind: 'sign', host: 'shop.example', decoded, isTransaction: true, fee, feeSymbol: 'ETH', ...extra };
  await renderWithTheme(<RequestSheet request={r} network={NETWORKS.ethereum} onApprove={onApprove} onReject={() => {}} />);
  await act(async () => {});
  return onApprove;
}

beforeEach(() => {
  // (Else every send is asked about.)
  markUnlocked(clockNow());
  forgetPairs();
  mockBook.list = [];
  mockHistory.list = [];
  addressCheck.reset();
});

describe('M16: who a site pays', () => {
  it('someone paid before: green, the address in one line, no note', async () => {
    mockHistory.list = [sentTo(REAL)];
    const onApprove = await show(transferTo(REAL));
    expect(screen.getByText(REAL).props).toEqual(expect.objectContaining({ numberOfLines: 1, adjustsFontSizeToFit: true, selectable: true }));
    expect(screen.queryByText(FIRST)).toBeNull();
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ saw: { told: true, alike: false, red: false } }));
  });

  it('someone new: yellow, the whole address by fours, and the first-time note', async () => {
    const onApprove = await show(transferTo(REAL));
    expect(screen.getByLabelText(REAL)).toBeTruthy();
    // Two lines, each kept one line (made smaller on a narrow sheet, not wrapped into uneven pieces).
    for (const l of ['0x3C44 CdDd B6a9 00fa 2b58', '5dd2 99e0 3d12 FA42 93BC']) expect(screen.getByText(l).props).toEqual(expect.objectContaining({ numberOfLines: 1, adjustsFontSizeToFit: true }));
    expect(screen.getByText(FIRST)).toBeTruthy();
    expect(screen.queryByText(/頭と尻尾が同じ/)).toBeNull();
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ saw: { told: true, alike: false, red: false } }));
  });

  it('like someone paid before: red, named, ことわる first, and what is handed on asks Face ID or the PIN', async () => {
    mockHistory.list = [sentTo(REAL)];
    const decoded = transferTo(FAKE);
    // The decoder alone still calls it safe (riskOf is left as it is).
    expect(riskOf(decoded)).toBe('safe');
    const onApprove = await show(decoded);
    expect(screen.getByLabelText(FAKE)).toBeTruthy();
    expect(screen.queryByText(short(FAKE), { exact: false })).toBeNull();
    expect(screen.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
    expect(screen.getByText('前に送ったアドレス')).toBeTruthy();
    // To compare the whole address is said once, in red (the owner's rule D3 of 2026-12-23).
    expect(screen.queryByText(FIRST)).toBeNull();
    const labels = screen.getAllByText(/ことわる|スワイプで/).map((n) => n.props.children);
    expect(labels[0]).toBe('ことわる');
    await swipeToConfirm('スワイプで許可する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ saw: { told: true, alike: true, red: true } }));
    const { saw } = onApprove.mock.calls[0][0];
    expect(confirmation({ decoded, saw, isTransaction: true, networkId: 'ethereum', plain: 'x' }).ask).toBe(true);
  });

  it('like a contact, or like an own account the vault has given', async () => {
    mockBook.list = [{ id: 'c1', address: REAL, name: 'お店', icon: 'user', color: 'blue', trusted: true, createdAt: 0 }];
    await show(transferTo(FAKE));
    expect(screen.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
    expect(screen.getByText('アドレス帳の「お店」')).toBeTruthy();
    await screen.unmount();

    mockBook.list = [];
    addressCheck.mark(['a1'], []);
    await show(transferTo(getAddress(`0x7099${'0'.repeat(32)}79c8`)));
    expect(screen.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
    expect(screen.getByText('あなたのアカウント「メイン」')).toBeTruthy();
  });

  it('a contact: green, named, and no note', async () => {
    mockBook.list = [{ id: 'c1', address: REAL, name: 'お店', icon: 'user', color: 'blue', trusted: false, createdAt: 0 }];
    const onApprove = await show(transferTo(REAL));
    expect(screen.getByText('お店')).toBeTruthy();
    expect(screen.getByText(REAL)).toBeTruthy();
    expect(screen.queryByText(FIRST)).toBeNull();
    await swipeToConfirm('スワイプで実行する', { armMs: ARM_MS });
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ saw: { told: true, alike: false, red: false } }));
  });
});
