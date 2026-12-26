import {
  aliveTabs,
  closeTab,
  currentTab,
  EMPTY_TABS,
  openChild,
  openRoot,
  pageMotion,
  rootOf,
  selectTab,
  siteTab,
  TAB_LIMITS,
  tabTrees,
  updateTab,
  type BrowserTabs,
} from '../tabs';

const A = 'https://a.example/';
const B = 'https://b.example/';

/** The trees as text: `*` marks the tab in front, a number how long ago a tab was in front. */
function shape(s: BrowserTabs): string[] {
  const row = (r: { tab: { url: string }; current: boolean; ago: number | null }) => `${new URL(r.tab.url).pathname}${r.current ? '*' : `-${r.ago}`}`;
  return tabTrees(s).map((t) => [row(t.root), ...t.children.map(row)].join(' '));
}

/** A child that must open: fails the test if the tree is full. */
function child(s: BrowserTabs, from: string, url: string): BrowserTabs {
  const next = openChild(s, from, url);
  if (!next) throw new Error('The tab did not open.');
  return next;
}

describe('the browser tabs', () => {
  it('starts a tree for a page opened from the home, in front', () => {
    let s = openRoot(EMPTY_TABS, A);
    expect(s.tabs).toHaveLength(1);
    expect(currentTab(s)).toMatchObject({ parent: null, url: A, title: '' });
    s = openRoot(s, B);
    expect(s.tabs.map((x) => x.parent)).toEqual([null, null]);
    expect(currentTab(s)?.url).toBe(B);
    expect(new Set(s.tabs.map((x) => x.id)).size).toBe(2);
  });

  it('can start a tree on top of the others (a bookmark picked in the panel)', () => {
    let s = openRoot(EMPTY_TABS, A);
    const first = s.current as string;
    s = child(s, first, `${A}one`);
    s = openRoot(s, B, 'first');
    expect(currentTab(s)).toMatchObject({ parent: null, url: B });
    expect(s.tabs.map((x) => x.url)).toEqual([B, A, `${A}one`]);
    expect(tabTrees(s).map((t) => t.root.tab.url)).toEqual([B, A]);
  });

  it('hangs a tab opened from a page under that page', () => {
    const s0 = openRoot(EMPTY_TABS, A);
    const root = s0.current as string;
    const s = child(s0, root, `${A}one`);
    expect(currentTab(s)).toMatchObject({ parent: root, url: `${A}one` });
    expect(rootOf(s, s.current as string)).toBe(root);
  });

  it('makes a tab opened from a child its sibling: the tree has two levels', () => {
    let s = openRoot(EMPTY_TABS, A);
    const root = s.current as string;
    s = child(s, root, `${A}one`);
    s = child(s, s.current as string, `${A}two`);
    s = child(s, s.current as string, `${A}three`);
    expect(s.tabs.filter((x) => x.parent === root)).toHaveLength(3);
    expect(s.tabs.every((x) => x.parent === null || x.parent === root)).toBe(true);
    expect(tabTrees(s)).toHaveLength(1);
  });

  it('keeps each tree together and in the order its tabs were opened', () => {
    let s = openRoot(EMPTY_TABS, A);
    const a = s.current as string;
    s = openRoot(s, B);
    const b = s.current as string;
    s = child(s, a, `${A}one`);
    s = child(s, b, `${B}one`);
    s = child(s, a, `${A}two`);
    expect(tabTrees(s).map((t) => [t.root.tab.url, ...t.children.map((c) => c.tab.url)])).toEqual([
      [A, `${A}one`, `${A}two`],
      [B, `${B}one`],
    ]);
  });

  it('marks the tab in front, and numbers the others of each tree by how lately they were in front', () => {
    let s = openRoot(EMPTY_TABS, A);
    const a = s.current as string;
    s = child(s, a, `${A}one`);
    const one = s.current as string;
    s = child(s, a, `${A}two`);
    // In front: two. Before it: one. Before that: the root.
    expect(shape(s)).toEqual(['/-2 /one-1 /two*']);

    s = selectTab(s, a);
    expect(shape(s)).toEqual(['/* /one-2 /two-1']);
    s = selectTab(s, one);
    expect(shape(s)).toEqual(['/-1 /one* /two-2']);
  });

  it('numbers each tree by itself: a tree without the tab in front starts at 1 too', () => {
    let s = openRoot(EMPTY_TABS, A);
    const a = s.current as string;
    s = child(s, a, `${A}one`);
    s = openRoot(s, B);
    const b = s.current as string;
    s = child(s, b, `${B}one`);
    expect(shape(s)).toEqual(['/-2 /one-1', '/-1 /one*']);
    // Choosing the same tab again changes nothing.
    expect(selectTab(s, s.current as string)).toBe(s);
    expect(selectTab(s, 'nope')).toBe(s);
  });

  it('closes one child and goes back to the tab of its tree that was in front before it', () => {
    let s = openRoot(EMPTY_TABS, A);
    const a = s.current as string;
    s = child(s, a, `${A}one`);
    const one = s.current as string;
    s = openRoot(s, B);
    s = selectTab(s, one);
    s = child(s, one, `${A}two`);
    const two = s.current as string;
    s = closeTab(s, two);
    expect(s.current).toBe(one);
    expect(shape(s)).toEqual(['/-1 /one*', '/-1']);
  });

  it('closes the whole tree with its root, and leaves the other trees alone', () => {
    let s = openRoot(EMPTY_TABS, A);
    const a = s.current as string;
    s = child(s, a, `${A}one`);
    s = child(s, a, `${A}two`);
    s = openRoot(s, B);
    const b = s.current as string;
    s = child(s, b, `${B}one`);
    const bOne = s.current as string;

    const closed = closeTab(s, a);
    expect(closed.tabs.map((x) => x.url)).toEqual([B, `${B}one`]);
    // The tab in front was in the other tree: it stays in front.
    expect(closed.current).toBe(bOne);

    // Closing the tree in front goes to the tab looked at last of all.
    const other = closeTab(s, b);
    expect(other.tabs.map((x) => x.url)).toEqual([A, `${A}one`, `${A}two`]);
    expect(currentTab(other)?.url).toBe(`${A}two`);
  });

  it('closing a tab that is not in front does not move the front', () => {
    let s = openRoot(EMPTY_TABS, A);
    const a = s.current as string;
    s = child(s, a, `${A}one`);
    const one = s.current as string;
    s = child(s, a, `${A}two`);
    const two = s.current as string;
    s = closeTab(s, one);
    expect(s.current).toBe(two);
    expect(shape(s)).toEqual(['/-1 /two*']);
    expect(closeTab(s, 'nope')).toBe(s);
  });

  it('has no tab in front once the last one is closed', () => {
    const s = openRoot(EMPTY_TABS, A);
    const closed = closeTab(s, s.current as string);
    expect(closed.tabs).toEqual([]);
    expect(closed.current).toBeNull();
    expect(currentTab(closed)).toBeNull();
    expect(tabTrees(closed)).toEqual([]);
    // A tab opened afterwards does not reuse an id.
    expect(openRoot(closed, B).current).not.toBe(s.current);
  });

  it('follows a tab to where it goes and takes the name its page gives', () => {
    let s = openRoot(EMPTY_TABS, A);
    const id = s.current as string;
    s = updateTab(s, id, { url: `${A}next`, title: 'Next' });
    expect(currentTab(s)).toMatchObject({ url: `${A}next`, title: 'Next' });
    // Nothing new: the same object, so nothing is drawn again.
    expect(updateTab(s, id, { url: `${A}next` })).toBe(s);
    expect(updateTab(s, 'nope', { title: 'x' })).toBe(s);
  });

  it('opens no more children than a tree may hold, and no more tabs than the browser may hold', () => {
    let s = openRoot(EMPTY_TABS, A);
    const a = s.current as string;
    for (let i = 0; i < TAB_LIMITS.children; i++) s = child(s, a, `${A}${i}`);
    expect(openChild(s, a, `${A}more`)).toBeNull();
    expect(openChild(s, 'nope', A)).toBeNull();

    // Fill the browser with roots: the tree looked at longest ago is closed to make room for a new one.
    while (s.tabs.length < TAB_LIMITS.total) s = openRoot(s, B);
    expect(openChild(s, s.current as string, B)).toBeNull();
    const before = s.tabs.length;
    s = openRoot(s, `${B}new`);
    expect(s.tabs.length).toBeLessThanOrEqual(before);
    expect(s.tabs.some((x) => x.id === a)).toBe(false);
    expect(currentTab(s)?.url).toBe(`${B}new`);
  });

  it('keeps a few pages loaded: the tab in front always, the ones looked at longest ago are let go', () => {
    let s = openRoot(EMPTY_TABS, A);
    const first = s.current as string;
    let alive = aliveTabs([], s, 2);
    expect(alive).toEqual([first]);

    s = openRoot(s, B);
    const second = s.current as string;
    alive = aliveTabs(alive, s, 2);
    expect(alive).toEqual([first, second]);

    s = openRoot(s, `${B}3`);
    const third = s.current as string;
    alive = aliveTabs(alive, s, 2);
    expect(alive).toEqual([second, third]);

    // Back to the first: it loads again, and the second is let go.
    s = selectTab(s, first);
    alive = aliveTabs(alive, s, 2);
    expect(alive).toEqual([third, first]);

    // A closed tab is not kept.
    s = closeTab(s, third);
    expect(aliveTabs(alive, s, 2)).toEqual([first]);
    expect(aliveTabs(alive, EMPTY_TABS, 2)).toEqual([]);
  });
});

describe('pageMotion', () => {
  it('slides a tab a link opened in over the page it came from, which steps back', () => {
    const shift = { kind: 'open', from: 't1', to: 't2' } as const;
    expect(pageMotion(shift, 't2', 't2')).toBe('slide');
    expect(pageMotion(shift, 't2', 't1')).toBe('back');
    expect(pageMotion(shift, 't2', 't3')).toBeNull();
  });

  it('brings the page before forward again when "back" closed the tab over it', () => {
    const shift = { kind: 'return', to: 't1' } as const;
    expect(pageMotion(shift, 't1', 't1')).toBe('forward');
    expect(pageMotion(shift, 't1', 't3')).toBeNull();
  });

  it('moves nothing without a shift, or once another tab is in front', () => {
    expect(pageMotion(null, 't1', 't1')).toBeNull();
    const shift = { kind: 'open', from: 't1', to: 't2' } as const;
    expect(pageMotion(shift, 't3', 't2')).toBeNull();
    expect(pageMotion(shift, 't3', 't1')).toBeNull();
    expect(pageMotion(shift, null, 't1')).toBeNull();
  });

  it("finds the tab for a site's page: the one on that page, else one on the same site", () => {
    let s = openRoot(EMPTY_TABS, 'https://a.example/');
    s = openRoot(s, 'https://a.example/room/3');
    s = openRoot(s, 'http://a.example/');
    expect(siteTab(s, 'https://a.example/room/3')?.url).toBe('https://a.example/room/3');
    expect(siteTab(s, 'https://A.example/other')?.url).toBe('https://a.example/');
    expect(siteTab(s, 'http://a.example/x')?.url).toBe('http://a.example/');
    expect(siteTab(s, 'https://b.example/')).toBeNull();
    expect(siteTab(s, 'about:blank')).toBeNull();
  });
});
