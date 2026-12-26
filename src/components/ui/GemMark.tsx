import { Image, View } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';

// EthPay's mark in one colour, cut close to the mark (scripts/design/make_icons.py writes it: 620 x 783).
const GEM = require('../../../assets/brand-gem-shape.png');
const GEM_W = 620;
const GEM_H = 783;

type Props = {
  /** Height in points; the width follows (about 0.8 of it). */
  size: number;
  color: string;
  /** Overall strength, 0 to 1. A watermark is around 0.14. */
  opacity?: number;
};

/**
 * The silhouette of EthPay's own mark, as on the app icon (the gem with
 * its rounded corners, the owner's pick "R3" of 2026-12-11), in one
 * colour and of one strength, as the icon's gem has no panes. Used as a quiet watermark on neutral controls and surfaces, where no
 * currency is meant, to tie them to the app icon. It is a picture, tinted
 * here, so it is always the icon's own outline.
 *
 * It is not Ethereum's mark: ether's own sign is EthMark.
 */
export function GemMark({ size, color, opacity = 1 }: Props) {
  const width = (size * GEM_W) / GEM_H;
  return (
    <View aria-hidden pointerEvents="none" style={{ width, height: size, opacity }}>
      <Image source={GEM} tintColor={color} style={{ width, height: size }} />
    </View>
  );
}

// Ethereum's mark on its own grid, widened 1.3 times: 332.8 wide. The lower piece is moved up by 12 of its 416.9.
const W = 332.8;
const LIFT = 12;
const H = 416.9 - LIFT;
const x = (v: number) => (v * 1.3).toFixed(1);
const pane = (pts: [number, number][], lift = 0) => pts.map(([px, py]) => `${x(px)},${(py - lift).toFixed(1)}`).join(' ');

const PANES: { points: string; strength: number }[] = [
  { points: pane([[128, 0], [0, 212.32], [128, 154.16]]), strength: 1 },
  { points: pane([[128, 0], [256, 212.32], [128, 154.16]]), strength: 0.78 },
  { points: pane([[0, 212.32], [128, 287.96], [128, 154.16]]), strength: 0.64 },
  { points: pane([[256, 212.32], [128, 287.96], [128, 154.16]]), strength: 0.88 },
  { points: pane([[0, 236.59], [128, 312.19], [128, 416.9]], LIFT), strength: 0.82 },
  { points: pane([[256, 236.59], [128, 312.19], [128, 416.9]], LIFT), strength: 0.58 },
];

/**
 * Ether's sign: the Ethereum mark with its sharp corners, as six panes in
 * one colour. Only where ether itself is meant (its card, the buttons and
 * the swipe that send it): see CoinWatermark. Neutral parts carry
 * EthPay's own mark instead (GemMark), so the app does not look as if it
 * were about ether everywhere.
 */
export function EthMark({ size, color, opacity = 1 }: Props) {
  const width = (size * W) / H;
  return (
    <View aria-hidden pointerEvents="none" style={{ width, height: size, opacity }}>
      <Svg width={width} height={size} viewBox={`0 0 ${W} ${H}`}>
        {PANES.map((p, i) => (
          <Polygon key={i} points={p.points} fill={color} fillOpacity={p.strength} />
        ))}
      </Svg>
    </View>
  );
}
