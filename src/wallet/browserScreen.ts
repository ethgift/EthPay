import type { ImperativeRouter } from 'expo-router';

/**
 * The way to the browser's screen (/web). There is one, never two on top of each other (audit A4-L3): the tabs are the
 * app's (browserTabs), not a screen's, so with two screens each page was drawn twice, and the copy out of sight could go
 * to the real site and give the page in view that site's address, without its red warning. Everything that opens the
 * browser comes through here: the browser's home, the history, a token's site, JPYC EX, a link from outside the app and
 * a site's notice.
 *
 * Open under another screen (a history that a notice brought over it), the browser is gone back to and takes the page as
 * a tab more; "back" then leaves the browser, and does not come to the screen the link was on. Not open, it comes over
 * that screen, as ever.
 */

/** The router's state: which screens lie on which. Of each route only its name and what is inside it are read. */
type State = { readonly index?: number; readonly routes: readonly { readonly name: string; readonly state?: State }[] };

let rootState: () => State | undefined = () => undefined;

/** Given by the app's root (app/_layout), which has the router's state at hand. */
export function provideRootState(read: () => State | undefined): void {
  rootState = read;
}

/** The router's state now, for the other screen that must not come up twice (payScreen). */
export const routerState = (): State | undefined => rootState();

/** The name of the route in view, in the innermost of the stacks. */
export function topRoute(root: State | undefined): string | null {
  let s = root;
  let name: string | null = null;
  while (s) {
    const top = s.routes[s.index ?? s.routes.length - 1];
    name = top?.name ?? null;
    s = top?.state;
  }
  return name;
}

const WEB = '/web';

/** Where the browser's screen is in `root`: in view, under other screens, or not open. */
export function browserPlace(root: State | undefined): 'front' | 'under' | null {
  let s = root;
  while (s) {
    // What comes after the index is made ready, not shown.
    const top = s.index ?? s.routes.length - 1;
    if (s.routes[top]?.name === 'web') return 'front';
    if (s.routes.slice(0, top).some((r) => r.name === 'web')) return 'under';
    s = s.routes[top]?.state;
  }
  return null;
}

/** The last press, and the router's state it found: until that state changes, the press has not been carried out. */
let asked: { state: State; at: number } | null = null;
/** But no longer than this, in ms: a press the router let go of does not keep the next ones out. */
const ASKED_FOR = 1000;

/**
 * Goes to the browser: with `params`, to open what they name (webParams, or its tree of tabs); without, to the tab in
 * front. The second of two quick presses does nothing: neither before the router has carried out the first, nor on the
 * screen the browser is coming up over. `how`: what a new browser does to the screen it is asked from.
 */
export function toBrowser(router: Pick<ImperativeRouter, 'push' | 'replace' | 'dismissTo'>, params?: Record<string, string>, how: 'push' | 'replace' = 'push'): void {
  const state = rootState();
  if (state && asked?.state === state && Math.abs(Date.now() - asked.at) < ASKED_FOR) return;
  const place = browserPlace(state);
  if (place === 'front') return;
  asked = state ? { state, at: Date.now() } : null;
  const to = params ? { pathname: WEB, params } as const : WEB;
  if (place === 'under') router.dismissTo(to);
  else router[how](to);
}
