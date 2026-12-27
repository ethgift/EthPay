import { useCallback, useEffect, useLayoutEffect, useRef, type ComponentRef, type RefObject } from 'react';
import { PixelRatio, Platform, TextInput, type View } from 'react-native';

/** Over the line being typed in: the rest of its box, and a little air. */
const OVER = 26;
/** Under it, at the usual text size: the rest of its box, then about three lines (what is wrong, how strong). */
const BOX_UNDER = 26;
const LINES_UNDER = 72;

/** How much height a field needs in view, with what is said under it, at a text size. */
export const fieldRoom = (fontScale: number) => OVER + 40 + BOX_UNDER + LINES_UNDER * fontScale;

/**
 * Android now and then drops the scroll asked for as the room for the keyboard is made (1 in 10 on an emulator,
 * 2026-12-27; the content is not as high yet there, it seems). Once all has settled the place is looked at once more.
 */
const SETTLED_MS = 400;

type Place = {
  /** The input's top and bottom in the content. */
  top: number;
  bottom: number;
  /** The part of the content that can be seen: from here to here. */
  from: number;
  to: number;
  /** The furthest the scroll goes. */
  max: number;
  /** Where the scroll is. */
  at: number;
  fontScale: number;
};

/**
 * Where the scroll goes so that the field, and what is said under it, can be seen; null when it stays. As little as it
 * takes; when there is no room for all of it, the field itself comes first.
 */
export function scrollForField({ top, bottom, from, to, max, at, fontScale }: Place): number | null {
  const below = bottom + BOX_UNDER + LINES_UNDER * fontScale - to;
  const above = top - OVER - from;
  const by = above < 0 ? above : Math.min(Math.max(0, below), above);
  const next = Math.max(0, Math.min(max, at + by));
  return Math.abs(next - at) < 1 ? null : next;
}

type Scroller = { scrollTo: (to: { y: number; animated?: boolean }) => void; measureInWindow?: unknown };
type Box = { measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void };

type Options = {
  scroller: RefObject<Scroller | null>;
  /** A mark at the very top of the content. */
  origin: RefObject<ComponentRef<typeof View> | null>;
  /** How much of the scroll view is covered at its top (the bar) and at its bottom (the keyboard, a raised footer). */
  covered: { top: number; bottom: number };
  animated: boolean;
};

/**
 * Keeps the field being typed in where it can be seen. The iPhone does so by itself only as a field takes the focus, for
 * the caret's line alone, and knows nothing of a bar or a button drawn over the scroll. Android does so as a field takes
 * the focus too, and knows nothing of the keyboard over it either.
 *
 * `onFocus` and `onBlur` go on a view round the fields (focus events bubble), the rest on the scroll view.
 */
export function useFieldInView({ scroller, origin, covered, animated }: Options) {
  const focused = useRef(false);
  /** The scroll was in the care of a field, and the room made for it may not be gone yet. */
  const owed = useRef(false);
  const height = useRef({ view: 0, content: 0 });
  const latest = useRef({ covered, animated });
  useLayoutEffect(() => {
    latest.current = { covered, animated };
  });
  const show = useCallback(() => {
    if (Platform.OS === 'web' || (!focused.current && !owed.current)) return;
    const view = scroller.current as unknown as Box | null;
    const mark = origin.current as unknown as Box | null;
    if (!view?.measureInWindow || !mark?.measureInWindow) return;
    if (!focused.current) {
      // The keyboard has gone, and the room for it: iOS leaves the scroll where it was, past the end of what is there.
      if (latest.current.covered.bottom === 0) owed.current = false;
      view.measureInWindow((_vx, vy, _vw, vh) =>
        mark.measureInWindow((_mx, my) => {
          const max = Math.max(0, height.current.content - vh);
          if (vh && vy - my > max + 1) scroller.current?.scrollTo({ y: max, animated: latest.current.animated });
        }),
      );
      return;
    }
    owed.current = true;
    const input = TextInput.State.currentlyFocusedInput() as unknown as Box | null;
    if (!input?.measureInWindow) return;
    // All three in the window, whatever moves the whole (a sheet on its way up): the difference drops out.
    view.measureInWindow((_vx, vy, _vw, vh) =>
      mark.measureInWindow((_mx, my) =>
        input.measureInWindow((_ix, iy, _iw, ih) => {
          if (!vh || !ih) return;
          const { covered: c, animated: glide } = latest.current;
          const at = vy - my;
          const y = scrollForField({
            top: iy - my,
            bottom: iy - my + ih,
            from: at + c.top,
            to: at + vh - c.bottom,
            max: Math.max(0, height.current.content - vh),
            at,
            fontScale: PixelRatio.getFontScale(),
          });
          if (y !== null) scroller.current?.scrollTo({ y, animated: glide });
        }),
      ),
    );
  }, [origin, scroller]);
  const again = useRef<ReturnType<typeof setTimeout> | null>(null);
  const forget = useCallback(() => {
    if (again.current) clearTimeout(again.current);
    again.current = null;
  }, []);
  useEffect(() => forget, [forget]);
  const roomChanged = useCallback(() => {
    show();
    if (Platform.OS !== 'android' || !focused.current) return;
    forget();
    again.current = setTimeout(show, SETTLED_MS);
  }, [forget, show]);
  return {
    onFocus: useCallback(() => {
      focused.current = true;
      show();
    }, [show]),
    onBlur: useCallback(() => {
      focused.current = false;
      forget();
    }, [forget]),
    /** The room changed: the keyboard came, or a sheet got lower. */
    onLayout: useCallback(
      (e: { nativeEvent: { layout: { height: number } } }) => {
        if (height.current.view === e.nativeEvent.layout.height) return;
        height.current.view = e.nativeEvent.layout.height;
        roomChanged();
      },
      [roomChanged],
    ),
    /** The content changed: room added at its end for the keyboard, a line under the field, the next step's text. */
    onContentSizeChange: useCallback(
      (_w: number, h: number) => {
        height.current.content = h;
        roomChanged();
      },
      [roomChanged],
    ),
  };
}
