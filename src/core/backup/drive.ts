import { bytesToHex } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';

import { CloudError, type CloudEntry, type CloudStore, MAX_BACKUP_BYTES } from './cloudStore';

/**
 * Google Drive as the place for encrypted backups (Android; M1-7).
 *
 * Only the "application data folder" is used: a folder of the owner's Drive that this app alone reads and that is
 * not among the owner's files. The permission asked for (`drive.appdata`) reaches nothing else in the Drive, and
 * Google classes it as non-sensitive (checked 2026-12-17:
 * https://developers.google.com/workspace/drive/api/guides/api-specific-auth).
 *
 * Requests go from the phone straight to Google with a short-lived access token that the phone's Google Play
 * services hand out; the token is kept in memory only, by the caller. No redirect is followed, and a token Google
 * refuses is forgotten and asked for once more.
 */

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';

const ABOUT = 'https://www.googleapis.com/drive/v3/about';
const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

/**
 * How many pages of a list are read. Google may answer with fewer files than asked for, or none, and still have more
 * (audit A4-L34); an app folder with more than this many pages is not one of ours.
 */
export const DRIVE_MAX_PAGES = 20;

/** A page's mark for the next one, as Google writes it; put in a URL only percent-encoded. */
const PAGE_TOKEN = /^[!-~]{1,2048}$/;

/** The longest one request may take (ms). */
export const DRIVE_TIMEOUT_MS = 20_000;

export type DriveRequest = {
  method: 'GET' | 'POST' | 'DELETE';
  url: string;
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
};

/** One HTTPS request that follows no redirect and sends no cookie. Throws when the request does not get through. */
export type DriveHttp = (req: DriveRequest) => Promise<{ status: number; text(): Promise<string> }>;

export type DriveAuth = {
  /** An access token for DRIVE_SCOPE; asks the owner when it has to. Throws a CloudError. */
  token(): Promise<string>;
  /** Google refused this token: it is not to be handed out again. */
  forget(token: string): Promise<void>;
};

/** Drive's own ids are letters, digits, - and _. Anything else never goes into a URL. */
const ID = /^[A-Za-z0-9_-]{1,128}$/;

/** An address as Google writes one: printable ASCII, one @, no spaces. */
const EMAIL = /^[!-?A-~]{1,64}@[A-Za-z0-9.-]{1,190}$/;

type DriveFile = { id?: unknown; name?: unknown; modifiedTime?: unknown; size?: unknown };

function entryOf(f: DriveFile): CloudEntry | null {
  if (typeof f.id !== 'string' || !ID.test(f.id) || typeof f.name !== 'string') return null;
  // Drive says the size as a string of digits; a file too large to be a backup is not listed.
  if (f.size !== undefined && !(Number(f.size) <= MAX_BACKUP_BYTES)) return null;
  const at = typeof f.modifiedTime === 'string' ? Date.parse(f.modifiedTime) : NaN;
  return { id: f.id, name: f.name, at: Number.isFinite(at) ? at : 0 };
}

/** Google's reason for an error answer: `error.errors[0].reason`, else `error.details[].reason` (the newer form). */
function reasonOf(body: string): string {
  try {
    const e = (JSON.parse(body) as { error?: { errors?: { reason?: unknown }[]; details?: { reason?: unknown }[] } }).error;
    const r = e?.errors?.[0]?.reason ?? e?.details?.find((d) => typeof d?.reason === 'string')?.reason;
    return typeof r === 'string' ? r : '';
  } catch {
    return '';
  }
}

export function createDriveStore(http: DriveHttp, auth: DriveAuth): CloudStore {
  async function send(token: string, req: Omit<DriveRequest, 'signal' | 'headers'> & { headers?: Record<string, string> }) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), DRIVE_TIMEOUT_MS);
    try {
      const res = await http({ ...req, headers: { ...req.headers, Authorization: `Bearer ${token}` }, signal: stop.signal });
      return { status: res.status, body: await res.text() };
    } catch {
      // Not through at all (no network, a time-out, a redirect that was not followed).
      throw new CloudError('offline');
    } finally {
      clearTimeout(timer);
    }
  }

  /** Sends with a token; a token Google refuses (401) is forgotten and one more is asked for, once. */
  async function call(req: Omit<DriveRequest, 'signal' | 'headers'> & { headers?: Record<string, string> }): Promise<string> {
    let token = await auth.token();
    let res = await send(token, req);
    if (res.status === 401) {
      await auth.forget(token).catch(() => {});
      token = await auth.token();
      res = await send(token, req);
    }
    if (res.status >= 200 && res.status < 300) return res.body;
    const reason = reasonOf(res.body);
    const detail = `D${res.status}${reason ? `-${reason}` : ''}`;
    if (res.status === 404) throw new CloudError('not-found', 'not-found', detail);
    if (reason === 'storageQuotaExceeded' || reason === 'teamDriveFileLimitExceeded') throw new CloudError('full', 'full', detail);
    // The operator's Google Cloud project is not ready (the Drive API is off there): nothing the owner of the phone can mend.
    if (reason === 'accessNotConfigured' || reason === 'SERVICE_DISABLED') throw new CloudError('setup', 'setup', detail);
    // Also a 403 that speaks of permission (insufficientPermissions…): the box in Google's sheet was looked at before
    // the token was handed over (EthpayCloudModule, 'denied'), and pressing again brings no sheet up, so the owner is
    // told the code, not to allow it there (audit A4-I14).
    throw new CloudError('failed', `Drive answered ${res.status}${reason ? ` (${reason})` : ''}`, detail);
  }

  return {
    kind: 'google',

    async list() {
      const q = 'spaces=appDataFolder&pageSize=100&orderBy=modifiedTime%20desc&fields=nextPageToken%2Cfiles(id%2Cname%2CmodifiedTime%2Csize)';
      // By id: a file saved or removed meanwhile moves the pages, and one can then be on two of them.
      const entries = new Map<string, CloudEntry>();
      let page = '';
      // To the last page: a page can be empty with more to come. A part of the list never passes for all of it (audit A4-L34).
      for (let n = 0; n < DRIVE_MAX_PAGES; n++) {
        const body = await call({ method: 'GET', url: `${FILES}?${q}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}` });
        let answer: { files?: unknown; nextPageToken?: unknown };
        try {
          answer = (JSON.parse(body) ?? {}) as typeof answer;
        } catch {
          throw new CloudError('failed', 'Drive answered with something that is not a list.', 'D-list');
        }
        if (Array.isArray(answer.files)) {
          for (const f of answer.files) {
            const entry = entryOf((f ?? {}) as DriveFile);
            if (entry && !entries.has(entry.id)) entries.set(entry.id, entry);
          }
        }
        if (answer.nextPageToken === undefined || answer.nextPageToken === '') return [...entries.values()];
        if (typeof answer.nextPageToken !== 'string' || !PAGE_TOKEN.test(answer.nextPageToken)) throw new CloudError('failed', 'Drive gave no usable mark for the next page.', 'D-list');
        page = answer.nextPageToken;
      }
      throw new CloudError('failed', 'The list has no end.', 'D-list');
    },

    async save(name, text) {
      // One request carrying the file's description and its text (Drive's "multipart" upload).
      const boundary = `ethpay${bytesToHex(randomBytes(12)).replace(/^0x/, '')}`;
      const meta = JSON.stringify({ name, parents: ['appDataFolder'], mimeType: 'application/json' });
      const body =
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
        `--${boundary}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${boundary}--`;
      const out = await call({
        method: 'POST',
        url: `${UPLOAD}?uploadType=multipart&fields=id%2Cname%2CmodifiedTime`,
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      });
      let entry: CloudEntry | null = null;
      try {
        entry = entryOf(JSON.parse(out) as DriveFile);
      } catch {
        entry = null;
      }
      if (!entry) throw new CloudError('failed', 'Drive did not say what it saved.', 'D-save');
      return entry;
    },

    async read(id) {
      if (!ID.test(id)) throw new CloudError('not-found');
      // No more than a backup's length is asked for, whatever the file is.
      const text = await call({ method: 'GET', url: `${FILES}/${id}?alt=media`, headers: { Range: `bytes=0-${MAX_BACKUP_BYTES}` } });
      if (new TextEncoder().encode(text).length > MAX_BACKUP_BYTES) throw new CloudError('failed', 'Too large to be a backup.', 'D-size');
      return text;
    },

    async remove(id) {
      if (!ID.test(id)) throw new CloudError('not-found');
      await call({ method: 'DELETE', url: `${FILES}/${id}` });
    },

    // Allowed by drive.appdata (checked 2026-12-23: https://developers.google.com/workspace/drive/api/reference/rest/v3/about/get).
    // Google may leave the address out. Only shown on the phone, never kept or sent.
    async account() {
      const body = await call({ method: 'GET', url: `${ABOUT}?fields=user(emailAddress)` });
      try {
        const email = (JSON.parse(body) as { user?: { emailAddress?: unknown } }).user?.emailAddress;
        return typeof email === 'string' && EMAIL.test(email) ? email : null;
      } catch {
        return null;
      }
    },
  };
}
