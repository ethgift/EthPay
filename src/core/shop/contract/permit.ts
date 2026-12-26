// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { encodeFunctionData, hashDomain, parseSignature, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import type { ChainClient } from '@/core/chain/client';
import { bytesToHex } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';

/**
 * 署名での許可 (EIP-2612 `permit`): the payer signs "this shop may move
 * exactly this much of this token for me", and the shop's contract uses
 * the signature inside the payment. One transaction instead of two.
 *
 * A token says how its signatures are made in its "domain". Tokens do not
 * agree on where to publish it, and a signature made for the wrong domain
 * is simply not accepted. So a domain is only used here when the token
 * itself confirms it, in one of three ways: it states it (EIP-5267); the
 * hash it publishes equals the hash of a guess; or, where it publishes
 * neither, it takes a permit signed for the guess when asked without
 * sending anything (a permit of nothing, from a key made for the question
 * and thrown away). Otherwise there is no permit for that token and the
 * payment goes by an ordinary allowance (two transactions), which always
 * works.
 *
 * JPYC (Ethereum and Polygon) publishes neither and is confirmed the third
 * way: name "JPY Coin", version "1" (asked 2026-12-06, read-only).
 */

const PERMIT_ABI = [
  { type: 'function', name: 'nonces', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'DOMAIN_SEPARATOR', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] },
  { type: 'function', name: 'name', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
  { type: 'function', name: 'version', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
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
  {
    type: 'function',
    name: 'eip712Domain',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'fields', type: 'bytes1' },
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
      { name: 'salt', type: 'bytes32' },
      { name: 'extensions', type: 'uint256[]' },
    ],
  },
] as const;

export type PermitDomain = { name: string; version: string; chainId: number; verifyingContract: Address };

const DOMAIN_TYPES = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
] as const;

const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

const separator = (d: PermitDomain): Hex => hashDomain({ domain: { ...d, chainId: BigInt(d.chainId) }, types: { EIP712Domain: DOMAIN_TYPES } });

const quiet = <T>(p: Promise<T>): Promise<T | null> => p.then(
  (v) => v,
  () => null,
);

/**
 * The token's permit domain, when the token confirms it; null when it has
 * no permit, or does not say enough to be sure.
 */
export async function permitDomain(client: ChainClient, token: Address, chainId: number): Promise<PermitDomain | null> {
  const c = { address: token, abi: PERMIT_ABI } as const;
  const [stated, published, name, version, nonce] = await Promise.all([
    quiet(client.readContract({ ...c, functionName: 'eip712Domain' })),
    quiet(client.readContract({ ...c, functionName: 'DOMAIN_SEPARATOR' })),
    quiet(client.readContract({ ...c, functionName: 'name' })),
    quiet(client.readContract({ ...c, functionName: 'version' })),
    quiet(client.readContract({ ...c, functionName: 'nonces', args: [token] })),
  ]);
  // No `nonces`: no permit.
  if (nonce === null) return null;

  if (stated) {
    const [fields, statedName, statedVersion, statedChain, contract] = stated;
    // 0x0f: exactly name, version, chain and contract. A salt or anything else is not what `permit` signs here.
    const d: PermitDomain = { name: statedName, version: statedVersion, chainId, verifyingContract: token };
    const plain = fields === '0x0f' && statedChain === BigInt(chainId) && contract.toLowerCase() === token.toLowerCase();
    if (plain && (!published || published === separator(d))) return d;
    return null;
  }
  if (!name) return null;
  const guesses = [...new Set([...(version ? [version] : []), '1', '2'])].map((v): PermitDomain => ({ name, version: v, chainId, verifyingContract: token }));
  if (published) return guesses.find((d) => separator(d) === published) ?? null;
  for (const d of guesses) if (await takesPermit(client, d)) return d;
  return null;
}

/**
 * Asks the token, without sending anything, whether it takes a permit
 * signed for this domain: a permit of nothing, from one address nobody
 * holds to another, signed with a key that exists only for this question.
 */
async function takesPermit(client: ChainClient, domain: PermitDomain): Promise<boolean> {
  try {
    const asker = privateKeyToAccount(`0x${bytesToHex(randomBytes(32))}`);
    const spender = `0x${bytesToHex(randomBytes(20))}` as Address;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
    const signature = await asker.signTypedData({ domain, types: PERMIT_TYPES, primaryType: 'Permit', message: { owner: asker.address, spender, value: 0n, nonce: 0n, deadline } });
    const { r, s, yParity } = parseSignature(signature);
    const data = encodeFunctionData({ abi: PERMIT_ABI, functionName: 'permit', args: [asker.address, spender, 0n, deadline, 27 + yParity, r, s] });
    await client.call({ account: spender, to: domain.verifyingContract, data });
    return true;
  } catch {
    return false;
  }
}

export async function permitNonce(client: ChainClient, token: Address, owner: Address): Promise<bigint> {
  return client.readContract({ address: token, abi: PERMIT_ABI, functionName: 'nonces', args: [owner] });
}

export type PermitRequest = { owner: Address; spender: Address; value: bigint; nonce: bigint; deadline: bigint };

/** Signs a permit. The caller owns `key` and drops it right after. */
export async function signPermit(key: Hex, domain: PermitDomain, p: PermitRequest): Promise<{ deadline: bigint; v: number; r: Hex; s: Hex }> {
  const account = privateKeyToAccount(key);
  if (account.address.toLowerCase() !== p.owner.toLowerCase()) throw new Error('Key does not match the payer.');
  const signature = await account.signTypedData({ domain, types: PERMIT_TYPES, primaryType: 'Permit', message: p });
  const { r, s, yParity } = parseSignature(signature);
  return { deadline: p.deadline, v: 27 + yParity, r, s };
}
