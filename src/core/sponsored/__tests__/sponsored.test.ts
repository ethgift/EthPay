/**
 * The shop pays the fee (docs/EIP7702.md §8): the parts that need no chain. Release conditions 2 (the four forms a site
 * is refused), 3 (the delegation: one address, one code, mainnet only, one way in), 4 (the payment signature is one
 * token transfer, with removals only of what was read) and 10 (the fee cap), and the two QR codes.
 * The same on a copy of mainnet: sponsored.anvil.test.ts (conditions 7 and 11).
 */
import { encodeFunctionData, erc20Abi, getAddress, keccak256, pad, parseAbi, recoverTypedDataAddress, toHex, zeroAddress, zeroHash, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { recoverAuthorizationAddress } from 'viem/utils';

import { ERR, route } from '@/core/provider/router';

import { CALIBUR, CALIBUR_DESIGNATION, caliburAbi, caliburFromBlock, delegationOf, ENTRY_POINT_V08, ENTRY_POINTS, isCaliburAccount, isPinnedCode, isSponsoredChain, keyHashOf, sponsoredChains } from '../calibur';
import { newShop, validateShop, editShop, changeToken, sponsoredFor } from '@/core/shop/shop';
import { CoinNotCheckable, startWatch, type Reader } from '@/core/shop/watch';

import { capFromText, capQuestion, capRaised, capState, capText, overCap } from '../feeCap';
import { BatchRefused, batchTypedData, checkBatch, checkDomain, executeData, MAX_CLEANUP, NO_CLEANUP, paymentBatch, signDeadline, type CaliburDomain, type Order, type SignedBatch } from '../payment';
import { encodeSponsoredAnswer, encodeSponsorRequest, parseSponsoredAnswer, parseSponsorRequest, type SponsoredAnswer } from '../qr';
import { NotPayable, readAccount } from '../account';
import { accountWideTypedData } from '../refuse';
import { signDelegation, signPayment, signRemoval } from '../sign';
import { AnswerBook, prepareSponsored } from '../submit';

// Made-up addresses and keys made here and thrown away: no real funds.
const KEY = generatePrivateKey();
const ME = privateKeyToAccount(KEY).address;
const SHOP = getAddress('0x5110000000000000000000000000000000000005');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const OTHER = getAddress('0xbad0000000000000000000000000000000000bad');
const ORDER: Order = { chainId: 1, token: JPYC, amount: 1000n * 10n ** 18n, shop: SHOP };
const DOMAIN: CaliburDomain = { name: 'Calibur', version: '1.0.0', chainId: 1, verifyingContract: ME, salt: pad(CALIBUR.address, { size: 32 }) };
const H1 = keccak256(toHex('key one'));
const H2 = keccak256(toHex('key two'));
const SPENDER = getAddress('0x00000000e20E49e6dCeE6e8283A0C090578F0fb9');

const batch = (over: Partial<SignedBatch> = {}, cleanup = NO_CLEANUP): SignedBatch => ({ ...paymentBatch({ account: ME, order: ORDER, seq: 3n, deadline: 1_900_000_000n, cleanup }), ...over });
const calls = (b: SignedBatch) => b.batchedCall.calls;
const refused = (b: SignedBatch, read = NO_CLEANUP, order = ORDER) => {
  try {
    checkBatch(b, { account: ME, order, read });
    return null;
  } catch (e) {
    if (e instanceof BatchRefused) return e.why;
    throw e;
  }
};
const selfCall = (functionName: 'revoke' | 'approveNative' | 'updateEntryPoint', args: readonly unknown[]) => ({
  to: ME,
  value: 0n,
  data: encodeFunctionData({ abi: caliburAbi, functionName, args } as Parameters<typeof encodeFunctionData>[0]),
});

describe('release condition 2: the four forms a site is refused, whatever the account', () => {
  const ctx = { chainId: 1, connected: ME };
  const typed = (domain: Record<string, unknown>, primaryType = 'Permit') =>
    JSON.stringify({ types: { EIP712Domain: [], [primaryType]: [] }, primaryType, domain: { chainId: 1, ...domain }, message: {} });

  it.each(ENTRY_POINTS)('typed data for the EntryPoint %s', (ep) => {
    expect(route('eth_signTypedData_v4', [ME, typed({ name: 'ERC4337', version: '1', verifyingContract: ep })], ctx)).toEqual({ type: 'error', error: ERR.accountWide });
    expect(route('eth_signTypedData_v4', [ME, typed({ name: 'x', verifyingContract: ep.toLowerCase() })], ctx)).toEqual({ type: 'error', error: ERR.accountWide });
  });

  it('typed data named for ERC-4337, at whatever address', () => {
    expect(accountWideTypedData(typed({ name: 'ERC4337', verifyingContract: OTHER }), ME)).toBe('entry-point');
  });

  it('typed data whose verifyingContract is the account itself, in any letters’ case', () => {
    for (const c of [ME, ME.toLowerCase(), `0x${ME.slice(2).toUpperCase()}`]) {
      expect(route('eth_signTypedData_v4', [ME, typed({ name: 'Calibur', version: '1.0.0', verifyingContract: c }, 'SignedBatchedCall')], ctx)).toEqual({ type: 'error', error: ERR.accountWide });
    }
  });

  it('typed data whose primary type is TypedDataSign (ERC-7739), for any app’s domain', () => {
    const permit2 = getAddress('0x000000000022D473030F116dDEE9F6B43aC78BA3');
    expect(route('eth_signTypedData_v4', [ME, typed({ name: 'Permit2', verifyingContract: permit2 }, 'TypedDataSign')], ctx)).toEqual({ type: 'error', error: ERR.accountWide });
  });

  it('a transaction to the account itself, with data or without', () => {
    expect(route('eth_sendTransaction', [{ from: ME, to: ME.toLowerCase(), data: '0x12345678' }], ctx)).toEqual({ type: 'error', error: ERR.accountWide });
    expect(route('eth_sendTransaction', [{ from: ME, to: ME, value: '0x1' }], ctx)).toEqual({ type: 'error', error: ERR.accountWide });
  });

  it('leaves the ordinary ones as they were: a token’s Permit, a call to anyone else', () => {
    expect(route('eth_signTypedData_v4', [ME, typed({ name: 'JPY Coin', version: '1', verifyingContract: JPYC })], ctx).type).toBe('sign');
    expect(route('eth_sendTransaction', [{ from: ME, to: OTHER, data: '0x12345678' }], ctx).type).toBe('sign');
    expect(route('personal_sign', [toHex('hello'), ME], ctx).type).toBe('sign');
  });
});

describe('A3B-L1: a domain field that is there but not a string is refused (the "ERC4337" written as bytes)', () => {
  const ctx = { chainId: 1, connected: ME };
  /** An EntryPoint the app does not list (an account whose Calibur entry point was moved to it). */
  const OTHER_EP = getAddress('0x1234567890AbcdEF1234567890aBcdef12345678');
  const op = (domain: Record<string, unknown>) =>
    JSON.stringify({ types: { PackedUserOperation: [{ name: 'sender', type: 'address' }] }, primaryType: 'PackedUserOperation', domain: { chainId: 1, ...domain }, message: { sender: ME } });
  const bytes = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

  it('the PoC: the name as character codes, at an address not in the list', () => {
    // viem signs the same digest for the two (a string field is hashed as the bytes it is given).
    expect(route('eth_signTypedData_v4', [ME, op({ name: 'ERC4337', version: '1', verifyingContract: OTHER_EP })], ctx)).toEqual({ type: 'error', error: ERR.accountWide });
    expect(route('eth_signTypedData_v4', [ME, op({ name: bytes('ERC4337'), version: '1', verifyingContract: OTHER_EP })], ctx)).toEqual({ type: 'error', error: ERR.invalid });
  });

  it.each([
    ['name as bytes', { name: bytes('ERC4337') }],
    ['name as a hex number', { name: 0x45524334333337 }],
    ['name as an object', { name: { 0: 69 } }],
    ['name null', { name: null }],
    ['version as bytes', { name: 'x', version: [49] }],
    ['verifyingContract as bytes', { name: 'x', verifyingContract: Array.from({ length: 20 }, () => 1) }],
    ['salt as bytes', { name: 'x', salt: Array.from({ length: 32 }, () => 0) }],
    ['salt as a number', { name: 'x', salt: 1 }],
  ])('%s', (_, domain) => {
    expect(route('eth_signTypedData_v4', [ME, op(domain)], ctx)).toEqual({ type: 'error', error: ERR.invalid });
  });

  it('a domain that is not an object at all', () => {
    for (const domain of [null, [], 'ERC4337', 1]) {
      const json = JSON.stringify({ types: { Permit: [] }, primaryType: 'Permit', domain, message: {} });
      expect(route('eth_signTypedData_v4', [ME, json], ctx)).toEqual({ type: 'error', error: ERR.invalid });
    }
  });

  it('leaves ordinary typed data as it was: string fields, or fields left out', () => {
    expect(route('eth_signTypedData_v4', [ME, op({ name: 'JPY Coin', version: '1', verifyingContract: JPYC, salt: zeroHash })], ctx).type).toBe('sign');
    expect(route('eth_signTypedData_v4', [ME, op({ name: 'Seaport' })], ctx).type).toBe('sign');
    expect(route('eth_signTypedData_v4', [ME, JSON.stringify({ types: { M: [] }, primaryType: 'M', message: {} })], ctx).type).toBe('sign');
  });
});

describe('release condition 3: the delegation', () => {
  it('is to Calibur v1.0.0 on mainnet, and nothing else can be asked of it', async () => {
    const a = await signDelegation(KEY, 1, 7);
    const authorization = { address: CALIBUR.address, chainId: 1, nonce: 7, r: a.r, s: a.s, yParity: a.yParity };
    expect(await recoverAuthorizationAddress({ authorization })).toBe(ME);
    // The signature is good for that address and chain only: chain 0 (every chain) or another delegate does not recover to the account.
    expect(await recoverAuthorizationAddress({ authorization: { ...authorization, chainId: 0 } })).not.toBe(ME);
    expect(await recoverAuthorizationAddress({ authorization: { ...authorization, address: OTHER } })).not.toBe(ME);
    expect(signDelegation.length).toBe(3);
    await expect(signDelegation(KEY, 1, -1)).rejects.toThrow();
    // Chain 0 (every chain), or a chain 「手数料はお店」 is not on, is never signed for.
    for (const chainId of [0, 137, 8453, 31337]) await expect(signDelegation(KEY, chainId, 7)).rejects.toThrow(RangeError);
  });

  it('is pinned to one code: one byte off, and it is not the code', () => {
    const code = `0x${'60'.repeat(CALIBUR.codeSize)}` as Hex;
    expect(isPinnedCode(code)).toBe(false);
    expect(isPinnedCode(undefined)).toBe(false);
    expect(sponsoredChains()).toEqual([1, 11155111]);
    expect(CALIBUR.address).toBe('0x000000009B1D0aF20D8C6d0A44e162d11F9b8f00');
  });

  it('tells an account’s code apart', () => {
    expect(delegationOf(undefined)).toEqual({ kind: 'none' });
    expect(delegationOf('0x')).toEqual({ kind: 'none' });
    expect(delegationOf(CALIBUR_DESIGNATION)).toEqual({ kind: 'calibur' });
    expect(delegationOf(CALIBUR_DESIGNATION.toUpperCase().replace('0X', '0x') as Hex)).toEqual({ kind: 'calibur' });
    // Calibur v1.1.0 is another delegate: replaced by v1.0.0.
    expect(delegationOf('0xef0100000000005c843e1ef5cd51f8b4d4a6f1ad49030e')).toMatchObject({ kind: 'other' });
    expect(delegationOf('0x6080604052')).toEqual({ kind: 'contract' });
    expect(isCaliburAccount(CALIBUR_DESIGNATION)).toBe(true);
    expect(isCaliburAccount('0xef0100000000005c843e1ef5cd51f8b4d4a6f1ad49030e')).toBe(false);
  });

  // The code is read for the only ways in: every EIP-7702 signature is made in sign.ts; the delegation and the payment
  // are signed for the register's 「手数料はお店」 QR alone, the removal for the address's settings alone.
  const { readdirSync, readFileSync, statSync } = jest.requireActual('fs') as {
    readdirSync(path: string): string[];
    readFileSync(path: string, encoding: 'utf8'): string;
    statSync(path: string): { isDirectory(): boolean };
  };
  const SRC = expect.getState().testPath!.replace(/\/core\/sponsored\/__tests__\/[^/]+$/, '');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = `${dir}/${name}`;
      // The app's code only: not its tests (src/test holds tests and their helpers).
      if (statSync(path).isDirectory()) return name === '__tests__' || path === `${SRC}/test` ? [] : files(path);
      return /\.tsx?$/.test(name) ? [path] : [];
    });
  // In the code, not in what its comments say about it: the file's tokens as TypeScript's parser reads them, one space
  // between each, comments left out. Text in strings is kept (a name written in one may be a use: obj['name']); a "//"
  // or "/*" in a string or a regular expression is not taken for a comment (audit A3B-I2).
  const ts = jest.requireActual('typescript') as typeof import('typescript');
  const tokensOf = (name: string, text: string): string => {
    const sf = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const out: string[] = [];
    const walk = (n: import('typescript').Node) => {
      // The parser hangs a /** … */ comment on the node after it: a comment all the same.
      if (n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode) return;
      const children = n.getChildren(sf);
      if (children.length) children.forEach(walk);
      else if (n.kind !== ts.SyntaxKind.EndOfFileToken) out.push(n.getText(sf));
    };
    walk(sf);
    return out.join(' ');
  };
  const read = new Map<string, string>();
  const code = (f: string) => read.get(f) ?? read.set(f, tokensOf(f, readFileSync(f, 'utf8'))).get(f)!;
  const using = (word: RegExp) => files(SRC).filter((f) => word.test(code(f))).map((f) => f.slice(SRC.length + 1)).sort();

  it('A3B-I2: reads the code after a "//" or "/*" in a string, and leaves comments out', () => {
    const planted = [
      "const headers = { Accept: 'image/*' };",
      'const s = await account.signAuthorization({ chainId: 0, address: site, nonce });',
      '/* a real comment: signPayment */',
      '/** A doc comment: signPayment. */',
      'export function f() {}',
      "const u = 'https://example.org'; const t = await account.signRemoval({ nonce });",
      'const r = /\\/\\*/; const q = signDelegation; // signPayment',
    ].join('\n');
    const c = tokensOf('planted.ts', planted);
    expect(c).toMatch(/\bsignAuthorization\b/);
    expect(c).toMatch(/\bsignRemoval\b/);
    expect(c).toMatch(/\bsignDelegation\b/);
    expect(c).not.toMatch(/\bsignPayment\b/);
    // In the app: the line of network-add.tsx with a URL in a string is read to its end.
    expect(code(`${SRC}/app/settings/network-add.tsx`)).toContain('keyboardType = "url"');
  });

  it('has one way in, read from the code', () => {
    expect(using(/\bsignAuthorization\b/)).toEqual(['core/sponsored/sign.ts']);
    // (activity.ts and signedAs.ts only read one in bytes already signed: holdsAuthorization, D160; signedAs, audit A4-I70.)
    expect(using(/\bauthorizationList\b/).filter((f) => !f.startsWith('core/sponsored/'))).toEqual(['core/activity/activity.ts', 'core/chain/fees.ts', 'core/tokens/transfer.ts', 'wallet/feeQuote.ts', 'wallet/shopTx.ts', 'wallet/signedAs.ts']);
    expect(using(/\bsignPayment\b/)).toEqual(['core/sponsored/sign.ts', 'wallet/sponsoredPay.ts']);
    // The delegation: with a payment, or in 「残った鍵を消す」 where the transaction's own number is known (D153).
    expect(using(/\bsignDelegation\b/)).toEqual(['core/sponsored/sign.ts', 'core/tokens/transfer.ts']);
    // The removal is signed where the transaction's own number is known, and asked for by 「委任を取り消す」 alone.
    expect(using(/\bsignRemoval\b/)).toEqual(['core/sponsored/sign.ts', 'core/tokens/transfer.ts']);
    expect(using(/\bremoveDelegation : true\b/)).toEqual(['wallet/delegationRemoval.ts']);
  });
});

describe('release condition 4: the payment signature', () => {
  it('is one transfer to the shop, with a deadline, the register as its only sender, and the whole batch turned back on a failure', () => {
    const b = batch();
    expect(calls(b)).toEqual([{ to: JPYC, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [SHOP, ORDER.amount] }) }]);
    expect(b).toMatchObject({ nonce: 3n, keyHash: zeroHash, executor: SHOP, deadline: 1_900_000_000n, batchedCall: { revertOnFailure: true } });
    expect(refused(b)).toBeNull();
  });

  it.each([
    ['no deadline (never expires)', { deadline: 0n }, 'deadline'],
    ['anyone may send it', { executor: zeroAddress }, 'executor'],
    ['someone else sends it', { executor: OTHER }, 'executor'],
    ['a failed call does not turn it back', { batchedCall: { calls: calls(batch()), revertOnFailure: false } }, 'revertOnFailure'],
    ['signed for another key', { keyHash: H1 }, 'keyHash'],
    ['another nonce line', { nonce: 2n ** 64n }, 'nonce'],
  ] as const)('is refused with %s', (_name, over, why) => {
    expect(refused(batch(over as Partial<SignedBatch>))).toBe(why);
  });

  it('is refused for another amount, recipient or token, a call to the zero address, or anything added', () => {
    const transfer = (to: Address, amount: bigint) => encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] });
    const with1 = (cs: SignedBatch['batchedCall']['calls']) => batch({ batchedCall: { calls: cs, revertOnFailure: true } });
    expect(refused(with1([{ to: JPYC, value: 0n, data: transfer(SHOP, ORDER.amount + 1n) }]))).toBe('transfer');
    expect(refused(with1([{ to: JPYC, value: 0n, data: transfer(OTHER, ORDER.amount) }]))).toBe('transfer');
    expect(refused(with1([{ to: OTHER, value: 0n, data: transfer(SHOP, ORDER.amount) }]))).toBe('transfer');
    expect(refused(with1([{ to: zeroAddress, value: 0n, data: transfer(SHOP, ORDER.amount) }]))).toBe('transfer');
    expect(refused(with1([{ to: JPYC, value: 1n, data: transfer(SHOP, ORDER.amount) }]))).toBe('transfer');
    expect(refused(with1([{ to: JPYC, value: 0n, data: `${transfer(SHOP, ORDER.amount)}00` as Hex }]))).toBe('transfer');
    // An allowance, a key added, the salt or anything else before it.
    const approve = { to: JPYC, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [OTHER, 1n] }) };
    const register = { to: ME, value: 0n, data: encodeFunctionData({ abi: parseAbi(['function register((uint8,bytes))']), functionName: 'register', args: [[2, '0x']] }) };
    const salt = { to: ME, value: 0n, data: encodeFunctionData({ abi: parseAbi(['function updateSalt(uint96)']), functionName: 'updateSalt', args: [1n] }) };
    const last = calls(batch())[0];
    for (const c of [approve, register, salt]) expect(refused(with1([c, last]))).not.toBeNull();
    // The order itself: no zero, not the account, token and shop not the same.
    expect(refused(batch(), NO_CLEANUP, { ...ORDER, shop: zeroAddress })).toBe('address');
    expect(refused(batch(), NO_CLEANUP, { ...ORDER, token: ME })).toBe('address');
    expect(refused(batch(), NO_CLEANUP, { ...ORDER, chainId: 137 })).toBe('chain');
    expect(refused(batch(), NO_CLEANUP, { ...ORDER, amount: 0n })).toBe('amount');
  });

  describe('「消して払う」: what was read, and only that', () => {
    const read = { keys: [H1, H2], spenders: [SPENDER], resetEntryPoint: true };

    it('removes every key read, puts each leftover allowance to 0 and the entry point back, then pays', () => {
      const b = batch({}, read);
      expect(calls(b)).toHaveLength(5);
      expect(calls(b).slice(0, 4).every((c) => c.to === ME && c.value === 0n)).toBe(true);
      expect(calls(b)[0]).toEqual(selfCall('revoke', [H1]));
      expect(calls(b)[1]).toEqual(selfCall('revoke', [H2]));
      expect(calls(b)[2]).toEqual(selfCall('approveNative', [SPENDER, 0n]));
      expect(calls(b)[3]).toEqual(selfCall('updateEntryPoint', [ENTRY_POINT_V08]));
      expect(refused(b, read)).toBeNull();
    });

    it('is refused for a key or a spender that was not read, an allowance of more than 0, another entry point, twice, out of order, or only part', () => {
      const last = calls(batch())[0];
      const b = (cs: SignedBatch['batchedCall']['calls']) => batch({ batchedCall: { calls: [...cs, last], revertOnFailure: true } });
      const H3 = keccak256(toHex('key three'));
      expect(refused(b([selfCall('revoke', [H3])]), read)).toBe('revoke');
      expect(refused(b([selfCall('revoke', [H1]), selfCall('revoke', [H1])]), read)).toBe('revoke');
      expect(refused(b([selfCall('approveNative', [OTHER, 0n])]), read)).toBe('approveNative');
      expect(refused(b([selfCall('approveNative', [SPENDER, 1n])]), read)).toBe('approveNative');
      expect(refused(b([selfCall('updateEntryPoint', [OTHER])]), read)).toBe('updateEntryPoint');
      expect(refused(b([selfCall('updateEntryPoint', [ENTRY_POINT_V08])]), { ...read, resetEntryPoint: false })).toBe('updateEntryPoint');
      expect(refused(b([selfCall('approveNative', [SPENDER, 0n]), selfCall('revoke', [H1])]), read)).toBe('revoke');
      expect(refused(b([selfCall('revoke', [H1]), selfCall('revoke', [H2]), selfCall('approveNative', [SPENDER, 0n])]), read)).toBe('cleanup');
      // A self-call to the zero address is the account itself to Calibur: never made.
      expect(refused(b([{ ...selfCall('revoke', [H1]), to: zeroAddress }]), read)).toBe('self-call');
      // Removals with nothing read to remove.
      expect(refused(b([selfCall('revoke', [H1])]))).toBe('revoke');
    });

    it('takes no more than one QR can carry', () => {
      const many = Array.from({ length: MAX_CLEANUP + 1 }, (_, i) => keccak256(toHex(i)));
      expect(() => batch({}, { keys: many, spenders: [], resetEntryPoint: false })).toThrow(BatchRefused);
    });
  });

  it('is signed only after the check, with the domain read from the chain, by the account’s own key', async () => {
    const b = batch();
    const signed = await signPayment(KEY, { account: ME, order: ORDER, domain: DOMAIN, batch: b, read: NO_CLEANUP, delegateNonce: 4 });
    expect(await recoverTypedDataAddress({ ...batchTypedData(DOMAIN, b), signature: signed.signature })).toBe(ME);
    expect(signed.authorization?.nonce).toBe(4);
    const none = await signPayment(KEY, { account: ME, order: ORDER, domain: DOMAIN, batch: b, read: NO_CLEANUP, delegateNonce: null });
    expect(none.authorization).toBeUndefined();
    await expect(signPayment(KEY, { account: ME, order: ORDER, domain: DOMAIN, batch: batch({ deadline: 0n }), read: NO_CLEANUP, delegateNonce: null })).rejects.toThrow(BatchRefused);
    await expect(signPayment(KEY, { account: ME, order: ORDER, domain: { ...DOMAIN, version: '1.1.0' }, batch: b, read: NO_CLEANUP, delegateNonce: null })).rejects.toThrow(BatchRefused);
    await expect(signPayment(KEY, { account: OTHER, order: ORDER, domain: DOMAIN, batch: b, read: NO_CLEANUP, delegateNonce: null })).rejects.toThrow();
    expect(() => checkDomain({ ...DOMAIN, chainId: 0 }, ME, 1)).toThrow(BatchRefused);
    expect(() => checkDomain({ ...DOMAIN, verifyingContract: OTHER }, ME, 1)).toThrow(BatchRefused);
    expect(executeData(b, signed.signature).slice(0, 10)).toBe(encodeFunctionData({ abi: caliburAbi, functionName: 'execute', args: [b, '0x'] }).slice(0, 10));
  });

  it('removal of a delegation is to the zero address, for the chain asked', async () => {
    const r = await signRemoval(KEY, 137, 9);
    expect(r).toMatchObject({ address: zeroAddress, chainId: 137, nonce: 9 });
    expect(await recoverAuthorizationAddress({ authorization: r })).toBe(ME);
    await expect(signRemoval(KEY, 0, 9)).rejects.toThrow();
  });

  it('keeps the key hash as Calibur does', () => {
    expect(keyHashOf({ keyType: 2, publicKey: '0x' })).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe('release condition 10: the fee cap', () => {
  const prices = { ethUsd: 3000n * 10n ** 8n, eurUsd: 11n * 10n ** 7n, jpyUsd: 666_667n };
  // 1 USD = 150 JPY: 1 JPY = 0.00666667 USD (units of 1e-8).
  it('compares in the currency it was set in', () => {
    const cap = capFromText('50', 'jpy')!;
    expect(cap).toEqual({ currency: 'jpy', value: '5000000000' });
    // 0.0001 ETH = 0.3 USD = 45 JPY: under 50.
    expect(overCap(10n ** 14n, cap, prices)).toBe(false);
    // 0.0002 ETH = 90 JPY: over.
    expect(overCap(2n * 10n ** 14n, cap, prices)).toBe(true);
    expect(overCap(2n * 10n ** 14n, capFromText('1', 'usd')!, prices)).toBe(false);
    expect(overCap(2n * 10n ** 14n, capFromText('0.0001', 'eth')!, prices)).toBe(true);
    expect(overCap(10n ** 14n, capFromText('0.0001', 'eth')!, prices)).toBe(false);
  });

  it('is taken as passed when the price is not known', () => {
    expect(overCap(1n, capFromText('50', 'jpy')!, { ethUsd: null, eurUsd: null, jpyUsd: null })).toBe(true);
    expect(overCap(1n, capFromText('50', 'jpy')!, { ...prices, jpyUsd: null })).toBe(true);
  });

  it('lets the register send on the scan alone under it, and asks the person at the register over it', () => {
    const cap = capFromText('50', 'jpy')!;
    expect(capQuestion(10n ** 14n, cap, prices)).toBeNull();
    const asked = capQuestion(2n * 10n ** 14n, cap, prices);
    expect(asked).toContain('50 円');
    expect(asked).toContain('90');
    // No price: asked, with the fee in ETH.
    expect(capQuestion(10n ** 14n, cap, { ethUsd: null, eurUsd: null, jpyUsd: null })).toContain('0.0001 ETH');
  });

  it('A4-I50: with no price, the question says it could not be compared, never that the fee is over the cap', () => {
    const none = { ethUsd: null, eurUsd: null, jpyUsd: null };
    const cap = capFromText('50', 'jpy')!;
    // 0.0001 ETH is 45 円 at the prices of this file: under the cap of 50 円.
    expect(capQuestion(10n ** 14n, cap, none)).toBe('いまは ETH の値段が分からず、上限（50 円）とくらべられません。手数料は最大 0.0001 ETH です。お店が払って送りますか？');
    expect(capState(10n ** 14n, cap, none)).toBe('unknown');
    expect(capState(10n ** 14n, cap, { ...prices, jpyUsd: null })).toBe('unknown');
    expect(capState(10n ** 14n, cap, prices)).toBe('within');
    expect(capState(2n * 10n ** 14n, cap, prices)).toBe('over');
    // A cap in ETH needs no price: over it is over it, and under it nothing is asked.
    const eth = capFromText('0.0001', 'eth')!;
    expect(capState(2n * 10n ** 14n, eth, none)).toBe('over');
    expect(capQuestion(2n * 10n ** 14n, eth, none)).toContain('上限（0.0001 ETH）をこえています');
    expect(capQuestion(10n ** 14n, eth, none)).toBeNull();
  });

  it('is set by the shop: on Ethereum, for a register without a contract; raising it (or another currency) is confirmed', () => {
    const shop = newShop({ name: 'カフェ', chainId: 1, token: JPYC });
    const cap = capFromText('50', 'jpy')!;
    const on = editShop(shop, { feeCap: cap });
    expect(on.feeCap).toEqual(cap);
    expect(sponsoredFor(on, JPYC)).toBe(true);
    // A payment in ETH itself is paid the ordinary way.
    expect(sponsoredFor(on, null)).toBe(false);
    expect(sponsoredFor(shop, JPYC)).toBe(false);
    expect(editShop(on, { feeCap: null }).feeCap).toBeUndefined();
    expect(validateShop({ ...on, chainId: 137 }).ok).toBe(false);
    expect(validateShop({ ...on, feeCap: { currency: 'jpy', value: '0' } }).ok).toBe(false);
    expect(validateShop({ ...on, feeCap: { currency: 'btc', value: '1' } }).ok).toBe(false);
    // Another chain turns it off.
    expect(changeToken(on, 137, null).feeCap).toBeUndefined();
    expect(capRaised(undefined, cap)).toBe(true);
    expect(capRaised(cap, capFromText('40', 'jpy')!)).toBe(false);
    expect(capRaised(cap, capFromText('60', 'jpy')!)).toBe(true);
    expect(capRaised(cap, capFromText('0.1', 'usd')!)).toBe(true);
    expect(capText(cap)).toBe('50 円');
    expect(capText(capFromText('0.0015', 'eth')!)).toBe('0.0015 ETH');
  });

  it('is a positive number, as typed', () => {
    expect(capFromText('0', 'jpy')).toBeNull();
    expect(capFromText('-1', 'jpy')).toBeNull();
    expect(capFromText('1e3', 'jpy')).toBeNull();
    expect(capFromText('0.123456789', 'jpy')).toBeNull();
    expect(capFromText('12.5', 'usd')).toEqual({ currency: 'usd', value: '1250000000' });
  });
});

describe('the two QR codes', () => {
  it('the register’s: mainnet, a token, an amount and the shop; read strictly', () => {
    const text = encodeSponsorRequest(ORDER);
    expect(text).toBe(`ethpay:sponsor?v=1&c=1&t=${JPYC}&a=${ORDER.amount}&s=${SHOP}`);
    expect(parseSponsorRequest(text)).toEqual(ORDER);
    expect(parseSponsorRequest(text.replace('c=1', 'c=137'))).toBeNull();
    expect(parseSponsorRequest(text.replace('c=1', 'c=0'))).toBeNull();
    expect(parseSponsorRequest(`${text}&x=1`)).toBeNull();
    expect(parseSponsorRequest(`${text}&a=1`)).toBeNull();
    expect(parseSponsorRequest(text.replace(`a=${ORDER.amount}`, 'a=0'))).toBeNull();
    expect(parseSponsorRequest(text.replace(SHOP, zeroAddress))).toBeNull();
    expect(parseSponsorRequest(text.replace(SHOP, JPYC))).toBeNull();
  });

  it('the register’s name (2026-12-16): UTF-8 in lowercase hex, read back exactly; a QR without one is read as before', () => {
    const text = encodeSponsorRequest({ ...ORDER, name: 'ことり珈琲 2号店' });
    expect(text).toMatch(/&m=[0-9a-f]+$/);
    expect(parseSponsorRequest(text)).toEqual({ ...ORDER, name: 'ことり珈琲 2号店' });
    expect(parseSponsorRequest(encodeSponsorRequest(ORDER))).toEqual(ORDER);
    const hex = (v: string) => Array.from(new TextEncoder().encode(v), (b) => b.toString(16).padStart(2, '0')).join('');
    const base = encodeSponsorRequest(ORDER);
    // Not as encodeSponsorRequest writes it: capitals, padding, an odd length, broken UTF-8, nothing.
    expect(parseSponsorRequest(`${base}&m=${hex('ことり').toUpperCase()}`)).toBeNull();
    expect(parseSponsorRequest(`${base}&m=${hex(' ことり ')}`)).toBeNull();
    expect(parseSponsorRequest(`${base}&m=${hex('ことり').slice(1)}`)).toBeNull();
    expect(parseSponsorRequest(`${base}&m=ff`)).toBeNull();
    expect(parseSponsorRequest(`${base}&m=`)).toBeNull();
    expect(parseSponsorRequest(`${base}&m=${hex('ことり')}&m=${hex('ことり')}`)).toBeNull();
    // A name that turns the text's direction or hides characters, or is longer than a register's name can be.
    for (const bad of ['ことり\u202eくりど', 'a\u0007b', 'a\u200fb', 'x'.repeat(41)]) {
      expect(parseSponsorRequest(`${base}&m=${hex(bad)}`)).toBeNull();
      expect(encodeSponsorRequest({ ...ORDER, name: bad })).toBe(base);
    }
    expect(parseSponsorRequest(`${base}&m=${hex('x'.repeat(40))}`)).toEqual({ ...ORDER, name: 'x'.repeat(40) });
  });

  // Audit A4-I85: what the register's own settings refuse in a name, so only a QR made by hand has it.
  it.each([
    ['a zero-width space', 0x200b],
    ['a word joiner', 0x2060],
    ['a line separator', 0x2028],
    ['a paragraph separator', 0x2029],
    ['a Hangul filler', 0x3164],
    ['a tag letter', 0xe0041],
    ['a soft hyphen', 0xad],
  ])('a name with %s in it is not read, nor written', (_label, code) => {
    const base = encodeSponsorRequest(ORDER);
    const hex = (v: string) => Array.from(new TextEncoder().encode(v), (b) => b.toString(16).padStart(2, '0')).join('');
    const mark = String.fromCodePoint(code);
    for (const name of [`La${mark}wson`, mark]) {
      expect(parseSponsorRequest(`${base}&m=${hex(name)}`)).toBeNull();
      expect(encodeSponsorRequest({ ...ORDER, name })).toBe(base);
    }
  });

  // Audit A4-I131: the joiner inside an emoji is what makes one picture of it; anywhere else it is a hidden character.
  it('a name with a joined emoji is kept; one with nothing to see, or a joiner between letters, is not', () => {
    for (const name of ['まちの食堂 👩‍🍳', '👩🏽‍🍳 キッチン', '🏴‍☠️ バー', '❤️‍🔥']) {
      expect(parseSponsorRequest(encodeSponsorRequest({ ...ORDER, name }))).toEqual({ ...ORDER, name });
    }
    const base = encodeSponsorRequest(ORDER);
    for (const name of ['La\u200dwson', '🍳\u200d店', '\u200d🍳', '🍳\u200d', '\u0301\ufe0f', '\ufe0f']) expect(encodeSponsorRequest({ ...ORDER, name })).toBe(base);
  });

  it('the customer’s answer: round trip, with and without the delegation and removals', async () => {
    const a = await signDelegation(KEY, 1, 0);
    const answer: SponsoredAnswer = { chainId: 1, from: ME, nonce: 0n, deadline: 1_900_000_000n, signature: `0x${'ab'.repeat(65)}`, cleanup: { keys: [H1], spenders: [SPENDER], resetEntryPoint: true }, authorization: a };
    const text = encodeSponsoredAnswer(answer);
    expect(parseSponsoredAnswer(text)).toEqual({ ...answer, authorization: { ...a, r: a.r.toLowerCase(), s: a.s.toLowerCase() } });
    const plain: SponsoredAnswer = { ...answer, cleanup: NO_CLEANUP, authorization: undefined };
    const plainText = encodeSponsoredAnswer(plain);
    expect(plainText).not.toContain('&k=');
    expect(plainText).not.toContain('&ai=');
    expect(parseSponsoredAnswer(plainText)).toEqual({ ...plain, authorization: undefined });
    // A QR of a first payment stays small enough to read off a phone.
    expect(encodeSponsoredAnswer({ ...answer, cleanup: NO_CLEANUP }).length).toBeLessThan(400);
  });

  it('the customer’s answer: a delegation the chain would skip is not read (s above the half, review of 2026-12-13)', async () => {
    const a = await signDelegation(KEY, 1, 0);
    const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    const twin = { ...a, s: pad(toHex(N - BigInt(a.s)), { size: 32 }), yParity: (a.yParity === 1 ? 0 : 1) as 0 | 1 };
    // The same signer, as a signature check alone would say.
    expect(await recoverAuthorizationAddress({ authorization: { address: CALIBUR.address, chainId: 1, ...twin } })).toBe(ME);
    const answer: SponsoredAnswer = { chainId: 1, from: ME, nonce: 0n, deadline: 1_900_000_000n, signature: `0x${'ab'.repeat(65)}`, cleanup: NO_CLEANUP };
    expect(parseSponsoredAnswer(encodeSponsoredAnswer({ ...answer, authorization: a }))).not.toBeNull();
    expect(parseSponsoredAnswer(encodeSponsoredAnswer({ ...answer, authorization: twin }))).toBeNull();
    expect(parseSponsoredAnswer(encodeSponsoredAnswer({ ...answer, authorization: { ...a, s: zeroHash } }))).toBeNull();
    expect(parseSponsoredAnswer(encodeSponsoredAnswer({ ...answer, authorization: { ...a, r: zeroHash } }))).toBeNull();
  });

  it('the customer’s answer: anything out of shape is not read', () => {
    const base = encodeSponsoredAnswer({ chainId: 1, from: ME, nonce: 0n, deadline: 1_900_000_000n, signature: `0x${'ab'.repeat(65)}`, cleanup: NO_CLEANUP });
    expect(parseSponsoredAnswer(base.replace('c=1', 'c=137'))).toBeNull();
    expect(parseSponsoredAnswer(base.replace('d=1900000000', 'd=0'))).toBeNull();
    expect(parseSponsoredAnswer(`${base}&k=${H1.slice(2)},${H1.slice(2)}`)).toBeNull();
    expect(parseSponsoredAnswer(`${base}&e=2`)).toBeNull();
    expect(parseSponsoredAnswer(`${base}&ai=1&ay=1`)).toBeNull();
    expect(parseSponsoredAnswer(`${base}&g=00`)).toBeNull();
    expect(parseSponsoredAnswer(base.replace(ME, zeroAddress))).toBeNull();
  });
});

describe('an account on Calibur v1.0.0 is a plain one for the register (docs/EIP7702.md §6)', () => {
  const reader = (code: Hex, chainId: number) => ({ chain: { id: chainId }, getBlockNumber: async () => 100n, getCode: async () => code }) as unknown as Reader;
  const target = { token: null, to: SHOP, amount: 1n };

  it('a shop delegated to it on Ethereum still takes ETH; any other code, or another chain, does not', async () => {
    await expect(startWatch([reader(CALIBUR_DESIGNATION, 1)], target)).resolves.toMatchObject({ start: 100n });
    await expect(startWatch([reader('0xef0100000000005c84f8fd50b21cac312528a64437030e', 1)], target)).rejects.toThrow(CoinNotCheckable);
    await expect(startWatch([reader(CALIBUR_DESIGNATION, 137)], target)).rejects.toThrow(CoinNotCheckable);
    await expect(startWatch([reader('0x6080604052', 1)], target)).rejects.toThrow(CoinNotCheckable);
  });
});

/**
 * Sepolia (the owner, 2026-12-14): 「手数料はお店」 works there in a development build, to run the whole flow before the
 * release; a release build stays on mainnet alone. Calibur v1.0.0 is on Sepolia at the same address with the same code
 * (read on 2026-12-14). Here __DEV__ is switched as a release bundle has it.
 */
describe('Sepolia: in a development build only', () => {
  const SEPOLIA = 11_155_111;
  const g = globalThis as unknown as { __DEV__: boolean };
  const DEV = g.__DEV__;
  afterEach(() => {
    g.__DEV__ = DEV;
  });
  const order: Order = { ...ORDER, chainId: SEPOLIA };
  const answer: SponsoredAnswer = { chainId: SEPOLIA, from: ME, nonce: 0n, deadline: 1_900_000_000n, signature: `0x${'ab'.repeat(65)}`, cleanup: NO_CLEANUP };
  const sepoliaShop = () => editShop(newShop({ name: 'ことり珈琲', chainId: SEPOLIA, token: JPYC }), { feeCap: capFromText('50', 'jpy')! });
  const b = () => paymentBatch({ account: ME, order, seq: 0n, deadline: 1_900_000_000n, cleanup: NO_CLEANUP });

  it('a development build: the delegation, the QRs, the batch and the shop take Sepolia, each for its own chain', async () => {
    g.__DEV__ = true;
    expect(sponsoredChains()).toEqual([1, SEPOLIA]);
    expect(caliburFromBlock(SEPOLIA)).toBe(8_391_000n);
    expect(caliburFromBlock(1)).toBe(22_430_000n);
    const a = await signDelegation(KEY, SEPOLIA, 3);
    const authorization = { address: CALIBUR.address, chainId: SEPOLIA, nonce: 3, r: a.r, s: a.s, yParity: a.yParity };
    expect(await recoverAuthorizationAddress({ authorization })).toBe(ME);
    // Signed for Sepolia: not good on mainnet.
    expect(await recoverAuthorizationAddress({ authorization: { ...authorization, chainId: 1 } })).not.toBe(ME);
    expect(parseSponsorRequest(encodeSponsorRequest(order))).toEqual(order);
    expect(parseSponsoredAnswer(encodeSponsoredAnswer(answer))).toEqual({ ...answer, authorization: undefined });
    expect(() => checkBatch(b(), { account: ME, order, read: NO_CLEANUP })).not.toThrow();
    expect(() => checkDomain({ ...DOMAIN, chainId: SEPOLIA }, ME, SEPOLIA)).not.toThrow();
    // The domain is the order's chain's: a mainnet domain for a Sepolia order is refused.
    expect(() => checkDomain(DOMAIN, ME, SEPOLIA)).toThrow(BatchRefused);
    expect(sponsoredFor(sepoliaShop(), JPYC)).toBe(true);
    expect(validateShop(sepoliaShop()).ok).toBe(true);
    // The register's chain, the order's and the answer's are one.
    const client = { chain: { id: 1 } } as unknown as Parameters<typeof prepareSponsored>[0];
    expect(await prepareSponsored(client, SHOP, order, answer)).toEqual({ ok: false, reason: 'mismatch' });
    const sepoliaClient = { chain: { id: SEPOLIA } } as unknown as Parameters<typeof prepareSponsored>[0];
    expect(await prepareSponsored(sepoliaClient, SHOP, order, { ...answer, chainId: 1 })).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('a release build: mainnet alone; nothing of Sepolia is signed, read, sent, offered or kept', async () => {
    // Where nothing says (plain Node), as a release.
    (g as { __DEV__?: boolean }).__DEV__ = undefined;
    expect(sponsoredChains()).toEqual([1]);
    g.__DEV__ = false;
    expect(sponsoredChains()).toEqual([1]);
    expect(isSponsoredChain(SEPOLIA)).toBe(false);
    expect(isSponsoredChain(1)).toBe(true);
    await expect(signDelegation(KEY, SEPOLIA, 3)).rejects.toThrow(RangeError);
    expect(parseSponsorRequest(encodeSponsorRequest(order))).toBeNull();
    expect(parseSponsoredAnswer(encodeSponsoredAnswer(answer))).toBeNull();
    // Not even put together: paymentBatch checks it as it makes it.
    expect(() => b()).toThrow(new BatchRefused('chain'));
    expect(() => checkDomain({ ...DOMAIN, chainId: SEPOLIA }, ME, SEPOLIA)).toThrow(BatchRefused);
    const sepoliaClient = { chain: { id: SEPOLIA } } as unknown as Parameters<typeof prepareSponsored>[0];
    expect(await prepareSponsored(sepoliaClient, SHOP, order, answer)).toEqual({ ok: false, reason: 'mismatch' });
    await expect(readAccount(sepoliaClient, ME)).rejects.toEqual(new NotPayable('read'));
    // A shop on Sepolia offers no 「手数料はお店」, and a cap kept for one is not taken.
    g.__DEV__ = true;
    const kept = sepoliaShop();
    g.__DEV__ = false;
    expect(sponsoredFor(kept, JPYC)).toBe(false);
    expect(validateShop(kept).ok).toBe(false);
    // A shop on Sepolia delegated to Calibur is not a plain address for the coin there.
    const reader = { chain: { id: SEPOLIA }, getBlockNumber: async () => 100n, getCode: async () => CALIBUR_DESIGNATION } as unknown as Reader;
    await expect(startWatch([reader], { token: null, to: SHOP, amount: 1n })).rejects.toThrow(CoinNotCheckable);
    // Mainnet as before.
    expect(parseSponsorRequest(encodeSponsorRequest(ORDER))).toEqual(ORDER);
    expect(refused(batch())).toBeNull();
  });
});

describe('A3B-M1: the register keeps the answers it read, one order each', () => {
  const answer: SponsoredAnswer = { chainId: 1, from: ME, nonce: 3n, deadline: 1_900_000_600n, signature: `0x${'ab'.repeat(65)}`, cleanup: NO_CLEANUP };

  it('takes an answer again for its own order only, whatever its signature’s bytes', () => {
    const book = new AnswerBook(() => 0);
    expect(book.claim(answer, 'order 1')).toBe(true);
    expect(book.claim(answer, 'order 1')).toBe(true);
    expect(book.claim(answer, 'order 2')).toBe(false);
    // The same signature with other bytes (its s flipped, say) is the same answer.
    expect(book.claim({ ...answer, signature: `0x${'cd'.repeat(65)}`, from: ME.toLowerCase() as Address }, 'order 2')).toBe(false);
    // A new signature (a new deadline, another number, another account) is another answer.
    expect(book.claim({ ...answer, deadline: answer.deadline + 1n }, 'order 2')).toBe(true);
    expect(book.claim({ ...answer, nonce: 4n }, 'order 2')).toBe(true);
    expect(book.claim({ ...answer, from: OTHER }, 'order 2')).toBe(true);
  });

  it('forgets after half an hour (the signature lives ten minutes), and keeps at most its size', () => {
    let now = 0;
    const book = new AnswerBook(() => now, 30 * 60_000, 2);
    book.claim(answer, 'order 1');
    now = 29 * 60_000;
    expect(book.claim(answer, 'order 2')).toBe(false);
    now = 31 * 60_000;
    expect(book.claim(answer, 'order 2')).toBe(true);
    book.claim({ ...answer, nonce: 5n }, 'order 3');
    book.claim({ ...answer, nonce: 6n }, 'order 4');
    // The oldest went to make room.
    expect(book.claim(answer, 'order 5')).toBe(true);
  });
});

describe('A3B-L2: the deadline the customer signs is bounded by the phone’s clock', () => {
  const phoneMs = 1_800_000_000_000;
  const phone = 1_800_000_000n;
  it('an honest block (behind the phone, or a little ahead): its own time + 10 minutes', () => {
    expect(signDeadline(phone - 12n, phoneMs)).toBe(phone - 12n + 600n);
    expect(signDeadline(phone + 120n, phoneMs)).toBe(phone + 720n);
  });
  it('a phone whose clock is minutes slow (review R-B-3): still the block + 10 minutes', () => {
    expect(signDeadline(phone + 4n * 60n, phoneMs)).toBe(phone + 4n * 60n + 600n);
    expect(signDeadline(phone + 30n * 60n, phoneMs)).toBe(phone + 30n * 60n + 600n);
    expect(signDeadline(phone + 3600n, phoneMs)).toBe(phone + 3600n + 600n);
  });
  it('a block said to be far ahead: the phone’s clock + an hour + 10 minutes', () => {
    expect(signDeadline(phone + 365n * 86_400n, phoneMs)).toBe(phone + 4200n);
    expect(signDeadline(phone + 3601n, phoneMs + 999)).toBe(phone + 4200n);
  });
});
