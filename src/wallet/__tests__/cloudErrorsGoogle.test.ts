/**
 * 「クラウドに保存」 on Android never fails without a word (owner, 2026-12-17). On the owner's phone, with no OAuth
 * client made yet, Google's sheet closed and the app said nothing. Each way Google Play services, the authorization
 * or Drive can say no is told apart here, with the native module and Drive's answers made up.
 */
import { Platform } from 'react-native';

import { CloudError } from '@/core/backup/cloudStore';
import { t } from '@/i18n';

import {
  chooseCloudAccount,
  CLOUD_STOPPED,
  CLOUD_UNUSABLE,
  CLOUD_UNUSABLE_RESTORE,
  cloudErrorLine,
  cloudStore,
  cloudUnusableText,
  forgetCloudAccount,
  GOOGLE_CLOSED_RESTORE,
  GOOGLE_CLOSED_SAVE,
  GOOGLE_ERROR_TEXT,
  GOOGLE_FAILED_RESTORE,
  GOOGLE_FAILED_SAVE,
  listCloudBackups,
  saveCloudBackup,
} from '../cloudBackup';
import { tellLocked, tellOpened } from '../lockSignal';

// Public dev phrase.
const PHRASE = 'test test test test test test test test test test test junk';
const TOKEN = 'ya29.not-a-real-token';

const mockNative: {
  googleAvailable: jest.Mock;
  googleStatus: jest.Mock;
  authorizeDrive: jest.Mock;
  forgetToken: jest.Mock;
} = {
  googleAvailable: jest.fn(() => true),
  googleStatus: jest.fn(() => 0),
  authorizeDrive: jest.fn(),
  forgetToken: jest.fn(async () => {}),
};
// A getter: the module under test is imported (hoisted) before mockNative is made.
jest.mock('../../../modules/ethpay-cloud', () => ({
  __esModule: true,
  get default() {
    return mockNative;
  },
}));

const mockFetch = jest.fn();
jest.mock('expo/fetch', () => ({ fetch: (...a: unknown[]) => mockFetch(...a) }));

jest.mock('@/core/crypto/kdf', () => {
  const actual = jest.requireActual('@/core/crypto/kdf');
  return { ...actual, deriveKey: (secret: Uint8Array, salt: Uint8Array, p: object) => actual.deriveKey(secret, salt, { ...p, m: 64, t: 1 }) };
});

/** What Expo hands JS for a native promise.reject(code, message): an error with the code, the message wrapped. */
function rejected(code: string, message: string) {
  return Object.assign(new Error(`Call to function 'EthpayCloud.authorizeDrive' has been rejected.\n→ Caused by: ${message}`), { code });
}

const answer = (status: number, body: unknown) => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const driveError = (status: number, reason: string) => answer(status, { error: { code: status, errors: [{ reason }] } });

let warn: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  mockFetch.mockReset();
  jest.replaceProperty(Platform, 'OS', 'android');
  mockNative.googleAvailable.mockReturnValue(true);
  mockNative.googleStatus.mockReturnValue(0);
  mockNative.authorizeDrive.mockResolvedValue(TOKEN);
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  // The token is kept in memory until the wallet locks: each test asks Google afresh.
  tellLocked();
  tellOpened();
});
afterEach(() => warn.mockRestore());

/** Saves once, as the screen does, and gives back the line the screen would show. */
async function lineOfSave(restoring = false) {
  const e = await (restoring ? listCloudBackups() : saveCloudBackup(PHRASE, 'correct horse battery')).then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).not.toBeNull();
  return cloudErrorLine(e, restoring);
}

describe('Google refuses the authorization (the native module rejects)', () => {
  it("no OAuth client for this app (DEVELOPER_ERROR, status 10): the app's own setup, said as such", async () => {
    mockNative.authorizeDrive.mockRejectedValue(rejected('setup', 'Google status 10'));
    const line = await lineOfSave();
    expect(line).toEqual({ text: GOOGLE_ERROR_TEXT.setup });
    expect(t(line!.text)).toBe('Google への保存の準備が、まだできていません（アプリの設定）。いまは「紙に書く」を使ってください。');
    // Restoring says the same, without 「紙に書く」.
    const restore = cloudErrorLine(rejected('setup', 'Google status 10'), true);
    expect(restore?.text).toContain('Google からの読み込みの準備');
    expect(restore?.text).not.toContain('紙に書く');
  });

  it('the owner closed the sheet (status 16): no error, a quiet line', async () => {
    mockNative.authorizeDrive.mockRejectedValue(rejected('cancelled', 'Google status 16'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_CLOSED_SAVE, quiet: true });
    expect(cloudErrorLine(rejected('cancelled', 'Closed without allowing.'), true)).toEqual({ text: GOOGLE_CLOSED_RESTORE, quiet: true });
    // A second press while the sheet is up is the same.
    expect(cloudErrorLine({ code: 'busy' })?.quiet).toBe(true);
  });

  it('the Drive folder was not allowed on the sheet: said, not taken for a cancel', async () => {
    mockNative.authorizeDrive.mockRejectedValue(rejected('denied', 'The Drive app folder was not allowed.'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_ERROR_TEXT.denied });
  });

  it('no network while asking Google (status 7)', async () => {
    mockNative.authorizeDrive.mockRejectedValue(rejected('offline', 'Google status 7'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_ERROR_TEXT.offline });
  });

  it('Google Play services missing or too old', async () => {
    mockNative.authorizeDrive.mockRejectedValue(rejected('unavailable', 'Google status 1'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_ERROR_TEXT.unavailable });
    mockNative.authorizeDrive.mockRejectedValue(rejected('outdated', 'Google status 2'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_ERROR_TEXT.outdated });
  });

  it('Google Play services there but not answering (status 17): try again, with the code; the phone is not called one without them (audit A4-I66)', async () => {
    mockNative.authorizeDrive.mockRejectedValue(rejected('unavailable', 'Google status 17'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_FAILED_SAVE, values: { code: 'G17' } });
    expect(await lineOfSave(true)).toEqual({ text: GOOGLE_FAILED_RESTORE, values: { code: 'G17' } });
  });

  it('no Google account on the phone (status 4)', async () => {
    mockNative.authorizeDrive.mockRejectedValue(rejected('no-account', 'Google status 4'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_ERROR_TEXT['no-account'] });
  });

  it('anything else: 「Google に保存できませんでした」 with a short code the owner can pass on', async () => {
    mockNative.authorizeDrive.mockRejectedValue(rejected('failed', 'Google status 8'));
    const line = await lineOfSave();
    expect(line).toEqual({ text: GOOGLE_FAILED_SAVE, values: { code: 'G8' } });
    expect(t(line!.text, line!.values)).toBe('Google に保存できませんでした（コード G8）。少し待ってから、もう一度ためしてください。');
    // A code the app does not know, with no status: the native code, cut to letters and digits.
    mockNative.authorizeDrive.mockRejectedValue({ code: 'ERR_UNEXPECTED thing<script>' });
    expect((await lineOfSave())?.values).toEqual({ code: 'N-ERR_UNEXPECTEDthingscript' });
    // Restoring says 読み込めませんでした.
    expect(cloudErrorLine(rejected('failed', 'Google status 13'), true)).toEqual({ text: GOOGLE_FAILED_RESTORE, values: { code: 'G13' } });
  });
});

describe('the account picked on the restore screen (audit A4-L2)', () => {
  it('is not the one a later save goes to: once that screen is left, Google is asked again', async () => {
    const list = answer(200, { files: [] });
    mockNative.authorizeDrive.mockResolvedValueOnce('theirs').mockResolvedValue('owners');
    mockFetch.mockResolvedValueOnce(list);
    await chooseCloudAccount();
    await listCloudBackups();
    expect(mockFetch.mock.calls[0][1].headers.Authorization).toBe('Bearer theirs');
    forgetCloudAccount();
    mockFetch.mockResolvedValueOnce(list).mockResolvedValueOnce(driveError(500, 'x'));
    await lineOfSave();
    expect(mockNative.authorizeDrive.mock.calls).toEqual([[true], [false]]);
    for (const c of mockFetch.mock.calls.slice(1)) expect(c[1].headers.Authorization).toBe('Bearer owners');
  });
});

// The check of the fix: the screen was left with Google's chooser still up, and the account picked after that was kept.
describe('the restore screen left while Google is asked (audit A4-L2)', () => {
  const list = answer(200, { files: [] });
  const bearers = () => mockFetch.mock.calls.map((c) => c[1].headers.Authorization);
  beforeEach(() => mockFetch.mockResolvedValue(list));

  it('an account picked after that is not used', async () => {
    mockNative.authorizeDrive.mockImplementationOnce(async () => {
      forgetCloudAccount();
      return 'theirs';
    });
    await expect(chooseCloudAccount()).rejects.toMatchObject({ code: 'stopped' });
    mockNative.authorizeDrive.mockResolvedValue('owners');
    await listCloudBackups();
    expect(bearers()).toEqual(['Bearer owners']);
  });

  it('nor is one a list of that screen was still waiting for', async () => {
    mockNative.authorizeDrive.mockImplementationOnce(async () => {
      forgetCloudAccount();
      return 'theirs';
    });
    await listCloudBackups();
    mockNative.authorizeDrive.mockResolvedValue('owners');
    await listCloudBackups();
    expect(bearers()).toEqual(['Bearer theirs', 'Bearer owners']);
  });

  it('an account picked stays the one picked, whatever was asked for before it comes in later', async () => {
    let late!: (token: string) => void;
    mockNative.authorizeDrive.mockImplementationOnce(() => new Promise((r) => (late = r))).mockResolvedValueOnce('picked');
    const before = listCloudBackups();
    await chooseCloudAccount();
    late('before');
    await before;
    await listCloudBackups();
    expect(bearers()).toEqual(['Bearer before', 'Bearer picked']);
  });

  it('a save begun with the account picked goes on with it, also when it had to wait for its turn (J11)', async () => {
    mockNative.authorizeDrive.mockResolvedValueOnce('picked').mockResolvedValue('owners');
    await chooseCloudAccount();
    mockFetch.mockReset().mockResolvedValue(driveError(500, 'x'));
    const save = lineOfSave();
    forgetCloudAccount();
    await save;
    await lineOfSave();
    expect(bearers()).toEqual(['Bearer picked', 'Bearer owners']);
  });
});

describe('the wallet locks while a save is under way (audit A4-L24)', () => {
  const list = answer(200, { files: [] });
  const savedAnswer = answer(200, { id: 'f1', name: 'ethpay-backup-w1.json', modifiedTime: '2026-12-17T00:00:00Z' });
  const bearers = () => mockFetch.mock.calls.map((c) => c[1].headers.Authorization);

  it('while Google’s sheet is up: stopped before anything is encrypted, and the token that came is not kept', async () => {
    mockNative.authorizeDrive.mockImplementationOnce(async () => {
      tellLocked();
      tellOpened();
      return 'theirs';
    });
    mockFetch.mockResolvedValue(list);
    expect(await lineOfSave()).toEqual({ text: CLOUD_STOPPED });
    // The list alone was asked for; nothing was sent.
    expect(mockFetch.mock.calls.map((c) => c[1].method)).toEqual(['GET']);
    mockNative.authorizeDrive.mockResolvedValue('owners');
    await listCloudBackups();
    expect(bearers()).toEqual(['Bearer theirs', 'Bearer owners']);
  });

  it('an account picked over the lock is not used at all', async () => {
    mockNative.authorizeDrive.mockImplementationOnce(async () => {
      tellLocked();
      return 'theirs';
    });
    await expect(chooseCloudAccount()).rejects.toMatchObject({ code: 'stopped' });
    mockNative.authorizeDrive.mockResolvedValue('owners');
    mockFetch.mockResolvedValue(list);
    await listCloudBackups();
    expect(bearers()).toEqual(['Bearer owners']);
  });

  it('once it is being sent: it ends with the token it began with, and Google is not asked again over the lock', async () => {
    let text = '';
    mockFetch.mockImplementation(async (url: string, init: { method: string; body?: string }) => {
      if (init.method === 'POST') {
        text = /(\{"format".*\})\r\n--/.exec(init.body ?? '')?.[1] ?? '';
        tellLocked();
        return savedAnswer;
      }
      if (url.includes('alt=media')) return answer(200, text);
      return url.includes('/about') ? answer(200, { user: { emailAddress: 'someone@example.com' } }) : list;
    });
    await expect(saveCloudBackup(PHRASE, 'correct horse battery')).resolves.toEqual({ kind: 'google', account: 'someone@example.com', oldLeft: false });
    expect(mockNative.authorizeDrive).toHaveBeenCalledTimes(1);
    expect(new Set(bearers())).toEqual(new Set([`Bearer ${TOKEN}`]));
    // And it is gone with the save.
    await listCloudBackups();
    expect(mockNative.authorizeDrive).toHaveBeenCalledTimes(2);
  });
});

describe('Drive answers with an error', () => {
  const list = answer(200, { files: [] });

  it('the storage is full (storageQuotaExceeded)', async () => {
    mockFetch.mockResolvedValueOnce(list).mockResolvedValueOnce(driveError(403, 'storageQuotaExceeded'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_ERROR_TEXT.full });
  });

  it('Drive itself says the permission is not enough (403): the code, not “allow it in Google’s sheet”, which would not come up (audit A4-I14)', async () => {
    for (const reason of ['insufficientPermissions', 'insufficientFilePermissions', 'forbidden']) {
      mockFetch.mockResolvedValueOnce(driveError(403, reason));
      expect(await lineOfSave()).toEqual({ text: GOOGLE_FAILED_SAVE, values: { code: `D403-${reason}` } });
    }
  });

  it("the Drive API is off in the operator's project: setup, in either error form", async () => {
    mockFetch.mockResolvedValueOnce(driveError(403, 'accessNotConfigured'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_ERROR_TEXT.setup });
    mockFetch.mockResolvedValueOnce(answer(403, { error: { code: 403, status: 'PERMISSION_DENIED', details: [{ '@type': 'x', reason: 'SERVICE_DISABLED' }] } }));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_ERROR_TEXT.setup });
  });

  it('no network to Drive', async () => {
    mockFetch.mockRejectedValueOnce(new TypeError('Network request failed'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_ERROR_TEXT.offline });
  });

  it("anything else: Drive's status and reason as the code", async () => {
    mockFetch.mockResolvedValueOnce(driveError(403, 'rateLimitExceeded'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_FAILED_SAVE, values: { code: 'D403-rateLimitExceeded' } });
    mockFetch.mockResolvedValueOnce(answer(500, 'oops'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_FAILED_SAVE, values: { code: 'D500' } });
  });

  it('once the file was sent, a failure does not say that nothing was saved (audit A4-I64)', async () => {
    const saved = answer(200, { id: 'f1', name: 'ethpay-backup-w1.json', modifiedTime: '2026-12-17T00:00:00Z' });
    const line = { text: GOOGLE_ERROR_TEXT.unsure };
    expect(t(line.text)).toBe('保存できたか確かめられませんでした。もう一度保存してください。');
    // list, and list in replaceBackup; then the save.
    const sent = () => mockFetch.mockResolvedValueOnce(list).mockResolvedValueOnce(list);
    // What was read back is not what was saved; the read failed; the save was not answered, or not with what it saved.
    sent().mockResolvedValueOnce(saved).mockResolvedValueOnce(answer(200, 'something else'));
    expect(await lineOfSave()).toEqual(line);
    expect(warn).toHaveBeenLastCalledWith('[cloud] save unsure V-read');
    sent().mockResolvedValueOnce(saved).mockResolvedValueOnce(driveError(503, 'backendError'));
    expect(await lineOfSave()).toEqual(line);
    sent().mockRejectedValueOnce(new TypeError('Network request failed'));
    expect(await lineOfSave()).toEqual(line);
    sent().mockResolvedValueOnce(answer(200, 'not json'));
    expect(await lineOfSave()).toEqual(line);
    // Refused by Drive: nothing was saved, said as before.
    sent().mockResolvedValueOnce(driveError(403, 'rateLimitExceeded'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_FAILED_SAVE, values: { code: 'D403-rateLimitExceeded' } });
    sent().mockResolvedValueOnce(driveError(403, 'storageQuotaExceeded'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_ERROR_TEXT.full });
    // Before anything was sent: no network is no network.
    mockFetch.mockResolvedValueOnce(list).mockRejectedValueOnce(new TypeError('Network request failed'));
    expect(await lineOfSave()).toEqual({ text: GOOGLE_ERROR_TEXT.offline });
  });
});

describe('the dev-build log line', () => {
  it("has the code and Google's status, never the token, the message or the file", async () => {
    mockNative.authorizeDrive.mockRejectedValue(rejected('setup', 'Google status 10'));
    await lineOfSave();
    expect(warn).toHaveBeenCalledWith('[cloud] save setup G10');

    warn.mockClear();
    mockNative.authorizeDrive.mockResolvedValue(TOKEN);
    mockFetch.mockResolvedValueOnce(answer(200, { files: [] })).mockResolvedValueOnce(driveError(500, 'backendError'));
    await lineOfSave();
    const logged = warn.mock.calls.flat().join('\n');
    expect(logged).toBe('[cloud] save failed D500-backendError');
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain('test test');
  });
});

describe('when the phone cannot use Google at all', () => {
  it("says whether Google Play services are missing or too old, else the general line", () => {
    mockNative.googleAvailable.mockReturnValue(false);
    expect(cloudStore()).toBeNull();
    mockNative.googleStatus.mockReturnValue(2);
    expect(cloudUnusableText()).toBe(GOOGLE_ERROR_TEXT.outdated);
    mockNative.googleStatus.mockReturnValue(18);
    expect(cloudUnusableText(true)).toBe(GOOGLE_ERROR_TEXT.outdated);
    mockNative.googleStatus.mockReturnValue(1);
    expect(cloudUnusableText()).toBe(GOOGLE_ERROR_TEXT.unavailable);
    expect(cloudUnusableText(true)).toContain('ひみつの言葉を入力して');
    mockNative.googleStatus.mockReturnValue(-1);
    expect(cloudUnusableText()).toBe(CLOUD_UNUSABLE);
    expect(cloudUnusableText(true)).toBe(CLOUD_UNUSABLE_RESTORE);
  });

  it('a CloudError made by the app keeps its code and its short code', () => {
    const line = cloudErrorLine(new CloudError('failed', 'x', 'D-save'));
    expect(line?.values).toEqual({ code: 'D-save' });
    // A plain JS error: only its kind.
    expect(cloudErrorLine(new TypeError('secret words here'))?.values).toEqual({ code: 'E-TypeError' });
  });
});
