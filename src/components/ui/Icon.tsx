import { View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { STAR_PATH } from './starShape';

/**
 * Line icons from the mockups (24×24 grid, round caps, 2.2 stroke).
 * Each entry lists the path data; `circles`/`rects` cover the few shapes
 * that are not paths.
 */
type Shape = {
  paths: string[];
  circles?: { cx: number; cy: number; r: number }[];
  rects?: { x: number; y: number; width: number; height: number; rx: number }[];
  filled?: boolean;
};

const icons = {
  back: { paths: ['M15 5l-7 7 7 7'] },
  chevronRight: { paths: ['M9 5l7 7-7 7'] },
  chevronDown: { paths: ['M6 9l6 6 6-6'] },
  arrowRight: { paths: ['M5 12h14', 'M13 6l6 6-6 6'] },
  arrowUp: { paths: ['M12 20V5', 'M5.5 11.5L12 5l6.5 6.5'] },
  arrowDown: { paths: ['M12 4v15', 'M5.5 12.5L12 19l6.5-6.5'] },
  doubleChevron: { paths: ['M6 6l6 6-6 6', 'M13 6l6 6-6 6'] },
  check: { paths: ['M5 12.5l4.5 4.5L19 7.5'] },
  close: { paths: ['M6 6l12 12', 'M18 6L6 18'] },
  home: { paths: ['M4 11l8-7 8 7', 'M6 10v9h12v-9'] },
  // A billfold: the body, a card showing at the top, and the clasp on the right.
  wallet: {
    paths: ['M6.5 7l8.3-3a1.4 1.4 0 0 1 1.9 1.3V7', 'M20.5 11.2h-3.6a2.05 2.05 0 0 0 0 4.1h3.6'],
    rects: [{ x: 3.5, y: 7, width: 17, height: 12.5, rx: 3 }],
  },
  // A coin with the gem on it: tokens.
  coin: { paths: ['M12 7.5l3.2 4.5-3.2 4.5-3.2-4.5z'], circles: [{ cx: 12, cy: 12, r: 8.6 }] },
  gear: {
    paths: [
      'M10.01 5.29L10.45 2.73L13.55 2.73L13.99 5.29L15.34 5.85L17.46 4.35L19.65 6.54L18.15 8.66L18.71 10.01L21.27 10.45L21.27 13.55L18.71 13.99L18.15 15.34L19.65 17.46L17.46 19.65L15.34 18.15L13.99 18.71L13.55 21.27L10.45 21.27L10.01 18.71L8.66 18.15L6.54 19.65L4.35 17.46L5.85 15.34L5.29 13.99L2.73 13.55L2.73 10.45L5.29 10.01L5.85 8.66L4.35 6.54L6.54 4.35L8.66 5.85z',
    ],
    circles: [{ cx: 12, cy: 12, r: 3.1 }],
  },
  globe: {
    paths: ['M3.5 12h17', 'M12 3.5c3 3 3 14 0 17', 'M12 3.5c-3 3-3 14 0 17'],
    circles: [{ cx: 12, cy: 12, r: 8.5 }],
  },
  settings: {
    paths: ['M5 7h14', 'M5 12h14', 'M5 17h14'],
    circles: [
      { cx: 9, cy: 7, r: 2 },
      { cx: 15, cy: 12, r: 2 },
      { cx: 8, cy: 17, r: 2 },
    ],
  },
  scan: {
    paths: [
      'M4 8V5a1 1 0 0 1 1-1h3',
      'M16 4h3a1 1 0 0 1 1 1v3',
      'M20 16v3a1 1 0 0 1-1 1h-3',
      'M8 20H5a1 1 0 0 1-1-1v-3',
      'M8 12h8',
    ],
  },
  user: { paths: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20c.8-3.5 3.8-5 7.5-5s6.7 1.5 7.5 5'] },
  send: { paths: ['M20 4L3 11l7 3 3 7z'] },
  star: {
    paths: [STAR_PATH],
    filled: true,
  },
  // The same star as a line only: not yet a favourite.
  starLine: { paths: [STAR_PATH] },
  bell: { paths: ['M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15z', 'M10 21h4'] },
  faceId: {
    paths: [
      'M4 8V6a2 2 0 0 1 2-2h2',
      'M16 4h2a2 2 0 0 1 2 2v2',
      'M20 16v2a2 2 0 0 1-2 2h-2',
      'M8 20H6a2 2 0 0 1-2-2v-2',
      'M9 9.5v1',
      'M15 9.5v1',
      'M12 9.5v3h-1',
      'M9 15c1.8 1.4 4.2 1.4 6 0',
    ],
  },
  phone: { paths: ['M11 18h2'], rects: [{ x: 7, y: 3, width: 10, height: 18, rx: 2.5 }] },
  shieldCheck: { paths: ['M12 3l7 3v5.5c0 4.3-2.9 7.8-7 9.5-4.1-1.7-7-5.2-7-9.5V6z', 'M9 12l2.2 2.2L15 10.5'] },
  cloudCheck: { paths: ['M7 18a4.5 4.5 0 0 1-.5-9A6 6 0 0 1 18 10.5a3.8 3.8 0 0 1-.5 7.5z', 'M10 13.5l1.7 1.7L14.5 12'] },
  pen: { paths: ['M5 19l3.5-1L19 7.5 16.5 5 6 15.5z', 'M14 7.5l2.5 2.5'] },
  photo: {
    paths: ['M4 17l4.5-4.5 3.5 3.5 2.5-2.5L20 19'],
    rects: [{ x: 3.5, y: 5, width: 17, height: 14, rx: 3 }],
    circles: [{ cx: 15.5, cy: 9.5, r: 1.6 }],
  },
  noPhoto: {
    paths: ['M4 4l16 17'],
    rects: [{ x: 4, y: 7, width: 16, height: 12, rx: 3 }],
    circles: [{ cx: 12, cy: 13, r: 3 }],
  },
  noShare: {
    paths: ['M3 19c.6-3 3-4.5 6-4.5s5.4 1.5 6 4.5', 'M16 8.5c1.5 1 1.5 3 0 4', 'M4 4l16 17'],
    circles: [{ cx: 9, cy: 9, r: 3.5 }],
  },
  shop: { paths: ['M6 8h12l1 12H5z', 'M9 8V7a3 3 0 0 1 6 0v1'] },
  heart: { paths: ['M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 10c0 5.6-7 10-7 10z'] },
  key: { paths: ['M6 11h12v9H6z', 'M9 11V8a3 3 0 0 1 6 0v3'] },
  plus: { paths: ['M12 5v14', 'M5 12h14'] },
  // Two arrows passing each other: change to this one.
  swap: { paths: ['M6 8h12', 'M14.5 4.5L18 8l-3.5 3.5', 'M18 16H6', 'M9.5 12.5L6 16l3.5 3.5'] },
  backspace: { paths: ['M9 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5-6z', 'M12 10l4 4', 'M16 10l-4 4'] },
  lock: {
    paths: ['M8 11V8a4 4 0 0 1 8 0v3'],
    rects: [{ x: 5, y: 11, width: 14, height: 9, rx: 2 }],
  },
  sun: {
    paths: [
      'M12 3v2',
      'M12 19v2',
      'M3 12h2',
      'M19 12h2',
      'M5.6 5.6l1.4 1.4',
      'M17 17l1.4 1.4',
      'M5.6 18.4L7 17',
      'M17 7l1.4-1.4',
    ],
    circles: [{ cx: 12, cy: 12, r: 4 }],
  },
  moon: { paths: ['M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z'] },
  paste: {
    paths: ['M9 5V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1'],
    rects: [{ x: 6, y: 5, width: 12, height: 16, rx: 2.5 }],
  },
  warning: { paths: ['M12 4l9 16H3z', 'M12 10v4', 'M12 17v.01'] },
  link: { paths: ['M9 7H7a5 5 0 0 0 0 10h2', 'M15 7h2a5 5 0 0 1 0 10h-2', 'M8.5 12h7'] },
  shield: { paths: ['M12 3l7 3v5.5c0 4.3-2.9 7.8-7 9.5-4.1-1.7-7-5.2-7-9.5V6z'] },
  copy: {
    paths: ['M5 15V5a1 1 0 0 1 1-1h10'],
    rects: [{ x: 9, y: 8, width: 11, height: 12, rx: 2.5 }],
  },
  // A lens with its handle: looking for something in a list.
  search: { paths: ['M15.6 15.6L20 20'], circles: [{ cx: 10.5, cy: 10.5, r: 6.3 }] },
  reload: { paths: ['M19.5 12a7.5 7.5 0 1 1-2.2-5.3', 'M19.5 4.5v4.2h-4.2'] },
  share: { paths: ['M12 15V4', 'M7.5 8.5L12 4l4.5 4.5', 'M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5'] },
  book: {
    paths: ['M5 5a2 2 0 0 1 2-2h12v15H7a2 2 0 0 0-2 2z', 'M5 20a2 2 0 0 0 2 1h12', 'M9 8h6'],
  },
  // A large and a small four-pointed star: AI拡張.
  spark: {
    paths: ['M10.5 3.5l1.8 5 5 1.8-5 1.8-1.8 5-1.8-5-5-1.8 5-1.8z', 'M18 14.5l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9z'],
  },
  more: { paths: [], circles: [{ cx: 5.5, cy: 12, r: 0.9 }, { cx: 12, cy: 12, r: 0.9 }, { cx: 18.5, cy: 12, r: 0.9 }] },
  trash: { paths: ['M5 7h14', 'M10 7V5h4v2', 'M7 7l1 13h8l1-13', 'M10.5 11v5.5', 'M13.5 11v5.5'] },
  // Open tabs as a tree: a page as a card, and a page opened from it hanging under it.
  // The top right is left empty: the number of tabs sits there on the browser's bar.
  tree: {
    paths: ['M6.5 10v4.25a3 3 0 0 0 3 3'],
    rects: [
      { x: 3.5, y: 3.5, width: 13, height: 6.5, rx: 2.2 },
      { x: 9.5, y: 14, width: 11, height: 6.5, rx: 2.2 },
    ],
  },
  // Sand still running: waiting its turn.
  hourglass: { paths: ['M7 4h10', 'M7 20h10', 'M8 4v3.2l4 4.8 4-4.8V4', 'M8 20v-3.2l4-4.8 4 4.8V20'] },
  // Out of the app, to a page somewhere else.
  external: { paths: ['M14 5h5v5', 'M19 5l-8 8', 'M18 13.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.5'] },
  // An envelope: a mail to be written.
  mail: { paths: ['M4.5 8l7.5 5.5L19.5 8'], rects: [{ x: 3.5, y: 5.5, width: 17, height: 13, rx: 2.6 }] },
  // A page with writing on it: a document to read.
  document: { paths: ['M7 3.5h6.5L18.5 8.5V19a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z', 'M9 12.5h6', 'M9 16h6'] },
  chat: { paths: ['M5 6.5a2.5 2.5 0 0 1 2.5-2.5h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H12l-4.5 4v-4A2.5 2.5 0 0 1 5 13.5z'] },
} satisfies Record<string, Shape>;

export type IconName = keyof typeof icons;

type Props = {
  name: IconName;
  size?: number;
  color: string;
  strokeWidth?: number;
};

export function Icon({ name, size = 26, color, strokeWidth = 2.2 }: Props) {
  const shape: Shape = icons[name];
  const common = {
    stroke: color,
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  return (
    // Icons are decorative: the parent part carries the accessible label.
    <View aria-hidden pointerEvents="none" style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        {shape.paths.map((d) => (
          <Path key={d} d={d} fill={shape.filled ? color : 'none'} {...common} />
        ))}
        {shape.circles?.map((c) => (
          <Circle key={`${c.cx}-${c.cy}`} {...c} fill="none" {...common} />
        ))}
        {shape.rects?.map((r) => (
          <Rect key={`${r.x}-${r.y}`} {...r} fill="none" {...common} />
        ))}
      </Svg>
    </View>
  );
}
