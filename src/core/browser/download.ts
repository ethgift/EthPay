import { t } from '@/i18n';

/**
 * What the browser does when a page asks to download a file (audit R2-L1, D59): it never saves one. The patched
 * WebView (patches/react-native-webview+14.0.1.patch) only tells the app; this decides whether to say so.
 */
/**
 * `contentDisposition`: the server's header as it came (Android). Read only when the patched WebView could not read a
 * name from it (`fileName` empty: a bad escape in filename*, audit A2-L8; or a header over 1 KB, audit A4-L68).
 */
export type DownloadAsk = { url: string; mimeType?: string; fileName?: string; contentDisposition?: string };
export type DownloadWhy = 'apk' | 'http' | 'not-front' | 'busy' | 'too-often' | 'off';

const APK = /\.(apk|xapk|apks|apkm|aab)$/i;
/** An app file named anywhere in a header Android could not read (audit A2-L8). */
const APK_NAMED = /\.(apk|xapk|apks|apkm|aab)\b/i;
/** How long after a word about one site's download the next one is kept quiet. */
export const DOWNLOAD_QUIET_MS = 60_000;

/**
 * Always a refusal; `why` decides what is said. `lastAt` is when this site's last download was spoken of. An address
 * that is not https (http:, blob:, data:) is quiet in the same cases as an https one; 'http' only picks the words
 * (audit A2-L32).
 */
export function judgeDownload(
  d: DownloadAsk,
  ctx: { front: boolean; sheetOpen: boolean; lastAt: number | null; now: number },
): { kind: 'refuse'; why: DownloadWhy } {
  const path = d.url.split(/[?#]/)[0];
  const quiet = ctx.lastAt !== null && ctx.now - ctx.lastAt < DOWNLOAD_QUIET_MS;
  // An app file is spoken of even from a tab behind or under a sheet, but no more than once a minute either.
  const unread = !d.fileName && !!d.contentDisposition && APK_NAMED.test(d.contentDisposition);
  if (APK.test(d.fileName ?? '') || APK.test(path) || unread || d.mimeType === 'application/vnd.android.package-archive') return { kind: 'refuse', why: quiet ? 'too-often' : 'apk' };
  if (!ctx.front) return { kind: 'refuse', why: 'not-front' };
  if (ctx.sheetOpen) return { kind: 'refuse', why: 'busy' };
  if (quiet) return { kind: 'refuse', why: 'too-often' };
  return { kind: 'refuse', why: /^https:/i.test(d.url) ? 'off' : 'http' };
}

/**
 * The toast for a refused download, or null for none: a tab not in front, a request sheet up, or a site that was
 * just spoken of says nothing (a page cannot make the app talk on and on). An app file (an APK) is always said,
 * once a minute, even from a tab behind: "update EthPay" pages are the scam to warn of.
 */
export function downloadToast(why: DownloadWhy, host: string): string | null {
  if (why === 'apk') {
    return host
      ? t('{site} がアプリのファイルを入れようとしました。EthPay の更新はストアからだけ届きます', { site: host })
      : t('このページ がアプリのファイルを入れようとしました。EthPay の更新はストアからだけ届きます');
  }
  if (why === 'http' || why === 'off') {
    return host ? t('{site} がファイルを保存しようとしました。このブラウザでは保存しません', { site: host }) : t('このページ がファイルを保存しようとしました。このブラウザでは保存しません');
  }
  return null;
}
