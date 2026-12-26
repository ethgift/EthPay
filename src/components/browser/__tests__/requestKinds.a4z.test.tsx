/**
 * Every kind of request, alone and in every wrapping (a multicall, a multicall in one, a call someone else carries
 * out): who gets it, what, how much, the coin sent along and the network are on the sheet as it opens, or the sheet
 * says in red that it cannot read it (audit A4-C332). A new kind, or a new wrapping, is added here.
 */
import { cleanup, screen } from '@testing-library/react-native';
import { encodeAbiParameters, encodeFunctionData, getAddress, parseAbi, parseAbiParameters, type Address, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeMessage, decodeTransaction, decodeTypedData, type Decoded } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';
import { renderWithTheme } from '@/test/render';

import { RequestSheet } from '../RequestSheet';

const mockSources = { contacts: [], history: [], own: [] };
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => [] }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockSources.contacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => mockLimits }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
const mockLimits: Record<string, string> = {};
const mockListed = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const mockVault = '0xbeef01735c132ada46aa9aa4c54623caa92a64cb';
const mockNft = '0xc36442b4a4522e871399cd717abdd847ab11fe88';
jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => [{ id: 'ethereum:JPYC', address: mockListed, symbol: 'JPYC', decimals: 18 }] }));
// The vault answers as a token the wallet does not list; the NFT contract as an ERC-721; anything else not at all.
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({
    readContract: ({ address, functionName }: { address: string; functionName: string }) => {
      if (functionName === 'supportsInterface') return Promise.resolve(address.toLowerCase() === mockNft);
      if (address.toLowerCase() === mockVault && functionName === 'symbol') return Promise.resolve('steakUSDC');
      if (address.toLowerCase() === mockVault && functionName === 'decimals') return Promise.resolve(18);
      return Promise.reject(new Error('revert'));
    },
  }),
  getHistoryStore: () => ({ get: () => [] }),
}));
jest.mock('@/wallet/unlockClock', () => ({ ...jest.requireActual('@/wallet/unlockClock'), trustedNow: () => ({ wall: Date.now(), boot: 'test', ms: 1 }) }));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const SHOP = getAddress('0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const JPYC = getAddress(mockListed);
const VAULT = getAddress(mockVault);
const NFT = getAddress(mockNft);
const POOL = getAddress('0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2');
const ROUTER = getAddress('0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af');
const PERMIT2 = getAddress('0x000000000022D473030F116dDEE9F6B43aC78BA3');
const E18 = 10n ** 18n;
const MAX = 2n ** 256n - 1n;
const ETH5 = 5n * E18;
/** 2027-01-01 00:00 JST, a day a sheet can say. */
const SOON = 1798729200n;

const abi = parseAbi([
  'function transfer(address,uint256)',
  'function approve(address,uint256)',
  'function increaseAllowance(address,uint256)',
  'function transferFrom(address,address,uint256)',
  'function safeTransferFrom(address,address,uint256)',
  'function setApprovalForAll(address,bool)',
  'function multicall(bytes[] data)',
  'function transferOwnership(address)',
  'function setPayout(address)',
  'function redeem(uint256 shares, address receiver, address owner)',
  'function withdraw(address asset, uint256 amount, address to)',
  'function claim()',
  'function execute(bytes commands, bytes[] inputs, uint256 deadline)',
]);
const f = (functionName: string, ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args } as never);
const multi = (...calls: Hex[]) => f('multicall', calls as never);
const read = (to: Address, data?: Hex, value?: bigint): Decoded => withPayee(decodeTransaction({ to, data, value }), { to, data, value: value?.toString() }, ME);

const word = (name: string, type = 'uint256') => ({ name, type });
const signed = (primaryType: string, types: Record<string, { name: string; type: string }[]>, verifyingContract: Address, message: object, name = 'X') =>
  decodeTypedData({ types, primaryType, domain: { name, version: '1', chainId: 1, verifyingContract }, message }, { self: ME });
const meta = (to: Address, data: Hex) =>
  signed('MetaTransaction', { MetaTransaction: [word('nonce'), word('from', 'address'), word('functionSignature', 'bytes')] }, to, { nonce: '0', from: ME, functionSignature: data });

/** What must be read on the sheet. An address: whole, by fours or by its ends. */
type Facts = { who?: Address; what?: string; much?: string; coin?: string };
const ALL = '全部';

async function sheet(decoded: Decoded, isTransaction: boolean): Promise<string[]> {
  const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
  await renderWithTheme(
    <RequestSheet request={{ kind: 'sign', host: 'app.example', self: ME, decoded, isTransaction, fee: isTransaction ? fee : null, feeSymbol: 'ETH' }} requestKey={1} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />,
  );
  // Once the token is read, the swipe can be used.
  await screen.findByText('ことわる');
  const lines = wordsOf(screen.toJSON() as never);
  await cleanup();
  return lines;
}
type Node = string | { type?: string; children?: Node[] | null };
function wordsOf(n: Node | Node[] | null): string[] {
  if (!n) return [];
  if (typeof n === 'string') return [n];
  if (Array.isArray(n)) return n.flatMap(wordsOf);
  const inside = (n.children ?? []).flatMap(wordsOf);
  return n.type === 'Text' ? [inside.join('')] : inside;
}
const says = (lines: string[], fact: string) => {
  const forms = fact === ALL ? ['無制限', '全部'] : /^0x\w{40}$/.test(fact) ? [fact, `0x${fact.slice(2).match(/.{4}/g)!.slice(0, 5).join(' ')}`, `${fact.slice(0, 6)}…${fact.slice(-4)}`, `${fact.slice(0, 6)} ・・ ${fact.slice(-4)}`] : [fact];
  return lines.some((l) => forms.some((w) => l.includes(w)));
};
/**
 * The facts that are not on the sheet; none when it says, in red, that it cannot read the request or the amount. (「中身を
 * すべては読み解けない」, which an ordinary call to a contract gets, excuses nothing.)
 */
const missing = (lines: string[], facts: Facts, isTransaction: boolean) => {
  if (lines.some((l) => /受け取り先を確かめられません|中身を読み解けない、|読めません/.test(l))) return [];
  return Object.entries({ ...facts, ...(isTransaction ? { network: 'Ethereum' } : null) }).filter(([, v]) => !says(lines, v as string)).map(([k, v]) => `${k} ${v}`);
};

/** One call each: the contract it goes to, its data, and what is at stake. */
const CALLS: Record<string, [Address, Hex, Facts]> = {
  'a send': [JPYC, f('transfer', THIEF, 1000n * E18), { who: THIEF, what: 'JPYC', much: '1,000' }],
  'a send, not listed': [VAULT, f('transfer', THIEF, 1000n * E18), { who: THIEF, what: 'steakUSDC', much: '1,000' }],
  'an allowance': [JPYC, f('approve', THIEF, 1000n * E18), { who: THIEF, what: 'JPYC', much: '1,000' }],
  'an allowance, not listed': [VAULT, f('approve', THIEF, 1000n * E18), { who: THIEF, what: 'steakUSDC', much: '1,000' }],
  'more allowed': [JPYC, f('increaseAllowance', THIEF, 1000n * E18), { who: THIEF, what: 'JPYC', much: '1,000' }],
  'all of it': [JPYC, f('approve', THIEF, MAX), { who: THIEF, what: 'JPYC', much: ALL }],
  'a move of the owner’s': [JPYC, f('transferFrom', ME, THIEF, 1000n * E18), { who: THIEF, what: 'JPYC', much: '1,000' }],
  'a move of someone else’s': [JPYC, f('transferFrom', SHOP, THIEF, 1000n * E18), { who: THIEF, what: 'JPYC', much: '1,000' }],
  'an NFT': [NFT, f('safeTransferFrom', ME, THIEF, 777n), { who: THIEF, much: '777' }],
  'a collection': [NFT, f('setApprovalForAll', THIEF, true), { who: THIEF, what: 'NFT', much: ALL }],
  'an owner': [VAULT, f('transferOwnership', THIEF), { who: THIEF }],
  'a payout address': [VAULT, f('setPayout', THIEF), { who: THIEF }],
  'a vault paid out': [VAULT, f('redeem', 1000n * E18, THIEF, ME), { who: THIEF, what: 'steakUSDC', much: '1,000' }],
  'Aave paid out': [POOL, f('withdraw', JPYC, 1000n * E18, THIEF), { who: THIEF, what: 'JPYC', much: '1,000' }],
  'Uniswap paid out': [ROUTER, f('execute', '0x04', [encodeAbiParameters(parseAbiParameters('address, address, uint256'), [JPYC, THIEF, 0n])], SOON), { who: THIEF }],
  'Uniswap, not read': [ROUTER, f('execute', '0x3f', ['0x'], SOON), {}],
};
const WRAPS: Record<string, { of: (to: Address, data: Hex) => Decoded; isTransaction: boolean }> = {
  alone: { of: (to, data) => read(to, data), isTransaction: true },
  'in a multicall': { of: (to, data) => read(to, multi(f('claim'), data)), isTransaction: true },
  'in a multicall in one': { of: (to, data) => read(to, multi(f('claim'), multi(data))), isTransaction: true },
  'carried out by someone else': { of: (to, data) => meta(to, data), isTransaction: false },
  'a multicall carried out by someone else': { of: (to, data) => meta(to, multi(f('claim'), data)), isTransaction: false },
};

describe.each(Object.entries(WRAPS))('A4-C332: %s', (_wrap, { of, isTransaction }) => {
  it.each(Object.entries(CALLS))('%s', async (_kind, [to, data, facts]) => {
    expect(missing(await sheet(of(to, data), isTransaction), facts, isTransaction)).toEqual([]);
  });
});

// Within the amount the owner set, no line says that it is more: how much it is, is said all the same.
describe('A4-C332: an allowance within the owner’s amount', () => {
  beforeAll(() => void (mockLimits['ethereum:JPYC'] = (5000n * E18).toString()));
  afterAll(() => void delete mockLimits['ethereum:JPYC']);
  it.each(Object.entries(WRAPS))('%s', async (_wrap, { of, isTransaction }) => {
    const [to, data, facts] = CALLS['an allowance'];
    expect(missing(await sheet(of(to, data), isTransaction), facts, isTransaction)).toEqual([]);
  });
  it('in a Permit2 batch', async () => {
    expect(missing(await sheet(permitBatch([JPYC, 1000n * E18], [VAULT, 2n * E18]), false), { who: THIEF, what: 'JPYC', much: '1,000' }, false)).toEqual([]);
  });
});

describe('A4-C332: with coin sent along', () => {
  it.each<[string, Address, Hex | undefined, Facts]>([
    ['coin alone', THIEF, undefined, { who: THIEF, much: '5', what: 'ETH' }],
    ['a call', VAULT, f('claim'), { coin: '5 ETH' }],
    ['a send', JPYC, f('transfer', THIEF, 1000n * E18), { who: THIEF, coin: '5 ETH' }],
    ['a vault paid out', VAULT, f('redeem', 1000n * E18, THIEF, ME), { who: THIEF, coin: '5 ETH' }],
    ['an owner', VAULT, f('transferOwnership', THIEF), { who: THIEF, coin: '5 ETH' }],
    ['a multicall of plain calls', VAULT, multi(f('claim'), f('claim')), { coin: '5 ETH' }],
    ['a multicall with an owner', VAULT, multi(f('claim'), f('transferOwnership', THIEF)), { who: THIEF, coin: '5 ETH' }],
    ['a multicall with an allowance', JPYC, multi(f('claim'), f('approve', THIEF, 1000n * E18)), { who: THIEF, coin: '5 ETH', much: '1,000' }],
  ])('%s', async (_name, to, data, facts) => {
    expect(missing(await sheet(read(to, data, ETH5), true), facts, true)).toEqual([]);
  });
});

const DETAILS = [word('token', 'address'), word('amount', 'uint160'), word('expiration', 'uint48'), word('nonce', 'uint48')];
const permitBatch = (...rows: [Address, bigint][]) =>
  signed('PermitBatch', { PermitBatch: [word('details', 'PermitDetails[]'), word('spender', 'address'), word('sigDeadline')], PermitDetails: DETAILS }, PERMIT2, {
    details: rows.map(([token, amount]) => ({ token, amount: amount.toString(), expiration: SOON.toString(), nonce: '0' })),
    spender: THIEF,
    sigDeadline: SOON.toString(),
  });
describe('A4-C332: a signature', () => {
  it.each<[string, () => Decoded, Facts]>([
    ['a Permit', () => signed('Permit', { Permit: [word('owner', 'address'), word('spender', 'address'), word('value'), word('nonce'), word('deadline')] }, JPYC, { owner: ME, spender: THIEF, value: (1000n * E18).toString(), nonce: '0', deadline: SOON.toString() }), { who: THIEF, what: 'JPYC', much: '1,000' }],
    ['a Permit2 batch of one token', () => permitBatch([JPYC, 1000n * E18]), { who: THIEF, what: 'JPYC', much: '1,000' }],
    ['a Permit2 batch', () => permitBatch([JPYC, 1000n * E18], [VAULT, 2n * E18]), { who: THIEF, what: 'JPYC', much: '1,000' }],
    ['a Permit2 batch with all of one', () => permitBatch([JPYC, 2n ** 160n - 1n], [VAULT, 2n * E18]), { who: THIEF, much: ALL }],
    [
      'a send by signature',
      () =>
        signed(
          'TransferWithAuthorization',
          { TransferWithAuthorization: [word('from', 'address'), word('to', 'address'), word('value'), word('validAfter'), word('validBefore'), word('nonce', 'bytes32')] },
          JPYC,
          { from: ME, to: THIEF, value: (1000n * E18).toString(), validAfter: '0', validBefore: SOON.toString(), nonce: `0x${'07'.repeat(32)}` },
        ),
      { who: THIEF, what: 'JPYC', much: '1,000' },
    ],
    [
      'a call with coin someone else carries out',
      () =>
        signed(
          'ForwardRequest',
          { ForwardRequest: [word('from', 'address'), word('to', 'address'), word('value'), word('gas'), word('nonce'), word('deadline', 'uint48'), word('data', 'bytes')] },
          SHOP,
          { from: ME, to: VAULT, value: ETH5.toString(), gas: '1', nonce: '0', deadline: SOON.toString(), data: f('claim') },
        ),
      { coin: '5 ETH' },
    ],
    ['a message', () => decodeMessage('I agree to the terms.', 'https://app.example'), { what: 'I agree to the terms.' }],
  ])('%s', async (_name, decoded, facts) => {
    expect(missing(await sheet(decoded(), false), facts, false)).toEqual([]);
  });
});

describe('A4-C332: the words', () => {
  it.each<[string, Decoded, string]>([
    ['a vault paid out', read(VAULT, f('redeem', 1000n * E18, THIEF, ME)), '出ていく量：1,000 steakUSDC'],
    ['Aave paid out, twice', read(POOL, multi(f('withdraw', JPYC, 1000n * E18, THIEF), f('withdraw', JPYC, 500n * E18, SHOP))), '出ていく量：1,500 JPYC'],
    ['Aave paid out, all of it', read(POOL, f('withdraw', JPYC, MAX, THIEF)), '出ていく量：JPYC を全部'],
    ['an allowance in a multicall, not listed', read(VAULT, multi(f('claim'), f('approve', THIEF, 1000n * E18))), '使えるようになる量：1,000 steakUSDC'],
    ['Uniswap paid out', read(ROUTER, CALLS['Uniswap paid out'][1]), '受け取り先にどれだけ届くのかは読めません。'],
  ])('%s', async (_name, decoded, line) => {
    expect(await sheet(decoded, true)).toContain(line);
  });

  // The sheets of every day say nothing new.
  it.each<[string, Decoded, string]>([
    ['a send of coin', read(SHOP, undefined, ETH5), '5 ETH を送りますか？'],
    ['a send', read(JPYC, f('transfer', SHOP, 1000n * E18)), '1,000 JPYC を送りますか？'],
    ['one allowance', read(JPYC, f('approve', SHOP, 1000n * E18)), 'このサイトに\n1,000 JPYC まで使う許可を出しますか？'],
    ['a swap to the owner', read(ROUTER, f('execute', '0x00', [encodeAbiParameters(parseAbiParameters('address, uint256, uint256, bytes, bool'), [ME, E18, 1n, `0x${JPYC.slice(2)}000bb8${VAULT.slice(2)}` as Hex, true])], SOON)), 'このサイトの操作を実行しますか？'],
    ['a vault paid out to the owner', read(VAULT, f('redeem', 1000n * E18, ME, ME)), 'このサイトの操作を実行しますか？'],
    ['Aave paid out to the owner', read(POOL, f('withdraw', JPYC, 1000n * E18, ME)), 'このサイトの操作を実行しますか？'],
  ])('%s: as before', async (_name, decoded, title) => {
    const lines = await sheet(decoded, true);
    expect(lines).toContain(title);
    expect(lines.filter((l) => /量：|は読めません|新しい|受け取り先/.test(l))).toEqual([]);
  });
});
