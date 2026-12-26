/** The way to the browser's one screen (audit A4-L3). With the app's real router: src/test/oneBrowser.a4l3.test.tsx. */
import { browserPlace, provideRootState, toBrowser } from '../browserScreen';

// (The project has no type definitions for Node's own modules: these are named here as far as they are used.)
const { readdirSync, readFileSync, statSync } = jest.requireActual('fs') as {
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  statSync(path: string): { isDirectory(): boolean };
};

type State = NonNullable<Parameters<typeof browserPlace>[0]>;
/** The router's state with these screens on the app's stack, from the bottom; `inside` the last of them. */
const app = (names: string[], inside?: State): State => ({
  index: 0,
  routes: [{ name: '__root', state: { index: names.length - 1, routes: names.map((name, i) => ({ name, ...(inside && i === names.length - 1 ? { state: inside } : {}) })) } }],
});
const router = { push: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() };
const calls = () => ({ push: router.push.mock.calls, replace: router.replace.mock.calls, dismissTo: router.dismissTo.mock.calls });
const PAGE = { url: 'https://a.example/', open: 'm1' };

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  provideRootState(() => undefined);
});
afterEach(() => jest.useRealTimers());

describe('where the browser is', () => {
  it.each<[string, State | undefined, ReturnType<typeof browserPlace>]>([
    ['no router yet', undefined, null],
    ['not open', app(['(tabs)', 'history']), null],
    ['in view', app(['(tabs)', 'web']), 'front'],
    ['under the history', app(['(tabs)', 'web', 'history']), 'under'],
    ['under a screen of a stack of its own', app(['(tabs)', 'web', 'manage'], { index: 1, routes: [{ name: 'index' }, { name: 'tokens' }] }), 'under'],
    ['over the history', app(['(tabs)', 'history', 'web']), 'front'],
    ['made ready, not shown', { index: 0, routes: [{ name: '__root', state: { index: 0, routes: [{ name: '(tabs)' }, { name: 'web' }] } }] }, null],
    // A route's own screens that were never drawn have no index: the last is the one in view.
    ['a state with no index', { routes: [{ name: '__root', state: { routes: [{ name: '(tabs)' }, { name: 'web' }] } }] }, 'front'],
  ])('%s', (_name, state, place) => {
    expect(browserPlace(state)).toBe(place);
  });
});

describe('going there', () => {
  it('not open: over the screen it is asked from, or in its place', () => {
    provideRootState(() => app(['(tabs)']));
    toBrowser(router, PAGE);
    expect(calls()).toEqual({ push: [[{ pathname: '/web', params: PAGE }]], replace: [], dismissTo: [] });
    router.push.mockClear();
    provideRootState(() => app(['(tabs)', 'link-check']));
    toBrowser(router, PAGE, 'replace');
    expect(calls()).toEqual({ push: [], replace: [[{ pathname: '/web', params: PAGE }]], dismissTo: [] });
  });

  it('open under the screen it is asked from: back to it, with the page, however it was asked', () => {
    provideRootState(() => app(['(tabs)', 'web', 'link-check']));
    toBrowser(router, PAGE, 'replace');
    provideRootState(() => app(['(tabs)', 'web', 'history']));
    toBrowser(router);
    expect(calls()).toEqual({ push: [], replace: [], dismissTo: [[{ pathname: '/web', params: PAGE }], ['/web']] });
  });

  it('in view: nothing (the second press on a card the browser is coming up over)', () => {
    provideRootState(() => app(['(tabs)', 'web']));
    toBrowser(router, PAGE);
    expect(calls()).toEqual({ push: [], replace: [], dismissTo: [] });
  });

  it('a second press before the router has carried out the first does nothing; a press it let go of holds no one up', () => {
    const state = app(['(tabs)']);
    provideRootState(() => state);
    toBrowser(router, PAGE);
    toBrowser(router, PAGE);
    toBrowser(router, { tree: '1' });
    expect(router.push).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(999);
    toBrowser(router, PAGE);
    expect(router.push).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    toBrowser(router, PAGE);
    expect(router.push).toHaveBeenCalledTimes(2);
    // The router has moved: it is another press.
    provideRootState(() => app(['(tabs)']));
    toBrowser(router, PAGE);
    expect(router.push).toHaveBeenCalledTimes(3);
  });

  it('a phone whose clock is set back between two presses holds no one up either', () => {
    const state = app(['(tabs)']);
    provideRootState(() => state);
    toBrowser(router, PAGE);
    jest.setSystemTime(Date.now() - 60_000);
    toBrowser(router, PAGE);
    expect(router.push).toHaveBeenCalledTimes(2);
  });
});

it('nothing else in the app opens /web by itself', () => {
  const src = expect.getState().testPath!.replace(/\/wallet\/__tests__\/.*$/, '');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = `${dir}/${name}`;
      if (statSync(path).isDirectory()) return name === '__tests__' || name === 'test' ? [] : files(path);
      return /\.tsx?$/.test(name) ? [path] : [];
    });
  const all = files(src);
  expect(all.length).toBeGreaterThan(300);
  const code = (f: string) => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const naming = all.filter((f) => /['"`]\/web['"`?]/.test(code(f))).map((f) => f.slice(src.length + 1));
  // The browser's own screen goes back to itself for a site's notice.
  expect(naming.sort()).toEqual(['app/web.tsx', 'wallet/browserScreen.ts']);
});
