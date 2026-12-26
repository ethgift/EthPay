/**
 * A bookmark's icon looked for while the phone was offline (found on the owner's phone, 2026-12-17): the look reached
 * no site, so it does not count as made; the tile looks again once the app is online. A site that answered with no
 * usable icon is still not asked again from a tile (audit R2-L11), and the "looked for" mark is still written before
 * anything is fetched (audit R2-L6).
 */
import { base64 } from '@scure/base';

import { writePng } from '@/core/image/png';
import { memoryDriver } from '@/store/settings/drivers';

import type { ImageDownload } from '../downloadImage';

type Mods = {
  refreshSiteIcon: typeof import('../siteMetaState').refreshSiteIcon;
  getSiteMeta: typeof import('../siteMetaState').getSiteMeta;
  rememberSiteName: typeof import('../siteMetaState').rememberSiteName;
  download: jest.Mock<Promise<ImageDownload>, [string, { maxBytes: number; source?: string }]>;
  /** Whether the phone reaches the internet (phoneOnline), as found after a look that reached no site. */
  online: jest.Mock<Promise<boolean>, []>;
};

/** Fresh modules over `driver` (a fresh start of the app when the driver is kept), with the download mocked. */
function load(driver = memoryDriver()): Mods & { driver: ReturnType<typeof memoryDriver> } {
  let mods!: Mods;
  jest.isolateModules(() => {
    const download = jest.fn<Promise<ImageDownload>, [string, { maxBytes: number; source?: string }]>(async () => OFFLINE);
    jest.doMock('../appDriver', () => ({ driverPersists: () => true, appDriver: () => driver }));
    jest.doMock('../downloadImage', () => ({ downloadImageResult: download }));
    const online = jest.fn<Promise<boolean>, []>(async () => true);
    jest.doMock('../phoneOnline', () => ({ phoneOnline: online }));
    const state = jest.requireActual('../siteMetaState') as typeof import('../siteMetaState');
    mods = { refreshSiteIcon: state.refreshSiteIcon, getSiteMeta: state.getSiteMeta, rememberSiteName: state.rememberSiteName, download, online };
  });
  return { ...mods, driver };
}

const OFFLINE: ImageDownload = { bytes: null, unreached: true };
const NOTHING: ImageDownload = { bytes: null, unreached: false };
const ICON: ImageDownload = { bytes: writePng({ width: 16, height: 16, data: new Uint8Array(16 * 16 * 4).fill(255) }), unreached: false };

const SITE = 'https://app.uniswap.org';
const T0 = 1_800_000_000_000;
const MINUTE = 60_000;

describe('a bookmark looked for while offline', () => {
  it('looks again once online, and keeps the icon', async () => {
    const { refreshSiteIcon, getSiteMeta, download } = load();
    download.mockResolvedValue(OFFLINE);
    await refreshSiteIcon(SITE, undefined, T0);
    expect(download).toHaveBeenCalledTimes(2); // apple-touch-icon.png, favicon.ico: neither reached
    // Not counted as looked for.
    expect(getSiteMeta(SITE)).toMatchObject({ icon: null, at: 0 });

    // Drawn again at once (another tile, a re-render): not tried again within the minute, so an offline phone is
    // not kept trying.
    download.mockClear();
    await refreshSiteIcon(SITE, undefined, T0 + 10_000);
    expect(download).not.toHaveBeenCalled();

    // Drawn again later, online now: looked for, and the icon is kept.
    download.mockResolvedValue(ICON);
    await refreshSiteIcon(SITE, undefined, T0 + MINUTE + 1);
    expect(download).toHaveBeenCalledTimes(1);
    expect(getSiteMeta(SITE)).toMatchObject({ at: T0 + MINUTE + 1 });
    expect(getSiteMeta(SITE)?.icon).toMatch(/^data:image\/png;base64,/);

    // Found: never fetched again for a tile (R2-L11).
    download.mockClear();
    await refreshSiteIcon(SITE, undefined, T0 + 90 * 86_400_000);
    expect(download).not.toHaveBeenCalled();
  });

  it('stays not looked for while offline', async () => {
    const { refreshSiteIcon, getSiteMeta, download } = load();
    for (const min of [0, 1, 11]) await refreshSiteIcon(SITE, undefined, T0 + min * MINUTE);
    expect(download).toHaveBeenCalledTimes(6);
    expect(getSiteMeta(SITE)?.at).toBe(0);
  });

  it('keeps the page\'s own look as it was when that one reached no site', async () => {
    const { refreshSiteIcon, getSiteMeta, download } = load();
    download.mockResolvedValue(NOTHING);
    await refreshSiteIcon(SITE, [], T0);
    expect(getSiteMeta(SITE)).toMatchObject({ at: T0, guessed: true });
    download.mockResolvedValue(OFFLINE);
    const link = { href: `${SITE}/icon-192.png`, rel: 'icon', sizes: '192x192', type: '' };
    await refreshSiteIcon(SITE, [link], T0 + 8 * 86_400_000);
    expect(download).toHaveBeenCalledTimes(5);
    // Put back as it was: the page asks again, with its better link, next time it is open.
    expect(getSiteMeta(SITE)).toMatchObject({ at: T0, guessed: true });
  });
});

describe('a site that never answers (audit A4-L43)', () => {
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;

  it('is asked after growing waits, then once a week: not at every look at the home', async () => {
    const { refreshSiteIcon, download } = load();
    const looks: number[] = [];
    let now = T0;
    download.mockImplementation(async (url) => {
      if (url.endsWith('/favicon.ico')) looks.push(now - T0);
      return OFFLINE;
    });
    // The home shown every ten seconds for the first quarter of an hour, then every half hour, for 30 days.
    for (; now < T0 + 15 * MINUTE; now += 10_000) await refreshSiteIcon(SITE, undefined, now);
    for (; now < T0 + 30 * DAY; now += 30 * MINUTE) await refreshSiteIcon(SITE, undefined, now);
    // 1 minute, 10 minutes, 1 hour, 1 day, then 7 days.
    expect(looks).toHaveLength(9);
    expect(looks[1]).toBe(MINUTE);
    expect(looks[2] - looks[1]).toBe(10 * MINUTE);
    for (const [n, wait] of [[3, HOUR], [4, DAY], [5, 7 * DAY], [6, 7 * DAY], [7, 7 * DAY], [8, 7 * DAY]]) {
      expect(looks[n] - looks[n - 1]).toBeGreaterThanOrEqual(wait);
      expect(looks[n] - looks[n - 1]).toBeLessThan(wait + HOUR);
    }
  });

  it('the wait outlasts a restart of the app, and a name kept meanwhile', async () => {
    const first = load();
    await first.refreshSiteIcon(SITE, undefined, T0);
    await first.refreshSiteIcon(SITE, undefined, T0 + 2 * MINUTE);
    const next = load(first.driver);
    next.rememberSiteName(SITE, 'Uniswap');
    await next.refreshSiteIcon(SITE, undefined, T0 + 5 * MINUTE);
    expect(next.download).not.toHaveBeenCalled();
    await next.refreshSiteIcon(SITE, undefined, T0 + 13 * MINUTE);
    expect(next.download).toHaveBeenCalledTimes(2);
  });

  it("the site's own page, opened, does not wait a week: a minute is enough", async () => {
    const { refreshSiteIcon, getSiteMeta, download } = load();
    let now = T0;
    for (const wait of [0, MINUTE, 10 * MINUTE, HOUR, DAY]) await refreshSiteIcon(SITE, undefined, (now += wait));
    download.mockClear();
    download.mockResolvedValue(ICON);
    await refreshSiteIcon(SITE, undefined, now + 2 * MINUTE);
    expect(download).not.toHaveBeenCalled();
    await refreshSiteIcon(SITE, [], now + 2 * MINUTE);
    expect(getSiteMeta(SITE)?.icon).toMatch(/^data:image\/png;base64,/);
  });

  it('a site that answers once starts the count anew', async () => {
    const { refreshSiteIcon, getSiteMeta, download } = load();
    await refreshSiteIcon(SITE, undefined, T0);
    expect(getSiteMeta(SITE)?.missed).toEqual({ n: 1, at: T0, told: true });
    download.mockResolvedValue(NOTHING);
    await refreshSiteIcon(SITE, undefined, T0 + 2 * MINUTE);
    expect(getSiteMeta(SITE)?.missed).toBeUndefined();
  });
});

describe('the phone reaches nothing at all (the owner\'s iPhone, 2026-12-24)', () => {
  it('its looks do not make the wait grow: a minute after the connection is back, the icon comes', async () => {
    const { refreshSiteIcon, getSiteMeta, download, online } = load();
    online.mockResolvedValue(false);
    let now = T0;
    for (; now < T0 + 2 * 60 * MINUTE; now += 20_000) await refreshSiteIcon(SITE, undefined, now);
    expect(getSiteMeta(SITE)?.missed?.n).toBe(0);
    // Once a minute at most, all the same.
    expect(download.mock.calls.length / 2).toBeLessThanOrEqual(121);
    download.mockResolvedValue(ICON);
    await refreshSiteIcon(SITE, undefined, now + MINUTE);
    expect(getSiteMeta(SITE)?.icon).toMatch(/^data:image\/png;base64,/);
  });

  it('keeps the count of a site that was silent while the phone was online (A4-L43)', async () => {
    const { refreshSiteIcon, getSiteMeta, online } = load();
    for (const min of [0, 2, 15]) await refreshSiteIcon(SITE, undefined, T0 + min * MINUTE);
    expect(getSiteMeta(SITE)?.missed?.n).toBe(3);
    online.mockResolvedValue(false);
    await refreshSiteIcon(SITE, undefined, T0 + 80 * MINUTE);
    expect(getSiteMeta(SITE)?.missed).toMatchObject({ n: 3, at: T0 + 80 * MINUTE });
  });

  it('is put back as not made before the internet is asked after: an app closed right then loses nothing', async () => {
    const first = load();
    first.online.mockImplementation(() => new Promise<boolean>(() => {}));
    void first.refreshSiteIcon(SITE, undefined, T0);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(first.online).toHaveBeenCalledTimes(1);
    const next = load(first.driver);
    next.download.mockResolvedValue(ICON);
    await next.refreshSiteIcon(SITE, undefined, T0 + 2 * MINUTE);
    expect(next.getSiteMeta(SITE)?.icon).not.toBeNull();
  });

  it('a count kept by an app that could not tell starts anew: looks made offline may have grown it to a week', async () => {
    const { refreshSiteIcon, getSiteMeta, download, driver } = load();
    driver.set(`site.v1:${SITE}`, JSON.stringify({ name: null, icon: null, bleed: false, guessed: true, at: 0, missed: { n: 5, at: T0 }, v: 3 }));
    download.mockResolvedValue(ICON);
    await refreshSiteIcon(SITE, undefined, T0 + 2 * MINUTE);
    expect(getSiteMeta(SITE)?.icon).not.toBeNull();
  });

  it('does not ask whether the phone is online when the site answered', async () => {
    const { refreshSiteIcon, download, online } = load();
    download.mockResolvedValue(NOTHING);
    await refreshSiteIcon(SITE, undefined, T0);
    expect(online).not.toHaveBeenCalled();
  });
});

describe('a site that answered with no usable icon (R2-L11 kept)', () => {
  it('is not asked again from a tile', async () => {
    const { refreshSiteIcon, getSiteMeta, download } = load();
    download.mockResolvedValue(NOTHING); // a 404, a redirect, too large, not a picture
    await refreshSiteIcon(SITE, undefined, T0);
    expect(download).toHaveBeenCalledTimes(2);
    expect(getSiteMeta(SITE)).toMatchObject({ icon: null, at: T0 });
    download.mockClear();
    for (const later of [T0 + MINUTE + 1, T0 + 2 * 86_400_000, T0 + 90 * 86_400_000]) await refreshSiteIcon(SITE, undefined, later);
    expect(download).not.toHaveBeenCalled();
  });

  it('counts as looked for when one place answered and another was not reached', async () => {
    const { refreshSiteIcon, getSiteMeta, download } = load();
    download.mockResolvedValueOnce(OFFLINE).mockResolvedValueOnce(NOTHING);
    await refreshSiteIcon(SITE, undefined, T0);
    expect(getSiteMeta(SITE)?.at).toBe(T0);
    download.mockClear();
    await refreshSiteIcon(SITE, undefined, T0 + 2 * MINUTE);
    expect(download).not.toHaveBeenCalled();
  });
});

describe('R2-L6 kept: the mark is written before anything is fetched', () => {
  it('a look that never came back (the app brought down) is not made again at the next start', async () => {
    const first = load();
    first.download.mockImplementation(() => new Promise<ImageDownload>(() => {}));
    void first.refreshSiteIcon(SITE, undefined, T0);
    await Promise.resolve();
    expect(first.download).toHaveBeenCalledTimes(1);
    // Marked on the device already, while the download is still on its way.
    expect(JSON.parse(first.driver.get(`site.v1:${SITE}`) ?? '{}')).toMatchObject({ at: T0 });

    // The app starts again over the same storage: the tile asks for nothing.
    const next = load(first.driver);
    await next.refreshSiteIcon(SITE, undefined, T0 + 5 * MINUTE);
    expect(next.download).not.toHaveBeenCalled();
  });
});

describe('entries kept by the app before 2026-12-17 (the owner\'s phone)', () => {
  /** As that app kept a look made offline: marked as made, with no icon (v 2, no word of the network). */
  const OLD = { name: null, icon: null, bleed: false, guessed: true, at: T0 - 86_400_000, v: 2 };

  it('a bookmark with no icon looks once more, keeps the icon, and then not again', async () => {
    const { refreshSiteIcon, getSiteMeta, download, driver } = load();
    driver.set(`site.v1:${SITE}`, JSON.stringify(OLD));
    expect(getSiteMeta(SITE)?.at).toBe(0);
    download.mockResolvedValue(ICON);
    await refreshSiteIcon(SITE, undefined, T0);
    expect(download).toHaveBeenCalledTimes(1);
    expect(getSiteMeta(SITE)?.icon).toMatch(/^data:image\/png;base64,/);
    expect(JSON.parse(driver.get(`site.v1:${SITE}`) ?? '{}')).toMatchObject({ at: T0, v: 3 });

    // The next start reads what this app wrote: nothing more is fetched for the tile.
    const next = load(driver);
    await next.refreshSiteIcon(SITE, undefined, T0 + 90 * 86_400_000);
    expect(next.download).not.toHaveBeenCalled();
  });

  it('looked once more and the site answered with no icon: not again (R2-L11)', async () => {
    const { refreshSiteIcon, download, driver } = load();
    driver.set(`site.v1:${SITE}`, JSON.stringify(OLD));
    download.mockResolvedValue(NOTHING);
    await refreshSiteIcon(SITE, undefined, T0);
    expect(download).toHaveBeenCalledTimes(2);
    const next = load(driver);
    await next.refreshSiteIcon(SITE, undefined, T0 + 2 * MINUTE);
    expect(next.download).not.toHaveBeenCalled();
  });

  it('a look once more that never came back (the app brought down) is not made again (R2-L6)', async () => {
    const first = load();
    first.driver.set(`site.v1:${SITE}`, JSON.stringify(OLD));
    first.download.mockImplementation(() => new Promise<ImageDownload>(() => {}));
    void first.refreshSiteIcon(SITE, undefined, T0);
    await Promise.resolve();
    expect(first.download).toHaveBeenCalledTimes(1);
    const next = load(first.driver);
    await next.refreshSiteIcon(SITE, undefined, T0 + 5 * MINUTE);
    expect(next.download).not.toHaveBeenCalled();
  });

  it('one that has its icon is kept as it is, and not looked for', async () => {
    const { refreshSiteIcon, getSiteMeta, download, driver } = load();
    const icon = `data:image/png;base64,${base64.encode(ICON.bytes!)}`;
    driver.set(`site.v1:${SITE}`, JSON.stringify({ ...OLD, icon }));
    expect(getSiteMeta(SITE)).toMatchObject({ icon, at: OLD.at });
    await refreshSiteIcon(SITE, undefined, T0);
    expect(download).not.toHaveBeenCalled();
  });
});
