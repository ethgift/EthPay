/**
 * Audit R2-L6: a site's icon (or a token's logo) compressed so that it inflates without end could bring the app
 * down, again at every start. The download now asks for the file as it is, refuses a size over the limit, reads
 * piece by piece and stops (dropping the connection) the moment the limit is passed; the "looked for" mark is
 * written before anything is fetched.
 */
import { memoryDriver } from '@/store/settings/drivers';

const CHUNK = 64 * 1024;
const LIMIT = 200_000;

/** A body that would go on for `chunks` pieces of 64 kB (640 MB by default): counts what was read of it. */
function endless(chunks = 10_000) {
  const piece = new Uint8Array(CHUNK);
  const s = { reads: 0, cancelled: false };
  const reader = {
    read: async () => {
      if (s.cancelled || s.reads >= chunks) return { done: true, value: undefined };
      s.reads++;
      return { done: false, value: piece };
    },
    cancel: async () => {
      s.cancelled = true;
    },
  };
  return { s, body: { getReader: () => reader } };
}

/** A response as expo/fetch gives one. `blob()` reads the whole body, as the native side would. */
function response(body: ReturnType<typeof endless>['body'] | null, headers: Record<string, string> = {}, status = 200) {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    redirected: false,
    url: 'https://icons.example.org/favicon.ico',
    headers: { get: (k: string) => h.get(k.toLowerCase()) ?? null },
    body,
    blob: async () => {
      let size = 0;
      const r = body!.getReader();
      for (;;) {
        const { done, value } = await r.read();
        if (done) break;
        size += (value as Uint8Array).length;
      }
      return { size };
    },
  };
}

const URL_ = 'https://icons.example.org/favicon.ico';
const fetchMock = jest.fn();
let signal: AbortSignal | undefined;

beforeEach(() => {
  fetchMock.mockReset();
  signal = undefined;
  globalThis.fetch = fetchMock as never;
});

function answer(res: ReturnType<typeof response>) {
  fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
    signal = init.signal ?? undefined;
    return res;
  });
}

describe('R2-L6: downloadImage keeps to its limit while reading', () => {
  const { downloadImage } = jest.requireActual('../downloadImage') as typeof import('../downloadImage');

  it('stops reading the moment the limit is passed, and drops the connection', async () => {
    const { s, body } = endless();
    answer(response(body));
    expect(await downloadImage(URL_, { maxBytes: LIMIT })).toBeNull();
    // 200 kB is passed with the 4th piece of 64 kB: nothing after it is asked for.
    expect(s.reads).toBe(Math.ceil((LIMIT + 1) / CHUNK));
    expect(s.cancelled).toBe(true);
    expect(signal?.aborted).toBe(true);
  });

  it('asks for the file as it is (no br, gzip or zstd)', async () => {
    answer(response(endless(1).body));
    await downloadImage(URL_, { maxBytes: LIMIT });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = Object.fromEntries(Object.entries(init.headers as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    expect(headers['accept-encoding']).toBe('identity');
    expect(init.redirect).toBe('error');
    expect(init.credentials).toBe('omit');
  });

  it('refuses a size over the limit without reading anything', async () => {
    const { s, body } = endless();
    answer(response(body, { 'Content-Length': String(LIMIT + 1) }));
    expect(await downloadImage(URL_, { maxBytes: LIMIT })).toBeNull();
    expect(s.reads).toBe(0);
    expect(signal?.aborted).toBe(true);
  });

  it('refuses an answer that says it is compressed anyway, without reading it', async () => {
    const { s, body } = endless();
    answer(response(body, { 'Content-Encoding': 'br' }));
    expect(await downloadImage(URL_, { maxBytes: LIMIT })).toBeNull();
    expect(s.reads).toBe(0);
  });

  it('drops the connection of an answer it does not read (an error page may be the bomb)', async () => {
    const { s, body } = endless();
    answer(response(body, {}, 404));
    expect(await downloadImage(URL_, { maxBytes: LIMIT })).toBeNull();
    expect(s.reads).toBe(0);
    expect(signal?.aborted).toBe(true);
  });

  it('refuses a body it cannot read piece by piece', async () => {
    answer(response(null));
    expect(await downloadImage(URL_, { maxBytes: LIMIT })).toBeNull();
  });

  it('puts together a file within the limit, from its pieces', async () => {
    const parts = [Uint8Array.of(1, 2, 3), Uint8Array.of(4), Uint8Array.of(5, 6)];
    const reader = { read: async () => (parts.length ? { done: false, value: parts.shift() } : { done: true }), cancel: async () => {} };
    answer(response({ getReader: () => reader } as never, { 'Content-Length': '6' }));
    expect(await downloadImage(URL_, { maxBytes: LIMIT })).toEqual(Uint8Array.of(1, 2, 3, 4, 5, 6));
    expect(signal?.aborted).toBe(false);
  });
});

describe("R2-L6: with modules/ethpay-guard's bounded read (Android)", () => {
  it('reads natively, with the limit, and never through fetch', async () => {
    const native = jest.fn(async () => Uint8Array.of(9, 9, 9));
    let downloadImage!: typeof import('../downloadImage').downloadImage;
    jest.isolateModules(() => {
      jest.doMock('../../../modules/ethpay-guard', () => ({ __esModule: true, default: { downloadImage: native } }));
      ({ downloadImage } = jest.requireActual('../downloadImage') as typeof import('../downloadImage'));
    });
    expect(await downloadImage(URL_, { maxBytes: LIMIT })).toEqual(Uint8Array.of(9, 9, 9));
    expect(native).toHaveBeenCalledWith(URL_, LIMIT, 8000);
    expect(fetchMock).not.toHaveBeenCalled();
    // What comes back over the limit is not taken either.
    native.mockResolvedValueOnce(new Uint8Array(LIMIT + 1));
    expect(await downloadImage(URL_, { maxBytes: LIMIT })).toBeNull();
    native.mockRejectedValueOnce(new Error('x'));
    expect(await downloadImage(URL_, { maxBytes: LIMIT })).toBeNull();
  });
});

describe('R2-L6: the mark is written before the look, so a crash is not made again at every start', () => {
  const driver = memoryDriver();
  jest.doMock('../appDriver', () => ({ appDriver: () => driver }));

  /** The modules as after a start of the app: same database, nothing in memory, and a download that never ends. */
  function start() {
    let mods!: { site: typeof import('../siteMetaState'); token: typeof import('../tokenIconState'); download: jest.Mock };
    jest.isolateModules(() => {
      const download = jest.fn(() => new Promise<never>(() => {}));
      jest.doMock('../downloadImage', () => ({ downloadImage: download, downloadImageResult: download }));
      mods = { site: jest.requireActual('../siteMetaState'), token: jest.requireActual('../tokenIconState'), download };
    });
    mods.token.provideTokenIconStorage(() => driver);
    return mods;
  }

  it("a site's icon: looked for once, and not again after the app went down during the look", () => {
    const first = start();
    void first.site.refreshSiteIcon('https://bomb.example.org', [], 1_000);
    expect(first.download).toHaveBeenCalledTimes(1);
    expect(first.site.getSiteMeta('https://bomb.example.org')?.at).toBe(1_000);
    // The app went down there. Started again, the tiles of the site are drawn: nothing is fetched.
    const again = start();
    void again.site.refreshSiteIcon('https://bomb.example.org', undefined, 2_000);
    expect(again.download).not.toHaveBeenCalled();
  });

  it("a token's logo: asked once, and not again within the week after the app went down", () => {
    const PEPE = { id: 'ethereum:0x6982508145454ce325ddbe47a25d4ec3d2311933', symbol: 'PEPE', network: 'ethereum' as const, address: '0x6982508145454ce325ddbe47a25d4ec3d2311933' };
    const first = start();
    void first.token.refreshTokenIcon(PEPE, 1_000);
    expect(first.download).toHaveBeenCalledTimes(1);
    const again = start();
    void again.token.refreshTokenIcon(PEPE, 2_000);
    expect(again.download).not.toHaveBeenCalled();
  });
});
