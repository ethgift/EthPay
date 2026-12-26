import { fetch as expoFetch } from 'expo/fetch';
import { Platform } from 'react-native';

import EthpayCloud from '../../modules/ethpay-cloud';

import { backupId, decryptBackup, encryptBackup, type RestoreResult } from '@/core/backup/cloudBackup';
import { backupsIn, CloudError, type CloudEntry, type CloudErrorCode, type CloudKind, type CloudStore, replaceBackup } from '@/core/backup/cloudStore';
import { createDriveStore, type DriveHttp } from '@/core/backup/drive';
import { isDevelopmentBuild } from '@/core/guard/devBuild';
import { msg } from '@/i18n';

import { lockCount, whenLocked } from './lockSignal';

/**
 * The owner's own cloud for the encrypted backup of a secret phrase (M1-7, screens 6-3 and "クラウドからの復元"):
 * iCloud on an iPhone, Google Drive on Android. The phrase is encrypted on the phone with the owner's password
 * before anything is sent (src/core/backup/cloudBackup.ts); the password is neither kept nor sent, and the operator
 * has no server in between.
 */

export function cloudKind(): CloudKind {
  return Platform.OS === 'ios' ? 'icloud' : 'google';
}

/** The cloud's name as the screens say it. */
export const CLOUD_NAME: Record<CloudKind, string> = { icloud: 'iCloud', google: msg('Google ドライブ') };

const CODES: readonly CloudErrorCode[] = ['cancelled', 'no-account', 'account-check', 'unavailable', 'outdated', 'setup', 'denied', 'offline', 'full', 'not-found', 'failed'];

/**
 * A native call's rejection (or anything else thrown) as a CloudError: its `code` when it is one the app knows, else
 * 'failed'. The short code (CloudError.detail) is Google's status number when the native side gave one (`G10`), else
 * the native code (`N-ERR_…`), else the kind of JS error (`E-TypeError`). Never the message itself.
 */
function cloudError(e: unknown): CloudError {
  if (e instanceof CloudError) return e;
  const code = (e as { code?: unknown } | null)?.code;
  const message = (e as { message?: unknown } | null)?.message;
  const status = typeof message === 'string' ? /Google status (-?\d{1,6})/.exec(message)?.[1] : undefined;
  const detail = status !== undefined ? `G${status}` : typeof code === 'string' ? `N-${code}` : e instanceof Error ? `E-${e.name}` : 'E';
  // 'busy': Google's sheet is already up (a second press): as if this press was not made.
  if (code === 'busy') return new CloudError('cancelled', 'busy', detail);
  // 17 (API_NOT_CONNECTED): Google Play services are there and did not answer this once, or a feature of them is
  // missing. Not a phone without them, as the native side calls it (audit A4-I66).
  if (status === '17') return new CloudError('failed', 'failed', detail);
  const known = CODES.includes(code as CloudErrorCode) ? (code as CloudErrorCode) : 'failed';
  return new CloudError(known, known, detail);
}

// Straight to Google, the token in a header: no redirect followed (it must not travel on), no cookie.
const driveHttp: DriveHttp = async (req) => {
  const res = await expoFetch(req.url, { method: req.method, headers: req.headers, body: req.body, signal: req.signal, redirect: 'error', credentials: 'omit' });
  return { status: res.status, text: () => res.text() };
};

const none = () => new CloudError('unavailable');

/**
 * The Google access token, in memory only, and not kept through a lock: one that comes after it goes with the save it
 * was asked for (googleStore), and is not kept here (audit A4-L24).
 */
let token: string | null = null;
/** Raised each time the token is let go of. One asked for before that is not kept when it comes (audit A4-L2). */
let round = 0;
const forgetToken = () => {
  token = null;
  round++;
};
whenLocked(forgetToken);

function googleStore(): CloudStore | null {
  const native = EthpayCloud;
  if (!native?.authorizeDrive || !native.googleAvailable?.()) return null;
  // One of these is made for each thing done (a save, a list). `own`: the token it goes on with to its end, the one
  // that is there as it begins: a save that waits for its turn keeps its account, whatever is forgotten meanwhile (J11).
  const begun = round;
  let own: string | null = token;
  return createDriveStore(driveHttp, {
    async token() {
      own ??= begun === round ? token : null;
      if (own) return own;
      try {
        own = await native.authorizeDrive!(false);
      } catch (e) {
        throw cloudError(e);
      }
      if (begun === round) token = own;
      return own;
    },
    async forget(old) {
      if (token === old) token = null;
      if (own === old) own = null;
      await native.forgetToken?.(old);
    },
  });
}

function icloudStore(): CloudStore | null {
  const native = EthpayCloud;
  if (!native?.icloudList || !native.icloudSave || !native.icloudRead || !native.icloudRemove || !native.icloudAvailable?.()) return null;
  const { icloudList, icloudSave, icloudRead, icloudRemove } = native;
  const tried = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (e) {
      throw cloudError(e);
    }
  };
  return {
    kind: 'icloud',
    list: () => tried(() => icloudList.call(native)),
    save: (name, text) => tried(() => icloudSave.call(native, name, text)),
    read: (id) => tried(() => icloudRead.call(native, id)),
    remove: (id) => tried(() => icloudRemove.call(native, id)),
  };
}

/** Whether the owner can be asked which account to look in (Android: Google's account chooser). An iPhone has the one iCloud account. */
export function canChooseCloudAccount(): boolean {
  return override === undefined && Platform.OS === 'android' && !!EthpayCloud?.authorizeDrive;
}

/** Google's account chooser, whatever was allowed before. What follows (list, read) uses the account picked, until forgetCloudAccount or the app locks. */
export async function chooseCloudAccount(): Promise<void> {
  const native = EthpayCloud;
  if (!native?.authorizeDrive) throw none();
  forgetToken();
  const begun = round;
  let picked: string;
  try {
    picked = await native.authorizeDrive(true);
  } catch (e) {
    throw cloudError(e);
  }
  // Locked while Google's screen was up (audit A4-L24), or the screen that asked was left (A4-L2): whoever picked it
  // there, it is not used.
  if (begun !== round) throw new CloudError('stopped');
  token = picked;
}

/**
 * As the restore screen or the saving screen is left: the account picked there was for that, not for what is saved
 * later (audit A4-L2, J11: somebody else's account, picked without the owner's PIN, would have been saved to without a
 * word).
 */
export function forgetCloudAccount(): void {
  forgetToken();
}

let override: CloudStore | null | undefined;

/** Tests only: a cloud in memory in place of the phone's (undefined: the phone's again). */
export function setCloudStoreForTest(store: CloudStore | null | undefined): void {
  override = store;
}

/** This phone's cloud; null when this build or phone has none the app can use. */
export function cloudStore(): CloudStore | null {
  if (override !== undefined) return override;
  return Platform.OS === 'ios' ? icloudStore() : Platform.OS === 'android' ? googleStore() : null;
}

/** How long the screens wait to hear whose account it is (ms); what was done there stands either way. */
const ACCOUNT_WAIT_MS = 3000;

/** Whose account `store` is, by the token it goes on with; null when the cloud does not say, or not soon. Never throws. */
async function accountOf(store: CloudStore): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), ACCOUNT_WAIT_MS)));
  const account = await Promise.race([Promise.resolve(store.account?.() ?? null).catch(() => null), late]);
  clearTimeout(timer);
  return account;
}

/** The account a screen has just looked in, or that was just picked (Google; audit A4-L22). Null: not said. */
export async function cloudAccount(): Promise<string | null> {
  const store = cloudStore();
  return store ? accountOf(store) : null;
}

/** The save under way, if any. */
let saving: Promise<unknown> = Promise.resolve();

/**
 * Encrypts one secret phrase with the password and saves it, replacing the earlier file of the same phrase in that
 * account, whichever phone or install saved it: the last save counts (audit A4-L57). Returns
 * once the cloud has it and it was read back the same, with the account it went to when the cloud says it (Google),
 * and whether an earlier file could not be removed (`oldLeft`).
 * One at a time: a save whose screen was left still runs, and must not end after, or beside, the one pressed later with
 * another password (audit A4-L6). The one pressed last is the backup that stays.
 * The wallet locking while the cloud is asked (Google's sheet puts the app behind it) stops it: nothing is encrypted
 * for an account picked over a locked wallet ('stopped'; audit A4-L24). Once it is being sent, it goes on to its end.
 * Either way the caller says how it ended, after the next unlock if its screen is gone (cloudOutcome.ts).
 * The Argon2id step blocks for a second or two: the caller shows its "working" state first.
 */
export async function saveCloudBackup(mnemonic: string, password: string): Promise<{ kind: CloudKind; account: string | null; oldLeft: boolean }> {
  const store = cloudStore();
  if (!store) throw none();
  const begun = lockCount();
  // Its place is taken at the press, before the cloud is asked: a list slow to come back put the earlier press last,
  // over the later one's password (J09).
  const mine = saving.then(async () => {
    // The cloud first (the account chooser, the consent): nothing is encrypted for a cloud that then says no.
    await store.list();
    if (begun !== lockCount()) throw new CloudError('stopped');
    return replaceBackup(store, backupId(mnemonic), JSON.stringify(encryptBackup(mnemonic, password)));
  });
  saving = mine.catch(() => {});
  const { oldLeft } = await mine;
  return { kind: store.kind, account: await accountOf(store), oldLeft };
}

/** The backups in this phone's cloud account, newest first. */
export async function listCloudBackups(): Promise<CloudEntry[]> {
  const store = cloudStore();
  if (!store) throw none();
  return backupsIn(await store.list());
}

/** Reads one backup and opens it with the password. Blocks for a second or two, as saving does. */
export async function openCloudBackup(id: string, password: string): Promise<RestoreResult> {
  const store = cloudStore();
  if (!store) throw none();
  const text = await store.read(id);
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not-a-backup' };
  }
  return decryptBackup(file, password);
}

/**
 * What the screens say when iCloud could not be used: keys, shown through `t()` (the language can change while the
 * app runs). Nothing for 'cancelled'. 'outdated' and 'denied' are Google's only. 'unsure' comes from saving only.
 */
export const CLOUD_ERROR_TEXT: Record<Exclude<CloudErrorCode, 'cancelled' | 'stopped'>, string> = {
  'no-account': msg('このスマホに、クラウドのアカウントがありません。スマホの設定でサインインしてから、もう一度ためしてください。'),
  'account-check': msg('iCloud のアカウントの確認が要ります。スマホの設定で iCloud を開いてから、もう一度ためしてください。'),
  unavailable: msg('このスマホでは、クラウドを使えません。「紙に書く」を使ってください。'),
  outdated: msg('このスマホでは、クラウドを使えません。「紙に書く」を使ってください。'),
  setup: msg('このアプリの準備ができていないため、いまはクラウドを使えません。「紙に書く」を使ってください。'),
  denied: msg('クラウドでエラーが起きました。少し待ってから、もう一度ためしてください。'),
  offline: msg('クラウドにつながりませんでした。電波のよい所で、もう一度ためしてください。'),
  full: msg('クラウドの空きが足りません。空きを作ってから、もう一度ためしてください。'),
  'not-found': msg('このバックアップは、もうクラウドにありません。'),
  unsure: msg('保存できたか確かめられませんでした。もう一度保存してください。'),
  failed: msg('クラウドでエラーが起きました。少し待ってから、もう一度ためしてください。'),
};

/**
 * The same for Google Drive (Android), one plain reason each (owner, 2026-12-17: 「クラウドに保存」 must never fail
 * without a word). 'setup' is the app's own lack, not the owner's: a store build never shows it. 'failed' carries a
 * short code ({code}) the owner can pass on: see docs/CLOUD_BACKUP.md §5. 'account-check' is iCloud's only.
 */
export const GOOGLE_ERROR_TEXT: Record<Exclude<CloudErrorCode, 'cancelled' | 'failed' | 'account-check' | 'stopped'>, string> = {
  'no-account': msg('このスマホに Google のアカウントがありません。スマホの設定で Google のアカウントを追加してから、もう一度ためしてください。'),
  unavailable: msg('このスマホには Google Play 開発者サービスがないため、Google ドライブを使えません。「紙に書く」を使ってください。'),
  outdated: msg('Google Play 開発者サービスが古いため、Google ドライブを使えません。Play ストアで更新してから、もう一度ためしてください。'),
  setup: msg('Google への保存の準備が、まだできていません（アプリの設定）。いまは「紙に書く」を使ってください。'),
  denied: msg('Google ドライブを使うことが許可されませんでした。もう一度ためして、Google の画面で許可してください。'),
  offline: msg('Google につながりませんでした。電波のよい所で、もう一度ためしてください。'),
  full: msg('Google ドライブの空きが足りません。空きを作ってから、もう一度ためしてください。'),
  'not-found': msg('このバックアップは、もうクラウドにありません。'),
  unsure: msg('保存できたか確かめられませんでした。もう一度保存してください。'),
};

/** The wallet locked before anything was sent (audit A4-L24). */
export const CLOUD_STOPPED = msg('途中でロックされたので、止まりました。もう一度ためしてください。');

export const GOOGLE_FAILED_SAVE = msg('Google に保存できませんでした（コード {code}）。少し待ってから、もう一度ためしてください。');
export const GOOGLE_FAILED_RESTORE = msg('Google ドライブから読み込めませんでした（コード {code}）。少し待ってから、もう一度ためしてください。');
/** The quiet line when Google's sheet was closed: not an error, but not nothing either (the owner wondered, 2026-12-17). */
export const GOOGLE_CLOSED_SAVE = msg('Google の画面が閉じられたので、保存していません。');
export const GOOGLE_CLOSED_RESTORE = msg('Google の画面が閉じられたので、バックアップを見ていません。');

/** Saving, when this phone has no cloud the app can use. */
export const CLOUD_UNUSABLE = msg('このスマホでは、クラウドを使えません。「紙に書く」を使ってください。');
/** While restoring there is no 「紙に書く」 to send the owner to: the words are typed in instead. */
export const CLOUD_UNUSABLE_RESTORE = msg('このスマホでは、クラウドを使えません。ひみつの言葉を入力して読み込んでください。');
const GOOGLE_SETUP_RESTORE = msg('Google からの読み込みの準備が、まだできていません（アプリの設定）。ひみつの言葉を入力して読み込んでください。');
const GOOGLE_PLAY_MISSING_RESTORE = msg('このスマホには Google Play 開発者サービスがないため、Google ドライブを使えません。ひみつの言葉を入力して読み込んでください。');

/**
 * A line for the screen: `text` is a key for `t()` with `values` for it. `quiet`: not an error (Google's sheet was
 * closed), shown in the plain colour.
 */
export type CloudErrorLine = { text: string; values?: Record<string, string>; quiet?: true };

/** Dev builds only (logcat, tag ReactNativeJS): the code and the short code, never a message, token or file. */
function logFailure(err: CloudError, where: string): void {
  if (isDevelopmentBuild()) console.warn(`[cloud] ${where} ${err.code}${err.detail ? ` ${err.detail}` : ''}`);
}

/**
 * The line for a failure, or null when nothing is to be said (iCloud: the owner closed the sheet). `restoring`: the
 * line of the restore screen, where the saving one would point at 「紙に書く」.
 */
export function cloudErrorLine(e: unknown, restoring = false): CloudErrorLine | null {
  const err = cloudError(e);
  logFailure(err, restoring ? 'restore' : 'save');
  const code = err.code;
  if (code === 'stopped') return { text: CLOUD_STOPPED };
  if (cloudKind() !== 'google') {
    if (code === 'cancelled') return null;
    if (restoring && (code === 'unavailable' || code === 'setup' || code === 'outdated')) return { text: CLOUD_UNUSABLE_RESTORE };
    return { text: CLOUD_ERROR_TEXT[code] };
  }
  if (code === 'account-check') return { text: CLOUD_ERROR_TEXT[code] };
  if (code === 'cancelled') return { text: restoring ? GOOGLE_CLOSED_RESTORE : GOOGLE_CLOSED_SAVE, quiet: true };
  if (code === 'failed') return { text: restoring ? GOOGLE_FAILED_RESTORE : GOOGLE_FAILED_SAVE, values: { code: err.detail ?? '-' } };
  if (restoring && code === 'setup') return { text: GOOGLE_SETUP_RESTORE };
  if (restoring && code === 'unavailable') return { text: GOOGLE_PLAY_MISSING_RESTORE };
  return { text: GOOGLE_ERROR_TEXT[code] };
}

/**
 * Why the cloud cannot be used at all on this phone (cloudStore() is null), as a key for `t()`. On Android, Google
 * Play services' own answer tells "missing" from "too old" (a build made before it could say gives the general line).
 */
export function cloudUnusableText(restoring = false): string {
  if (Platform.OS === 'android' && override === undefined) {
    let status: number | undefined;
    try {
      status = EthpayCloud?.googleStatus?.();
    } catch {
      status = undefined;
    }
    if (status !== undefined && isDevelopmentBuild()) console.warn(`[cloud] play-services ${status}`);
    // ConnectionResult: 2 too old, 18 being updated; 1 missing, 3 turned off, 9 not genuine.
    if (status === 2 || status === 18) return GOOGLE_ERROR_TEXT.outdated;
    if (status === 1 || status === 3 || status === 9) return restoring ? GOOGLE_PLAY_MISSING_RESTORE : GOOGLE_ERROR_TEXT.unavailable;
  }
  return restoring ? CLOUD_UNUSABLE_RESTORE : CLOUD_UNUSABLE;
}
