/**
 * EthPay's own keys under real fingers (the owner's decision D9 of 2026-12-24, audit A4-L35). Whoever types with both
 * thumbs has the next key down before the last one is up: no letter may be lost by it, none typed twice, and a finger
 * that scrolls the screen types nothing.
 *
 * The fingers go through React Native's own touch handling (ReactNativeResponder of 0.88, the one that is on by default)
 * as each phone tells of them; only the tree of views and the places of the keys are the test's.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { clearLayout, layOut } from '@/test/layout';
import { renderWithTheme } from '@/test/render';

import { SecretKeys } from '../SecretKeys';

// React Native asks its views for their parent and their props: here they are those of the test renderer.
type Host = { props: Record<string, unknown>; parent: Host | null };
jest.mock('../../../../node_modules/react-native/src/private/webapis/dom/nodes/ReadOnlyElement', () => {
  const views = new WeakMap<object, unknown>();
  class Element {
    host: Host;
    constructor(host: Host) {
      this.host = host;
    }
    static of(host: Host | null) {
      if (!host?.props) return null;
      if (!views.has(host)) views.set(host, new Element(host));
      return views.get(host) as Element;
    }
    contains(other: Element) {
      for (let up: Host | null = other.host; up; up = up.parent) if (up === this.host) return true;
      return false;
    }
  }
  return { __esModule: true, default: Element };
});
jest.mock('../../../../node_modules/react-native/src/private/webapis/dom/nodes/internals/NodeInternals', () => ({
  getCurrentProps: (view: { host: Host }) => view.host.props,
  getNativeElementReference: () => null,
}));
jest.mock('../../../../node_modules/react-native/src/private/webapis/dom/events/internals/EventTargetInternals', () => {
  const { default: Element } = jest.requireMock('../../../../node_modules/react-native/src/private/webapis/dom/nodes/ReadOnlyElement');
  return {
    ...jest.requireActual('../../../../node_modules/react-native/src/private/webapis/dom/events/internals/EventTargetInternals'),
    getEventTargetParent: (view: { host: Host }) => Element.of(view.host.parent),
  };
});
const { processResponderEvent } = jest.requireActual<{ processResponderEvent: (type: string, view: object | null, touch: object) => void }>(
  '../../../../node_modules/react-native/src/private/renderer/events/ReactNativeResponder',
);
const Elements = jest.requireMock<{ default: { of: (host: unknown) => { host: Host } } }>(
  '../../../../node_modules/react-native/src/private/webapis/dom/nodes/ReadOnlyElement',
).default;

const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const DELETE = '1文字消す';
const KEY_WIDE = (332 - 9 * 5) / 10;
/** Where a key is on a phone 360 wide: 5 from the next one, in rows 48 high and 8 apart. */
function placeOf(label: string) {
  if (label === DELETE) return { x: 14 + 8.5 * (KEY_WIDE + 5), y: 300 + 2 * 56, w: 1.5 * KEY_WIDE, h: 48 };
  const rows = screen.queryByRole('button', { name: '0' }) ? ['1234567890', 'abcdef'] : ROWS;
  const row = rows.findIndex((r) => r.includes(label));
  return { x: 14 + (rows[row].indexOf(label) + row / 2) * (KEY_WIDE + 5), y: 300 + row * 56, w: KEY_WIDE, h: 48 };
}
const middleOf = (label: string) => {
  const { x, y, w, h } = placeOf(label);
  return { pageX: x + w / 2, pageY: y + h / 2 };
};

type Finger = { identifier: number; pageX: number; pageY: number; timestamp: number; on: string };
type What = 'Start' | 'Move' | 'End' | 'Cancel';

/** Fingers on the glass, told to JS as this phone does it. */
function hand(os: 'android' | 'ios') {
  let on: Finger[] = [];
  let first = '';
  let now = 1000;
  const viewOf = (label: string) => Elements.of(screen.getByRole('button', { name: label }));
  const tell = (what: What, changedTouches: Finger[]) =>
    act(async () => {
      // Android tells the view under the first finger of every finger, and of each by itself (JSTouchDispatcher.kt). The
      // iPhone tells the views the fingers came down on, each of them of all that changed at once (RCTSurfaceTouchHandler.mm).
      const views = new Set(os === 'android' ? [viewOf(first)] : changedTouches.map((f) => viewOf(f.on)));
      for (const view of views) {
        const nativeEvent = { ...changedTouches[0], touches: [...on], changedTouches };
        // First to the one that has the press, then to every view up from this one (dispatchNativeEvent.js).
        processResponderEvent(`topTouch${what}`, view, nativeEvent);
        for (let up: Host | null = view.host; up; up = up.parent) (up.props[`onTouch${what}`] as ((e: object) => void) | undefined)?.({ nativeEvent });
      }
    });
  const lift = (labels: string[]) => {
    const gone = on.filter((f) => labels.includes(f.on));
    on = on.filter((f) => !gone.includes(f));
    now += 30;
    return gone.map((f) => ({ ...f, timestamp: now }));
  };
  return {
    down: async (label: string, at = middleOf(label)) => {
      const free = [0, 1, 2, 3].find((id) => on.every((f) => f.identifier !== id))!;
      const finger = { identifier: free, ...at, timestamp: (now += 30), on: label };
      if (!on.length) first = label;
      on = [...on, finger];
      await tell('Start', [finger]);
    },
    /** Both in the same moment, which only the iPhone tells of as one. */
    downTogether: async (...labels: string[]) => {
      now += 30;
      on = labels.map((label, identifier) => ({ identifier, ...middleOf(label), timestamp: now, on: label }));
      await tell('Start', [...on]);
    },
    move: async (label: string, x: number, y = 0) => {
      on = on.map((f) => (f.on === label ? { ...f, pageX: f.pageX + x, pageY: f.pageY + y, timestamp: (now += 10) } : f));
      await tell('Move', on.filter((f) => f.on === label));
    },
    up: async (...labels: string[]) => tell('End', lift(labels)),
    /** The phone takes the touches away: the screen scrolls (Android), another app comes over this one. */
    taken: async () => tell('Cancel', lift(on.map((f) => f.on))),
  };
}

/** The keys on a page that scrolls as React Native's ScrollView does: it takes a touch that scrolls it, or stops it. */
const page = { rolling: false };
const scrollView = { onStartShouldSetResponderCapture: () => page.rolling, onScrollShouldSetResponder: () => true };
const held: boolean[] = [];
function Page({ kind, start = '' }: { kind: 'letters' | 'hex'; start?: string }) {
  const [text, setText] = useState(start);
  return (
    <View testID="page" {...scrollView}>
      <Text testID="typed">{text}</Text>
      <SecretKeys
        kind={kind}
        onKey={(ch) => setText((v) => v + ch)}
        onDelete={(more) => {
          held.push(more);
          setText((v) => v.slice(0, -1));
        }}
      />
    </View>
  );
}
const typed = () => screen.getByTestId('typed').props.children as string;
const scrolls = () => act(async () => processResponderEvent('topScroll', Elements.of(screen.getByTestId('page')), {}));

beforeEach(() => {
  page.rolling = false;
  held.length = 0;
  layOut((key) => placeOf(key.props.accessibilityLabel as string));
});
afterEach(() => {
  clearLayout();
  jest.useRealTimers();
});

describe.each(['android', 'ios'] as const)('%s', (os) => {
  it('one finger after the other: every letter, as the finger lifts', async () => {
    await renderWithTheme(<Page kind="letters" />);
    const { down, move, up } = hand(os);
    for (const ch of 'zoo') {
      const before = typed();
      await down(ch);
      await move(ch, 0.5);
      expect(typed()).toBe(before);
      await up(ch);
      expect(typed()).toBe(before + ch);
    }
  });

  it('the second thumb down before the first is up: both letters, in the order they were pressed', async () => {
    await renderWithTheme(<Page kind="letters" />);
    const { down, move, up } = hand(os);
    await down('z');
    await down('o');
    await up('z');
    await up('o');
    expect(typed()).toBe('zo');
    // The first thumb the last to go.
    await down('a');
    await down('b');
    await up('b');
    await up('a');
    expect(typed()).toBe('zoab');
    // The second one moving by a hair as it rests.
    await down('l');
    await down('e');
    await up('l');
    await move('e', 0.5);
    await up('e');
    expect(typed()).toBe('zoable');
  });

  it('a word typed so all through, and one with a thumb that stays: every letter', async () => {
    await renderWithTheme(<Page kind="letters" />);
    const { down, up } = hand(os);
    const word = [...'zebra'];
    await down(word[0]);
    for (let i = 1; i < word.length; i++) {
      await down(word[i]);
      await up(word[i - 1]);
    }
    await up(word[word.length - 1]);
    expect(typed()).toBe('zebra');
    await down('a');
    for (const ch of 'bout') {
      await down(ch);
      await up(ch);
    }
    await up('a');
    expect(typed()).toBe('zebraabout');
  });

  it('the digits of a private key too', async () => {
    await renderWithTheme(<Page kind="hex" />);
    const { down, up } = hand(os);
    await down('0');
    await down('f');
    await up('0');
    await down('7');
    await up('f');
    await up('7');
    expect(typed()).toBe('0f7');
  });

  it('a finger that comes down between two keys presses one of them; one far from any presses none', async () => {
    await renderWithTheme(<Page kind="letters" />);
    const { down, up } = hand(os);
    const q = placeOf('q');
    for (let x = q.x; x < placeOf('e').x; x += 1) {
      const before = typed();
      await down('w', { pageX: x, pageY: q.y + 10 });
      await up('w');
      expect(typed()).toHaveLength(before.length + 1);
    }
    expect(new Set(typed())).toEqual(new Set(['q', 'w', 'e']));
    const before = typed();
    for (let y = q.y; y < placeOf('z').y; y += 1) {
      await down('s', { pageX: middleOf('s').pageX, pageY: y });
      await up('s');
    }
    expect(typed()).toHaveLength(before.length + 2 * 56);
    await down('q', { pageX: q.x, pageY: q.y - 12 });
    await up('q');
    expect(typed()).toHaveLength(before.length + 2 * 56);
  });

  it('a finger that slides a little presses the key it came down on; one that goes away from it presses none', async () => {
    await renderWithTheme(<Page kind="letters" />);
    const { down, move, up } = hand(os);
    await down('g');
    await move('g', 25);
    await up('g');
    expect(typed()).toBe('g');
    await down('g');
    await move('g', 25);
    await move('g', 25);
    await up('g');
    expect(typed()).toBe('g');
    // The other thumb is not touched by it.
    await down('g');
    await move('g', 50);
    await down('o');
    await up('g');
    await up('o');
    expect(typed()).toBe('go');
  });

  it('a finger that scrolls the screen, or stops it scrolling, types nothing', async () => {
    await renderWithTheme(<Page kind="letters" />);
    const { down, move, up, taken } = hand(os);
    await down('g');
    await move('g', 0, 12);
    // Android takes the touch away from the app's views; on an iPhone the page that scrolls takes the press.
    if (os === 'android') await taken();
    else {
      await scrolls();
      await up('g');
    }
    expect(typed()).toBe('');
    page.rolling = true;
    await down('g');
    page.rolling = false;
    await up('g');
    expect(typed()).toBe('');
    await down('g');
    await up('g');
    expect(typed()).toBe('g');
  });

  it('the phone takes the touches away: nothing is typed, and the next press is as any', async () => {
    await renderWithTheme(<Page kind="letters" />);
    const { down, up, taken } = hand(os);
    await down('z');
    await down('o');
    expect(typed()).toBe('z');
    await taken();
    expect(typed()).toBe('z');
    await down('o');
    await up('o');
    expect(typed()).toBe('zo');
  });

  it('the key that takes a letter back: one for a press, more while it is held down, and none too many as it lifts', async () => {
    jest.useFakeTimers();
    await renderWithTheme(<Page kind="letters" start="abandon ability" />);
    const { down, move, up } = hand(os);
    const goesBy = (ms: number) => act(async () => jest.advanceTimersByTime(ms));
    await down(DELETE);
    await goesBy(400);
    await up(DELETE);
    expect(typed()).toBe('abandon abilit');
    expect(held.splice(0)).toEqual([false]);
    await down(DELETE);
    await goesBy(500 + 3 * 90);
    expect(typed()).toBe('abandon abi');
    await up(DELETE);
    await goesBy(2_000);
    expect(typed()).toBe('abandon abi');
    expect(held.splice(0)).toEqual([true, true, true]);
    // A letter under the other thumb ends it.
    await down(DELETE);
    await goesBy(500 + 90);
    await down('z');
    await goesBy(2_000);
    await up(DELETE);
    await up('z');
    expect(typed()).toBe('abandon abz');
    expect(held.splice(0)).toEqual([true]);
    // So does going away from it.
    await down(DELETE);
    await move(DELETE, -50);
    await goesBy(2_000);
    await up(DELETE);
    expect(typed()).toBe('abandon abz');
  });

  it('a press without a finger, as TalkBack’s: once, on the key itself', async () => {
    await renderWithTheme(<Page kind="letters" start="zo" />);
    const click = (name: string) => act(async () => void fireEvent(screen.getByRole('button', { name }), 'click', { nativeEvent: {} }));
    await click('o');
    expect(typed()).toBe('zoo');
    await click(DELETE);
    expect(typed()).toBe('zo');
    for (const key of screen.getAllByRole('button')) expect(key.props).toMatchObject({ accessible: true, focusable: true });
  });
});

it('two fingers that come down in the same moment, which the iPhone tells of twice: each letter once', async () => {
  await renderWithTheme(<Page kind="letters" />);
  const { downTogether, up } = hand('ios');
  await downTogether('z', 'o');
  await up('z', 'o');
  expect([...typed()].sort()).toEqual(['o', 'z']);
  await downTogether('z', 'o');
  await up('o');
  await up('z');
  expect([...typed()].sort()).toEqual(['o', 'o', 'z', 'z']);
});
