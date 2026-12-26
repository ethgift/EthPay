import { language, t as tl } from '@/i18n';

/**
 * The ways out of the app to its developer (the owner's decision D17, 2026-12-24): EthPay's own site, opened in the
 * phone's browser, and a mail, written in the phone's mail app. The app itself sends the developer nothing, and fills
 * nothing in on the site: whoever writes sees what is written, and sends it from outside the app
 * (docs/store/STORE_DECLARATIONS.md).
 */

/** The address the site and the store pages give too (site/src/site.config.js). */
export const CONTACT_MAIL = 'ethpay@ethgift.cc';

const SITE = 'https://ethpay.dev';

/** A page of EthPay's own site in the language in use: it is there in Japanese and in English. */
export function ownPage(path: '/' | '/privacy/' | '/terms/'): string {
  return `${SITE}${language() === 'ja' ? '' : '/en'}${path}`;
}

/** The app's version, the phone's model and its OS: what helps to find a fault. */
export type AppInfo = { app?: string; os?: string; model?: string };

/**
 * The mail 「お問い合わせ」 begins: to the developer, with room to write, and under a line what helps to find a fault,
 * for its writer to see, change or take out before sending; and the word never to write the secret phrase or a key.
 */
export function contactMail(info: AppInfo): string {
  const about = [`EthPay ${info.app ?? ''}`, info.model, info.os].flatMap((v) => v?.trim() || []).join(' / ');
  const body = ['', '', '', '――――', about, tl('ひみつの言葉と秘密鍵は、書かないでください。EthPay がたずねることはありません。')].join('\n');
  return mailto(CONTACT_MAIL, tl('EthPay へのお問い合わせ'), body);
}

/** A mailto: link. Line breaks become CRLF, as RFC 6068 asks. */
function mailto(to: string, subject: string, body: string): string {
  const enc = (v: string) => encodeURIComponent(v.replace(/\r?\n/g, '\r\n'));
  return `mailto:${to}?subject=${enc(subject)}&body=${enc(body)}`;
}

/**
 * The phone as its owner names it, from what React Native knows without any further native module.
 * Android gives its maker, model and release ("Google Pixel 9", "Android 16"). iOS gives its version but not the
 * model: "iPhone" or "iPad" is all that is said, and the person may write the rest.
 */
export function describeDevice(os: string, version: string | number, constants: Record<string, unknown>, isPad: boolean): Pick<AppInfo, 'os' | 'model'> {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  if (os === 'android') {
    const maker = text(constants.Manufacturer) || text(constants.Brand);
    const model = text(constants.Model);
    const release = text(constants.Release);
    const named = maker && model && !model.toLowerCase().startsWith(maker.toLowerCase()) ? `${maker} ${model}` : model;
    return { os: release ? `Android ${release}` : 'Android', model: named };
  }
  if (os === 'ios') return { os: `${isPad ? 'iPadOS' : 'iOS'} ${String(version)}`.trim(), model: isPad ? 'iPad' : 'iPhone' };
  return {};
}
