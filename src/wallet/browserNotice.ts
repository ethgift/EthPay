import { NOTICE_VERSION, noticeAgreed, parseNoticeAnswer, type NoticeAnswer } from '@/core/browser/homeNotice';
import { createJsonStore, useJsonStore, type JsonStore } from '@/store/jsonStore';

import { appDriver } from './appDriver';

let store: JsonStore<NoticeAnswer> | null = null;
/**
 * The answer to the browser's first-use notice (core/browser/homeNotice). Kept with the app's own data, once for
 * the phone: it is about the app's browser, not about one wallet, as the bookmarks are. It goes when the app's data
 * goes (the app is taken off the phone), and is then asked again.
 */
export function getBrowserNoticeStore(): JsonStore<NoticeAnswer> {
  if (!store) store = createJsonStore(appDriver(), 'browserNotice.v1', parseNoticeAnswer);
  return store;
}

/** Whether the browser may be used: the notice has been agreed to on this phone. */
export function useBrowserNoticeAgreed(): boolean {
  return noticeAgreed(useJsonStore(getBrowserNoticeStore()));
}

/** The tick and the button: remembered from now on. */
export function agreeToBrowserNotice(now: number = Date.now()): void {
  getBrowserNoticeStore().update(() => ({ agreed: NOTICE_VERSION, at: now }));
}
