import { whenShown } from '@/core/sponsored/submit';

/**
 * Review R-B-1 (2026-12-14) of A3B-M1: the register keeps the chain's time when an order's QR went up, and takes only
 * answers signed after it. With no connection when the QR went up, the block was read only later, and that later time
 * was kept: an honest customer who signed in between was refused (「この会計の署名ではありません」). The block read
 * later is now taken back by the time the phone's monotonic clock counted since the QR went up.
 */
describe('whenShown: the chain’s time when the QR went up, from a block read later', () => {
  const up = { boot: 'b1', ms: 1_000_000 };
  it('read at once: the block’s own time', () => {
    expect(whenShown(up, 2_000_000n, { boot: 'b1', ms: 1_000_400 })).toBe(2_000_000n);
  });
  it('read 90 s later (the register was offline): 90 s before that block', () => {
    expect(whenShown(up, 2_000_000n, { boot: 'b1', ms: 1_090_999 })).toBe(1_999_910n);
  });
  it('never more than ten minutes back', () => {
    expect(whenShown(up, 2_000_000n, { boot: 'b1', ms: 1_000_000 + 3_600_000 })).toBe(1_999_400n);
  });
  it('another count (the phone restarted) or a count that went back: nothing taken off', () => {
    expect(whenShown(up, 2_000_000n, { boot: 'b2', ms: 5_000_000 })).toBe(2_000_000n);
    expect(whenShown(up, 2_000_000n, { boot: 'b1', ms: 10 })).toBe(2_000_000n);
  });
});
