/**
 * Audit A3B-I1 (docs/security/AUDIT_2026-12-13_B.md; PoC docs/security/poc/2026-12-13-B/site/extensionSelfCall.test.ts,
 * expectations reversed): a recipe's call step could go to the account itself, which under an EIP-7702 delegation
 * (Calibur) is a call into the delegate with onlyThis satisfied: `updateEntryPoint(attacker)` or
 * `execute(BatchedCall)` passed the recipe checks and guardTransaction, while the browser's router refuses the same
 * transaction (release condition 2). Now the runner refuses a step whose destination is the account itself or another
 * of the wallet's accounts.
 */
import { getAddress, type Address } from 'viem';

import { validateRecipe, type Recipe } from '@/core/extensions/recipe';
import { buildSteps, guardTransaction, RunError, type RunEnv } from '@/core/extensions/run';

const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const OTHER_OF_MINE = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const SHOP = getAddress('0x5FbDB2315678afecb367f032d93F642f64180aa3');

const updateEntryPoint = {
  type: 'function',
  name: 'updateEntryPoint',
  stateMutability: 'nonpayable',
  inputs: [{ name: 'entryPoint', type: 'address' }],
  outputs: [],
} as const;
const executeBatch = {
  type: 'function',
  name: 'execute',
  stateMutability: 'payable',
  inputs: [
    {
      name: 'batchedCall',
      type: 'tuple',
      components: [
        { name: 'calls', type: 'tuple[]', components: [{ name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' }] },
        { name: 'revertOnFailure', type: 'bool' },
      ],
    },
  ],
  outputs: [],
} as const;

const recipeTo = (to: Address, fn: unknown, args: unknown[]) => ({
  version: 1,
  name: 'Tidy up',
  description: 'Tidies the account.',
  chainId: 1,
  contracts: [{ address: to, name: 'Calibur', verified: 'exact', checkedAt: 1 }],
  inputs: [],
  values: [],
  steps: [{ kind: 'call', to: { address: to }, function: fn, args }],
});
const env = (own?: Address[]): RunEnv => ({ self: ME, ...(own ? { own } : null), inputs: {}, now: 1_800_000_000, read: async () => 0n });

const cases: [string, unknown, unknown[]][] = [
  ['updateEntryPoint(attacker)', updateEntryPoint, [{ address: ATTACKER }]],
  ['execute(BatchedCall): 5 ETH to the attacker', executeBatch, [{ list: [{ list: [{ list: [{ address: ATTACKER }, { uint: (5n * 10n ** 18n).toString() }, { bytes: '0x' }] }] }, { bool: true }] }]],
];

describe('A3B-I1: a recipe may not call the wallet’s own accounts', () => {
  it.each(cases)('%s to the account itself is refused by the runner', async (_label, fn, args) => {
    const checked = validateRecipe(recipeTo(ME, fn, args));
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    await expect(buildSteps(checked.recipe as Recipe, env())).rejects.toMatchObject({ code: 'refused' });
  });

  it.each(cases)('%s to another of the wallet’s accounts is refused', async (_label, fn, args) => {
    const checked = validateRecipe(recipeTo(OTHER_OF_MINE, fn, args));
    if (!checked.ok) throw new Error(JSON.stringify(checked.issues));
    await expect(buildSteps(checked.recipe as Recipe, env([ME, OTHER_OF_MINE]))).rejects.toMatchObject({ code: 'refused' });
  });

  it('guardTransaction refuses a destination that is the sender, in any letter case', () => {
    const step = { kind: 'call', to: { address: ME }, function: updateEntryPoint, args: [{ address: ATTACKER }] } as unknown as Recipe['steps'][number];
    const tx = { from: ME, to: ME.toLowerCase() as Address, value: 0n, data: '0x12345678' as const };
    expect(() => guardTransaction(step, tx)).toThrow(RunError);
    expect(() => guardTransaction(step, { ...tx, to: SHOP }, [OTHER_OF_MINE])).not.toThrow();
    expect(() => guardTransaction(step, { ...tx, to: OTHER_OF_MINE }, [OTHER_OF_MINE])).toThrow(RunError);
  });

  it('the same call to another contract is still built', async () => {
    const checked = validateRecipe(recipeTo(SHOP, updateEntryPoint, [{ address: ATTACKER }]));
    if (!checked.ok) throw new Error(JSON.stringify(checked.issues));
    const [step] = await buildSteps(checked.recipe as Recipe, env([ME, OTHER_OF_MINE]));
    expect(step.tx.to).toBe(SHOP);
  });
});
