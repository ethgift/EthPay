import { originOf } from '@/core/provider/sites';

import EthpayGuard from '../../modules/ethpay-guard';

/** How long one picture may take, in ms. */
const TIMEOUT_MS = 8000;

/**
 * modules/ethpay-guard's bounded read (Android, a build that has it): nothing is inflated and reading stops at the
 * limit, in native code, before anything reaches the JS side.
 */
const nativeDownload =
  typeof EthpayGuard?.downloadImage === 'function' ? EthpayGuard.downloadImage.bind(EthpayGuard) : null;

/**
 * The tab whose page asked for the picture: `tab:<id>`. Without one, it is the app's own asking (a bookmark's tile, a
 * token's logo).
 */
export type DownloadSource = `tab:${string}`;

/**
 * Downloads one picture for the app to keep (a site's icon, a token's
 * logo), or the small file of the same list that names a token's site
 * (tokenSiteState, read as text). This is the app asking, not a page: no cookies, no browser's
 * name, and no redirect followed (an address that sends the app on
 * elsewhere gives nothing; audit R2-L11). Gives up after 8 seconds or
 * past `maxBytes`. Never throws; null when there is nothing to keep. The
 * caller checks what the bytes are. downloadImageResult says besides
 * whether the site was reached at all.
 *
 * Never more than `maxBytes` is kept, whatever the server says (audit
 * R2-L6: a small file compressed with br, gzip or zstd can inflate to
 * gigabytes). It asks for the file as it is (`Accept-Encoding: identity`),
 * refuses a size over the limit before reading, and reads piece by piece,
 * stopping (and dropping the connection) the moment the limit is passed.
 *
 * expo/fetch inflates a compressed answer even when it was not asked for,
 * and keeps everything that arrives until the first piece is read; once
 * reading has started it stops when told. So on Android the read is done
 * by modules/ethpay-guard where the build has it (nothing inflated, a hard
 * limit in native code); elsewhere, the first piece is asked for at once.
 *
 * There, no more than six reads are alive at once (audit A2-L7), so a
 * download may first wait for a place: its 8 seconds count from when its
 * read starts, and one that finds no place within a minute gives nothing.
 * A tab's page (`source`) holds two of the places at most; the app's own
 * go first.
 */
export async function downloadImage(url: string, opts: { maxBytes: number; source?: DownloadSource }): Promise<Uint8Array | null> {
  return (await downloadImageResult(url, opts)).bytes;
}

/**
 * What one download came to. `unreached`: nothing came back from the site at all (no connection, the name not found,
 * no answer in time, or the download never started), so a later try may still find the picture. False when the site
 * answered, whatever it answered (an error, a redirect, too much, not a picture): asking again would only get the same.
 */
export type ImageDownload = { bytes: Uint8Array; unreached: false } | { bytes: null; unreached: boolean };

/** The code the native read rejects with when the site was not reached (modules/ethpay-guard, BoundedDownload). */
export const UNREACHED_CODE = 'ERR_UNREACHABLE';

const got = (bytes: Uint8Array): ImageDownload => ({ bytes, unreached: false });
const nothing = (unreached: boolean): ImageDownload => ({ bytes: null, unreached });

/** As downloadImage, and says whether the site was reached at all (see ImageDownload). Never throws. */
export async function downloadImageResult(url: string, opts: { maxBytes: number; source?: DownloadSource }): Promise<ImageDownload> {
  if (nativeDownload) return downloadNative(url, opts.maxBytes, opts.source);
  return downloadStreamed(url, opts.maxBytes);
}

/**
 * Native reads alive at once, at most (audit A2-L7). A read the app stopped waiting for keeps its place until it
 * ends, so a site that holds its answers back cannot pile reads up on the native side.
 */
const MAX_NATIVE = 6;
/** What one tab may hold of them, and keep waiting besides (a newer download pushes its oldest waiting one out). */
const TAB_NATIVE = 2;
const TAB_WAITING = 4;
/** How long a download may wait for a place, in ms: then it gives nothing, and is never started. */
const WAIT_MS = 60_000;

type Waiting = { start(): void; drop(): void };

let alive = 0;
const aliveOf = new Map<DownloadSource, number>();
/** The app's own downloads waiting: they go first. */
const appLine: Waiting[] = [];
/** Each tab's downloads waiting; the tabs take turns, in this order. */
const tabLines = new Map<DownloadSource, Waiting[]>();

/** Starts what waits while there are places: the app's own first, then the tabs' in turn. */
function startNext() {
  while (alive < MAX_NATIVE) {
    const next = appLine.shift() ?? nextOfTabs();
    if (!next) return;
    next.start();
  }
}

/** The oldest download of the first tab in turn that holds fewer than its places; that tab then goes last. */
function nextOfTabs(): Waiting | undefined {
  for (const [tab, line] of tabLines) {
    if ((aliveOf.get(tab) ?? 0) >= TAB_NATIVE) continue;
    tabLines.delete(tab);
    const next = line.shift();
    if (line.length) tabLines.set(tab, line);
    return next;
  }
  return undefined;
}

function downloadNative(url: string, maxBytes: number, tab: DownloadSource | undefined): Promise<ImageDownload> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let answered = false;
    const answer = (result: ImageDownload) => {
      if (answered) return;
      answered = true;
      clearTimeout(timer);
      resolve(result);
    };
    const start = () => {
      clearTimeout(timer);
      alive++;
      if (tab) aliveOf.set(tab, (aliveOf.get(tab) ?? 0) + 1);
      // The native side keeps to its own time limit; this is only so the app never waits on it for long. Counted from
      // the start of the read, not from the wait for a place.
      // A read the native side has not ended by then is one with no answer yet (a slow name lookup, which its own
      // limit cannot cut): the site was not reached.
      timer = setTimeout(() => answer(nothing(true)), TIMEOUT_MS + 2000);
      new Promise<unknown>((r) => r(nativeDownload!(url, maxBytes, TIMEOUT_MS)))
        .then(
          (v) => {
            const bytes = asBytes(v);
            answer(bytes && bytes.length > 0 && bytes.length <= maxBytes ? got(bytes) : nothing(false));
          },
          // The native side rejects only when no answer came (a build before that never rejects at all).
          (e: unknown) => answer(nothing((e as { code?: unknown } | null)?.code === UNREACHED_CODE)),
        )
        .finally(() => {
          // The place is given back when the native read ends, not when the app stops waiting for it.
          alive--;
          if (tab) {
            const left = (aliveOf.get(tab) ?? 1) - 1;
            if (left > 0) aliveOf.set(tab, left);
            else aliveOf.delete(tab);
          }
          startNext();
        });
    };
    const line = tab ? (tabLines.get(tab) ?? []) : appLine;
    if (alive < MAX_NATIVE && !line.length && (!tab || (aliveOf.get(tab) ?? 0) < TAB_NATIVE)) {
      start();
    } else {
      // A download that never started never reached the site.
      const me: Waiting = { start, drop: () => answer(nothing(true)) };
      line.push(me);
      if (tab) {
        tabLines.set(tab, line);
        // A fifth waiting for the same tab: its oldest gives way, and is never started.
        if (line.length > TAB_WAITING) line.shift()!.drop();
      }
      timer = setTimeout(() => {
        const at = line.indexOf(me);
        if (at >= 0) line.splice(at, 1);
        if (tab && !line.length && tabLines.get(tab) === line) tabLines.delete(tab);
        answer(nothing(true));
      }, WAIT_MS);
    }
  });
}

/** Bytes as the native side hands them over (a Uint8Array; an ArrayBuffer or another view is taken too). */
function asBytes(v: unknown): Uint8Array | null {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  return null;
}

type Reader = { read(): Promise<{ done: boolean; value?: unknown }>; cancel(reason?: unknown): Promise<void> };

/**
 * expo/fetch refuses a redirect (`redirect: 'error'`) by failing the fetch, as a lost connection does; only its words
 * tell it apart. A redirect is an answer from the site.
 */
const isRedirect = (e: unknown) => /redirect/i.test(String((e as { message?: unknown } | null)?.message ?? ''));

async function downloadStreamed(url: string, maxBytes: number): Promise<ImageDownload> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let reader: Reader | null = null;
  /** True once the site's answer has begun (its status and headers have come). */
  let answered = false;
  /** Stops reading and drops the connection: the native side stops pumping and the request is cancelled. */
  const stop = (unreached = false): ImageDownload => {
    reader?.cancel().catch(() => {});
    ctl.abort();
    return nothing(unreached);
  };
  try {
    const res = await fetch(url, {
      credentials: 'omit',
      redirect: 'error',
      signal: ctl.signal,
      headers: { Accept: 'image/*', 'Accept-Encoding': 'identity' },
    });
    answered = true;
    // A fetch that cannot refuse a redirect (React Native's own) still says where it ended up: not elsewhere.
    if (!res.ok || res.redirected || (res.url && originOf(res.url) !== originOf(url))) return stop();
    // Without a stream there is no way to stop part way: nothing is read.
    reader = (res.body?.getReader?.() as Reader | undefined) ?? null;
    if (!reader) return stop();
    // Compressed although it was asked for as it is (iOS still says so; Android's expo/fetch drops the word).
    const encoding = res.headers?.get?.('content-encoding')?.trim().toLowerCase();
    if (encoding && encoding !== 'identity') return stop();
    const declared = Number(res.headers?.get?.('content-length') ?? NaN);
    if (Number.isFinite(declared) && declared > maxBytes) return stop();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const piece = asBytes(value);
      if (!piece) return stop();
      total += piece.byteLength;
      if (total > maxBytes) return stop();
      chunks.push(piece);
    }
    if (!total) return nothing(false);
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.byteLength;
    }
    return got(out);
  } catch (e) {
    // Failed before any answer (no connection, the name not found, no answer within the 8 seconds): not reached.
    return stop(!answered && !isRedirect(e));
  } finally {
    clearTimeout(timer);
  }
}
