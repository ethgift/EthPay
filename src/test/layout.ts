/**
 * Where the parts of a screen are, for a test: nothing is laid out there, and `measureInWindow` and `measure` answer
 * nothing by themselves.
 */

/** A drawn part, as the stand-ins of React Native's own tests have it (View and ScrollView). */
export type Drawn = { props: Record<string, unknown>; scrollTo?: jest.Mock };

const { measure, measureInWindow } = (jest.requireActual('@react-native/jest-preset/jest/MockNativeMethods') as { default: { measure: jest.Mock; measureInWindow: jest.Mock } }).default;

/** From now on each part says its place on the phone's screen (as wide as the screen, if nothing else is said). Taken back by `clearLayout`. */
export function layOut(at: (part: Drawn) => { x?: number; y: number; w?: number; h: number }) {
  measureInWindow.mockImplementation(function (this: Drawn, done: (x: number, y: number, w: number, h: number) => void) {
    const { x = 0, y, w = 390, h } = at(this);
    done(x, y, w, h);
  });
  measure.mockImplementation(function (this: Drawn, done: (x: number, y: number, w: number, h: number, pageX: number, pageY: number) => void) {
    const { x = 0, y, w = 390, h } = at(this);
    done(0, 0, w, h, x, y);
  });
}

export const clearLayout = () => {
  measureInWindow.mockReset();
  measure.mockReset();
};
