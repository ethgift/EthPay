import * as Linking from 'expo-linking';
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import {
  isWebViewOld,
  noticeDue,
  parseOldNoticeState,
  readWebView,
  storeLinks,
  type OldNoticeState,
  type WebViewAge,
} from '@/core/browser/webViewAge';
import { createJsonStore, type JsonStore } from '@/store/jsonStore';

import EthpayGuard from '../../modules/ethpay-guard';
import { appDriver } from './appDriver';

/**
 * The notice that the phone's WebView is too old (core/browser/webViewAge), as the browser's home and its page screen
 * show it. Android only, and only in builds whose guard module can say which WebView there is (builds made after
 * 2026-12-17); elsewhere nothing shows.
 *
 * When it was last shown is kept with the app's own data, as the answer to the browser's first notice is
 * (wallet/browserNotice). Shown, it stays in this run of the app, on the home and on the page screen alike, until
 * 「更新する」 or 「あとで」; it comes again a day later at the soonest, while the WebView is still old.
 */

let store: JsonStore<OldNoticeState> | null = null;
function getStore(): JsonStore<OldNoticeState> {
  if (!store) store = createJsonStore(appDriver(), 'webViewNotice.v1', parseOldNoticeState);
  return store;
}

/** The phone's WebView, asked once in a run (an update of the WebView ends every app that has it loaded). */
let asked: Promise<WebViewAge | null> | null = null;
function askWebView(): Promise<WebViewAge | null> {
  if (!asked) {
    const read = Platform.OS === 'android' ? EthpayGuard?.webViewInfo : undefined;
    asked = read
      ? read
          .call(EthpayGuard)
          .then(readWebView)
          .catch(() => null)
      : Promise.resolve(null);
  }
  return asked;
}

/** Shown in this run and not answered yet: the old WebView it was shown for. */
let open: WebViewAge | null = null;
const listeners = new Set<() => void>();
function setOpen(v: WebViewAge | null): void {
  open = v;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const getOpen = () => open;

/**
 * Asks the phone once, and opens the notice when its WebView is old and a day has gone since it was last shown
 * (that time is kept from now). The open notice, or null.
 */
export async function checkWebViewAge(now: () => number = Date.now): Promise<WebViewAge | null> {
  const age = await askWebView();
  if (!isWebViewOld(age)) return null;
  if (open) return open;
  const t = now();
  if (!noticeDue(getStore().get(), t)) return null;
  getStore().update(() => ({ shownAt: t }));
  setOpen(age);
  return age;
}

/** The notice to draw, or null. Mounting a screen that shows it checks once. */
export function useOldWebViewNotice(): WebViewAge | null {
  const shown = useSyncExternalStore(subscribe, getOpen, getOpen);
  useEffect(() => {
    void checkWebViewAge();
  }, []);
  return shown;
}

/** 「あとで」: hidden until a day after it was shown. */
export function laterOldWebView(): void {
  setOpen(null);
}

/**
 * 「更新する」: the WebView's page in the Play Store app, or on the web when no app takes `market://`. The notice
 * goes as for 「あとで」: an update ends the app (it had the old WebView loaded), and the next run checks again.
 */
export async function updateOldWebView(pkg: string): Promise<boolean> {
  setOpen(null);
  const { app, web } = storeLinks(pkg);
  try {
    await Linking.openURL(app);
    return true;
  } catch {
    try {
      await Linking.openURL(web);
      return true;
    } catch {
      return false;
    }
  }
}

/** For the tests: forget what was asked and shown in this run. */
export function resetWebViewAgeForTests(): void {
  asked = null;
  open = null;
  store = null;
}
