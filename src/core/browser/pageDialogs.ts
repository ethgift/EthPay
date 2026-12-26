import { t } from '@/i18n';

import { parseWebUrl, siteName } from './siteUrl';

/**
 * What the app tells a web view about the windows its page opens by itself (window.alert, confirm; audit A4-M5): the
 * registrable domain of the page it shows, the title they get, with that domain in it, and their buttons' words.
 *
 * The phone's own ones came over the wallet's sheets and the PIN sheet, on iPhone without a site's name and with a
 * field to type in (prompt). The patched library (patches/react-native-webview+14.0.1.patch: EthpayPageDialogs) now
 * shows alert and confirm itself, only when the top document of this very site asks and nothing lies over the page, and
 * never a prompt. The app takes the name back (NO_PAGE_DIALOGS) while one of its sheets or screens is up: one on the
 * screen is then closed, as "no".
 */
export type PageDialogs = Readonly<{ site: string; title: string; ok: string; cancel: string }>;

/** No page's window is shown. */
export const NO_PAGE_DIALOGS: PageDialogs = { site: '', title: '', ok: '', cancel: '' };

/** For the page at `url`. One without a site to name (an address the app does not read) gets none. */
export function pageDialogsFor(url: string): PageDialogs {
  const p = parseWebUrl(url);
  if (!p.ok) return NO_PAGE_DIALOGS;
  return { site: p.url.registrable, title: t('{site} からのメッセージ', { site: siteName(url) }), ok: 'OK', cancel: t('キャンセル') };
}
