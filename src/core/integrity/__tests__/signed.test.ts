import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import { sign, sortItems, verify } from '../signed';

const key = new Uint8Array(32).fill(7);

/** A value saved the way it was before versions existed (audit L33). */
function oldFormat(label: string, value: unknown): string {
  const json = JSON.stringify(value);
  return JSON.stringify({ v: value, mac: bytesToHex(hmac(sha256, key, utf8ToBytes(`${label}\n${json}`))) });
}

describe('signed values', () => {
  it('round-trips and notices edits, another label or another key', () => {
    const raw = sign(key, 'contacts', [{ a: 1 }], 1);
    expect(verify(key, 'contacts', raw)).toEqual({ ok: true, value: [{ a: 1 }], n: 1, held: [] });
    expect(verify(key, 'contacts', raw.replace('"a":1', '"a":2'))).toEqual({ ok: false, reason: 'tampered' });
    expect(verify(key, 'limits', raw)).toEqual({ ok: false, reason: 'tampered' });
    expect(verify(new Uint8Array(32).fill(8), 'contacts', raw)).toEqual({ ok: false, reason: 'tampered' });
    expect(verify(key, 'contacts', null)).toEqual({ ok: false, reason: 'missing' });
    expect(verify(key, 'contacts', '{bad')).toEqual({ ok: false, reason: 'tampered' });
  });

  it('carries its version inside the check: the number cannot be raised or dropped (audit L33)', () => {
    const raw = sign(key, 'limits', { a: '5' }, 3);
    expect(verify(key, 'limits', raw)).toEqual({ ok: true, value: { a: '5' }, n: 3, held: [] });
    const s = JSON.parse(raw) as { v: unknown; n: number; mac: string };
    expect(verify(key, 'limits', JSON.stringify({ ...s, n: 9 }))).toEqual({ ok: false, reason: 'tampered' });
    expect(verify(key, 'limits', JSON.stringify({ v: s.v, mac: s.mac }))).toEqual({ ok: false, reason: 'tampered' });
    for (const n of [0, -1, 1.5, '3', null]) expect(verify(key, 'limits', JSON.stringify({ ...s, n }))).toEqual({ ok: false, reason: 'tampered' });
    expect(() => sign(key, 'limits', {}, 0)).toThrow();
  });

  it('still reads the format from before versions, as version null', () => {
    expect(verify(key, 'limits', oldFormat('limits', { a: '5' }))).toEqual({ ok: true, value: { a: '5' }, n: null, held: [] });
    expect(verify(key, 'contacts', oldFormat('limits', { a: '5' }))).toEqual({ ok: false, reason: 'tampered' });
  });
});

describe('a list with its entries signed one by one (audit L31)', () => {
  const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  it('what was held apart is signed with the rest', () => {
    const raw = sign(key, 'contacts', list, 4, { held: [{ id: 'x' }], items: true });
    expect(verify(key, 'contacts', raw)).toEqual({ ok: true, value: list, n: 4, held: [{ id: 'x' }] });
    const s = JSON.parse(raw) as { h: unknown[] };
    expect(verify(key, 'contacts', JSON.stringify({ ...s, h: [{ id: 'y' }] }))).toEqual({ ok: false, reason: 'tampered' });
    expect(verify(key, 'contacts', JSON.stringify({ ...s, h: undefined }))).toEqual({ ok: false, reason: 'tampered' });
  });

  it('after a change, tells the untouched entries from the edited, the added and the ones copied from an older save', () => {
    const older = JSON.parse(sign(key, 'contacts', [{ id: 'b', old: true }], 3, { items: true })) as { v: unknown[]; im: string[] };
    const now = JSON.parse(sign(key, 'contacts', list, 4, { held: [{ id: 'x' }], items: true })) as { v: unknown[]; im: string[]; h: unknown[] };
    const changed = {
      ...now,
      v: [now.v[0], older.v[0], { id: 'c', edited: true }, { id: 'new' }],
      im: [now.im[0], older.im[0], now.im[2], now.im[2]],
    };
    const sorted = sortItems(key, 'contacts', JSON.stringify(changed), [4, 5]);
    expect(sorted.entries.map((e) => e.ok)).toEqual([true, false, false, false]);
    expect(sorted.held).toEqual([{ id: 'x' }]);
    // Without a version to check against, nothing passes.
    expect(sortItems(key, 'contacts', JSON.stringify(changed), []).entries.every((e) => !e.ok)).toBe(true);
    expect(sortItems(key, 'contacts', '{bad', [4])).toEqual({ entries: [], held: [] });
  });
});
