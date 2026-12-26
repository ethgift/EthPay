/**
 * Regression tests for the signing items of the 2026-12-09 audit (H1, L8), made from its PoC
 * (docs/security/poc/tests/ts/signing/core.poc.test.ts on docs/design-plan). They call the real
 * decoder and the confirmation() that web.tsx uses to decide Face ID / the PIN.
 */
import { encodeFunctionData, getAddress, parseAbi, zeroAddress, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import { decodeTransaction, decodeTypedData, PERMIT2, riskOf, type Decoded } from '@/core/decode/decode';
import { DEFAULT_SITE_AUTH, type SiteAuth } from '@/core/provider/authPolicy';
import { clockNow } from '@/core/guard/clock';
import { recentRecipients, recentSends, type SendRecord } from '@/core/history/history';
import { usedInWindow } from '@/core/limits/limits';
import { typesOf } from '@/test/signatures';
import { confirmation, confirmQuestion, recordSent, recordSigned, type SheetSaw } from '@/wallet/requestFlow';
import { markUnlocked } from '@/wallet/unlockClock';

// The public test key of the PoC (0x11…11): not a wallet anyone uses.
const ME = privateKeyToAccount(`0x${'11'.repeat(32)}` as Hex).address;
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const BAYC = '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D';

let mockSiteAuth: SiteAuth = DEFAULT_SITE_AUTH;
let mockLimits: Record<string, string> = {};
let mockHistory: SendRecord[] = [];
let mockFull = false;
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({}),
  getHistoryStore: () => ({ get: () => mockHistory, update: (fn: (l: SendRecord[]) => SendRecord[]) => {
    if (mockFull) throw new Error('database or disk is full');
    return (mockHistory = fn(mockHistory));
  } }),
}));
// Limits as shipped (DEFAULT_LIMITS = {}), but where a test sets one.
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => [] }),
  getLimitsStore: () => ({ get: () => mockLimits }),
  getSiteAuthStore: () => ({ get: () => mockSiteAuth }),
}));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));
jest.mock('@/core/tokens/transfer', () => ({ waitForOutcome: jest.fn(async () => 'confirmed') }));

const POLICIES: SiteAuth[] = ['always', 'money', 'large', 'never'];

/** What web.tsx approve() does, with what the sheet found handed over (`saw`): here one that could tell all of it. */
function asksUnder(policy: SiteAuth, decoded: Decoded, opts: { isTransaction?: boolean; saw?: SheetSaw } = {}): boolean {
  mockSiteAuth = policy;
  return confirmation({ decoded, saw: opts.saw ?? { told: true, alike: false }, isTransaction: opts.isTransaction ?? false, networkId: 'ethereum', plain: 'サイトの依頼を確認します。' }).ask;
}
/** The settings under which it asks. */
const asking = (decoded: Decoded, opts?: Parameters<typeof asksUnder>[2]) => POLICIES.filter((p) => asksUnder(p, decoded, opts));
/** The three that go by what a request does; 「たしかめない」 is the fourth. */
const BY_THE_CHOICE: SiteAuth[] = ['always', 'money', 'large'];

const EIP712Domain = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
const transferWithAuthorization = {
  types: {
    EIP712Domain,
    TransferWithAuthorization: [
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' },
      { name: 'validBefore', type: 'uint256' },
      { name: 'nonce', type: 'bytes32' },
    ],
  },
  primaryType: 'TransferWithAuthorization',
  domain: { name: 'JPY Coin', version: '1', chainId: 1, verifyingContract: JPYC },
  message: { from: ME, to: ATTACKER, value: (10n ** 30n).toString(), validAfter: '0', validBefore: '99999999999', nonce: `0x${'00'.repeat(31)}01` },
};

beforeEach(() => {
  // Unlocked, the clock untouched since: else every send asks, whatever the setting (audit A4-C313).
  markUnlocked(clockNow());
  mockSiteAuth = DEFAULT_SITE_AUTH;
  mockHistory = [];
  mockLimits = {};
});

describe('H1: typed-data signatures the app cannot read', () => {
  it('the shipped setting is the one the audit tried', () => {
    expect(DEFAULT_SITE_AUTH).toBe('large');
  });

  it('a JPYC TransferWithAuthorization (all of it to the attacker) is read as a send, and asks as any other send does (D27 of 2026-12-25)', () => {
    const d = decodeTypedData(JSON.stringify(transferWithAuthorization), { self: ME });
    expect(d).toMatchObject({ kind: 'signed-transfer', receive: false, token: getAddress(JPYC), from: ME, to: ATTACKER, amount: 10n ** 30n, chainId: 1 });
    expect(riskOf(d)).toBe('caution');
    expect(asking(d)).toEqual(BY_THE_CHOICE);
  });

  it('other types it does not know (mail, Safe, votes, forwarders, meta-transactions) are red and ask under every setting', () => {
    const cases: Record<string, Record<string, unknown>> = {
      Mail: {},
      SafeTx: { to: ATTACKER, value: '0', data: '0x' },
      Vote: { choice: 1 },
      Maker2: {},
      MetaTransaction: { nonce: '0', from: ME, functionSignature: '0xa9059cbb' },
      ForwardRequest: { from: ME, to: JPYC, value: '0', gas: '100000', nonce: '0', data: '0xa9059cbb' },
      ReceiveWithAuthorization: { from: ME, to: ATTACKER, value: '1', validAfter: '0', validBefore: '1', nonce: '0x00' },
    };
    for (const [primaryType, message] of Object.entries(cases)) {
      const d = decodeTypedData({ domain: { name: 'X', verifyingContract: JPYC }, primaryType, message });
      expect([primaryType, riskOf(d)]).toEqual([primaryType, 'danger']);
      for (const p of POLICIES) expect([primaryType, p, asksUnder(p, d)]).toEqual([primaryType, p, true]);
    }
  });

  it('the prompt says what kind of signature it is', () => {
    const q = (json: object) => confirmation({ decoded: decodeTypedData(json), isTransaction: false, networkId: 'ethereum', plain: 'サイトの依頼を確認します。' }).question;
    expect(q({ primaryType: 'Mail', message: {} })).toBe('中身の分からない署名をします。');
    expect(q({ primaryType: 'ForwardRequest', message: {} })).toBe('あなたの代わりに操作させる署名をします。');
  });

  it('typed data with no primaryType or no domain is red too', () => {
    for (const json of [{ message: {} }, { primaryType: 'Anything' }, {}]) {
      const d = decodeTypedData(json);
      expect(riskOf(d)).toBe('danger');
      expect(asksUnder('never', d)).toBe(true);
    }
  });
});

describe('H2: moves, Permit2 and batches', () => {
  it('a move, and a Permit2 allowance with a limit, ask by the choice; a batch with one of everything inside asks under never too (D27)', () => {
    const m = parseAbi([
      'function transferFrom(address,address,uint256)',
      'function safeTransferFrom(address,address,uint256)',
      'function safeTransferFrom(address,address,uint256,uint256,bytes)',
      'function approve(address,address,uint160,uint48)',
      'function approve(address,uint256)',
      'function multicall(bytes[])',
    ]);
    const enc = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi: m, functionName, args } as never);
    const [known, all]: Decoded[][] = [[
      decodeTransaction({ to: JPYC, data: enc('transferFrom', [ME, ATTACKER, 1n]) }),
      decodeTransaction({ to: BAYC, data: enc('safeTransferFrom', [ME, ATTACKER, 1n]) }),
      decodeTransaction({ to: BAYC, data: enc('safeTransferFrom', [ME, ATTACKER, 1n, 1n, '0x']) }),
      decodeTransaction({ to: '0x000000000022D473030F116dDEE9F6B43aC78BA3', data: enc('approve', [JPYC, ATTACKER, 1n, 1n]) }),
    ], [
      decodeTransaction({ to: JPYC, data: enc('multicall', [[enc('approve', [ATTACKER, 2n ** 256n - 1n])]]) }),
      decodeTransaction({ to: '0x000000000022D473030F116dDEE9F6B43aC78BA3', data: enc('approve', [JPYC, ATTACKER, 2n ** 160n - 1n, 1n]) }),
    ]];
    for (const d of known) expect([d.kind, asking(d, { isTransaction: true })]).toEqual([d.kind, BY_THE_CHOICE]);
    for (const d of all) expect([d.kind, asking(d, { isTransaction: true })]).toEqual([d.kind, POLICIES]);
  });

  const m = parseAbi(['function transferFrom(address,address,uint256)', 'function transfer(address,uint256)', 'function approve(address,uint256)', 'function multicall(bytes[])']);
  const enc = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi: m, functionName, args } as never);
  const HASH = `0x${'cd'.repeat(32)}` as Hex;
  const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
  const sent = (to: string, data: Hex, hash = HASH) => recordSent({ account: { id: 'a', address: ME }, networkId: 'ethereum', decoded: decodeTransaction({ to, data }) }, hash);

  it('JPYC transferFrom(self, attacker, x) is counted; WETH (not listed) and transferFrom(other, …) are not', () => {
    sent(JPYC, enc('transferFrom', [ME, ATTACKER, 7n * 10n ** 18n]));
    expect(mockHistory).toMatchObject([{ hash: HASH, tokenId: 'ethereum:JPYC', to: ATTACKER, amount: (7n * 10n ** 18n).toString(), status: 'pending' }]);
    expect(mockHistory[0].kind).toBeUndefined();
    expect(usedInWindow(mockHistory, [], 'ethereum:JPYC', clockNow())).toBe(7n * 10n ** 18n);
    mockHistory = [];
    sent(WETH, enc('transferFrom', [ME, ATTACKER, 1n]));
    sent(JPYC, enc('transferFrom', [ATTACKER, ME, 1n]), `0x${'ce'.repeat(32)}`);
    expect(mockHistory).toEqual([]);
  });

  it('a batch with two listed sends keeps two records under one hash (part 0 and 1), once', () => {
    const data = enc('multicall', [[enc('transfer', [ATTACKER, 2n]), enc('approve', [ATTACKER, 3n]), enc('transfer', [ATTACKER, 0n])]]);
    sent(JPYC, data);
    sent(JPYC, data);
    expect(mockHistory.map((x) => [x.hash, x.part, x.kind, x.amount])).toEqual([
      [HASH, undefined, undefined, '2'],
      [HASH, 1, 'allowance', '3'],
    ]);
    expect(usedInWindow(mockHistory, [], 'ethereum:JPYC', clockNow())).toBe(5n);
  });
});

// D27 of 2026-12-25: the colour of the sheet asks nothing by itself; that it could not tell what is asked does.
describe('L8: what the sheet found reaches the decision on Face ID / the PIN', () => {
  const plain = { isTransaction: true, networkId: 'ethereum', plain: 'x' } as const;
  const send = decodeTransaction({ to: ATTACKER, value: 1n });

  it('a sheet that could not tell, or said nothing, and nothing to decode: asked under every setting', () => {
    expect(asking(send, { isTransaction: true })).toEqual(BY_THE_CHOICE);
    expect(asking(send, { isTransaction: true, saw: { told: false, alike: false } })).toEqual(POLICIES);
    for (const p of POLICIES) {
      mockSiteAuth = p;
      expect(confirmation({ ...plain, decoded: send }).ask).toBe(true);
      expect(confirmation({ ...plain, decoded: undefined, saw: { told: true, alike: false } }).ask).toBe(true);
    }
    // What the sheet says cannot make up for what is not read, nor for what has no limit.
    expect(asking(decodeTypedData({ primaryType: 'Mail', message: {} }))).toEqual(POLICIES);
  });

  it('somebody who only looks like one the owner knows: asked under every setting, where a send of that amount would not be (D28)', () => {
    mockLimits = { 'ethereum:ETH': '5' };
    expect(asking(send, { isTransaction: true })).toEqual(['always', 'money']);
    expect(asking(send, { isTransaction: true, saw: { told: true, alike: true } })).toEqual(POLICIES);
  });

  it('ERC-721 approve(attacker, 1234) on an unlisted collection, not read by the sheet either, asks even under never', () => {
    const erc721 = parseAbi(['function approve(address to,uint256 tokenId)']);
    const d = decodeTransaction({ to: BAYC, data: encodeFunctionData({ abi: erc721, functionName: 'approve', args: [ATTACKER, 1234n] }) });
    // The decoder reads it as an ERC-20 approve (same four bytes): yellow. The sheet asks the contract.
    expect(riskOf(d)).toBe('caution');
    expect(asking(d, { isTransaction: true, saw: { told: false, alike: false } })).toEqual(POLICIES);
    // Read as a collection, the use of one of its NFTs goes by the choice, as sending it does.
    expect(asking(d, { isTransaction: true })).toEqual(BY_THE_CHOICE);
  });
});

describe('R2-H1: the sheet asks with the same words as the decision after the swipe', () => {
  it('confirmQuestion says what confirmation says, unregistered tokens included', () => {
    const erc20 = parseAbi(['function approve(address,uint256)', 'function transfer(address,uint256)']);
    const cases: { decoded: Decoded; isTransaction: boolean }[] = [
      { decoded: decodeTransaction({ to: BAYC, data: encodeFunctionData({ abi: erc20, functionName: 'approve', args: [ATTACKER, 5n] }) }), isTransaction: true },
      { decoded: decodeTransaction({ to: BAYC, data: encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [ATTACKER, 5n] }) }), isTransaction: true },
      { decoded: decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [ATTACKER, 5n] }) }), isTransaction: true },
      { decoded: decodeTransaction({ to: ATTACKER, value: 1n }), isTransaction: true },
      { decoded: decodeTypedData(transferWithAuthorization), isTransaction: false },
    ];
    const plain = 'サイトの依頼を確認します。';
    const said = cases.map((c) => confirmQuestion({ ...c, networkId: 'ethereum', plain }));
    expect(said).toEqual(cases.map((c) => confirmation({ ...c, networkId: 'ethereum', plain }).question));
    expect(said.slice(0, 3)).toEqual(['未登録のトークン を、0xBAd0…0Bad が動かせる許可を出します。', '未登録のトークン を送ります。', plain]);
  });
});

describe('H1: a send by signature (EIP-3009)', () => {
  const signed = (value: bigint, nonce = 1) =>
    decodeTypedData({ ...transferWithAuthorization, message: { ...transferWithAuthorization.message, value: value.toString(), nonce: `0x${nonce.toString(16).padStart(64, '0')}` } }, { self: ME });
  const digest = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;

  // The owner's decision D27 of 2026-12-25; until then it asked whatever the setting and the limits (D34 of 2026-12-09).
  it('asks exactly where a send of the same by a transaction does, what was sent and signed in the last 24 hours counted', () => {
    const transfer = (value: bigint) => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: parseAbi(['function transfer(address,uint256)']), functionName: 'transfer', args: [ATTACKER, value] }) });
    const same = (value: bigint) => {
      const now = asking(signed(value));
      expect(now).toEqual(asking(transfer(value), { isTransaction: true }));
      return now;
    };
    // As shipped no token has an amount, and every send asks.
    expect(same(1n)).toEqual(BY_THE_CHOICE);
    mockLimits = { 'ethereum:JPYC': '1000' };
    expect(same(1000n)).toEqual(['always', 'money']);
    expect(same(1001n)).toEqual(BY_THE_CHOICE);
    // Many small ones do not add up unasked: each counts once it is signed, used or not.
    recordSigned({ account: { id: 'a', address: ME }, networkId: 'ethereum', decoded: signed(600n) }, digest(7));
    expect(same(400n)).toEqual(['always', 'money']);
    expect(same(401n)).toEqual(BY_THE_CHOICE);
  });

  it('the question names the amount and the recipient', () => {
    const q = confirmation({ decoded: signed(1000n * 10n ** 18n), isTransaction: false, networkId: 'ethereum', plain: 'サイトの依頼を確認します。' }).question;
    expect(q).toBe('1,000 JPYC の引き出し権限を、0xBAd0…0Bad に与える署名をします。');
    // A token that the wallet does not list, and that nothing was read of: no amount.
    const other = decodeTypedData({ ...transferWithAuthorization, domain: { ...transferWithAuthorization.domain, verifyingContract: BAYC } }, { self: ME });
    expect(confirmQuestion({ decoded: other, isTransaction: false, networkId: 'ethereum', plain: '' })).toBe('未登録のトークン の引き出し権限を、0xBAd0…0Bad に与える署名をします。');
  });

  it("recordSigned keeps one 'signed' record per digest; it counts in usedInWindow and is not in the lists of sends or recipients", () => {
    const account = { id: 'a', address: ME };
    recordSigned({ account, networkId: 'ethereum', decoded: signed(5000n * 10n ** 18n) }, digest(1));
    recordSigned({ account, networkId: 'ethereum', decoded: signed(5000n * 10n ** 18n) }, digest(1));
    recordSigned({ account, networkId: 'ethereum', decoded: signed(6000n * 10n ** 18n, 2) }, digest(2));
    expect(mockHistory.map((x) => [x.hash, x.kind, x.status, x.to])).toEqual([
      [digest(2), 'signed', 'confirmed', ATTACKER],
      [digest(1), 'signed', 'confirmed', ATTACKER],
    ]);
    // Until when the site may use it, for the notice about paying twice (audit A4 C278).
    expect(mockHistory[0].until).toBe(transferWithAuthorization.message.validBefore);
    expect(usedInWindow(mockHistory, [], 'ethereum:JPYC', clockNow())).toBe(11000n * 10n ** 18n);
    expect(recentSends(mockHistory, ME, 'ethereum')).toEqual([]);
    expect(recentRecipients(mockHistory, 'ethereum')).toEqual([]);
  });

  it('recordSigned throws when the history cannot be written: the signature is then not handed out (A4-L40)', () => {
    mockFull = true;
    try {
      const account = { id: 'a', address: ME };
      expect(() => recordSigned({ account, networkId: 'ethereum', decoded: signed(5000n * 10n ** 18n) }, digest(9))).toThrow('full');
    } finally {
      mockFull = false;
    }
  });

  /** An EIP-2612 Permit of JPYC, and Permit2's for several tokens. */
  const permit = (value: bigint, token = JPYC, deadline = '9999999999') =>
    decodeTypedData({ types: typesOf('Permit'), primaryType: 'Permit', domain: { verifyingContract: token, chainId: 1 }, message: { owner: ME, spender: ATTACKER, value: value.toString(), nonce: '0', deadline } });
  const several = (...rows: [string, bigint][]) =>
    decodeTypedData({ types: typesOf('PermitBatch'), primaryType: 'PermitBatch', domain: { name: 'Permit2', verifyingContract: PERMIT2, chainId: 1 }, message: { spender: ATTACKER, details: rows.map(([token, amount]) => ({ token, amount: amount.toString(), expiration: '9999999999', nonce: '0' })), sigDeadline: '9999999999' } });
  /** The same, taken by the signature itself, once. */
  const taken = (...rows: [string, bigint][]) =>
    decodeTypedData({ types: typesOf('PermitBatchTransferFrom'), primaryType: 'PermitBatchTransferFrom', domain: { name: 'Permit2', verifyingContract: PERMIT2, chainId: 1 }, message: { permitted: rows.map(([token, amount]) => ({ token, amount: amount.toString() })), spender: ATTACKER, nonce: '0', deadline: '9999999999' } });

  // D27: with the send gone from what is always asked, a Permit with a limit goes by the amounts too, and must count.
  it('a Permit with a limit asks where an allowance of the same by a transaction does, and counts for 24 hours', () => {
    const approve = (value: bigint) => decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: parseAbi(['function approve(address,uint256)']), functionName: 'approve', args: [ATTACKER, value] }) });
    const same = (value: bigint) => {
      const now = asking(permit(value));
      expect(now).toEqual(asking(approve(value), { isTransaction: true }));
      return now;
    };
    expect(same(1n)).toEqual(BY_THE_CHOICE);
    mockLimits = { 'ethereum:JPYC': '1000' };
    expect(same(1000n)).toEqual(['always', 'money']);
    expect(same(1001n)).toEqual(BY_THE_CHOICE);
    expect(same(2n ** 128n - 2n)).toEqual(BY_THE_CHOICE);
    for (const most of [2n ** 96n - 1n, 2n ** 128n - 1n, 2n ** 128n]) expect(same(most)).toEqual(POLICIES);
    recordSigned({ account: { id: 'a', address: ME }, networkId: 'ethereum', decoded: permit(600n) }, digest(7));
    expect(mockHistory).toMatchObject([{ hash: digest(7), tokenId: 'ethereum:JPYC', to: ATTACKER, amount: '600', kind: 'allowance', status: 'confirmed' }]);
    expect(same(400n)).toEqual(['always', 'money']);
    expect(same(401n)).toEqual(BY_THE_CHOICE);
    // It is not among the sends, nor somebody the owner has sent to.
    expect(recentSends(mockHistory, ME, 'ethereum')).toEqual([]);
    expect(recentRecipients(mockHistory, 'ethereum')).toEqual([]);
  });

  it('recordSigned: what a Permit for several allows of each token, once; none without a limit, of nothing, or that takes back', () => {
    const account = { id: 'a', address: ME };
    // Of an allowance a later row takes the place of the one before: the largest, as the sheet says it. What is used once is taken row by row.
    for (let i = 0; i < 2; i++) recordSigned({ account, networkId: 'ethereum', decoded: several([JPYC, 5n], [BAYC, 9n], [JPYC, 7n]) }, digest(8));
    recordSigned({ account, networkId: 'ethereum', decoded: taken([JPYC, 5n], [BAYC, 9n], [JPYC, 7n]) }, digest(16));
    expect(mockHistory.map((x) => [x.hash, x.part, x.kind, x.amount])).toEqual([
      [digest(16), undefined, 'allowance', '12'],
      [digest(8), undefined, 'allowance', '7'],
    ]);
    // A site can put any number of rows in one signature: they push nothing out of the 24 hours.
    recordSigned({ account, networkId: 'ethereum', decoded: taken(...Array.from({ length: 3000 }, (): [string, bigint] => [JPYC, 1n]), [BAYC, 1n]) }, digest(15));
    expect(mockHistory.map((x) => x.amount)).toEqual(['3000', '12', '7']);
    mockHistory = [];
    recordSigned({ account, networkId: 'ethereum', decoded: permit(2n ** 256n - 1n) }, digest(9));
    recordSigned({ account, networkId: 'ethereum', decoded: permit(2n ** 96n - 1n) }, digest(17));
    recordSigned({ account, networkId: 'ethereum', decoded: taken([JPYC, 2n ** 127n], [JPYC, 2n ** 127n]) }, digest(18));
    recordSigned({ account, networkId: 'ethereum', decoded: permit(0n) }, digest(10));
    recordSigned({ account, networkId: 'ethereum', decoded: permit(5n, BAYC) }, digest(11));
    expect(mockHistory).toEqual([]);
  });

  it('recordSigned: what a call that someone else may carry out sends and allows', () => {
    const account = { id: 'a', address: ME };
    const data = (name: string, value: bigint) => encodeFunctionData({ abi: parseAbi(['function transfer(address,uint256)', 'function approve(address,uint256)']), functionName: name, args: [ATTACKER, value] } as never);
    const meta = (inner: Hex) => ({ kind: 'meta-tx', primaryType: 'ForwardRequest', target: JPYC, inner: decodeTransaction({ to: JPYC, data: inner }), deadline: 123n }) as Decoded;
    recordSigned({ account, networkId: 'ethereum', decoded: meta(data('transfer', 5n)) }, digest(12));
    recordSigned({ account, networkId: 'ethereum', decoded: meta(data('approve', 7n)) }, digest(13));
    recordSigned({ account, networkId: 'ethereum', decoded: { ...meta('0x'), inner: null } as Decoded }, digest(14));
    expect(mockHistory.map((x) => [x.hash, x.kind, x.amount, x.until])).toEqual([
      [digest(13), 'allowance', '7', undefined],
      [digest(12), 'signed', '5', '123'],
    ]);
  });

  it('recordSigned: nothing of allowances that are without a limit only together, whoever gets them (audit A4-J277)', () => {
    const f = parseAbi(['function approve(address,uint256)', 'function increaseAllowance(address,uint256)', 'function transfer(address,uint256)', 'function multicall(bytes[])']);
    const data = (name: string, args: unknown[]) => encodeFunctionData({ abi: f, functionName: name, args } as never) as Hex;
    const meta = (...calls: Hex[]) => ({ kind: 'meta-tx', primaryType: 'ForwardRequest', target: JPYC, inner: decodeTransaction({ to: JPYC, data: data('multicall', [calls]) }) }) as Decoded;
    const half = 2n ** 127n;
    const kept = (d: Decoded, n: number) => {
      mockHistory = [];
      recordSigned({ account: { id: 'a', address: ME }, networkId: 'ethereum', decoded: d }, digest(n));
      return mockHistory.map((x) => [x.kind, x.amount]);
    };
    expect(kept(meta(data('approve', [ATTACKER, half]), data('increaseAllowance', [ATTACKER, half])), 20)).toEqual([]);
    // To two people; and what is sent beside them counts all the same.
    expect(kept(meta(data('approve', [ATTACKER, half]), data('approve', [BAYC, half]), data('transfer', [ATTACKER, 5n])), 21)).toEqual([['signed', '5']]);
    expect(kept(meta(data('approve', [ATTACKER, 3n]), data('increaseAllowance', [ATTACKER, 4n])), 22)).toEqual([['allowance', '7']]);
  });

  // Two halves of everything for the owner were kept as all of it, and each send of that token asked for a day.
  it('nothing of an allowance for the account that signs, or for nobody, is kept: nobody can use anything by it (audit A4-J294)', () => {
    const account = { id: 'a', address: ME };
    const f = parseAbi(['function approve(address,uint256)', 'function transfer(address,uint256)', 'function multicall(bytes[])']);
    const data = (name: string, args: unknown[]) => encodeFunctionData({ abi: f, functionName: name, args } as never) as Hex;
    const calls = (...list: Hex[]) => decodeTransaction({ to: JPYC, data: data('multicall', [list]) }, 0, ME);
    const [half, limit] = [2n ** 127n, 100n];
    const own = [data('approve', [ME, half]), data('approve', [ME, half]), data('approve', [zeroAddress, half])];
    const send = decodeTransaction({ to: JPYC, data: data('transfer', [ATTACKER, limit]) });
    mockLimits = { 'ethereum:JPYC': limit.toString() };
    const kept = () => mockHistory.map((x) => [x.kind, x.to, x.amount]);
    const meta = (inner: Decoded) => ({ kind: 'meta-tx', primaryType: 'ForwardRequest', target: JPYC, inner }) as Decoded;
    recordSigned({ account, networkId: 'ethereum', decoded: meta(calls(...own)) }, digest(30));
    recordSigned({ account, networkId: 'ethereum', decoded: { ...(permit(5n) as Extract<Decoded, { kind: 'permit' }>), spender: ME } }, digest(31));
    recordSent({ account, networkId: 'ethereum', decoded: calls(...own) }, digest(32));
    recordSent({ account, networkId: 'ethereum', decoded: decodeTransaction({ to: JPYC, data: data('approve', [ME, 5n]) }) }, digest(33));
    expect([kept(), asking(send, { isTransaction: true })]).toEqual([[], ['always', 'money']]);
    // What somebody else may use beside it counts, alone.
    recordSigned({ account, networkId: 'ethereum', decoded: meta(calls(...own, data('approve', [ATTACKER, 1n]))) }, digest(34));
    expect([kept(), asking(send, { isTransaction: true })]).toEqual([[['allowance', ATTACKER, '1']], BY_THE_CHOICE]);
  });

  it('recordSigned leaves alone what is not a send by signature, and a token the wallet does not list', () => {
    const account = { id: 'a', address: ME };
    recordSigned({ account, networkId: 'ethereum', decoded: decodeTypedData({ primaryType: 'Mail', message: {} }) }, digest(3));
    recordSigned({ account, networkId: 'ethereum', decoded: decodeTypedData({ ...transferWithAuthorization, domain: { ...transferWithAuthorization.domain, verifyingContract: BAYC } }) }, digest(4));
    recordSigned({ account, networkId: 'ethereum', decoded: signed(0n) }, digest(5));
    expect(mockHistory).toEqual([]);
  });

  it('a TransferWithAuthorization not exactly the standard, or from someone else, is not read as a send: red', () => {
    const [, ...rest] = transferWithAuthorization.types.TransferWithAuthorization;
    const cases = [
      // A field list the token would not hash the same.
      { ...transferWithAuthorization, types: { ...transferWithAuthorization.types, TransferWithAuthorization: [...rest, { name: 'from', type: 'address' }] } },
      { ...transferWithAuthorization, types: { EIP712Domain } },
      { ...transferWithAuthorization, message: { ...transferWithAuthorization.message, value: '-1' } },
      { ...transferWithAuthorization, message: { ...transferWithAuthorization.message, to: 'nobody' } },
      { ...transferWithAuthorization, domain: { name: 'JPY Coin', version: '1', chainId: 1 } },
    ];
    for (const c of cases) {
      const d = decodeTypedData(c, { self: ME });
      expect(d.kind).toBe('typed-data');
      expect(riskOf(d)).toBe('danger');
    }
    // Someone else's money.
    expect(decodeTypedData(transferWithAuthorization, { self: ATTACKER }).kind).toBe('typed-data');
  });
});
