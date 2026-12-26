/** Audit A4-I70: a kept transaction's number and fees are read from its signed bytes, which only the account can make. */
import { keccak256, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

import type { TxRequest } from '@/core/chain/fees';

import { signedAs } from '../signedAs';

// Public development keys (Hardhat/Foundry), no real funds.
const me = privateKeyToAccount('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80');
const other = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');
const SHOP = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const base = { chainId: 1, nonce: 7, gas: 60_000n, maxFeePerGas: 30n, maxPriorityFeePerGas: 2n, to: SHOP, value: 5n, data: '0x01' } as const;
const tx: TxRequest = { from: me.address, to: SHOP, value: 5n, data: '0x01' };
const OWN = { nonce: 7, maxFeePerGas: 30n, maxPriorityFeePerGas: 2n };
const ask = (raw: Hex, t: TxRequest = tx, chainId = 1, hash = keccak256(raw)) => signedAs(raw, hash, chainId, t);

it('the account’s own bytes for this change: their number and fees', async () => {
  expect(await ask(await me.signTransaction({ type: 'eip1559', ...base }))).toEqual(OWN);
  // The first transaction of an account, with no tip: both are left out of the bytes.
  expect(await ask(await me.signTransaction({ type: 'eip1559', ...base, nonce: 0, maxPriorityFeePerGas: 0n }))).toEqual({ nonce: 0, maxFeePerGas: 30n, maxPriorityFeePerGas: 0n });
});

it('anything else says nothing', async () => {
  const raw = await me.signTransaction({ type: 'eip1559', ...base });
  expect(await ask(raw, tx, 137)).toBeNull();
  expect(await ask(raw, tx, 1, keccak256('0x01'))).toBeNull();
  for (const t of [{ value: 6n }, { data: '0x02' as Hex }, { to: other.address }, { from: other.address }, { removeDelegation: true as const }]) expect(await ask(raw, { ...tx, ...t })).toBeNull();
  expect(await ask(await other.signTransaction({ type: 'eip1559', ...base }))).toBeNull();
  expect(await ask('0x02abcdef')).toBeNull();
});

it('type 4: a register’s payment with the customer’s delegation, the delegation taken off, left-over keys removed', async () => {
  const given = await other.signAuthorization({ contractAddress: SHOP, chainId: 1, nonce: 3 });
  const handed = await me.signTransaction({ type: 'eip7702', ...base, authorizationList: [given] });
  expect(await ask(handed, { ...tx, authorizationList: [given] })).toEqual(OWN);
  expect(await ask(handed)).toBeNull();
  const another = await other.signAuthorization({ contractAddress: SHOP, chainId: 1, nonce: 4 });
  expect(await ask(handed, { ...tx, authorizationList: [another] })).toBeNull();

  const mine = await me.signAuthorization({ contractAddress: SHOP, chainId: 1, nonce: 8 });
  const removal = await me.signTransaction({ type: 'eip7702', ...base, to: me.address, value: 0n, data: undefined, authorizationList: [mine] });
  expect(await ask(removal, { from: me.address, to: me.address, value: 0n, removeDelegation: true })).toEqual(OWN);
  const cleanup = await me.signTransaction({ type: 'eip7702', ...base, to: me.address, value: 0n, authorizationList: [mine] });
  // Something more is found the second time: other data, the same change.
  expect(await ask(cleanup, { from: me.address, to: me.address, value: 0n, data: '0x0203', cleanLeftovers: true })).toEqual(OWN);
  expect(await ask(cleanup, { from: me.address, to: me.address, value: 0n, data: '0x0203' })).toBeNull();
});
