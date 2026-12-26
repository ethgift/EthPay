import { encodeFunctionData, parseAbi, zeroAddress, type Hex } from 'viem';

import type { Contact } from '@/core/contacts/contacts';
import { decodeTransaction, noLimit, UNLIMITED_FROM, type Decoded } from '@/core/decode/decode';
import type { Right } from '@/core/decode/rights';
import type { SendRecord } from '@/core/history/history';
import type { Limits } from '@/core/limits/limits';

import { alwaysAsked, DEFAULT_SITE_AUTH, movesMoney, needsAuth, parseSiteAuth, sizeRequest, STRICT_SITE_AUTH, type SiteRequest } from '../authPolicy';

describe('needsAuth', () => {
  const words: SiteRequest = { movesMoney: false, always: false };
  const smallSend: SiteRequest = { movesMoney: true, always: false, large: false, unregistered: false, bigAllowance: false };
  const more: Record<string, SiteRequest> = {
    large: { ...smallSend, large: true },
    'a token the wallet does not know': { ...smallSend, large: true, unregistered: true },
    'an allowance past the amount': { ...smallSend, bigAllowance: true },
  };
  const all = [words, smallSend, ...Object.values(more)];
  const POLICIES = ['always', 'money', 'large', 'never'] as const;

  it('"always" asks for every signature and every transaction', () => {
    for (const r of all) expect(needsAuth('always', r)).toBe(true);
  });

  it('"money" asks for every one that can move money, whatever its size, and not for words', () => {
    expect(needsAuth('money', words)).toBe(false);
    for (const r of all.slice(1)) expect(needsAuth('money', r)).toBe(true);
  });

  it('"large" is the default: a small send of a known token goes with the swipe alone', () => {
    expect(DEFAULT_SITE_AUTH).toBe('large');
    expect(needsAuth('large', words)).toBe(false);
    expect(needsAuth('large', smallSend)).toBe(false);
  });

  it.each(Object.entries(more))('"large" asks: %s', (_name, r) => {
    expect(needsAuth('large', r)).toBe(true);
    // An unknown token asks even if something claimed it was small.
    expect(needsAuth('large', { ...r, large: r.unregistered ? false : r.large })).toBe(true);
  });

  it('"large" treats a request nobody sized as large', () => {
    expect(needsAuth('large', { movesMoney: true, always: false })).toBe(true);
  });

  it('"never" lets the swipe alone approve', () => {
    for (const r of all) expect(needsAuth('never', r)).toBe(false);
  });

  it('what is always asked is asked at every level; and so is a send while the last 24 hours cannot be relied on', () => {
    for (const policy of POLICIES) {
      for (const r of all) {
        expect(needsAuth(policy, { ...r, always: true })).toBe(true);
        expect(needsAuth(policy, { ...r, unsureSend: true })).toBe(true);
      }
    }
  });
});

/**
 * The first two of the four that are always confirmed, in the owner's words in Settings (D27 of 2026-12-25): 「無制限の金額の
 * 引き出し許可」 and 「内容がわからない署名」. (The third is a fee: src/wallet/__tests__/feeReaskSheetD116.test.tsx. The last,
 * 「似ているアドレスへの送金」, is for the sheet to find: src/wallet/__tests__/recipientRisk.test.ts.)
 */
describe('alwaysAsked', () => {
  // Public development addresses (Hardhat/Foundry), no real funds.
  const A = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as const;
  const B = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as const;
  const call = (over: object = {}) => ({ kind: 'contract-call', to: B, value: 0n, selector: '0x12345678', ...over }) as unknown as Decoded;
  const right = (over: Partial<Right>) => call({ redFlag: 'right', right: { kind: 'take', to: A, ...over } });
  const approve = (amount: bigint, over: object = {}) => ({ kind: 'approve', token: B, spender: A, amount, unlimited: noLimit(amount), ...over }) as Decoded;
  const permit = (amount: bigint, over: object = {}) => ({ kind: 'permit', token: B, spender: A, amount, unlimited: noLimit(amount), deadline: 1n, ...over }) as unknown as Decoded;
  const batch = (calls: Decoded[], over: object = {}) => ({ kind: 'batch', to: B, value: 0n, selector: '0xac9650d8', calls, ...over }) as Decoded;
  /** Allowances in one multicall as the app reads them, A being the owner. */
  const abi = parseAbi(['function approve(address,uint256)', 'function multicall(bytes[])']);
  const allow = (to: Hex, amount: bigint) => encodeFunctionData({ abi, functionName: 'approve', args: [to, amount] });
  const together = (...calls: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [calls] });
  const asRead = (...calls: Hex[]) => decodeTransaction({ to: B, data: together(...calls) }, 0, A);
  const meta = (inner: Decoded | null, target: string | null = B) => ({ kind: 'meta-tx', target, inner }) as unknown as Decoded;
  const signIn = (matches: boolean) => ({ kind: 'message', text: 'x', signIn: { domain: 'a.example', matches } }) as unknown as Decoded;
  const send: Decoded = { kind: 'send-token', token: B, to: A, amount: 10n ** 30n };
  const signed = { kind: 'signed-transfer', token: B, to: A, amount: 10n ** 30n, validAfter: 0n, validBefore: 1n } as unknown as Decoded;
  const move = { kind: 'move', token: B, from: A, to: A, shape: 'multi', amount: 1n, items: [] } as unknown as Decoded;
  const all = UNLIMITED_FROM;
  const half = all / 2n + 1n;
  const ZERO = `0x${'0'.repeat(40)}`;

  const BY_THE_CHOICE: [string, Decoded][] = [
    ['a send of coin', { kind: 'send-native', to: A, value: 10n ** 30n }],
    ['a send of a token', send],
    ['a send by a signature alone (EIP-3009): like any other send', signed],
    ['a transfer of something', move],
    ['words', { kind: 'message', text: 'hello' }],
    ['a sign-in', signIn(true)],
    ['a sign-in for another site: no money moves by it, and the sheet warns', signIn(false)],
    ['making a contract', { kind: 'deploy', value: 0n }],
    ['an allowance with a limit', approve(all - 1n)],
    ['taking back a collection', { kind: 'approve-all', collection: B, operator: A, approved: false }],
    ['a Permit with a limit', permit(all - 1n)],
    ['a Permit that takes back', permit(0n, { revoke: true })],
    ['a Permit for several rows of one token, of which the last counts', permit(half, { batch: [{ token: B, amount: half }, { token: B, amount: half }] })],
    ['allowances of two tokens that are each up to an amount', batch([approve(half), approve(half, { token: A })])],
    ['of one token, all of it only with what the owner or nobody is allowed (audit A4-J286)', asRead(allow(A, half), allow(zeroAddress, half), allow(B, half))],
    ['a contract taken over by the owner', call({ redFlag: 'owner' })],
    ['a contract given up: nobody gets it', call({ redFlag: 'owner', handedTo: ZERO })],
    ['the money of a shop sent to nobody', call({ redFlag: 'payout', handedTo: ZERO })],
    ['an ordinary call that is not read in full', call()],
    ['one that pays somebody else, as the sheet says', call({ redFlag: 'payee', payee: A })],
    ['one of several calls that does', batch([send, call()], { redFlag: 'payee', payee: A })],
    ['an NFT order in words', { kind: 'order', asset: 'nft', text: 'x', price: 1n } as unknown as Decoded],
    ['a right up to an amount that is read', right({ takes: [{ token: B, amount: 5n }] })],
    ['a debt up to an amount', right({ kind: 'borrow', read: 'aave-debt', upTo: 5n })],
    ['a send that somebody else carries out', meta(send)],
    ['several sends that somebody else carries out', meta(batch([send, approve(5n)]))],
    ['a send on another network', call({ redFlag: 'elsewhere', there: { network: 'base', call: send } })],
  ];
  it.each(BY_THE_CHOICE)('by the owner’s choice: %s', (_name, d) => expect(alwaysAsked(d)).toBeNull());

  const UNLIMITED: [string, Decoded][] = [
    ['an allowance', approve(all)],
    ['an allowance that says so itself', { ...approve(5n), unlimited: true } as Decoded],
    ['a whole collection', { kind: 'approve-all', collection: B, operator: A, approved: true }],
    ['a Permit', permit(all)],
    ['a Permit for several, one of them without a limit', permit(1n, { batch: [{ token: B, amount: 1n }, { token: A, amount: all }] })],
    ['the same with an order that is not read', permit(all, { witness: true })],
    ['among several calls, whatever stands beside it', batch([send, approve(all), call({ silent: true })])],
    ['the largest number of a uint96, as UNI and COMP keep it', approve(2n ** 96n - 1n)],
    ['several of one token that are all of it together', asRead(allow(B, half), allow(B, half))],
    ['the same in a multicall within', asRead(allow(B, half), together(allow(B, half)))],
    ['a signature used once, whose rows are all of it together', permit(half, { once: true, batch: [{ token: B, amount: half }, { token: B, amount: half }] })],
    ['a deposit', right({})],
    ['a deposit up to an amount in units nobody can say', right({ upTo: 5n })],
    ['a debt', right({ kind: 'borrow', read: 'aave-debt', upTo: null })],
    ['tokens, one of them without a limit', right({ takes: [{ token: B, amount: 5n }, { token: A, amount: null }] })],
    ['the owner’s place at a service, for good', right({ over: true, takes: [{ token: B, amount: 5n }] })],
    ['a deposit, and through it the wallet', right({ wallet: true, takes: [{ token: B, amount: 5n }] })],
    ['who gets the money of a shop from now on', call({ redFlag: 'payout', handedTo: A })],
    // acceptPayout() makes that whoever was named before, which stands in the shop's contract alone (audit A4-J273).
    ['the same, not named by the call', call({ redFlag: 'payout' })],
    ['the same, by a signature or on another network', meta(call({ redFlag: 'payout' }))],
    ['a contract handed over by a signature', meta(call({ redFlag: 'owner', handedTo: A }))],
    ['the contract itself', call({ redFlag: 'owner', handedTo: A })],
    ['a validator’s whole stake', call({ redFlag: 'stake' })],
    ['an allowance that somebody else carries out', meta(approve(all))],
    ['one on another network', call({ redFlag: 'elsewhere', there: { network: 'base', call: approve(all) } })],
  ];
  it.each(UNLIMITED)('without a limit: %s', (_name, d) => expect(alwaysAsked(d)).toBe('unlimited'));

  const UNKNOWN: [string, Decoded | null | undefined][] = [
    ['nothing to decode', undefined],
    ['nothing', null],
    ['typed data that is not read', { kind: 'typed-data', primaryType: 'X' } as unknown as Decoded],
    ['bytes', { kind: 'raw-message', bytes: '0x00' } as unknown as Decoded],
    ['an order whose price is not read', { kind: 'order', asset: 'token' } as unknown as Decoded],
    ['a Permit with an order that is not read', permit(5n, { witness: true })],
    ['a Permit of Permit2’s form for another contract', permit(5n, { contract: A })],
    ['the same without a contract', permit(5n, { contract: null })],
    ['Permit2’s allowance at another contract', approve(5n, { contract: A })],
    ['a call that nobody answered about', call({ silent: true, redFlag: 'payee' })],
    ['a call shaped as a token’s, with coin', call({ tokenShaped: true })],
    ...(['permit2', 'unreadable', 'router', 'self', 'own-shop', 'hash', 'order', 'something new'] as const).map((redFlag): [string, Decoded] => [`a call: ${redFlag}`, call({ redFlag })]),
    ...(['router', 'unreadable'] as const).map((redFlag): [string, Decoded] => [`several calls: ${redFlag}`, batch([send], { redFlag })]),
    ['several calls that nobody answered about', batch([send], { redFlag: 'payee', silent: true })],
    ['one of several', batch([send, call({ redFlag: 'hash' })])],
    ['a call that somebody else carries out, not read', meta(null)],
    ['one for no contract', meta(send, null)],
    ['one that is not read in full: it is done in the owner’s name', meta(call())],
    ['one that pays, as far as it is read', meta(call({ redFlag: 'payee', payee: A }))],
    ['the same among several', meta(batch([send, call()]))],
    ['the same on another network', call({ redFlag: 'elsewhere', there: { network: 'base', call: batch([send, call()]) } })],
    // What comes of these there the sheet cannot tell in full (audit A4-J272).
    ...(['a contract given up', 'one taken over by the owner', 'the money of a shop sent to nobody'] as const).flatMap((name, i): [string, Decoded][] => {
      const x = call([{ redFlag: 'owner', handedTo: ZERO }, { redFlag: 'owner' }, { redFlag: 'payout', handedTo: ZERO }][i]);
      return [[`${name}, by a signature`, meta(x)], [`${name}, by one of several calls`, meta(batch([send, x]))], [`${name}, on another network`, call({ redFlag: 'elsewhere', there: { network: 'base', call: x } })]];
    }),
    ['on a network that the app does not know', call({ redFlag: 'elsewhere', there: { network: null, call: send } })],
    ['on another network, not said', call({ redFlag: 'elsewhere' })],
    ['a kind that the app has none of', { kind: 'something new' } as unknown as Decoded],
  ];
  it.each(UNKNOWN)('not known: %s', (_name, d) => expect(alwaysAsked(d)).toBe('unknown'));

  it('movesMoney: all but words, and a signature that takes back', () => {
    const none = [...BY_THE_CHOICE, ...UNLIMITED, ...UNKNOWN].filter(([, d]) => d && !movesMoney(d)).map(([name]) => name);
    expect(none).toEqual(['words', 'a sign-in', 'a sign-in for another site: no money moves by it, and the sheet warns', 'a Permit that takes back']);
  });
});

describe('parseSiteAuth', () => {
  it('reads the four levels', () => {
    for (const v of ['always', 'money', 'large', 'never'] as const) expect(parseSiteAuth(v)).toBe(v);
  });

  it('falls back to asking every time for anything it does not know', () => {
    expect(STRICT_SITE_AUTH).toBe('always');
    expect(parseSiteAuth(undefined)).toBe('always');
    expect(parseSiteAuth('off')).toBe('always');
    expect(parseSiteAuth({ policy: 'never' })).toBe('always');
  });
});

describe('sizeRequest', () => {
  // Public development addresses (Hardhat/Foundry), no real funds.
  const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
  const SHOP = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
  const FRIEND = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
  const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
  const OTHER = '0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0';
  const ROUTER = '0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9';
  const H = 3_600_000;
  const NOW = 100 * H;
  const now = { wall: NOW, boot: 'a1', ms: 1_000 };

  const tokens = [
    { id: 'local:ETH', address: null },
    { id: 'local:JPYC', address: JPYC },
  ];
  const limits: Limits = { 'local:JPYC': '30000', 'local:ETH': '100' };
  const contacts: Contact[] = [{ id: 'c', address: SHOP, name: 'お店', icon: 'shop', color: 'blue', trusted: true, createdAt: 0 }];
  const sent = (amount: number, hoursAgo: number): SendRecord => ({
    hash: `0x${String(hoursAgo).padStart(64, '0')}`,
    network: 'local',
    tokenId: 'local:JPYC',
    from: ME,
    to: FRIEND,
    amount: String(amount),
    at: NOW - hoursAgo * H,
    status: 'confirmed',
  });
  const size = (d: Decoded, over: { limits?: Limits; history?: SendRecord[] } = {}) =>
    sizeRequest(d, { tokens, nativeId: 'local:ETH', limits: over.limits ?? limits, history: over.history ?? [], contacts, now });

  it('measures a send of a listed token like a send made in the app', () => {
    const send = (amount: bigint, to = FRIEND): Decoded => ({ kind: 'send-token', token: JPYC, to: to as `0x${string}`, amount });
    expect(size(send(30000n))).toEqual({ large: false, unregistered: false });
    expect(size(send(30001n))).toEqual({ large: true, unregistered: false });
    // The 24-hour total counts, not this send alone.
    expect(size(send(10000n), { history: [sent(25000, 2)] })).toEqual({ large: true, unregistered: false });
    expect(size(send(10000n), { history: [sent(25000, 25)] })).toEqual({ large: false, unregistered: false });
    // 「認証なしOK」 people are the exception.
    expect(size(send(999999n, SHOP))).toEqual({ large: false, unregistered: false });
  });

  it("finds the token whatever the letters' case in its address", () => {
    expect(size({ kind: 'send-token', token: JPYC.toLowerCase() as `0x${string}`, to: FRIEND, amount: 1n })).toEqual({ large: false, unregistered: false });
  });

  it("measures the network's own coin against its own amount", () => {
    expect(size({ kind: 'send-native', to: FRIEND, value: 100n })).toEqual({ large: false, unregistered: false });
    expect(size({ kind: 'send-native', to: FRIEND, value: 101n })).toEqual({ large: true, unregistered: false });
  });

  it('treats every send as large while the amount of its token is 0', () => {
    const zero: Limits = {};
    expect(size({ kind: 'send-token', token: JPYC, to: FRIEND, amount: 1n }, { limits: zero })).toEqual({ large: true, unregistered: false });
    expect(size({ kind: 'send-native', to: FRIEND, value: 1n }, { limits: zero })).toEqual({ large: true, unregistered: false });
  });

  it('never treats a send to a 「認証なしOK」 person as large, whatever the amount of its token', () => {
    expect(size({ kind: 'send-native', to: SHOP, value: 1n }, { limits: {} })).toEqual({ large: false, unregistered: false });
    expect(size({ kind: 'send-token', token: JPYC, to: SHOP, amount: 999999n }, { limits: {} })).toEqual({ large: false, unregistered: false });
    // A token the wallet does not know is still flagged, even for them.
    expect(size({ kind: 'send-token', token: OTHER, to: SHOP, amount: 1n })).toEqual({ large: true, unregistered: true });
  });

  it('measures an allowance of a listed token like a send, earlier allowances included', () => {
    const allow = (amount: bigint): Decoded => ({ kind: 'approve', token: JPYC, spender: ROUTER, amount, unlimited: false });
    expect(size(allow(30000n))).toEqual({ large: false, unregistered: false });
    expect(size(allow(30001n))).toEqual({ large: true, unregistered: false });
    expect(size(allow(10000n), { history: [sent(25000, 2)] })).toEqual({ large: true, unregistered: false });
    // Many small allowances cannot add up unasked.
    const earlier: SendRecord = { ...sent(25000, 1), to: ROUTER as `0x${string}`, kind: 'allowance' };
    expect(size(allow(5000n), { history: [earlier] })).toEqual({ large: false, unregistered: false });
    expect(size(allow(5001n), { history: [earlier] })).toEqual({ large: true, unregistered: false });
  });

  it('lets taking back an allowance of a listed token go, though its amount is 0 and the last 24 hours are over it', () => {
    const back: Decoded = { kind: 'approve', token: JPYC, spender: ROUTER, amount: 0n, unlimited: false };
    for (const over of [{}, { limits: {} }, { history: [sent(40000, 1)] }]) expect(size(back, over)).toEqual({ large: false, unregistered: false });
    // By 0 nothing is added to an allowance, nor by one unit taken back.
    expect(size({ ...back, increase: true }, { history: [sent(40000, 1)] })).toEqual({ large: true, unregistered: false });
    expect(size({ ...back, amount: 1n }, { limits: {} })).toEqual({ large: true, unregistered: false });
    // Of a contract that the wallet does not list it may be the NFT number 0.
    for (const x of [{ token: OTHER }, { token: OTHER, nft0: true }]) expect(size({ ...back, ...x } as Decoded)).toEqual({ large: true, unregistered: true });
  });

  it('and several of these in one multicall, and nothing else with them (audit A4-J278)', () => {
    const back = (over: object = {}): Decoded => ({ kind: 'approve', token: JPYC, spender: ROUTER, amount: 0n, unlimited: false, ...over }) as Decoded;
    const several = (calls: Decoded[], over: object = {}): Decoded => ({ kind: 'batch', to: JPYC, value: 0n, selector: '0xac9650d8', calls, ...over }) as Decoded;
    const goes = { large: false, unregistered: false };
    for (const calls of [[back()], [back(), back({ spender: FRIEND })], [several([back()]), back()]]) expect(size(several(calls), { limits: {} })).toEqual(goes);
    const asks: Decoded[] = [
      several([back(), back({ amount: 1n })]),
      several([back(), back({ increase: true })]),
      several([back({ token: OTHER })]),
      several([back(), { kind: 'send-token', token: JPYC, to: SHOP, amount: 1n }]),
      several([back(), { kind: 'contract-call', to: JPYC, value: 0n, selector: '0x12345678' }]),
      // What a collection's own multicall does with such a call nobody has read.
      several([{ kind: 'approve-all', collection: OTHER, operator: ROUTER, approved: false }]),
      several([back()], { value: 1n }),
      several([back()], { redFlag: 'payee', payee: FRIEND }),
      several([back()], { silent: true }),
      several([several([back()], { silent: true }), back()]),
    ];
    for (const d of asks) expect(size(d)).toEqual({ large: true, unregistered: false });
  });

  it('flags a token that is not in the wallet, whatever the amount', () => {
    expect(size({ kind: 'send-token', token: OTHER, to: FRIEND, amount: 1n })).toEqual({ large: true, unregistered: true });
    expect(size({ kind: 'approve', token: OTHER, spender: ROUTER, amount: 1n, unlimited: false })).toEqual({ large: true, unregistered: true });
  });

  it('treats what it cannot size as large', () => {
    expect(size({ kind: 'contract-call', to: ROUTER, value: 0n, selector: '0x12345678' })).toEqual({ large: true, unregistered: false });
    expect(size({ kind: 'deploy', value: 0n })).toEqual({ large: true, unregistered: false });
    expect(size({ kind: 'approve-all', collection: OTHER, operator: ROUTER, approved: true })).toEqual({ large: true, unregistered: false });
  });

  it('lets taking back an allowance for a collection go', () => {
    expect(size({ kind: 'approve-all', collection: OTHER, operator: ROUTER, approved: false })).toEqual({ large: false, unregistered: false });
  });

  // D27 of 2026-12-25: a send by a signature alone goes by the rule of any other send.
  it('measures a send made by a signature as a send, the last 24 hours and 「認証なしOK」 people included', () => {
    const signed = (amount: bigint, to: string = FRIEND, token: string = JPYC) => ({ kind: 'signed-transfer', token, to, amount, validAfter: 0n, validBefore: 9_999_999_999n }) as Decoded;
    const send = (amount: bigint, to: string = FRIEND, token: string = JPYC) => ({ kind: 'send-token', token, to, amount }) as Decoded;
    for (const [amount, to, token] of [[30000n], [30001n], [999999n, SHOP], [1n, FRIEND, OTHER]] as [bigint, string?, string?][]) {
      for (const history of [[], [sent(25000, 2)], [sent(25000, 25)]]) {
        for (const over of [{ history }, { history, limits: {} }]) expect(size(signed(amount, to, token), over)).toEqual(size(send(amount, to, token), over));
      }
    }
    expect(size(signed(30000n))).toEqual({ large: false, unregistered: false });
    expect(size(signed(30001n))).toEqual({ large: true, unregistered: false });
    expect(size(signed(1n), { limits: {} })).toEqual({ large: true, unregistered: false });
  });

  it('measures a Permit as an allowance, row by row; one that takes back moves nothing', () => {
    const permit = (rows: [string, bigint][], over: object = {}) =>
      ({ kind: 'permit', token: rows[0][0], spender: ROUTER, amount: rows[0][1], unlimited: false, deadline: 1n, ...(rows.length > 1 ? { batch: rows.map(([token, amount]) => ({ token, amount })) } : null), ...over }) as unknown as Decoded;
    expect(size(permit([[JPYC, 30000n]]))).toEqual({ large: false, unregistered: false });
    expect(size(permit([[JPYC, 30001n]]))).toEqual({ large: true, unregistered: false });
    expect(size(permit([[JPYC, 30000n]]), { history: [{ ...sent(1, 1), kind: 'allowance' }] })).toEqual({ large: true, unregistered: false });
    expect(size(permit([[JPYC, 1n], [OTHER, 1n]]))).toEqual({ large: true, unregistered: true });
    expect(size(permit([[JPYC, 1n], [JPYC, 30001n]]))).toEqual({ large: true, unregistered: false });
    // Of one token the largest row, as the sheet says it; where the signature is used once, all of them.
    expect(size(permit([[JPYC, 20000n], [JPYC, 20000n]]))).toEqual({ large: false, unregistered: false });
    expect(size(permit([[JPYC, 20000n], [JPYC, 20000n]], { once: true }))).toEqual({ large: true, unregistered: false });
    expect(size(permit([[JPYC, 0n]], { revoke: true }), { limits: {} })).toEqual({ large: false, unregistered: false });
  });

  it('measures a call that a signature lets someone else carry out as that call; one that cannot be read is large', () => {
    const meta = (inner: Decoded | null) => ({ kind: 'meta-tx', target: JPYC, inner }) as unknown as Decoded;
    expect(size(meta({ kind: 'send-token', token: JPYC, to: FRIEND, amount: 30000n }))).toEqual({ large: false, unregistered: false });
    expect(size(meta({ kind: 'send-token', token: JPYC, to: FRIEND, amount: 30001n }))).toEqual({ large: true, unregistered: false });
    expect(size(meta(null))).toEqual({ large: true, unregistered: false });
  });
});
