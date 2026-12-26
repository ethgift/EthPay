/**
 * Regression tests for the H2 item of the 2026-12-09 audit, made from its PoC
 * (docs/security/poc/tests/ts/signing/core.poc.test.ts on docs/design-plan): calls that move the owner's
 * tokens or NFTs, Permit2, and multicalls are read, and red.
 */
import { encodeFunctionData, getAddress, maxUint256, parseAbi, type Hex } from 'viem';

import { functionName } from '@/core/activity/activity';

import { decodeTransaction, PERMIT2, riskOf } from '../decode';

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
const DAI = getAddress('0x6B175474E89094C44Da98b954EedeAC495271d0F');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const BAYC = getAddress('0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D');
const ITEMS = getAddress('0x76BE3b62873462d2142405439777e971754E8E77');
const ROUTER = getAddress('0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45');

const abi = parseAbi([
  'function transferFrom(address from, address to, uint256 amount)',
  'function safeTransferFrom(address from, address to, uint256 id)',
  'function safeTransferFrom(address from, address to, uint256 id, bytes data)',
  'function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes data)',
  'function safeBatchTransferFrom(address from, address to, uint256[] ids, uint256[] amounts, bytes data)',
  'function approve(address spender, uint256 amount)',
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'function lockdown((address token, address spender)[] approvals)',
  'function invalidateNonces(address token, address spender, uint48 newNonce)',
  'function invalidateUnorderedNonces(uint256 wordPos, uint256 mask)',
  'function multicall(bytes[] data)',
  'function multicall(uint256 deadline, bytes[] data)',
  'function multicall(bytes32 previousBlockhash, bytes[] data)',
  'function exactInputSingle((address,address,uint24,address,uint256,uint256,uint160) params)',
]);
const enc = (functionName: string, args: readonly unknown[]) => encodeFunctionData({ abi, functionName, args } as never) as Hex;
const approveMax = enc('approve', [ATTACKER, maxUint256]);

describe('H2: calls that move tokens or NFTs out of a holding', () => {
  const big = 1000n * 10n ** 18n;
  it.each([
    ['WETH transferFrom', WETH, enc('transferFrom', [ME, ATTACKER, big]), 'transferFrom', [{ id: big, amount: big }]],
    ['DAI transferFrom', DAI, enc('transferFrom', [ME, ATTACKER, big]), 'transferFrom', [{ id: big, amount: big }]],
    ['JPYC transferFrom', JPYC, enc('transferFrom', [ME, ATTACKER, big]), 'transferFrom', [{ id: big, amount: big }]],
    ['ERC-721 transferFrom', BAYC, enc('transferFrom', [ME, ATTACKER, 1234n]), 'transferFrom', [{ id: 1234n, amount: 1234n }]],
    ['ERC-721 safeTransferFrom', BAYC, enc('safeTransferFrom', [ME, ATTACKER, 1234n]), 'nft', [{ id: 1234n, amount: 1n }]],
    ['ERC-721 safeTransferFrom with data', BAYC, enc('safeTransferFrom', [ME, ATTACKER, 1234n, '0x01']), 'nft', [{ id: 1234n, amount: 1n }]],
    ['ERC-1155 safeTransferFrom', ITEMS, enc('safeTransferFrom', [ME, ATTACKER, 7n, 50n, '0x']), 'multi', [{ id: 7n, amount: 50n }]],
    ['ERC-1155 safeBatchTransferFrom', ITEMS, enc('safeBatchTransferFrom', [ME, ATTACKER, [7n, 8n], [50n, 1n], '0x']), 'multi', [{ id: 7n, amount: 50n }, { id: 8n, amount: 1n }]],
  ] as const)('H2: %s is read as a move, danger', (name, token, data, shape, items) => {
    const d = decodeTransaction({ to: token, data });
    const amount = shape === 'nft' ? items[0].id : items[0].amount;
    // (Bytes for the receiver, which nobody has read, are said to be there: what a site takes by them is not known, D22.)
    expect(d).toEqual({ kind: 'move', token, from: ME, to: ATTACKER, shape, amount, items, ...(name.endsWith('with data') ? { withData: true } : null) });
    expect(riskOf(d)).toBe('danger');
  });

  it('H2: a move with coin besides is a red call shaped like one', () => {
    const d = decodeTransaction({ to: BAYC, value: 1n, data: enc('safeTransferFrom', [ME, ATTACKER, 1234n]) });
    expect(d).toMatchObject({ kind: 'contract-call', tokenShaped: true });
    expect(riskOf(d)).toBe('danger');
  });

  it('H2: safeBatchTransferFrom with broken arrays is danger (unreadable), never a plain call', () => {
    const good = enc('safeBatchTransferFrom', [ME, ATTACKER, [7n, 8n], [50n, 1n], '0x']);
    for (const data of [
      good.slice(0, 200) as Hex,
      enc('safeBatchTransferFrom', [ME, ATTACKER, [7n, 8n], [50n], '0x']),
      enc('safeBatchTransferFrom', [ME, ATTACKER, [], [], '0x']),
      enc('safeBatchTransferFrom', [ME, ATTACKER, Array.from({ length: 101 }, (_, i) => BigInt(i)), Array.from({ length: 101 }, () => 1n), '0x']),
    ]) {
      const d = decodeTransaction({ to: ITEMS, data });
      expect(d).toMatchObject({ kind: 'contract-call', redFlag: 'unreadable' });
      expect(riskOf(d)).toBe('danger');
    }
  });
});

describe('H2: Permit2', () => {
  it('H2: Permit2 approve(JPYC, attacker, 2^160-1, far) is an unlimited approve via permit2 (danger)', () => {
    const d = decodeTransaction({ to: PERMIT2, data: enc('approve', [JPYC, ATTACKER, 2n ** 160n - 1n, 2n ** 48n - 1n]) });
    expect(d).toEqual({ kind: 'approve', via: 'permit2', token: JPYC, spender: ATTACKER, amount: 2n ** 160n - 1n, unlimited: true, expiration: 2n ** 48n - 1n });
    expect(riskOf(d)).toBe('danger');
    expect(functionName(d)).toBe('approve（Permit2）');
    // A small one through Permit2 is red too.
    expect(riskOf(decodeTransaction({ to: PERMIT2, data: enc('approve', [JPYC, ATTACKER, 1n, 1n]) }))).toBe('danger');
  });

  it('H2: any other call to Permit2 is danger; lockdown and invalidateNonces are caution (D38)', () => {
    for (const data of [approveMax, '0x12345678' as Hex, enc('transferFrom', [ME, ATTACKER, 1n])]) {
      const d = decodeTransaction({ to: PERMIT2, data });
      expect(d).toMatchObject({ kind: 'contract-call', redFlag: 'permit2' });
      expect(riskOf(d)).toBe('danger');
    }
    const takeBacks: [Hex, string][] = [
      [enc('lockdown', [[{ token: JPYC, spender: ATTACKER }]]), 'lockdown'],
      [enc('invalidateNonces', [JPYC, ATTACKER, 5n]), 'invalidateNonces'],
      [enc('invalidateUnorderedNonces', [0n, 1n]), 'invalidateUnorderedNonces'],
    ];
    for (const [data, name] of takeBacks) {
      const d = decodeTransaction({ to: PERMIT2, data });
      expect(d.kind).toBe('contract-call');
      expect(riskOf(d)).toBe('caution');
      expect(functionName(d)).toBe(name);
    }
    // Permit2's approve with coin besides is not read as an allowance: red.
    expect(decodeTransaction({ to: PERMIT2, value: 1n, data: enc('approve', [JPYC, ATTACKER, 1n, 1n]) })).toMatchObject({ redFlag: 'permit2' });
  });
});

describe('H2: multicalls', () => {
  it('H2: multicall(bytes[]) and multicall(uint256,bytes[]) with JPYC approve(max) inside are a batch, danger, with the approve read', () => {
    for (const data of [enc('multicall', [[approveMax]]), enc('multicall', [123n, [approveMax, '0x12345678']]), enc('multicall', [`0x${'00'.repeat(32)}`, [approveMax]])]) {
      const d = decodeTransaction({ to: JPYC, data });
      expect(d).toMatchObject({ kind: 'batch', to: JPYC, calls: expect.arrayContaining([expect.objectContaining({ kind: 'approve', token: JPYC, spender: ATTACKER, unlimited: true })]) });
      expect(riskOf(d)).toBe('danger');
    }
  });

  it('a multicall of calls the app does not read (a usual swap) stays yellow, and carries its coin', () => {
    const swap = enc('exactInputSingle', [[WETH, JPYC, 3000, ME, 1n, 0n, 0n]]);
    const d = decodeTransaction({ to: ROUTER, value: 5n, data: enc('multicall', [123n, [swap, '0x12210e8a']]) });
    expect(d).toMatchObject({ kind: 'batch', value: 5n, calls: [{ kind: 'contract-call', value: 0n }, { kind: 'contract-call', value: 0n }] });
    expect(riskOf(d)).toBe('caution');
    expect(functionName(d)).toBe('multicall（2）');
  });

  it('H2: a multicall nested three deep, or with 33 calls, or that cannot be read, is danger', () => {
    const three = enc('multicall', [[enc('multicall', [[enc('multicall', [['0x12345678']])]])]]);
    const d3 = decodeTransaction({ to: ROUTER, data: three });
    expect(riskOf(d3)).toBe('danger');
    expect(d3).toMatchObject({ kind: 'batch', calls: [{ kind: 'batch', calls: [{ kind: 'contract-call', redFlag: 'unreadable' }] }] });
    // Two deep is read.
    expect(riskOf(decodeTransaction({ to: ROUTER, data: enc('multicall', [[enc('multicall', [['0x12345678']])]]) }))).toBe('caution');
    for (const data of [enc('multicall', [Array.from({ length: 33 }, () => '0x12345678')]), enc('multicall', [[]]), '0xac9650d8deadbeef' as Hex]) {
      const d = decodeTransaction({ to: ROUTER, data });
      expect(d).toMatchObject({ kind: 'contract-call', redFlag: 'unreadable' });
      expect(riskOf(d)).toBe('danger');
    }
  });
});
