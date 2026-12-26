/**
 * downloadImageResult tells a download that reached no site (offline, no such name, no answer in time) from one the
 * site answered with nothing to keep: only the first is worth trying again (wallet/siteMetaState).
 */
import type { ImageDownload } from '../downloadImage';

const URL_ = 'https://app.aave.com/favicon.ico';
const UNREACHED_CODE_ = 'ERR_UNREACHABLE';
const OPTS = { maxBytes: 1000 };

/** A body that gives `bytes` in one piece. */
function body(bytes: Uint8Array) {
  let given = false;
  return {
    getReader: () => ({
      read: async () => (given ? { done: true, value: undefined } : ((given = true), { done: false, value: bytes })),
      cancel: async () => {},
    }),
  };
}

function response(status: number, bytes = new Uint8Array([1, 2, 3])) {
  return { ok: status >= 200 && status < 300, status, redirected: false, url: URL_, headers: { get: () => null }, body: body(bytes) };
}

describe('downloadImageResult over fetch (iOS, and Android builds without the native read)', () => {
  const { downloadImageResult, downloadImage } = jest.requireActual('../downloadImage') as typeof import('../downloadImage');
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    globalThis.fetch = fetchMock as never;
  });

  it.each([
    ['no connection', new TypeError('Network request failed')],
    ['the name not found', new Error('A server with the specified hostname could not be found.')],
    ['no answer within 8 seconds (aborted)', Object.assign(new Error('Aborted'), { name: 'AbortError' })],
  ])('%s: not reached', async (_, error) => {
    fetchMock.mockRejectedValue(error);
    expect(await downloadImageResult(URL_, OPTS)).toEqual({ bytes: null, unreached: true });
    expect(await downloadImage(URL_, OPTS)).toBeNull();
  });

  it('a refused redirect is an answer', async () => {
    fetchMock.mockRejectedValue(new TypeError("Redirect is not allowed when redirect mode is 'error'"));
    expect(await downloadImageResult(URL_, OPTS)).toEqual({ bytes: null, unreached: false });
  });

  it.each([
    ['404', response(404)],
    ['too large', response(200, new Uint8Array(2000))],
    ['empty', response(200, new Uint8Array(0))],
  ])('the site answered (%s): nothing to keep, reached', async (_, res) => {
    fetchMock.mockResolvedValue(res);
    expect(await downloadImageResult(URL_, OPTS)).toEqual({ bytes: null, unreached: false });
  });

  it('a body that breaks off after the answer began: reached', async () => {
    fetchMock.mockResolvedValue({
      ...response(200),
      body: { getReader: () => ({ read: async () => Promise.reject(new TypeError('Network connection was lost')), cancel: async () => {} }) },
    });
    expect(await downloadImageResult(URL_, OPTS)).toEqual({ bytes: null, unreached: false });
  });

  it('a picture: its bytes', async () => {
    fetchMock.mockResolvedValue(response(200));
    expect(await downloadImageResult(URL_, OPTS)).toEqual({ bytes: new Uint8Array([1, 2, 3]), unreached: false });
  });
});

describe('downloadImageResult over the native read (Android, modules/ethpay-guard)', () => {
  /** The real downloadImage over a mocked native read. */
  function load(read: (url: string) => Promise<unknown>) {
    let mod!: typeof import('../downloadImage');
    jest.isolateModules(() => {
      jest.doMock('../../../modules/ethpay-guard', () => ({ __esModule: true, default: { downloadImage: jest.fn(read) } }));
      mod = jest.requireActual('../downloadImage') as typeof import('../downloadImage');
    });
    return mod;
  }

  afterEach(() => jest.useRealTimers());

  it('a rejection with ERR_UNREACHABLE: not reached', async () => {
    const { downloadImageResult, UNREACHED_CODE } = load(async () => Promise.reject(Object.assign(new Error('No answer came from the site.'), { code: UNREACHED_CODE_ })));
    expect(UNREACHED_CODE).toBe(UNREACHED_CODE_);
    expect(await downloadImageResult(URL_, OPTS)).toEqual({ bytes: null, unreached: true });
  });

  it('null (the site answered with nothing to keep, or a build from before 2026-12-17): reached', async () => {
    const { downloadImageResult } = load(async () => null);
    expect(await downloadImageResult(URL_, OPTS)).toEqual({ bytes: null, unreached: false });
  });

  it('another rejection: reached, as before', async () => {
    const { downloadImageResult } = load(async () => Promise.reject(Object.assign(new Error('?'), { code: 'ERR_UNEXPECTED' })));
    expect(await downloadImageResult(URL_, OPTS)).toEqual({ bytes: null, unreached: false });
  });

  it('a read the native side never ends: not reached, after 10 seconds', async () => {
    jest.useFakeTimers();
    const { downloadImageResult } = load(() => new Promise(() => {}));
    const result = downloadImageResult(URL_, OPTS);
    jest.advanceTimersByTime(10_001);
    expect(await result).toEqual<ImageDownload>({ bytes: null, unreached: true });
  });

  it('bytes: kept', async () => {
    const { downloadImageResult } = load(async () => new Uint8Array([9, 9]));
    expect(await downloadImageResult(URL_, OPTS)).toEqual({ bytes: new Uint8Array([9, 9]), unreached: false });
  });
});
