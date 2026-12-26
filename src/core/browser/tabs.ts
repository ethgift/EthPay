/**
 * The browser's open tabs, as a tree of two levels (3-1 ブラウザ).
 *
 * A page opened from the browser's home (the search field, a bookmark, a
 * recent site) or from a link elsewhere in the app starts a tree: it is a
 * root. A page that a link opens "in a new tab" hangs under the root of
 * the page it was opened from. There is no third level: a tab opened from
 * a child is its sibling.
 *
 * Closing a root closes its whole tree. Each tab remembers when it was
 * last shown, so a tree can say which of its tabs were looked at most
 * recently (−1, −2…), and closing the tab in front goes back to the one
 * before it.
 */
export type BrowserTab = {
  id: string;
  /** The root this tab hangs under; null for a root. */
  parent: string | null;
  /** Where the tab is now: the page that was loaded (audit M5). Every name, lock, warning and connection is its. */
  url: string;
  /** Where it is going, on another site, until that page has loaded. Shown greyed, never as the site. */
  pending?: string;
  /** The page's own title; empty until the page has given one. */
  title: string;
  /** When it was last in front: larger is later. A counter, not a time. */
  seen: number;
};

export type BrowserTabs = {
  /** In the order they were opened. */
  tabs: BrowserTab[];
  /** The tab in front. */
  current: string | null;
  /** The last `seen` given out. */
  clock: number;
  /** The number the next tab's id is made of. */
  next: number;
};

export const TAB_LIMITS = {
  /** Tabs in all. A page that keeps asking for new tabs cannot fill the phone. */
  total: 40,
  /** Tabs under one root, the root itself not counted. */
  children: 12,
  /** Pages kept loaded at once; a tab beyond this loads again when it is shown. */
  alive: 4,
} as const;

export const EMPTY_TABS: BrowserTabs = { tabs: [], current: null, clock: 0, next: 1 };

const find = (s: BrowserTabs, id: string | null): BrowserTab | null => (id ? (s.tabs.find((x) => x.id === id) ?? null) : null);

/** The tab in front, if any. */
export function currentTab(s: BrowserTabs): BrowserTab | null {
  return find(s, s.current);
}

export function tabById(s: BrowserTabs, id: string | null): BrowserTab | null {
  return find(s, id);
}

/** The open tab to show for a page of a site: the one on that very page, else one on the same site (scheme, host and port). */
export function siteTab(s: BrowserTabs, url: string): BrowserTab | null {
  const site = (u: string) => /^(https?:\/\/[^/?#]+)/i.exec(u)?.[1].toLowerCase() ?? null;
  const origin = site(url);
  if (!origin) return null;
  return s.tabs.find((t) => t.url === url) ?? s.tabs.find((t) => site(t.url) === origin) ?? null;
}

/** The root of the tree a tab is in (itself, for a root). */
export function rootOf(s: BrowserTabs, id: string): string | null {
  const tab = find(s, id);
  return tab ? (tab.parent ?? tab.id) : null;
}

function add(s: BrowserTabs, parent: string | null, url: string, after: number): BrowserTabs {
  const clock = s.clock + 1;
  const tab: BrowserTab = { id: `t${s.next}`, parent, url, title: '', seen: clock };
  const tabs = [...s.tabs.slice(0, after), tab, ...s.tabs.slice(after)];
  return { tabs, current: tab.id, clock, next: s.next + 1 };
}

/**
 * A page opened from the browser's home or from elsewhere in the app: a
 * new tree, in front. At the limit, the root looked at longest ago is
 * closed with its tree to make room. The new tree goes under the others,
 * or, for a bookmark picked in the panel of open tabs, on top of them
 * (`first`), where it is seen at once.
 */
export function openRoot(s: BrowserTabs, url: string, where: 'last' | 'first' = 'last'): BrowserTabs {
  let state = s;
  while (state.tabs.length >= TAB_LIMITS.total) {
    const roots = state.tabs.filter((x) => x.parent === null);
    const oldest = roots.reduce((a, b) => (treeSeen(state, a.id) <= treeSeen(state, b.id) ? a : b));
    state = closeTab(state, oldest.id);
  }
  return add(state, null, url, where === 'first' ? 0 : state.tabs.length);
}

/** When any tab of a tree was last in front. */
function treeSeen(s: BrowserTabs, root: string): number {
  return Math.max(...s.tabs.filter((x) => x.id === root || x.parent === root).map((x) => x.seen));
}

/**
 * A page that a link in tab `from` opened in a new tab: a child of the
 * root of `from`'s tree, in front. Null when there is no such tab or the
 * tree or the browser is full: the page then opens in the tab it came
 * from.
 */
export function openChild(s: BrowserTabs, from: string, url: string): BrowserTabs | null {
  const root = rootOf(s, from);
  if (!root) return null;
  if (s.tabs.length >= TAB_LIMITS.total) return null;
  const family = s.tabs.filter((x) => x.parent === root);
  if (family.length >= TAB_LIMITS.children) return null;
  // After the last tab of its tree, so the list stays in the order of opening within a tree.
  const last = family.length ? family[family.length - 1].id : root;
  const at = s.tabs.findIndex((x) => x.id === last) + 1;
  return add(s, root, url, at);
}

/** Bring a tab to the front. */
export function selectTab(s: BrowserTabs, id: string): BrowserTabs {
  if (!find(s, id) || s.current === id) return s;
  const clock = s.clock + 1;
  return { ...s, clock, current: id, tabs: s.tabs.map((x) => (x.id === id ? { ...x, seen: clock } : x)) };
}

/** Where a tab is now, and what its page calls itself. */
export function updateTab(s: BrowserTabs, id: string, change: { url?: string; title?: string; pending?: string | null }): BrowserTabs {
  const tab = find(s, id);
  if (!tab) return s;
  const url = change.url ?? tab.url;
  const title = change.title ?? tab.title;
  const pending = change.pending === undefined ? tab.pending : (change.pending ?? undefined);
  if (url === tab.url && title === tab.title && pending === tab.pending) return s;
  return {
    ...s,
    tabs: s.tabs.map((x) => {
      if (x.id !== id) return x;
      const { pending: _was, ...rest } = x;
      return pending === undefined ? { ...rest, url, title } : { ...rest, url, title, pending };
    }),
  };
}

/**
 * Close a tab; a root takes its whole tree with it. When the tab in front
 * goes, the one in front becomes the tab of the same tree looked at last
 * before it, or else the tab looked at last of all.
 */
export function closeTab(s: BrowserTabs, id: string): BrowserTabs {
  const tab = find(s, id);
  if (!tab) return s;
  const root = tab.parent ?? tab.id;
  const tabs = s.tabs.filter((x) => x.id !== id && (tab.parent !== null || x.parent !== id));
  if (tabs.some((x) => x.id === s.current)) return { ...s, tabs };
  const latest = (list: BrowserTab[]) => (list.length ? list.reduce((a, b) => (a.seen >= b.seen ? a : b)) : null);
  const next = latest(tabs.filter((x) => x.id === root || x.parent === root)) ?? latest(tabs);
  if (!next) return { ...s, tabs, current: null };
  // The tab that comes to the front has now been seen: it is the latest of its tree again.
  const clock = s.clock + 1;
  return { ...s, clock, current: next.id, tabs: tabs.map((x) => (x.id === next.id ? { ...x, seen: clock } : x)) };
}

export type TabRow = {
  tab: BrowserTab;
  /** The tab in front. */
  current: boolean;
  /**
   * How long ago it was in front, counted within its tree: 1 for the tab
   * of the tree looked at last (the tab in front not counted), 2 for the
   * one before it… Null for the tab in front. Shown as −1, −2.
   */
  ago: number | null;
};

export type TabTree = { root: TabRow; children: TabRow[] };

/** The open tabs as their trees, each in the order its tabs were opened. */
export function tabTrees(s: BrowserTabs): TabTree[] {
  return s.tabs
    .filter((x) => x.parent === null)
    .map((root) => {
      const family = s.tabs.filter((x) => x.id === root.id || x.parent === root.id);
      const others = family.filter((x) => x.id !== s.current).sort((a, b) => b.seen - a.seen);
      const row = (tab: BrowserTab): TabRow => {
        const current = tab.id === s.current;
        return { tab, current, ago: current ? null : others.indexOf(tab) + 1 };
      };
      return { root: row(root), children: family.filter((x) => x.id !== root.id).map(row) };
    });
}

/**
 * Which tabs keep their page loaded: those already loaded that still
 * exist, and the tab in front, but no more than the limit; the ones
 * looked at longest ago are let go first. The tab in front always stays.
 */
export function aliveTabs(alive: readonly string[], s: BrowserTabs, limit: number = TAB_LIMITS.alive): string[] {
  const ids = alive.filter((id) => find(s, id));
  if (s.current && find(s, s.current) && !ids.includes(s.current)) ids.push(s.current);
  if (ids.length <= limit) return ids;
  const keep = new Set(
    [...ids]
      .sort((a, b) => (find(s, b)?.seen ?? 0) - (find(s, a)?.seen ?? 0))
      .slice(0, Math.max(1, limit)),
  );
  return ids.filter((id) => keep.has(id));
}

/**
 * How the tab in front came to be there, when that is shown by a movement
 * of its own: a link opened it in a new tab (`open`: it slides in over
 * the page it came from, which steps back), or the tab in front was
 * closed by "back" (`return`: the one before it comes forward again).
 * Moving on within a tab, and picking a tab in the panel, show no such
 * movement: that is how the two are told apart.
 */
export type TabShift = { kind: 'open'; from: string; to: string } | { kind: 'return'; to: string };

/** What one page does in a shift: slide in from the right, step back, come forward, or nothing. */
export type PageMotion = 'slide' | 'back' | 'forward' | null;

export function pageMotion(shift: TabShift | null, front: string | null, id: string): PageMotion {
  // Something else has come to the front since: the shift is over.
  if (!shift || shift.to !== front) return null;
  if (id === front) return shift.kind === 'open' ? 'slide' : 'forward';
  return shift.kind === 'open' && shift.from === id ? 'back' : null;
}
