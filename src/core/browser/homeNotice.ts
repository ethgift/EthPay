import { msg } from '@/i18n';

/**
 * The notice the browser shows before its first use (the owner's decision
 * of 2026-12-17, docs/BROWSER_HOME.md): the Web apps reached from it are
 * other parties' sites, used at the owner's own risk. Agreed to once with
 * a tick, and remembered on the phone (wallet/browserNotice.ts).
 *
 * The Japanese text is the owner's own wording, kept as written. A change
 * of meaning gets a new NOTICE_VERSION, so that it is asked again.
 */
export const NOTICE_VERSION = 1;

export const NOTICE_TITLE = msg('ブラウザを使う前に');
export const NOTICE_TEXT = msg(
  'この画面にあるWebアプリは全て外部サイトが提供するものであり、ユーザーの自己責任において利用するものとします。これらのWebアプリのご利用において生じた如何なる損害もEthPayは補償しません。',
);

/** What is kept: the version of the notice that was agreed to (0: none yet), and when. */
export type NoticeAnswer = { agreed: number; at: number };

export function parseNoticeAnswer(raw: string | null): NoticeAnswer {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<NoticeAnswer>) : null;
    const agreed = v && typeof v.agreed === 'number' && Number.isInteger(v.agreed) && v.agreed > 0 ? v.agreed : 0;
    return { agreed, at: agreed && typeof v?.at === 'number' ? v.at : 0 };
  } catch {
    return { agreed: 0, at: 0 };
  }
}

/** The notice as it stands now has been agreed to. An answer to an older text does not count. */
export function noticeAgreed(a: NoticeAnswer): boolean {
  return a.agreed >= NOTICE_VERSION;
}
