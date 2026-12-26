/**
 * How often a page may rename its tab. A page sets its title as often as it likes (a clock, an unread count), and each
 * new name redraws the browser screen and its tab tree, so each tab has its own small budget, apart from the site
 * name's (audit A2-L27 `metaSeen`) and the tab's messages (A2-L45), which are left as they are: four names at once,
 * then one every ten seconds. A name that comes past the budget is held, and only the latest one held is given when
 * the budget allows. What a page says is never trusted here; `give` checks again that the tab is still on that site.
 */
export const TITLE_BURST = 4;
export const TITLE_EVERY_MS = 10_000;

type Held = { title: string; site: string };
type Timer = ReturnType<typeof setTimeout>;
type TabBudget = { tokens: number; at: number; held: Held | null; timer: Timer | null };
/** The timers it uses: the global ones, or a test's. */
export type GateTimers = { set: (f: () => void, ms: number) => Timer; clear: (t: Timer) => void };
const GLOBAL_TIMERS: GateTimers = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t) };

export type TitleGate = {
  /** A name the page at `site` gave to tab `tabId`: given now, or held until the budget allows. */
  offer(tabId: string, title: string, site: string): void;
  /** What is held for the tab is dropped (its document changed); its budget stays, so moving on gives no new one. */
  forget(tabId: string): void;
  /** Everything is dropped (the screen leaves). */
  clear(): void;
};

export function createTitleGate(give: (tabId: string, title: string, site: string) => void, now: () => number, timers: GateTimers = GLOBAL_TIMERS): TitleGate {
  const tabs = new Map<string, TabBudget>();
  const refill = (b: TabBudget, t: number) => {
    if (b.tokens >= TITLE_BURST) {
      b.at = t;
      return;
    }
    const n = Math.floor((t - b.at) / TITLE_EVERY_MS);
    if (n <= 0) return;
    b.tokens = Math.min(TITLE_BURST, b.tokens + n);
    b.at = b.tokens >= TITLE_BURST ? t : b.at + n * TITLE_EVERY_MS;
  };
  const wait = (tabId: string, b: TabBudget, t: number) => {
    b.timer = timers.set(() => {
      b.timer = null;
      const at = now();
      refill(b, at);
      const h = b.held;
      if (!h) return;
      if (b.tokens < 1) return wait(tabId, b, at);
      b.held = null;
      b.tokens -= 1;
      give(tabId, h.title, h.site);
    }, Math.max(0, b.at + TITLE_EVERY_MS - t));
  };
  return {
    offer(tabId, title, site) {
      const t = now();
      let b = tabs.get(tabId);
      if (!b) {
        // Closed tabs are not told here: once there are many, a tab whose budget is whole again is the same as none.
        if (tabs.size >= 64) {
          for (const [id, x] of tabs) {
            refill(x, t);
            if (!x.timer && x.tokens >= TITLE_BURST) tabs.delete(id);
          }
        }
        b = { tokens: TITLE_BURST, at: t, held: null, timer: null };
        tabs.set(tabId, b);
      }
      refill(b, t);
      if (b.timer) {
        b.held = { title, site };
        return;
      }
      if (b.tokens >= 1) {
        b.tokens -= 1;
        give(tabId, title, site);
        return;
      }
      b.held = { title, site };
      wait(tabId, b, t);
    },
    forget(tabId) {
      const b = tabs.get(tabId);
      if (!b) return;
      if (b.timer) timers.clear(b.timer);
      b.timer = null;
      b.held = null;
    },
    clear() {
      tabs.forEach((b) => b.timer && timers.clear(b.timer));
      tabs.clear();
    },
  };
}
