import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';

import { TxNoticeLayer, noticeText } from '@/components/browser/TxNoticeLayer';
import { haptic } from '@/components/motion/haptics';

import { siteTab } from '@/core/browser/tabs';

import { toBrowser } from './browserScreen';
import { browserTabs } from './browserTabs';
import { askToNotify, onPhoneNoticeTapped, watchInBackground, type PhoneTap } from './phoneNotice';
import { openSite, setSiteOpener } from './siteNotice';
import { mayOpenFromNotice, timerTapUrl, upgradeSiteTimers } from './siteNotifyState';
import { getActivityStore, onTxEnded, useActivity } from './txActivity';
import { useShopSession } from './shopState';
import { resumeSponsoredWatches } from './sponsoredWatch';
import { openTx, pushNotice, setTxNavigator } from './txNotice';
import { useWallet } from './WalletProvider';

/**
 * Tells of every transaction that comes to its end, on whatever screen is
 * open: the notice at the top right (TxNoticeLayer, drawn here over the
 * app's screens), and the way from a tapped notice to the history screen.
 * It also keeps the phone's own notifications going for when the app is
 * not in view (phoneNotice), and follows a tapped one: a transaction's to
 * the history, a site's (a timer it set, docs/SITE_NOTIFY.md) to the
 * site's page. Mounted once, at the app's root, beside the
 * screens.
 */
/** How long a held notice waits for the screens to settle, in ms. */
const SETTLE = 500;

export function TxNoticeHost() {
  const router = useRouter();
  const { status } = useWallet();
  const unlocked = status === 'unlocked';
  // Where a notice that could not be followed at once leads: a transaction's, tapped while the wallet is locked, and
  // the phone's own notification (a transaction or a site's timer), which brings the app back (and the app may lock
  // itself as it comes back). A site's notice in the app is never kept for after the unlock (audit A2-L29).
  const [held, setHeld] = useState<PhoneTap | null>(null);
  const open = useRef(unlocked);
  useEffect(() => {
    open.current = unlocked;
  });

  // 「手数料はお店」 signatures not known to be used or run out: watched again from the send history (D155 3).
  useEffect(() => {
    if (unlocked) resumeSponsoredWatches();
  }, [unlocked]);

  useEffect(
    () =>
      onTxEnded((record) => {
        // Only while the app is the one in view: nobody would see it otherwise (the phone's own notification is for that).
        if (AppState.currentState !== 'active') return;
        pushNotice(record);
        AccessibilityInfo.announceForAccessibility(noticeText(record));
        if (record.state === 'done') haptic.success();
        else if (record.state === 'failed') haptic.error();
        else haptic.tap();
      }),
    [],
  );

  useEffect(() => {
    setTxNavigator((record) => {
      if (!open.current) {
        setHeld({ tx: record.id });
        return;
      }
      router.push({ pathname: '/history', params: { tx: record.id } });
    });
    return () => setTxNavigator(null);
  }, [router]);

  // The way to a site's page while the browser is not up: its tab if one is open, else a tab of its own, and the browser.
  useEffect(() => {
    setSiteOpener('root', {
      busy: () => false,
      show: ({ url }) => {
        // A site whose leave to notify was taken back since: its notice opens nothing (audit L24).
        if (!mayOpenFromNotice(url)) return;
        // A site's notice tapped while the wallet is locked opens nothing, then or after the unlock: its page would
        // come up as if it were the unlock's next step (audit A2-L29). The phone's own notifications still carry over
        // the lock (onPhoneNoticeTapped, below).
        if (!open.current) return;
        const at = siteTab(browserTabs.get(), url);
        if (at) browserTabs.select(at.id);
        else browserTabs.openRoot(url);
        toBrowser(router);
      },
    });
    return () => setSiteOpener('root', null);
  }, [router]);

  // The phone's own notification was tapped (it is only made while the app is not in view): the same way as a
  // notice, a moment later, once it is known whether the app locked itself on the way back.
  useEffect(() => onPhoneNoticeTapped(setHeld), []);

  // Once at start: site timers set before 2026-12-09 are set again with EthPay's title, on the quieter channel (M14).
  useEffect(() => void upgradeSiteTimers(), []);

  // While something is on its way: ask (once) to be allowed to notify, and have the phone wake the app now and then.
  // Not while the register is open: the phone's question put the app in the background at the counter, and left up
  // longer than the auto lock, the app locked itself and closed the register with the customer's payment on its way
  // (2026-12-15 emulator check). The register shows its own outcome; the question waits until it is closed.
  const anyOut = useActivity().some((x) => x.state === 'sent');
  const atRegister = useShopSession().shopId !== null;
  useEffect(() => {
    if (anyOut && !atRegister) askToNotify();
  }, [anyOut, atRegister]);
  useEffect(() => {
    watchInBackground(anyOut);
  }, [anyOut]);

  useEffect(() => {
    if (!unlocked || !held) return;
    // After the wallet's own screens are back up. Locked in the meantime: it stays held until the wallet is open again.
    const timer = setTimeout(() => {
      setHeld(null);
      if ('timer' in held) {
        const url = timerTapUrl(held.timer);
        return url ? openSite({ url }) : undefined;
      }
      const record = getActivityStore()
        .get()
        .find((x) => x.id === held.tx);
      if (record) openTx(record);
    }, SETTLE);
    return () => clearTimeout(timer);
  }, [unlocked, held]);

  return <TxNoticeLayer />;
}
