/**
 * Audit R2-L11: the app fetches a site's icon only while the site's page is open, and once for a bookmark never
 * looked for; never again for a tile after a failure; no redirect followed, no browser's name sent.
 */
import { downloadImageResult } from '../downloadImage';
import { refreshSiteIcon } from '../siteMetaState';

jest.mock('../appDriver', () => {
  const { memoryDriver: make } = jest.requireActual('@/store/settings/drivers');
  const d = make();
  return { driverPersists: () => false, appDriver: () => d };
});
// The site answered, with no picture.
jest.mock('../downloadImage', () => ({ downloadImageResult: jest.fn(async () => ({ bytes: null, unreached: false })) }));
const download = downloadImageResult as jest.MockedFunction<typeof downloadImageResult>;

const DAY = 86_400_000;

beforeEach(() => download.mockClear());

describe('R2-L11: when the app asks a site for its icon', () => {
  it('a tile (no page open) asks once for a site never looked for, and never again after a failure', async () => {
    const site = 'https://tile-once.example.org';
    await refreshSiteIcon(site, undefined, 1_000);
    expect(download).toHaveBeenCalledTimes(2); // apple-touch-icon.png, favicon.ico
    download.mockClear();
    for (const later of [1_000 + 2 * DAY, 1_000 + 8 * DAY, 1_000 + 90 * DAY]) await refreshSiteIcon(site, undefined, later);
    expect(download).not.toHaveBeenCalled();
  });

  it('the open page asks again only after a week, or at once with better places than the usual two', async () => {
    const site = 'https://page-week.example.org';
    await refreshSiteIcon(site, [], 1_000);
    expect(download).toHaveBeenCalledTimes(2);
    download.mockClear();
    await refreshSiteIcon(site, [], 1_000 + 2 * DAY);
    expect(download).not.toHaveBeenCalled();
    await refreshSiteIcon(site, [{ href: 'https://cdn.example.org/192.png', rel: 'icon', sizes: '192x192', type: '' }], 1_000 + 2 * DAY);
    expect(download.mock.calls.map(([u]) => u)).toEqual(['https://cdn.example.org/192.png', `${site}/apple-touch-icon.png`, `${site}/favicon.ico`]);
    download.mockClear();
    await refreshSiteIcon(site, [{ href: 'https://cdn.example.org/192.png', rel: 'icon', sizes: '192x192', type: '' }], 1_000 + 3 * DAY);
    expect(download).not.toHaveBeenCalled();
    await refreshSiteIcon(site, [], 1_000 + 2 * DAY + 8 * DAY);
    expect(download).toHaveBeenCalled();
  });

  it('asks without a browser name', async () => {
    await refreshSiteIcon('https://no-agent.example.org', [], 1_000);
    for (const call of download.mock.calls) expect(call[1]).toEqual({ maxBytes: expect.any(Number) });
  });
});

describe('R2-L11: downloadImage follows no redirect', () => {
  const real = jest.requireActual('../downloadImage') as typeof import('../downloadImage');
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    globalThis.fetch = fetchMock as never;
  });

  it("tells fetch to refuse redirects, sends no cookie and no User-Agent", async () => {
    fetchMock.mockRejectedValue(new TypeError('Redirect is not allowed'));
    expect(await real.downloadImage('https://cdn.example.org/x.png', { maxBytes: 1000 })).toBeNull();
    // A redirect is the site's answer: not taken for a lost connection, so not asked again from a tile.
    expect(await real.downloadImageResult('https://cdn.example.org/x.png', { maxBytes: 1000 })).toEqual({ bytes: null, unreached: false });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.redirect).toBe('error');
    expect(init.credentials).toBe('omit');
    expect(Object.keys(init.headers as Record<string, string>).map((k) => k.toLowerCase())).not.toContain('user-agent');
  });

  it('gives nothing when a fetch that cannot refuse a redirect ended up on another host', async () => {
    fetchMock.mockResolvedValue({ ok: true, redirected: false, url: 'http://filesystem.local/data/x.png', blob: async () => ({ size: 3 }) });
    expect(await real.downloadImage('https://cdn.example.org/x.png', { maxBytes: 1000 })).toBeNull();
    fetchMock.mockResolvedValue({ ok: true, redirected: true, url: 'https://cdn.example.org/y.png', blob: async () => ({ size: 3 }) });
    expect(await real.downloadImage('https://cdn.example.org/x.png', { maxBytes: 1000 })).toBeNull();
  });
});
