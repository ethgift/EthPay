import { stackedFade } from '../stackedFade';

describe('the send button faces, one over the next', () => {
  it('shows only the current page’s layer at rest', () => {
    expect([0, 1, 2, 3].map((at) => stackedFade(at, 2))).toEqual([0, 0, 1, 0]);
  });

  it('keeps the layer being left whole while the next fades in over it', () => {
    expect(stackedFade(1, 1.25)).toBe(1);
    expect(stackedFade(2, 1.25)).toBe(0.25);
    expect(stackedFade(2, 1.5)).toBe(0.5);
    expect(stackedFade(0, 1.25)).toBe(0);
    expect(stackedFade(3, 1.25)).toBe(0);
  });

  it('the same going back', () => {
    // From page 2 back towards 1: 1 is underneath and whole, 2 fades out above it.
    expect(stackedFade(1, 1.75)).toBe(1);
    expect(stackedFade(2, 1.75)).toBe(0.75);
  });
});
