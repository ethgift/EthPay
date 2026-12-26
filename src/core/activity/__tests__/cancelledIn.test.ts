/**
 * Device check 2026-12-13: a send cancelled in 進行中 said 送りました on the home list. The home list now says 取り消し
 * for a send whose record ended cancelled (its history row stays on its way, counted: the safe side).
 */
import type { Address, Hex } from 'viem';

import { cancelledIn, lostIn, type TxRecord } from '../activity';

const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const rec = (state: TxRecord['state'], hashes: Hex[], cancels?: Hex[]): TxRecord =>
  ({ id: `r${hashes[0]}`, network: 'ethereum', from: ME, fn: 'transfer', site: null, at: 0, state, hashes, ...(cancels ? { cancelHash: cancels[cancels.length - 1], cancels } : null) }) as TxRecord;

describe('cancelledIn', () => {
  it('a send whose record was cancelled', () => {
    expect(cancelledIn([rec('cancelled', [h(1), h(2)], [h(2)])], h(1))).toBe(true);
  });

  it('sped up and then cancelled: the faster one too', () => {
    expect(cancelledIn([rec('cancelled', [h(1), h(3), h(2)], [h(2)])], h(3))).toBe(true);
  });

  it('not the cancel itself', () => {
    expect(cancelledIn([rec('cancelled', [h(1), h(2)], [h(2)])], h(2))).toBe(false);
  });

  it('not one that ran, failed, is still out, or is in no record', () => {
    expect(cancelledIn([rec('done', [h(1)])], h(1))).toBe(false);
    expect(cancelledIn([rec('failed', [h(1)])], h(1))).toBe(false);
    expect(cancelledIn([rec('sent', [h(1), h(2)], [h(2)])], h(1))).toBe(false);
    expect(cancelledIn([rec('cancelled', [h(5)])], h(1))).toBe(false);
  });
});

describe('lostIn (audit A4-I123)', () => {
  it('a send whose record ended without getting in, the faster one too; not its cancel, nor any other state', () => {
    expect(lostIn([rec('lost', [h(1), h(3), h(2)], [h(2)])], h(1))).toBe(true);
    expect(lostIn([rec('lost', [h(1), h(3), h(2)], [h(2)])], h(3))).toBe(true);
    expect(lostIn([rec('lost', [h(1), h(3), h(2)], [h(2)])], h(2))).toBe(false);
    for (const state of ['sent', 'done', 'failed', 'cancelled'] as const) expect(lostIn([rec(state, [h(1)])], h(1))).toBe(false);
  });
});
