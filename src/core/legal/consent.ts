import { parseNoticeAnswer, type NoticeAnswer } from '@/core/browser/homeNotice';
import { msg, type Language } from '@/i18n';

/**
 * What stands on the very first screen, before there is a wallet (the owner's request of 2026-12-25): the owner's
 * words, the terms of use and the privacy policy to open, and one button that agrees to both. Agreed to once, and remembered on the
 * phone alone (wallet/consent.ts), as the browser's notice is (core/browser/homeNotice).
 *
 * The Japanese paragraphs are the owner's own wording, kept as written, spaces and all, but for the month of the release: left out on the owner's word (2026-12-26), as a store's review
 * can take the release into another month. A change goes here, and into the translations in src/i18n/catalogs. Once released, a change of meaning gets a new CONSENT_VERSION, so that it is asked again.
 */
export const CONSENT_VERSION = 1;

export const CONSENT_TITLE = msg('ご利用についての注意');
/** Each with its heading (the owner, 2026-12-26). */
export const CONSENT_PARTS = [
  {
    heading: msg('少額での利用を推奨'),
    text: msg(
      'EthPayはリリースされたばかりの、小さな会社が開発しているプロジェクトです。\nなので当面は、少額でのご利用にとどめることを推奨します。\n安全性についてはAIによる検証・テストを入念に行っていますが、完全に脆弱性がないとは保証できません。',
    ),
  },
  {
    heading: msg('オープンソース'),
    text: msg(
      'またEthPay はオープンソースのプロジェクトです。ソースコードは公開されており、だれでも、AI などを使って安全性を確かめることができます。ご自身で確かめ、納得したうえで、ご自身の判断と責任でご利用ください。',
    ),
  },
] as const;
/** The one button, agreeing and going on together (the owner, 2026-12-27; a tick and 「つぎへ」 until then). */
export const CONSENT_BUTTON = msg('利用規約とプライバシーポリシーに\n同意して始める');

/** Kept as the browser's notice is: the version that was agreed to (0: none yet), and when. */
export type ConsentAnswer = NoticeAnswer;
export const parseConsentAnswer = parseNoticeAnswer;

/** The text as it stands now has been agreed to. An answer to an older one does not count. */
export function consentGiven(a: ConsentAnswer): boolean {
  return a.agreed >= CONSENT_VERSION;
}

export type LegalPage = 'terms' | 'privacy';

/** Where a page stands on the site, which is written in Japanese and English (site/src/pages.js, pagePath). */
export function legalUrl(page: LegalPage, language: Language): string {
  return `https://ethpay.dev${language === 'ja' ? '' : '/en'}/${page}/`;
}
