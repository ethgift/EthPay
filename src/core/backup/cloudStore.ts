/**
 * Where an encrypted backup (cloudBackup.ts) is kept: the owner's own iCloud or Google Drive, in the part only this
 * app reads (M1-7, screen 6-3). The operator has no server in between and never sees the file.
 *
 * What is kept is small text files, one per secret phrase. A file's name is made one way from the phrase in it
 * (backupId, cloudBackup.ts): the same phrase has the same name after a restore, typed in again or on a second phone,
 * and nothing about the wallet can be read from it (audit A4-L57).
 */

export type CloudKind = 'google' | 'icloud';

export type CloudEntry = {
  id: string;
  name: string;
  /** When it was last saved, by the cloud's clock (ms since 1970); 0 when the cloud did not say. */
  at: number;
};

/**
 * - cancelled: the owner closed the cloud's own sheet (the account chooser, the consent).
 * - no-account: no cloud account on this phone (not signed in to iCloud; no Google account).
 * - account-check: signed in to iCloud, but the account has to be checked in the phone's settings before it is used.
 * - unavailable: this phone cannot reach the cloud at all (no Google Play services, iCloud restricted).
 * - outdated: Google Play services are there but too old (or being updated) for the request.
 * - setup: this build is not set up for the cloud (no OAuth client for its signing key; no iCloud container).
 * - denied: the account did not allow the app its folder (the Drive tick left off on Google's sheet; Drive said 403).
 * - offline: the request did not get through.
 * - full: the owner's storage is full.
 * - not-found: the file is no longer there.
 * - stopped: the wallet locked while the cloud was being asked, before anything was encrypted or sent.
 * - unsure: the new file was sent, and it is not known whether it is there (no answer, or reading it back failed).
 * - failed: anything else (the cloud answered with an error).
 */
export type CloudErrorCode = 'cancelled' | 'no-account' | 'account-check' | 'unavailable' | 'outdated' | 'setup' | 'denied' | 'offline' | 'full' | 'not-found' | 'stopped' | 'unsure' | 'failed';

/**
 * A short code that says what happened, for the owner to pass on (shown with 'failed') and for the dev-build log:
 * `G10` Google Play services' status 10, `D403-rateLimitExceeded` Drive's HTTP status and reason, `V-read` the read-back
 * differed. Never a token, a file's text or a message from elsewhere: letters, digits, - and _ only, 40 at most.
 */
export function shortCode(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
}

export class CloudError extends Error {
  readonly detail: string | undefined;

  constructor(
    readonly code: CloudErrorCode,
    message: string = code,
    detail?: string,
  ) {
    super(message);
    this.name = 'CloudError';
    this.detail = detail === undefined ? undefined : shortCode(detail) || undefined;
  }
}

export interface CloudStore {
  readonly kind: CloudKind;
  /** The app's backup files, newest first. Asks the owner to pick or allow the account when needed. */
  list(): Promise<CloudEntry[]>;
  /** Writes a new file. An older file of the same name is left: see replaceBackup. */
  save(name: string, text: string): Promise<CloudEntry>;
  read(id: string): Promise<string>;
  remove(id: string): Promise<void>;
  /** Whose cloud it is, as its owner knows it (Google: the account's address); null when it does not say. Absent: there is only one (iCloud). */
  account?(): Promise<string | null>;
}

/** Far above any backup (a 24-word phrase makes about 600 bytes): anything larger is not one of ours. */
export const MAX_BACKUP_BYTES = 4096;

const NAME = /^ethpay-backup-([A-Za-z0-9_-]{1,64})\.json$/;

/** The file name for one phrase's backup. `id`: backupId(phrase). */
export function backupName(id: string): string {
  const name = `ethpay-backup-${id}.json`;
  if (!NAME.test(name)) throw new Error('Not an id a file can be named after.');
  return name;
}

export const isBackupName = (name: string) => NAME.test(name);

/** Only the app's own backup files, newest first (what the restore screen lists). */
export function backupsIn(entries: readonly CloudEntry[]): CloudEntry[] {
  return entries.filter((e) => isBackupName(e.name)).sort((a, b) => b.at - a.at);
}

/** Whether a save that failed may have put the file there all the same: no answer, or one that says neither. */
function mayBeThere(e: unknown): boolean {
  return e instanceof CloudError && (e.code === 'offline' || (e.code === 'failed' && !/^D4/.test(e.detail ?? '')));
}

/** Between the tries to remove an earlier file (ms): the save itself has just gone through, so one more try mostly does. */
const REMOVE_WAITS_MS = [500, 1500];

/** Whether the file is gone; one that is not found is. */
async function removed(store: CloudStore, id: string, waits: readonly number[]): Promise<boolean> {
  for (let n = 0; ; n++) {
    try {
      await store.remove(id);
      return true;
    } catch (e) {
      if (e instanceof CloudError && e.code === 'not-found') return true;
      if (n >= waits.length) return false;
      await new Promise((r) => setTimeout(r, waits[n]));
    }
  }
}

const unsure = (e: unknown) => new CloudError('unsure', 'Sent, and not known to be there.', e instanceof CloudError ? (e.detail ?? e.code) : undefined);

/**
 * Saves one phrase's backup and reads it back before saying so: the file in the cloud is the same text, byte for
 * byte, or the save did not happen. Older files of the same name (an earlier backup of this phrase, from this install
 * or any other, perhaps under an older password; audit A4-L57) are removed only after that; a failure to remove them,
 * after a few tries, is not a failure to save, but said (`oldLeft`: the earlier password still opens one; audit
 * A4-L21). From the moment the file was sent, a failure is 'unsure' unless the cloud refused it: the new file may be
 * there, under the new password, beside the earlier one (audit A4-I64). Saving again puts that right.
 */
export async function replaceBackup(
  store: CloudStore,
  id: string,
  text: string,
  removeWaits: readonly number[] = REMOVE_WAITS_MS,
): Promise<{ saved: CloudEntry; oldLeft: boolean }> {
  if (new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) throw new CloudError('failed', 'Too large to be a backup.', 'V-size');
  const name = backupName(id);
  const before = (await store.list()).filter((e) => e.name === name);
  const saved = await store.save(name, text).catch((e: unknown) => {
    throw mayBeThere(e) ? unsure(e) : e;
  });
  const back = await store.read(saved.id).catch((e: unknown) => {
    throw unsure(e);
  });
  if (back !== text) throw new CloudError('unsure', 'What was read back is not what was saved.', 'V-read');
  let oldLeft = false;
  for (const old of before) {
    if (old.id !== saved.id && !(await removed(store, old.id, removeWaits))) oldLeft = true;
  }
  return { saved, oldLeft };
}
