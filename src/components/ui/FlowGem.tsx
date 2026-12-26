import { useEffect, useId, useMemo } from 'react';
import Animated, { Easing, cancelAnimation, useAnimatedProps, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSpring, withTiming } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { useMotion } from '@/components/motion/useMotion';
import { flowWave, gemFlow, type Flow } from '@/theme';

import { GEM_BOX, GEM_PATHS, GEM_RUN } from './gemShape';
import { STAR_BOX, STAR_PATH, STAR_RUN } from './starShape';

const Run = Animated.createAnimatedComponent(LinearGradient);

/** A shape the gem's colours can run down: its box, its outline, and where along the diagonal it starts and ends. */
type Shape = {
  box: { width: number; height: number };
  paths: readonly string[];
  run: { start: number; length: number };
  /** A line round the outline in the same fill, as wide as this in the box's units, with round corners (a star drawn as the icons are). */
  stroke?: number;
};

const GEM: Shape = { box: GEM_BOX, paths: GEM_PATHS, run: GEM_RUN };
const STAR: Shape = { box: STAR_BOX, paths: [STAR_PATH], run: STAR_RUN, stroke: 2.2 };

type Props = {
  /** Height in points; the width follows (about 0.8 of it). */
  height: number;
  /** The three colours that run down the gem: the icon's own unless others are given (greys, for a gem that is off). */
  flow?: Flow;
  /** Keeps the colours where the icon has them. */
  still?: boolean;
  /** One full loop, in ms. */
  period?: number;
  /** The gem comes up once when it first shows: it rises a little, grows to its size and clears. */
  enter?: boolean;
  testID?: string;
};

/** The colours are laid three half waves long, so that the gem's own half wave can slide two along and loop. */
const HALVES = 3;

/**
 * The gem of the app icon alone, with nothing round it: its outline (R3)
 * filled as on the icon, sky blue to blue to violet along the diagonal,
 * one half wave from one edge of the gem to the other, and the colours
 * flowing down it to the lower right. At rest, and when motion is
 * reduced, it is the icon's gem exactly.
 *
 * It is drawn as a shape (SVG), not as a picture under a cut-out tile
 * (BrandMark), so it can stand on any ground: the lock screen's light, a
 * bar, a sheet.
 */
export function FlowGem(props: Props) {
  return <FlowShape shape={GEM} {...props} />;
}

/**
 * The star of a bookmark, filled with the gem's colours (the owner, 2026-12-17: a white star did not
 * stand out): the same fill as the gem, one half wave from the star's upper left to its lower right,
 * flowing the same way. Drawn the size of an Icon (`height`), on the icons' own 24-unit outline.
 */
export function FlowStar({ size, ...rest }: Omit<Props, 'height' | 'enter'> & { size: number }) {
  return <FlowShape shape={STAR} height={size} {...rest} />;
}

function FlowShape({ shape, height, flow = gemFlow, still, period = 10000, enter, testID }: Props & { shape: Shape }) {
  const { reduced } = useMotion();
  const moving = !reduced && !still;
  const x = useSharedValue(0);
  const up = useSharedValue(enter && !reduced ? 0 : 1);

  useEffect(() => {
    if (!moving) return;
    x.set(0);
    x.set(withRepeat(withTiming(1, { duration: period, easing: Easing.linear }), -1));
    return () => {
      cancelAnimation(x);
      x.set(0);
    };
  }, [moving, period, x]);

  useEffect(() => {
    if (enter && !reduced) up.set(withDelay(120, withSpring(1, { damping: 14, stiffness: 120, mass: 0.9 })));
  }, [enter, reduced, up]);

  // Its own name for the fill: on the web every gradient is in one document, and a gem's would fill a star.
  const id = `run${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const stops = useMemo(() => flowWave(flow, HALVES), [flow]);
  const { box, paths, run: { start, length }, stroke } = shape;
  // At rest the gem shows the last of the three half waves; sliding by two brings the first one under it, the same again.
  // The fill's line runs along the diagonal: a point p along it is at (p, p) / sqrt(2).
  const run = useAnimatedProps(() => {
    const moved = 2 * length * x.get();
    const from = (start - 2 * length + moved) / Math.SQRT2;
    const to = (start + length + moved) / Math.SQRT2;
    return { x1: from, y1: from, x2: to, y2: to };
  });
  const rise = useAnimatedStyle(() => {
    const v = up.get();
    return { opacity: Math.min(1, Math.max(0, v * 1.4)), transform: [{ translateY: (1 - v) * 14 }, { scale: 0.82 + 0.18 * v }] };
  });

  const width = (height * box.width) / box.height;
  return (
    <Animated.View testID={testID} aria-hidden pointerEvents="none" style={[{ width, height }, enter ? rise : null]}>
      <Svg width={width} height={height} viewBox={`0 0 ${box.width} ${box.height}`}>
        <Defs>
          <Run id={id} gradientUnits="userSpaceOnUse" animatedProps={run}>
            {stops.map((s, i) => (
              <Stop key={i} offset={s.offset} stopColor={s.color} />
            ))}
          </Run>
        </Defs>
        {paths.map((d) =>
          stroke ? (
            <Path key={d} d={d} fill={`url(#${id})`} stroke={`url(#${id})`} strokeWidth={stroke} strokeLinejoin="round" strokeLinecap="round" />
          ) : (
            <Path key={d} d={d} fill={`url(#${id})`} />
          ),
        )}
      </Svg>
    </Animated.View>
  );
}
