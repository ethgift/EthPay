import { space } from '@/theme';

import { snapOffsets } from '../Carousel';

// A 411-point wide screen: cards are 383 wide (8 of a neighbour and a gap of 6 on each side of the middle ones, which
// is the screen's margin of 14; 24 of a neighbour, then 12, until the owner asked for wider cards and one narrower
// margin, 2026-12-17).
const W = 411;
const SIDE = 14;
const GAP = 6;
const PAGE = W - SIDE * 2;

/** Where page `i` sits on the screen (its left and right edges) while the scroll rests on it. */
function edges(count: number, i: number) {
  const left = SIDE + i * (PAGE + GAP) - snapOffsets(count, W, PAGE)[i];
  return { left, right: left + PAGE };
}

describe('where the carousel rests', () => {
  it("uses the screen's margin", () => {
    expect(space.screen).toBe(SIDE);
  });

  it('puts a card with a neighbour on both sides in the middle, the same width of each showing', () => {
    for (const i of [1, 2, 3]) {
      const { left, right } = edges(5, i);
      expect(left).toBe(W - right);
      // 14 to the screen's edge on each side: a gap of 6, then 8 of the neighbour.
      expect(left).toBe(SIDE);
    }
  });

  it("starts the first card and ends the last one at the screen's margin", () => {
    expect(edges(5, 0).left).toBe(SIDE);
    expect(edges(5, 4).right).toBe(W - SIDE);
    expect(snapOffsets(5, W, PAGE)[0]).toBe(0);
  });

  it('shows 8 of the one neighbour beside the first and the last card, as beside a middle one', () => {
    // The neighbour starts a gap after the card's edge.
    expect(W - (edges(5, 0).right + GAP)).toBe(8);
    expect(edges(5, 4).left - GAP).toBe(8);
  });

  it('rests further along for each next page', () => {
    const o = snapOffsets(5, W, PAGE);
    for (let i = 1; i < o.length; i++) expect(o[i]).toBeGreaterThan(o[i - 1]);
  });

  it('handles one card and two', () => {
    expect(snapOffsets(1, W, PAGE)).toEqual([0]);
    expect(edges(2, 0).left).toBe(SIDE);
    expect(edges(2, 1).right).toBe(W - SIDE);
    expect(snapOffsets(0, W, PAGE)).toEqual([]);
  });
});
