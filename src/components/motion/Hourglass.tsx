import { useEffect, useId } from 'react';
import Animated, { cancelAnimation, Easing, useAnimatedProps, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { ClipPath, Defs, Line, Path, Polygon, Rect } from 'react-native-svg';

import { useMotion } from './useMotion';

const AnimatedRect = Animated.createAnimatedComponent(Rect);
const AnimatedLine = Animated.createAnimatedComponent(Line);

/** The sand runs down for this long, then the glass turns over. */
export const HOURGLASS_RUN = 1800;
export const HOURGLASS_TURN = 500;
const CYCLE = HOURGLASS_RUN + HOURGLASS_TURN;
const RUN = HOURGLASS_RUN / CYCLE;

// The frame is the hourglass icon's (components/ui/Icon.tsx), on its 24 × 24 grid. The sand sits inside the bulbs,
// clear of the frame's stroke: the top bulb from y 5.6 down to the neck at 10.6, the bottom one from 13.4 to 18.4.
const FRAME = ['M7 4h10', 'M7 20h10', 'M8 4v3.2l4 4.8 4-4.8V4', 'M8 20v-3.2l4-4.8 4 4.8V20'];
const TOP_BULB = '9.6,5.6 14.4,5.6 14.4,7.6 12,10.6 9.6,7.6';
const BOTTOM_BULB = '9.6,18.4 14.4,18.4 14.4,16.4 12,13.4 9.6,16.4';
const TOP = 5.6;
const NECK = 10.6;
const FLOOR = 18.4;
const DEPTH = 5;

/**
 * Where the sand is at a point of the cycle (0 to 1): the top bulb's surface, the bottom pile's height, whether a
 * thread of sand is falling, and how far the glass has turned (degrees). At the end of the cycle the glass has turned
 * half a turn with the bottom bulb full: the same picture as the start, so the loop has no jump.
 */
export function hourglassAt(p: number) {
  'worklet';
  const run = Math.min(p / RUN, 1);
  const f = p <= RUN ? 0 : (p - RUN) / (1 - RUN);
  return {
    surface: TOP + DEPTH * run,
    pile: DEPTH * run,
    falling: run > 0 && run < 1,
    turn: 180 * f * f * (3 - 2 * f),
  };
}

/** Still, when motion is reduced: some sand above, some below. */
const STILL = 0.35 * RUN;

/**
 * An hourglass whose sand runs down and which then turns over, for as long as it is on screen: something is under
 * way (Home's card for transactions in progress). Still, with sand in both bulbs, when motion is reduced.
 */
export function Hourglass({ size = 22, color, strokeWidth = 2.6 }: { size?: number; color: string; strokeWidth?: number }) {
  const { reduced } = useMotion();
  const p = useSharedValue(reduced ? STILL : 0);
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  useEffect(() => {
    if (reduced) {
      p.set(STILL);
      return;
    }
    p.set(0);
    p.set(withRepeat(withTiming(1, { duration: CYCLE, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(p);
  }, [p, reduced]);

  const top = useAnimatedProps(() => {
    const s = hourglassAt(p.get()).surface;
    return { y: s, height: Math.max(0, NECK - s) };
  });
  const bottom = useAnimatedProps(() => {
    const h = hourglassAt(p.get()).pile;
    return { y: FLOOR - h, height: h };
  });
  const thread = useAnimatedProps(() => {
    const at = hourglassAt(p.get());
    return { y2: Math.max(NECK, FLOOR - at.pile), strokeOpacity: at.falling ? 1 : 0 };
  });
  const turning = useAnimatedStyle(() => ({ transform: [{ rotate: `${hourglassAt(p.get()).turn}deg` }] }));

  return (
    <Animated.View testID="hourglass" aria-hidden pointerEvents="none" style={[{ width: size, height: size }, turning]}>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Defs>
          <ClipPath id={`${id}top`}>
            <Polygon points={TOP_BULB} />
          </ClipPath>
          <ClipPath id={`${id}bottom`}>
            <Polygon points={BOTTOM_BULB} />
          </ClipPath>
        </Defs>
        <AnimatedRect x={8} width={8} fill={color} clipPath={`url(#${id}top)`} animatedProps={top} />
        <AnimatedRect x={8} width={8} fill={color} clipPath={`url(#${id}bottom)`} animatedProps={bottom} />
        <AnimatedLine x1={12} y1={NECK} x2={12} stroke={color} strokeWidth={1} strokeLinecap="round" animatedProps={thread} />
        {FRAME.map((d) => (
          <Path key={d} d={d} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
        ))}
      </Svg>
    </Animated.View>
  );
}
