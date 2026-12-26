import { AppState, Platform } from 'react-native';

import { stateLabel, type TxRecord } from '@/core/activity/activity';
import { getNetwork } from '@/core/chain/networks';
import { t as tl } from '@/i18n';

import { lockedNow } from './lockSignal';
import { siteNoticesHeld } from './siteNotice';
import { checkAll, getActivityStore, onTxEnded } from './txActivity';
import { setLanguageFromSettings } from '@/i18n/boot';

/**
 * The phone's own notifications. Two kinds:
 *
 * - a transaction that ends while the app is not the one in view
 *   ("approve 完了"), with the looking for such ends while the app is in
 *   the background (docs/SCREENS.md 2-6);
 * - a notification a site asked for at a time it named, and the owner
 *   allowed (docs/SITE_NOTIFY.md). The phone keeps these itself and shows
 *   them at their time, whether the app runs or not.
 *
 * The notification is made on the phone itself, by this app: nothing is
 * sent through a server, and no one else learns of it. That is also its
 * limit. The app can only tell when it runs: for a while after it is put
 * in the background, and after that when the phone lets its background
 * task run (about every 15 minutes at best on Android; iOS decides by
 * itself, and neither does once the app has been swiped away).
 *
 * The native parts are loaded guarded: a build made before they were
 * added (and Jest) simply has no phone notifications.
 */

type Notifications = typeof import('expo-notifications');
type TaskManager = typeof import('expo-task-manager');
type BackgroundTask = typeof import('expo-background-task');

function load<T>(get: () => T): T | null {
  try {
    return get();
  } catch {
    return null;
  }
}
/* eslint-disable @typescript-eslint/no-require-imports -- guarded, see above */
const notifications = load(() => require('expo-notifications') as Notifications);
const taskManager = load(() => require('expo-task-manager') as TaskManager);
const backgroundTask = load(() => require('expo-background-task') as BackgroundTask);
/* eslint-enable @typescript-eslint/no-require-imports */

/** Android's channel for these notifications (the owner can silence it in the phone's settings). */
const CHANNEL = 'transactions';
/**
 * Android's channel for the notifications sites asked for. A channel's importance cannot be lowered once made, so
 * the quieter one (D66) has a new name and the first one is deleted.
 */
const TIMER_CHANNEL = 'site-timers-2';
const OLD_TIMER_CHANNEL = 'site-timers';
const TASK = 'ethpay-watch-transactions';

/** The names of a transaction's end, as on the notice in the app. */
const titleOf = (r: TxRecord) => `${r.fn} ${stateLabel(r)}`;

/** Never throws: a phone that will not notify is not a reason for anything else to fail. */
async function quietly<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch {
    return null;
  }
}

/**
 * What to do with a notification that arrives while the app is in view: a transaction's is not drawn (the app's own
 * notice shows it); a site's timer is, as anywhere else. Except on an iPhone, where it would come down as a banner over
 * what is on the screen (Android's channel does not, D66): while a sheet, a confirmation or the lock screen holds a
 * site's notices back (siteNotice), or the wallet is locked, it goes to the phone's list only, with no banner and no
 * sound (audit A4-L66). A transaction's goes to an iPhone's list the same way: one is only made when the app's own notice
 * was not shown, and with Face ID or the Control Centre up the iPhone takes the app for the one in view all the same, so
 * the end was told nowhere (audit A4-I201). The phone waits 3 seconds for this answer; after that it shows the notification with everything.
 */
async function whileInView(shown: { request: { content: { data?: unknown } } }) {
  const timer = isTimer(shown.request.content.data);
  const aloud = timer && !(Platform.OS === 'ios' && (siteNoticesHeld() || lockedNow()));
  return { shouldShowBanner: aloud, shouldShowList: timer || Platform.OS === 'ios', shouldPlaySound: aloud, shouldSetBadge: false };
}

let ready: Promise<void> | null = null;
/** The channels (Android). */
function prepare(): Promise<void> {
  const n = notifications;
  if (!n) return Promise.resolve();
  ready ??= quietly(async () => {
    if (Platform.OS === 'android') {
      await n.setNotificationChannelAsync(CHANNEL, { name: tl('トランザクション'), description: tl('送ったトランザクションが終わった時のお知らせ'), importance: n.AndroidImportance.HIGH });
      // DEFAULT: a sound, but not drawn over what is on the screen (D66): a site's words are not to look like the wallet's.
      await n.setNotificationChannelAsync(TIMER_CHANNEL, { name: tl('サイトからのお知らせ'), description: tl('許可したサイトが決めた時刻のお知らせ'), importance: n.AndroidImportance.DEFAULT });
      await n.deleteNotificationChannelAsync(OLD_TIMER_CHANNEL).catch(() => undefined);
    }
  }).then(() => undefined);
  return ready;
}

let asked = false;
/**
 * Asks, once per run of the app, to be allowed to notify: when the first transaction is on its way, which is when
 * the question makes sense. The phone itself asks at most once (twice on Android) and remembers the answer.
 */
export function askToNotify(): void {
  const n = notifications;
  if (!n || asked) return;
  asked = true;
  void quietly(async () => {
    await prepare();
    const now = await n.getPermissionsAsync();
    if (!now.granted && now.canAskAgain) await n.requestPermissionsAsync();
  });
}

/**
 * Marks a notification as never shown on the phone's lock screen (D125, audit A2-L55): on a phone with a screen lock,
 * neither the notification nor EthPay's name is there; unlocked, it is in the list as before, with its sound. Read by
 * the patched expo-notifications on Android (patches/expo-notifications+58.1.11.patch: VISIBILITY_SECRET for each
 * notification that carries it; Android takes no lock-screen setting a channel is made with). iOS reads nothing of it.
 */
export const HIDDEN_ON_LOCK_SCREEN = { lockScreen: 'secret' } as const;

/** The phone's notification for a transaction that has ended. Tapping it opens the app at that transaction. */
function notify(record: TxRecord): void {
  const n = notifications;
  if (!n) return;
  void quietly(async () => {
    await prepare();
    if (!(await n.getPermissionsAsync()).granted) return;
    const network = load(() => getNetwork(record.network).name);
    const site = record.site ?? 'EthPay';
    const body = site && network ? tl('{site}・{network}', { site, network }) : site || network || '';
    await n.scheduleNotificationAsync({
      content: { title: titleOf(record), body, data: { tx: record.id, ...HIDDEN_ON_LOCK_SCREEN } },
      trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
    });
  });
}

/** Whether this build can make the phone notify at all (a build made before the module was added cannot). */
export const phoneCanNotify = (): boolean => !!notifications;

/**
 * Whether the phone lets the app notify. With `ask`, the phone's own question is put to the owner first, if it
 * still can be.
 */
export async function allowedByPhone(ask: boolean): Promise<boolean> {
  const n = notifications;
  if (!n) return false;
  return (
    (await quietly(async () => {
      await prepare();
      const now = await n.getPermissionsAsync();
      if (now.granted || !ask || !now.canAskAgain) return now.granted;
      return (await n.requestPermissionsAsync()).granted;
    })) ?? false
  );
}

/**
 * Whether the phone shows a notification at the very time it was set for. Android (12 and later) does so only for
 * an app the owner allowed "alarms & reminders" in the phone's settings; without that it shows it when it suits the
 * phone, which was measured as late by up to three quarters of the time that was still to go. `no`: not allowed, and
 * the owner can be shown the setting. `cannot`: this build has no way to ask (made before the right was declared).
 */
export async function exactTimes(): Promise<'yes' | 'no' | 'cannot'> {
  const n = notifications;
  if (!n) return 'cannot';
  if (Platform.OS !== 'android') return 'yes';
  const now = await quietly(() => n.getExactAlarmPermissionsAsync());
  return now?.granted ? 'yes' : now?.canAskAgain ? 'no' : 'cannot';
}

/** Opens the phone's setting for that; answers when the owner is back, with whether it is allowed now. */
export async function askExactTimes(): Promise<boolean> {
  const n = notifications;
  if (!n || Platform.OS !== 'android') return false;
  return (await quietly(() => n.requestExactAlarmPermissionsAsync()))?.granted ?? false;
}

/** The title EthPay gives a site's notification: which site, always, first (D63). `site` is its registrable domain. */
export const siteTimerTitle = (site: string): string => tl('{site} から', { site });

/** The body: what the site wrote, in quotes, so it reads as the site's words (audit M14). */
export const siteTimerBody = (title: string, body: string): string => [tl('「{title}」', { title }), body].filter(Boolean).join(' ');

/**
 * Has the phone show a site's notification at its time. EthPay writes the title (the site's registrable domain);
 * what the site wrote goes in the body, quoted. Gives the phone's name for it (to take it back, and to know a tap
 * on it), or null when it could not be set.
 */
export function scheduleSiteTimer(timer: { at: number; title: string; body: string; site: string }): Promise<string | null> {
  const n = notifications;
  if (!n) return Promise.resolve(null);
  return quietly(async () => {
    await prepare();
    return n.scheduleNotificationAsync({
      // No address in it: a tap is known by the phone's id for it, which the app kept (siteNotifyState).
      content: { title: siteTimerTitle(timer.site), body: siteTimerBody(timer.title, timer.body), data: { timer: true, ...HIDDEN_ON_LOCK_SCREEN } },
      trigger: { type: n.SchedulableTriggerInputTypes.DATE, date: timer.at, channelId: TIMER_CHANNEL },
    });
  });
}

export async function cancelSiteTimer(id: string): Promise<void> {
  const n = notifications;
  if (n) await quietly(() => n.cancelScheduledNotificationAsync(id));
}

/**
 * Takes back every site notification still to come that is not among `known`, the phone's ids the app has written down
 * (audit A4-I129). A transaction's notification is never touched. Never throws.
 */
export async function cancelUnknownTimers(known: string[]): Promise<void> {
  const n = notifications;
  if (!n) return;
  await quietly(async () => {
    const ours = new Set(known);
    const all = await n.getAllScheduledNotificationsAsync();
    for (const { identifier: id, content } of all) if (isTimer(content.data) && !ours.has(id)) await n.cancelScheduledNotificationAsync(id);
  });
}

/**
 * Takes site notifications that were already shown out of the phone's list (audit L24): those with the phone's ids
 * in `ids`, and with `also`, any other of the app's site notifications titled `also.title` (every one, for null) that
 * is not among `also.keep` (another site's). A transaction's notification is never touched. Never throws.
 */
export async function dismissSiteTimers(ids: string[], also?: { title: string | null; keep: string[] }): Promise<void> {
  const n = notifications;
  if (!n) return;
  await quietly(async () => {
    const known = new Set(ids);
    for (const shown of await n.getPresentedNotificationsAsync()) {
      const { identifier: id, content } = shown.request;
      if (!isTimer(content.data)) continue;
      const titled = !!also && !also.keep.includes(id) && (also.title === null || content.title === also.title);
      if (known.has(id) || titled) await n.dismissNotificationAsync(id);
    }
  });
}

const txOf = (data: unknown): string | null => {
  const tx = data && typeof data === 'object' ? (data as { tx?: unknown }).tx : null;
  return typeof tx === 'string' ? tx : null;
};
const isTimer = (data: unknown): boolean => !!data && typeof data === 'object' && (data as { timer?: unknown }).timer === true;

/**
 * What a tapped notification was about: a transaction, or a site's timer (by the phone's id for it; the app looks
 * it up among those it set, audit M14 / I2). A notification that came from outside (a push) is about nothing.
 */
export type PhoneTap = { tx: string } | { timer: string };
type Shown = { request: { identifier: string; content: { data?: unknown }; trigger?: unknown } };
const tapOf = (shown: Shown): PhoneTap | null => {
  const trigger = shown.request.trigger as { type?: unknown } | null | undefined;
  if (trigger?.type === 'push') return null;
  const data = shown.request.content.data;
  const tx = txOf(data);
  if (tx) return { tx };
  return isTimer(data) && typeof shown.request.identifier === 'string' ? { timer: shown.request.identifier } : null;
};

/**
 * Calls back with what a tapped notification was about: one tapped while the app runs, and the one that opened
 * the app, if that is how it was opened. Each once: the phone keeps the last one until it is told to forget it, and
 * would give it again to the next listener (the language changed, Android drew the app anew; audit A4-L78).
 */
export function onPhoneNoticeTapped(listener: (tap: PhoneTap) => void): () => void {
  const n = notifications;
  if (!n) return () => {};
  const take = (shown: Shown) => {
    try {
      n.clearLastNotificationResponse();
    } catch {
      // The phone's side has no way to: the tap still leads on.
    }
    const tap = tapOf(shown);
    if (tap) listener(tap);
  };
  try {
    const first = n.getLastNotificationResponse()?.notification;
    if (first) take(first);
    const sub = n.addNotificationResponseReceivedListener((response) => take(response.notification));
    return () => sub.remove();
  } catch {
    return () => {};
  }
}

/**
 * Keeps the background task registered for as long as something is out, and takes it away when nothing is: the
 * phone then has no reason to wake the app.
 */
export function watchInBackground(anyOut: boolean): void {
  const b = backgroundTask;
  const t = taskManager;
  if (!b || !t) return;
  void quietly(async () => {
    const registered = await t.isTaskRegisteredAsync(TASK);
    if (anyOut && !registered) await b.registerTaskAsync(TASK, { minimumInterval: 15 });
    else if (!anyOut && registered) await b.unregisterTaskAsync(TASK);
  });
}

// What follows runs once, when the app's code is loaded: in the app, and when the phone starts the code alone for
// the background task: with no screen and no React on Android; on an iPhone the app's start may draw them too, unseen
// (not checked on one), and the wallet's start then runs with the phone locked (A4-L29: a failed read there is no
// first run).

// What a notification does while the app is in view, from the start of every run (audit A4-L66): a timer set in an
// earlier run may come before anything is set in this one, and the library's own answer is to show everything.
load(() => notifications?.setNotificationHandler({ handleNotification: whileInView }));

// The task: one look at every transaction that is out. What it finds ended is told by the listener below.
if (taskManager && backgroundTask) {
  const { BackgroundTaskResult } = backgroundTask;
  try {
    taskManager.defineTask(TASK, async () => {
      try {
        // Run with no screen: the language of the notices is read here (docs/I18N.md).
        setLanguageFromSettings();
        await checkAll();
        if (!getActivityStore().get().some((x) => x.state === 'sent')) await quietly(() => backgroundTask.unregisterTaskAsync(TASK));
        return BackgroundTaskResult.Success;
      } catch {
        return BackgroundTaskResult.Failed;
      }
    });
  } catch {
    // No task: the app still tells of what ended when it is opened again.
  }
}

// An end found while the app is not in view goes to the phone. (In view, the app shows its own notice: TxNoticeHost.)
onTxEnded((record) => {
  if (AppState.currentState !== 'active') notify(record);
});
