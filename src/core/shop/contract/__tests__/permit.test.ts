import { decodeFunctionData, hashDomain, recoverTypedDataAddress, serializeSignature, type Address, type Hex } from 'viem';

import type { ChainClient } from '@/core/chain/client';

import { permitDomain, signPermit, type PermitDomain } from '../permit';

/**
 * How a token's permit domain is found: only when the token itself
 * confirms it. The token here is a stand-in that answers like the three
 * kinds there are; the signatures are real.
 */
const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const CHAIN = 31337;
const TRUE: PermitDomain = { name: 'JPY Coin', version: '1', chainId: CHAIN, verifyingContract: TOKEN };

const DOMAIN_TYPES = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
] as const;
const PERMIT = [
  { name: 'owner', type: 'address' },
  { name: 'spender', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint256' },
] as const;
const PERMIT_FN = [
  {
    type: 'function',
    name: 'permit',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'deadline', type: 'uint256' },
      { name: 'v', type: 'uint8' },
      { name: 'r', type: 'bytes32' },
      { name: 's', type: 'bytes32' },
    ],
    outputs: [],
  },
] as const;

type Answers = { eip712Domain?: unknown; DOMAIN_SEPARATOR?: Hex; name?: string; version?: string; nonces?: bigint };

/** A token that answers what it is given, and takes a permit only when it was signed for `real`. */
function token(answers: Answers, real: PermitDomain | 'anything' | null = TRUE): { client: ChainClient; asked: number } {
  const state = { asked: 0 };
  const client = {
    readContract: async ({ functionName }: { functionName: keyof Answers }) => {
      if (answers[functionName] === undefined) throw new Error('reverted');
      return answers[functionName];
    },
    call: async ({ data }: { data: Hex }) => {
      state.asked += 1;
      if (real === 'anything') return {};
      if (!real) throw new Error('reverted');
      const { args } = decodeFunctionData({ abi: PERMIT_FN, data });
      const [owner, spender, value, deadline, v, r, s] = args;
      const signer = await recoverTypedDataAddress({
        domain: real,
        types: { Permit: PERMIT },
        primaryType: 'Permit',
        message: { owner, spender, value, nonce: 0n, deadline },
        signature: serializeSignature({ r, s, yParity: v - 27 }),
      });
      if (signer.toLowerCase() !== owner.toLowerCase()) throw new Error('EIP2612: invalid signature');
      return {};
    },
  } as unknown as ChainClient;
  return {
    client,
    get asked() {
      return state.asked;
    },
  };
}

const separator = (d: PermitDomain) => hashDomain({ domain: { ...d, chainId: BigInt(d.chainId) }, types: { EIP712Domain: DOMAIN_TYPES } });
const stated = (d: PermitDomain, fields = '0x0f') => [fields, d.name, d.version, BigInt(d.chainId), d.verifyingContract, `0x${'00'.repeat(32)}`, []];

describe('a token’s permit domain', () => {
  it('is none for a token without permit', async () => {
    expect(await permitDomain(token({ name: 'Plain' }).client, TOKEN, CHAIN)).toBeNull();
  });

  it('is the one the token states, when it states exactly name, version, chain and contract', async () => {
    expect(await permitDomain(token({ nonces: 0n, eip712Domain: stated(TRUE) }).client, TOKEN, CHAIN)).toEqual(TRUE);
    // A domain with a salt, or stated for another chain, is not what a permit is signed for here.
    expect(await permitDomain(token({ nonces: 0n, eip712Domain: stated(TRUE, '0x1f') }).client, TOKEN, CHAIN)).toBeNull();
    expect(await permitDomain(token({ nonces: 0n, eip712Domain: stated({ ...TRUE, chainId: 1 }) }).client, TOKEN, CHAIN)).toBeNull();
    // What it states and the hash it publishes must agree.
    expect(await permitDomain(token({ nonces: 0n, eip712Domain: stated(TRUE), DOMAIN_SEPARATOR: separator({ ...TRUE, version: '2' }) }).client, TOKEN, CHAIN)).toBeNull();
  });

  it('is the guess whose hash the token publishes', async () => {
    const two = { ...TRUE, version: '2' };
    expect(await permitDomain(token({ nonces: 0n, name: 'JPY Coin', DOMAIN_SEPARATOR: separator(two) }).client, TOKEN, CHAIN)).toEqual(two);
    expect(await permitDomain(token({ nonces: 0n, name: 'JPY Coin', version: '7', DOMAIN_SEPARATOR: separator({ ...TRUE, version: '7' }) }).client, TOKEN, CHAIN)).toEqual({ ...TRUE, version: '7' });
    // A published hash that no guess makes: nothing is assumed, and the token is not asked further.
    const odd = token({ nonces: 0n, name: 'JPY Coin', DOMAIN_SEPARATOR: `0x${'12'.repeat(32)}` });
    expect(await permitDomain(odd.client, TOKEN, CHAIN)).toBeNull();
    expect(odd.asked).toBe(0);
  });

  it('where the token publishes neither, is the guess it takes a permit for (JPYC is this kind)', async () => {
    const jpyc = token({ nonces: 0n, name: 'JPY Coin' });
    expect(await permitDomain(jpyc.client, TOKEN, CHAIN)).toEqual(TRUE);
    expect(jpyc.asked).toBe(1);
    const two = token({ nonces: 0n, name: 'JPY Coin' }, { ...TRUE, version: '2' });
    expect(await permitDomain(two.client, TOKEN, CHAIN)).toEqual({ ...TRUE, version: '2' });
    expect(await permitDomain(token({ nonces: 0n, name: 'JPY Coin' }, null).client, TOKEN, CHAIN)).toBeNull();
    expect(await permitDomain(token({ nonces: 0n }).client, TOKEN, CHAIN)).toBeNull();
  });
});

describe('signPermit', () => {
  // anvil's public test key: it holds nothing.
  const KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
  const OWNER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
  const SPENDER = '0x1111111111111111111111111111111111111111' as Address;

  it('signs exactly what is asked: this owner, this spender, this amount, this deadline', async () => {
    const p = { owner: OWNER, spender: SPENDER, value: 500n, nonce: 3n, deadline: 1_800_000_600n };
    const { v, r, s, deadline } = await signPermit(KEY, TRUE, p);
    expect(deadline).toBe(p.deadline);
    const recover = (message: typeof p) => recoverTypedDataAddress({ domain: TRUE, types: { Permit: PERMIT }, primaryType: 'Permit', message, signature: serializeSignature({ r, s, yParity: v - 27 }) });
    expect(await recover(p)).toBe(OWNER);
    expect(await recover({ ...p, value: 501n })).not.toBe(OWNER);
    expect(await recover({ ...p, spender: OWNER })).not.toBe(OWNER);
  });

  it('refuses a key that is not the payer’s', async () => {
    await expect(signPermit(KEY, TRUE, { owner: SPENDER, spender: SPENDER, value: 1n, nonce: 0n, deadline: 1n })).rejects.toThrow('Key does not match');
  });
});
