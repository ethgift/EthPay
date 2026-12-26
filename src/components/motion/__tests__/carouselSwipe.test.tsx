/** The cards of Home as they are swiped (the owner's iPhone, 2026-12-24: 「中途半端な位置でカードが止まります」). */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';

import { renderWithTheme } from '@/test/render';

import { Carousel, snapOffsets } from '../Carousel';

// Under Jest there is no UI thread: the scroll's worklets are called as the events come, and where the carousel sends
// the scroll is written down.
const mockScrollTo = jest.fn();
let mockWorklets: { onBeginDrag: (e: object) => void; onEndDrag: (e: object) => void; onScroll: (e: object) => void };
jest.mock('react-native-reanimated', () => {
  const real = jest.requireActual('react-native-reanimated');
  return {
    ...real,
    __esModule: true,
    default: real.default,
    useAnimatedScrollHandler: (handlers: typeof mockWorklets) => {
      mockWorklets = handlers;
      return () => {};
    },
    useAnimatedRef: () => {
      const { useState: state } = jest.requireActual('react');
      return state(() => Object.defineProperty({}, 'current', { get: () => ({ scrollTo: mockScrollTo }), set: () => {} }))[0];
    },
  };
});
jest.mock('react-native-worklets', () => ({
  ...jest.requireActual('react-native-worklets'),
  scheduleOnRN: (fn: (...a: unknown[]) => void, ...args: unknown[]) => fn(...args),
}));

const W = 390;
const RESTS = snapOffsets(4, W, W - 28);
const STEP = RESTS[1];

let setPage: (i: number) => void = () => {};
const told = jest.fn();
/** Whether the parent takes the page it is told of; off, it is still busy drawing. */
let follows = true;
function Cards({ first }: { first: number }) {
  const [index, set] = useState(first);
  useEffect(() => {
    setPage = set;
  }, []);
  return (
    <Carousel
      items={['ETH', 'JPYC', 'COINU', 'USDC']}
      index={index}
      onIndexChange={(i) => {
        told(i);
        if (follows) set(i);
      }}
      itemLabel={(x) => x}
      height={200}
      renderItem={(x) => <Text>{x}</Text>}
    />
  );
}

const scroller = () => screen.getByTestId('carousel-scroll');
const send = (name: string, x = 0) => fireEvent(scroller(), name, { nativeEvent: { contentOffset: { x, y: 0 }, touches: [] } });
const scrolledTo = (x: number) => act(async () => mockWorklets.onScroll({ contentOffset: { x, y: 0 } }));
const wait = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

async function open(first = 0) {
  await renderWithTheme(<Cards first={first} />);
  let box = scroller() as unknown as { props: Record<string, unknown>; parent: typeof box };
  while (!box.props.onLayout || box.props.testID) box = box.parent;
  await fireEvent(box as never, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: W, height: 266 } } });
  mockScrollTo.mockClear();
}
const letGo = () => act(async () => mockWorklets.onEndDrag({}));
async function drag(x: number) {
  await send('touchStart');
  await act(async () => mockWorklets.onBeginDrag({}));
  await send('touchCancel');
  await scrolledTo(x);
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  follows = true;
});
afterEach(() => jest.useRealTimers());

describe("the scroll's place as a prop (iOS writes it whenever it changes, also under a fling)", () => {
  it('is the rest of the page the carousel opens on', async () => {
    await open(2);
    expect(scroller().props.contentOffset).toEqual({ x: RESTS[2], y: 0 });
  });

  it('stays as it is when a swipe passes half way, where the page is told at once', async () => {
    await open();
    const before = scroller().props.contentOffset;
    await drag(STEP * 0.6);
    expect(told.mock.calls).toEqual([[1]]);
    expect(screen.getByRole('button', { name: 'JPYC' }).props['aria-selected'] ?? screen.getByRole('button', { name: 'JPYC' }).props.accessibilityState?.selected).toBe(true);
    expect(scroller().props.contentOffset).toBe(before);
    expect(mockScrollTo).not.toHaveBeenCalled();
  });
});

describe('a scroll left between two cards', () => {
  it('a quick flick, half way only once the finger is off: nothing is written under the fling, and one cut short goes on', async () => {
    await open();
    const before = scroller().props.contentOffset;
    await drag(STEP * 0.2);
    await letGo();
    await scrolledTo(STEP * 0.6);
    expect(told.mock.calls).toEqual([[1]]);
    expect(scroller().props.contentOffset).toBe(before);
    await scrolledTo(STEP * 1.3);
    await wait(1000);
    expect(mockScrollTo.mock.calls).toEqual([[{ x: RESTS[1], animated: true }]]);
  });

  it('goes on to the nearer one, with no fling and no end of one', async () => {
    await open();
    await drag(STEP * 0.7);
    await wait(2000);
    // The finger is still on it.
    expect(mockScrollTo).not.toHaveBeenCalled();
    await letGo();
    await wait(1000);
    expect(mockScrollTo.mock.calls).toEqual([[{ x: RESTS[1], animated: true }]]);
  });

  it('goes back when it was let go before half way', async () => {
    await open(1);
    await scrolledTo(STEP);
    await drag(STEP * 1.3);
    await letGo();
    await wait(1000);
    expect(mockScrollTo.mock.calls).toEqual([[{ x: RESTS[1], animated: true }]]);
    expect(told).not.toHaveBeenCalled();
  });

  it('is left alone while it still moves, and once it is at rest', async () => {
    await open();
    await drag(STEP * 0.5);
    await letGo();
    for (let k = 1; k <= 10; k++) {
      await scrolledTo(STEP * (0.5 + k * 0.05));
      await wait(90);
    }
    await wait(1000);
    expect(mockScrollTo).not.toHaveBeenCalled();
  });
});

describe('the parent and the scroll', () => {
  it('a page the swipe has already left, drawn late, does not pull it back', async () => {
    await open();
    follows = false;
    await drag(STEP * 0.6);
    await scrolledTo(STEP * 1.7);
    expect(told.mock.calls).toEqual([[1], [2]]);
    await act(async () => setPage(1));
    expect(mockScrollTo).not.toHaveBeenCalled();
    await act(async () => setPage(2));
    expect(mockScrollTo).not.toHaveBeenCalled();
    // Caught up: the parent's own choice of the same page is followed again.
    await act(async () => setPage(1));
    expect(mockScrollTo.mock.calls).toEqual([[{ x: RESTS[1], animated: true }]]);
  });

  it('a dot scrolls to its page', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'COINU' }));
    expect(mockScrollTo.mock.calls).toEqual([[{ x: RESTS[2], animated: true }]]);
  });
});
