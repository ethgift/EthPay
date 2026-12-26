/**
 * The question asked with Face ID or the PIN (confirmation, and the sheet's confirmQuestion for a screen reader):
 * - D96 (audit A2-M3, 2026-12-13): a Permit or a Permit2 signature names how much (or 「全部」) and who may use it, as
 *   an approve's question does; a Permit2 batch is counted.
 * - D113 (audit A2-L19, 2026-12-13): a multicall with allowances in it names the one that gives the most, worded as it
 *   would be alone.
 * - D8 of 2026-12-24: both in the words of the sheet, so that a token which the wallet does not list has the name that the
 *   sheet has read, an NFT its number, and what takes an allowance back is asked as that.
 */
import { encodeFunctionData, getAddress, parseAbi } from 'viem';

import { decodeTransaction, decodeTypedData, type Decoded } from '@/core/decode/decode';

import { confirmation, confirmQuestion, signerPrompt, spendRows, type SheetSaid } from '../requestFlow';

jest.mock('../chainState', () => ({ getClient: () => ({}), getHistoryStore: () => ({ get: () => [], update: () => {} }) }));
jest.mock('../protectedStores', () => ({
  getContactsStore: () => ({ get: () => [] }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
jest.mock('../tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const SPENDER = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const OTHER = getAddress('0x00000000000000000000000000000000000a11ce');
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
const MAX = 2n ** 256n - 1n;

const PERMIT_TYPES = {
  EIP712Domain: [
    { name: 'name', type: 'string' },
    { name: 'chainId', type: 'uint256' },
    { name: 'verifyingContract', type: 'address' },
  ],
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};
const permit = (token: string, value: bigint) =>
  decodeTypedData({
    types: PERMIT_TYPES,
    primaryType: 'Permit',
    domain: { name: 'T', chainId: 1, verifyingContract: token },
    message: { owner: ME, spender: SPENDER, value: value.toString(), nonce: '0', deadline: '9999999999' },
  });
const PERMIT_DETAILS = [
  { name: 'token', type: 'address' },
  { name: 'amount', type: 'uint160' },
  { name: 'expiration', type: 'uint48' },
  { name: 'nonce', type: 'uint48' },
];
const permitSingle = (amount: bigint) =>
  decodeTypedData({
    types: {
      PermitSingle: [
        { name: 'details', type: 'PermitDetails' },
        { name: 'spender', type: 'address' },
        { name: 'sigDeadline', type: 'uint256' },
      ],
      PermitDetails: PERMIT_DETAILS,
    },
    primaryType: 'PermitSingle',
    domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
    message: { details: { token: JPYC, amount: amount.toString(), expiration: '1', nonce: '0' }, spender: SPENDER, sigDeadline: '1' },
  });
const zeros = () =>
  decodeTypedData({
    types: { PermitBatch: [{ name: 'details', type: 'PermitDetails[]' }, { name: 'spender', type: 'address' }, { name: 'sigDeadline', type: 'uint256' }], PermitDetails: PERMIT_DETAILS },
    primaryType: 'PermitBatch',
    domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
    message: { details: [0, 1].map((nonce) => ({ token: JPYC, amount: '0', expiration: '1', nonce: String(nonce) })), spender: SPENDER, sigDeadline: '1' },
  });
const permitBatch = (last: string = PERMIT2) =>
  decodeTypedData({
    types: {
      PermitBatch: [
        { name: 'details', type: 'PermitDetails[]' },
        { name: 'spender', type: 'address' },
        { name: 'sigDeadline', type: 'uint256' },
      ],
      PermitDetails: PERMIT_DETAILS,
    },
    primaryType: 'PermitBatch',
    domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
    message: {
      details: [
        { token: JPYC, amount: '1', expiration: '1', nonce: '0' },
        { token: OTHER, amount: '1', expiration: '1', nonce: '0' },
        { token: last, amount: '2', expiration: '1', nonce: '0' },
      ],
      spender: SPENDER,
      sigDeadline: '1',
    },
  });

const askSign = (decoded: Decoded) => confirmation({ decoded, isTransaction: false, networkId: 'ethereum', plain: 'サイトの依頼を確認します。' }).question;
const askTx = (decoded: Decoded) => confirmation({ decoded, isTransaction: true, networkId: 'ethereum', plain: 'サイトの依頼を確認します。' }).question;

describe('D96: a Permit names how much and who', () => {
  it('everything of a listed token, with the account in front as web.tsx asks', () => {
    const q = askSign(permit(JPYC, MAX));
    expect(q).toBe('JPYC を全部引き出す権限を、0x3C44…93BC に与える署名をします。');
    expect(signerPrompt({ name: 'メイン', address: ME }, q)).toBe('「メイン」（0xf39F…2266）で、JPYC を全部引き出す権限を、0x3C44…93BC に与える署名をします。');
  });

  it('an amount of a listed token', () => {
    expect(askSign(permit(JPYC, 1500n * 10n ** 18n))).toBe('1,500 JPYC の引き出し権限を、0x3C44…93BC に与える署名をします。');
  });

  it('a token the wallet does not list: as the sheet has read it (D8 of 2026-12-24)', () => {
    expect(askSign(permit(OTHER, MAX))).toBe('未登録のトークン 全部 の引き出し権限を、0x3C44…93BC に与える署名をします。');
    expect(askSign(permit(OTHER, 42n))).toBe('未登録のトークン の引き出し権限を、0x3C44…93BC に与える署名をします。');
    const said = (what: { name: { symbol: string; decimals: number; stranger: true; posing?: true } } | { unread: 'nft' | 'unknown' }): SheetSaid => ({ read: [{ address: OTHER, ...what }] });
    const asked = (amount: bigint, s: SheetSaid) => confirmQuestion({ decoded: permit(OTHER, amount), isTransaction: false, networkId: 'ethereum', plain: 'x', said: s });
    const XYZ = said({ name: { symbol: 'XYZ', decimals: 1, stranger: true } });
    expect(asked(42n, XYZ)).toBe('4.2 XYZ（未登録のトークン） の引き出し権限を、0x3C44…93BC に与える署名をします。');
    expect(asked(MAX, XYZ)).toBe('XYZ（未登録のトークン） を全部引き出す権限を、0x3C44…93BC に与える署名をします。');
    // One that takes the name of a token that the wallet knows has no amount beside it.
    expect(asked(42n, said({ name: { symbol: 'JPYC', decimals: 18, stranger: true, posing: true } }))).toBe('「JPYC」と名乗る別のトークン の引き出し権限を、0x3C44…93BC に与える署名をします。');
    for (const unread of ['nft', 'unknown'] as const) expect(asked(42n, said({ unread }))).toBe('読めないトークン の引き出し権限を、0x3C44…93BC に与える署名をします。');
  });

  it('Permit2: one token, and a batch by its count', () => {
    expect(askSign(permitSingle(2n ** 160n - 1n))).toBe('JPYC を全部引き出す権限を、0x3C44…93BC に与える署名をします。');
    expect(askSign(permitBatch())).toBe('3 種類のトークンの引き出し権限を、0x3C44…93BC に与える署名をします。');
    // A token in two rows is one kind (audit A4-I19).
    expect(askSign(permitBatch(OTHER))).toBe('2 種類のトークンの引き出し権限を、0x3C44…93BC に与える署名をします。');
  });

  it('a Permit2 signature for nothing (one token, 0) is asked as a take-back (review of b81a300)', () => {
    expect(askSign(permitSingle(0n))).toBe('JPYC の許可を取り消す署名をします。');
    expect(askSign(permitSingle(1n))).toMatch(/JPYC の引き出し権限を、0x3C44…93BC に与える署名をします。$/);
    // The same token in two rows, both for nothing (audit A4-I19).
    expect(askSign(zeros())).toBe('JPYC の許可を取り消す署名をします。');
  });

  it('taking an allowance back is asked as that (D8 of 2026-12-24)', () => {
    const revoke = permit(JPYC, 0n);
    expect(revoke).toMatchObject({ kind: 'permit', revoke: true });
    expect(askSign(revoke)).toBe('JPYC の許可を取り消す署名をします。');
  });

  it('the sheet asks a screen reader the same', () => {
    expect(confirmQuestion({ decoded: permit(JPYC, MAX), isTransaction: false, networkId: 'ethereum', plain: 'x' })).toBe('JPYC を全部引き出す権限を、0x3C44…93BC に与える署名をします。');
  });
});

const ERC = parseAbi(['function approve(address spender, uint256 amount)', 'function transfer(address to, uint256 amount)', 'function multicall(bytes[] data)']);
const call = (functionName: 'approve' | 'transfer', amount: bigint) => encodeFunctionData({ abi: ERC, functionName, args: [SPENDER, amount] });
const batch = (to: string, ...calls: `0x${string}`[]) => decodeTransaction({ to, data: encodeFunctionData({ abi: ERC, functionName: 'multicall', args: [calls] }) });

describe('D113: a multicall names its strongest allowance', () => {
  it('an unlimited allowance among others, named as it would be alone', () => {
    const d = batch(JPYC, call('transfer', 1n), call('approve', 10n ** 18n), call('approve', MAX));
    // (And that there is more in it: a send, which is named where the account that signs is known.)
    expect(askTx(d)).toBe('JPYC を全部、0x3C44…93BC が使える許可を出します。ほかの操作もいっしょに実行します。');
    expect(askTx(d)).toBe(`${askTx(decodeTransaction({ to: JPYC, data: call('approve', MAX) }))}ほかの操作もいっしょに実行します。`);
  });

  it('one bounded allowance', () => {
    expect(askTx(batch(JPYC, call('approve', 5n * 10n ** 18n)))).toBe('5 JPYC まで、0x3C44…93BC が使える許可を出します。');
  });

  it("an NFT's approve in its collection's multicall: as it is alone, by its number where the sheet has read that it is one", () => {
    const alone = decodeTransaction({ to: OTHER, data: call('approve', 123_456n) });
    for (const decoded of [batch(OTHER, call('approve', 123_456n)), alone]) {
      expect(askTx(decoded)).toBe('未登録のトークン を、0x3C44…93BC が動かせる許可を出します。');
      expect(confirmQuestion({ decoded, isTransaction: true, networkId: 'ethereum', plain: 'x', self: ME, said: { read: [{ address: OTHER, unread: 'nft' }] } })).toBe('NFT（123456 番） を、0x3C44…93BC が動かせる許可を出します。');
    }
  });

  it('a whole collection handed over is the strongest, and asked as it is alone (review of b81a300)', () => {
    const all: Decoded = { kind: 'approve-all', collection: OTHER, operator: SPENDER, approved: true };
    const unlimited = decodeTransaction({ to: JPYC, data: call('approve', MAX) });
    const d: Decoded = { kind: 'batch', to: OTHER, value: 0n, selector: '0xac9650d8', calls: [unlimited, all] };
    expect(askTx(d)).toBe(`${askTx(all)}ほかの操作もいっしょに実行します。`);
    expect(askTx(d)).not.toBe(askTx(unlimited));
    // Taking a collection back is not an allowance: the unlimited one is named.
    const back: Decoded = { ...all, approved: false };
    expect(askTx({ ...d, calls: [unlimited, back] })).toBe('JPYC を全部、0x3C44…93BC が使える許可を出します。');
  });

  it('a multicall with no allowance asks as before', () => {
    expect(askTx(batch(JPYC, call('transfer', 1n)))).toBe('サイトの依頼を確認します。');
  });
});

describe('D100, D101: a payout to someone else', () => {
  const payout = (shares?: bigint): Decoded => ({ kind: 'contract-call', to: JPYC, value: 0n, selector: '0xba087652', redFlag: 'payee', payee: SPENDER, ...(shares !== undefined ? { shares } : null) });

  it('the question names who receives; a call to Uniswap not read says so', () => {
    expect(confirmQuestion({ decoded: payout(1n), isTransaction: true, networkId: 'ethereum', plain: 'x' })).toBe('受け取り先があなたではない操作をします。0x3C44…93BC が受け取ります。');
    const router: Decoded = { kind: 'contract-call', to: JPYC, value: 0n, selector: '0x3593564c', redFlag: 'router' };
    expect(confirmQuestion({ decoded: router, isTransaction: true, networkId: 'ethereum', plain: 'x' })).toBe('Uniswap への、読み解けない形の操作をします。');
  });

  it("a listed vault's redeem counts its shares toward the 24-hour amount; a withdraw, or a vault not listed, does not", () => {
    const rows = spendRows({ from: ME, networkId: 'ethereum', decoded: payout(5n) }, `0x${'11'.repeat(32)}`, { at: 0 });
    expect(rows).toEqual([expect.objectContaining({ tokenId: 'ethereum:JPYC', to: SPENDER, amount: '5', from: ME })]);
    expect(spendRows({ from: ME, networkId: 'ethereum', decoded: payout() }, `0x${'11'.repeat(32)}`, { at: 0 })).toEqual([]);
    const other: Decoded = { kind: 'contract-call', to: OTHER, value: 0n, selector: '0xba087652', redFlag: 'payee', payee: SPENDER, shares: 5n };
    expect(spendRows({ from: ME, networkId: 'ethereum', decoded: other }, `0x${'11'.repeat(32)}`, { at: 0 })).toEqual([]);
  });
});
