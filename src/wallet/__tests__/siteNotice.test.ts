import { currentSiteNotices as notices, dropSiteNotice, openSite, pushSiteNotice, resetSiteNotice, setSiteOpener, SITE_NOTICE_EVERY, SITE_NOTICE_STAYS } from '../siteNotice';

const A = 'https://a.example';
const B = 'https://b.example';
const C = 'https://c.example';
const from = (origin: string, title: string) => ({ origin, url: `${origin}/room`, tab: 't1', title, body: '' });

describe('siteNotice', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetSiteNotice();
  });
  afterEach(() => jest.useRealTimers());

  it("shows a site's notice for a while, then takes it away", () => {
    expect(pushSiteNotice(from(A, 'hello'), 0)).toBe(true);
    expect(notices().map((n) => n.title)).toEqual(['hello']);
    jest.advanceTimersByTime(SITE_NOTICE_STAYS - 1);
    expect(notices()).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(notices()).toHaveLength(0);
  });

  it('hears a site only so often, and shows its newest in place of its last', () => {
    expect(pushSiteNotice(from(A, 'one'), 0)).toBe(true);
    expect(pushSiteNotice(from(A, 'two'), SITE_NOTICE_EVERY - 1)).toBe(false);
    expect(notices().map((n) => n.title)).toEqual(['one']);
    expect(pushSiteNotice(from(A, 'three'), SITE_NOTICE_EVERY)).toBe(true);
    expect(notices().map((n) => n.title)).toEqual(['three']);
    // The one it replaced does not take the new one away when its own time is up.
    jest.advanceTimersByTime(SITE_NOTICE_STAYS - 1);
    expect(notices()).toHaveLength(1);
  });

  it('keeps two sites at most, the newest last', () => {
    pushSiteNotice(from(A, 'a'), 0);
    pushSiteNotice(from(B, 'b'), 0);
    pushSiteNotice(from(C, 'c'), 0);
    expect(notices().map((n) => n.title)).toEqual(['b', 'c']);
    dropSiteNotice(notices()[0].key);
    expect(notices().map((n) => n.title)).toEqual(['c']);
  });

  it('goes to the page through the browser when it is up, else through the root', () => {
    const root = { busy: () => false, show: jest.fn() };
    const browser = { busy: () => false, show: jest.fn() };
    const closeSheet = jest.fn();
    openSite({ url: `${A}/room` }, { closeSheet });
    expect(closeSheet).not.toHaveBeenCalled();
    setSiteOpener('root', root);
    openSite({ url: `${A}/room`, tab: 't1' }, { closeSheet });
    expect(root.show).toHaveBeenCalledWith({ url: `${A}/room`, tab: 't1' });
    expect(closeSheet).toHaveBeenCalledTimes(1);
    setSiteOpener('browser', browser);
    openSite({ url: `${A}/room` });
    expect(browser.show).toHaveBeenCalledTimes(1);
    expect(root.show).toHaveBeenCalledTimes(1);
  });

  it('does not disturb a browser that is waiting for an answer', () => {
    const browser = { busy: () => true, show: jest.fn() };
    const closeSheet = jest.fn();
    setSiteOpener('browser', browser);
    openSite({ url: `${A}/room` }, { closeSheet });
    expect(browser.show).not.toHaveBeenCalled();
    expect(closeSheet).not.toHaveBeenCalled();
  });
});
