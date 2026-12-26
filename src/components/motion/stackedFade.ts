/**
 * How much of layer `at` shows while a carousel stands at `p` (in pages), for layers that lie in page order, each
 * over the one before (the send button's faces on Home). The layer of the page being left stays whole underneath
 * while the next one fades in on top, so the stack is never see-through halfway, as two plain cross-fading layers
 * are (each at a half).
 */
export function stackedFade(at: number, p: number): number {
  'worklet';
  if (at <= p) return at > p - 1 ? 1 : 0;
  return Math.max(0, 1 - (at - p));
}
