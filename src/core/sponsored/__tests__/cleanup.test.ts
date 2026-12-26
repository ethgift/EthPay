import { encodeAbiParameters, encodeFunctionData, erc20Abi, getAddress, keccak256, toHex, type Address, type Hex } from 'viem';

import type { ChainClient } from '@/core/chain/client';

import { allowanceSpenders, cleanupWouldPass, confirmAccount, type AccountRead } from '../account';
import { caliburAbi, caliburSelfExecuteAbi, ENTRY_POINT_V08, ENTRY_POINTS } from '../calibur';
import { checkCleanupData, cleanupCalls, cleanupData } from '../cleanup';
import { BatchRefused, MAX_CLEANUP, type Call } from '../payment';

/**
 * 「残った鍵を消す」 (audit A3B-M2, D153): the account's transaction to itself removes only what was read, and nothing
 * else ever passes checkCleanupData (where it is signed). The fork test: leftoverCleanup.anvil.test.ts.
 */
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const THIEF = getAddress('0x1111111111111111111111111111111111111111');
const SPENDER = getAddress('0x00000000e20E49e6dCeE6e8283A0C090578F0fb9');
const H1 = keccak256(toHex('k1'));
const H2 = keccak256(toHex('k2'));
const self = (data: Hex): Call => ({ to: ME, value: 0n, data });
const enc = (calls: Call[], revertOnFailure = true) => encodeFunctionData({ abi: caliburSelfExecuteAbi, functionName: 'execute', args: [{ calls, revertOnFailure }] });
const revoke = (h: Hex) => self(encodeFunctionData({ abi: caliburAbi, functionName: 'revoke', args: [h] }));
const zero = (s: Address, amount = 0n) => self(encodeFunctionData({ abi: caliburAbi, functionName: 'approveNative', args: [s, amount] }));
const entry = (to: Address = ENTRY_POINT_V08) => self(encodeFunctionData({ abi: caliburAbi, functionName: 'updateEntryPoint', args: [to] }));
const refused = (data: Hex) => expect(() => checkCleanupData(ME, data)).toThrow(BatchRefused);

describe('cleanupData: exactly what was read', () => {
  it('revokes each key, puts each allowance to 0, then the entry point back to v0.8', () => {
    const c = { keys: [H1, H2], spenders: [SPENDER], resetEntryPoint: true };
    expect(cleanupCalls(ME, c)).toEqual([revoke(H1), revoke(H2), zero(SPENDER), entry()]);
    expect(cleanupData(ME, c)).toBe(enc([revoke(H1), revoke(H2), zero(SPENDER), entry()]));
  });

  it('nothing to remove is not a transaction', () => {
    expect(() => cleanupData(ME, { keys: [], spenders: [], resetEntryPoint: false })).toThrow(BatchRefused);
  });

  it('more than MAX_CLEANUP keys or allowances: refused', () => {
    const many = Array.from({ length: MAX_CLEANUP + 1 }, (_, i) => keccak256(toHex(i)));
    expect(() => cleanupData(ME, { keys: many, spenders: [], resetEntryPoint: false })).toThrow(BatchRefused);
  });
});

describe('checkCleanupData: nothing but removals, on the account itself', () => {
  it('takes each removal alone and all of them in order', () => {
    for (const calls of [[revoke(H1)], [zero(SPENDER)], [entry()], [revoke(H1), zero(SPENDER), entry()]]) expect(() => checkCleanupData(ME, enc(calls))).not.toThrow();
  });

  it('refuses a token transfer, an allowance over 0, another entry point, a key added', () => {
    refused(enc([{ to: SPENDER, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [THIEF, 1n] }) }]));
    refused(enc([zero(THIEF, 1n)]));
    refused(enc([entry(ENTRY_POINTS[1])]));
    const register = encodeFunctionData({
      abi: [{ type: 'function', name: 'register', stateMutability: 'nonpayable', inputs: [{ name: 'key', type: 'tuple', components: [{ name: 'keyType', type: 'uint8' }, { name: 'publicKey', type: 'bytes' }] }], outputs: [] }],
      functionName: 'register',
      args: [{ keyType: 2, publicKey: encodeAbiParameters([{ type: 'address' }], [THIEF]) }],
    });
    refused(enc([self(register)]));
  });

  it('refuses a call elsewhere, with value, the zero address, a nested execute, extra bytes', () => {
    refused(enc([{ ...revoke(H1), to: THIEF }]));
    refused(enc([{ ...revoke(H1), value: 1n }]));
    refused(enc([{ ...revoke(H1), to: '0x0000000000000000000000000000000000000000' }]));
    refused(enc([self(enc([revoke(H1)]))]));
    refused(enc([{ ...revoke(H1), data: `${revoke(H1).data}00` }]));
    refused(`${enc([revoke(H1)])}00`);
  });

  it('refuses no calls, revertOnFailure off, the same key twice, the wrong order', () => {
    refused(enc([]));
    refused(enc([revoke(H1)], false));
    refused(enc([revoke(H1), revoke(H1)]));
    refused(enc([zero(SPENDER), zero(SPENDER)]));
    refused(enc([zero(SPENDER), revoke(H1)]));
    refused(enc([entry(), zero(SPENDER)]));
    refused(enc([entry(), entry()]));
  });

  it('refuses the register’s execute (a signed batch) and anything that is not execute', () => {
    refused(encodeFunctionData({ abi: caliburAbi, functionName: 'revoke', args: [H1] }));
    refused('0x');
  });
});

const node = (over: Partial<Record<'getLogs' | 'call' | 'readContract', jest.Mock>> & { chain?: number } = {}) =>
  ({
    chain: { id: over.chain ?? 1 },
    getLogs: over.getLogs ?? jest.fn(async () => []),
    call: over.call ?? jest.fn(async () => ({ data: '0x' })),
    readContract: over.readContract ?? jest.fn(async () => ENTRY_POINT_V08),
  }) as unknown as ChainClient;
const log = (spender: Address) => ({ args: { spender } });

describe('allowanceSpenders: every endpoint asked, every spender any of them names', () => {
  it('one that leaves a spender out does not hide it', async () => {
    const a = node({ getLogs: jest.fn(async () => []) });
    const b = node({ getLogs: jest.fn(async () => [log(SPENDER), log(THIEF), log(SPENDER)]) });
    expect(await allowanceSpenders([a, b], ME, 1)).toEqual([SPENDER, THIEF]);
  });

  it('null when none would search; another chain’s endpoint is not asked', async () => {
    const fails = node({ getLogs: jest.fn(async () => { throw new Error('archive'); }) });
    const other = node({ chain: 10, getLogs: jest.fn(async () => [log(THIEF)]) });
    expect(await allowanceSpenders([fails, other], ME, 1)).toBeNull();
    expect(other.getLogs).not.toHaveBeenCalled();
  });
});

describe('cleanupWouldPass: the call goes through on at least two endpoints, and is turned back by none', () => {
  const revert = () => jest.fn(async () => { throw Object.assign(new Error('Execution reverted with reason: KeyDoesNotExist'), { name: 'CallExecutionError' }); });
  const down = () => jest.fn(async () => { throw new Error('fetch failed'); });
  const data = enc([revoke(H1)]);

  it('two that pass: yes, read as on Calibur v1.0.0', async () => {
    const a = node();
    expect(await cleanupWouldPass([a, node()], ME, 1, data)).toBe(true);
    expect(a.call).toHaveBeenCalledWith(expect.objectContaining({ account: ME, to: ME, data, stateOverride: [{ address: ME, code: expect.stringMatching(/^0xef0100/) }] }));
  });

  it('one that turns it back: no; one that does not answer: not enough', async () => {
    expect(await cleanupWouldPass([node(), node(), node({ call: revert() })], ME, 1, data)).toBe(false);
    expect(await cleanupWouldPass([node(), node({ call: down() })], ME, 1, data)).toBe(false);
    expect(await cleanupWouldPass([node(), node({ call: down() }), node()], ME, 1, data)).toBe(true);
  });

  it('reviewed: an endpoint that drops the code put in place (Calibur does not answer through it) is not counted', async () => {
    const dropped = () => node({ readContract: jest.fn(async () => { throw new Error('returned no data ("0x")'); }) });
    expect(await cleanupWouldPass([node(), dropped()], ME, 1, data)).toBe(false);
    expect(await cleanupWouldPass([node(), dropped(), node()], ME, 1, data)).toBe(true);
  });

  it('not on a chain of 「手数料はお店」', async () => {
    expect(await cleanupWouldPass([node({ chain: 10 }), node({ chain: 10 })], ME, 10, data)).toBe(false);
  });
});

describe('reviewed: confirmAccount reads every allowance the events name again, on each other endpoint', () => {
  const read: AccountRead = {
    delegation: { kind: 'none' },
    seq: 0n,
    domain: { name: 'Calibur', version: '1.0.0', chainId: 1, verifyingContract: ME, salt: `0x${'00'.repeat(32)}` },
    keys: [],
    entryPointChanged: false,
    spenders: [],
    candidates: [SPENDER],
    tooMany: false,
  };
  const other = (allowance: bigint) =>
    ({
      chain: { id: 1 },
      getCode: jest.fn(async () => undefined),
      readContract: jest.fn(async ({ functionName }: { functionName: string }) => (functionName === 'keyCount' ? 0n : functionName === 'ENTRY_POINT' ? ENTRY_POINT_V08 : allowance)),
    }) as unknown as ChainClient;

  it('the usual endpoint said 0 of an allowance another says is live: not the same account', async () => {
    expect(await confirmAccount([other(0n), other(0n)], ME, read)).toBe(true);
    expect(await confirmAccount([other(0n), other(5n)], ME, read)).toBe(false);
    expect(await confirmAccount([other(5n), other(5n)], ME, { ...read, spenders: [SPENDER] })).toBe(true);
  });
});
