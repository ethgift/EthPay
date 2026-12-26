import { BaseError, encodeAbiParameters } from 'viem';

import type { ChainClient } from '@/core/chain/client';

import { FRIEND, ME, TOKEN } from '../__fixtures__/recipes';
import { errorCode, revertReason, simulate, wouldFail } from '../simulate';

const tx = { from: ME, to: TOKEN, value: 0n, data: '0xa9059cbb' } as const;
const said = (text: string) => `0x08c379a0${encodeAbiParameters([{ type: 'string' }], [text]).slice(2)}` as const;

/** A node that answers a simulation (or not) the way the test says. */
function node(parts: { simulateCalls?: () => unknown; call?: () => unknown }): ChainClient {
  return {
    simulateCalls: async () => {
      if (!parts.simulateCalls) throw new Error('The method "eth_simulateV1" does not exist / is not available.');
      return parts.simulateCalls();
    },
    call: async () => {
      if (!parts.call) throw new Error('fetch failed');
      return parts.call();
    },
  } as unknown as ChainClient;
}

describe('trying a run before it is confirmed', () => {
  it('reports each step and what goes out and comes in', async () => {
    const s = await simulate(
      node({
        simulateCalls: () => ({
          results: [{ status: 'success', data: '0x' }, { status: 'success', data: '0x' }],
          assetChanges: [
            { token: { address: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', decimals: 18, symbol: 'ETH' }, value: { pre: 5n, post: 5n, diff: 0n } },
            { token: { address: TOKEN.toLowerCase(), decimals: 18, symbol: 'JPYC' }, value: { pre: 100n, post: 0n, diff: -100n } },
            { token: { address: FRIEND.toLowerCase(), decimals: undefined, symbol: undefined }, value: { pre: 0n, post: 98n, diff: 98n } },
          ],
        }),
      }),
      ME,
      [tx, tx],
    );
    expect(s).toEqual({
      kind: 'full',
      steps: [{ status: 'success' }, { status: 'success' }],
      changes: [
        { token: TOKEN, symbol: 'JPYC', decimals: 18, diff: -100n },
        { token: FRIEND, symbol: null, decimals: null, diff: 98n },
      ],
    });
    expect(wouldFail(s)).toBeNull();
  });

  it('says why a step would fail', async () => {
    const s = await simulate(
      node({ simulateCalls: () => ({ results: [{ status: 'success', data: '0x' }, { status: 'failure', data: said('too few shares') }], assetChanges: [] }) }),
      ME,
      [tx, tx],
    );
    expect(wouldFail(s)).toEqual({ status: 'failure', reason: 'too few shares', code: '0x08c379a0' });
  });

  it('falls back to trying the first step alone where the node cannot simulate', async () => {
    expect(await simulate(node({ call: () => ({ data: '0x' }) }), ME, [tx, tx])).toEqual({ kind: 'first-only', first: { status: 'success' } });
    class Reverted extends BaseError {
      data = said('balance');
      constructor() {
        super('execution reverted');
      }
    }
    const failing = await simulate(
      node({
        call: () => {
          throw new BaseError('call failed', { cause: new Reverted() });
        },
      }),
      ME,
      [tx],
    );
    expect(failing).toEqual({ kind: 'first-only', first: { status: 'failure', reason: 'balance', code: '0x08c379a0' } });
  });

  it('says plainly when nothing could be tried', async () => {
    expect(await simulate(node({}), ME, [tx])).toEqual({ kind: 'none' });
    expect(await simulate(node({}), ME, [])).toEqual({ kind: 'none' });
    expect(wouldFail({ kind: 'none' })).toBeNull();
  });

  it('gives the kind of error: the first four bytes returned (decision D149)', () => {
    expect(errorCode(said('expired'))).toBe('0x08c379a0');
    expect(errorCode('0x12345678AABB')).toBe('0x12345678');
    expect(errorCode('0x1234')).toBeUndefined();
    expect(errorCode(undefined)).toBeUndefined();
  });

  it('reads revert data', () => {
    expect(revertReason(said('expired'))).toBe('expired');
    expect(revertReason(`0x4e487b71${'11'.padStart(64, '0')}`)).toBe('arithmetic overflow');
    expect(revertReason('0x12345678aabb')).toBe('error 0x12345678');
    expect(revertReason('0x')).toBeUndefined();
    expect(revertReason(undefined)).toBeUndefined();
  });
});
