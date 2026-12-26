/**
 * The phone's cloud as the screens use it (M1-7): which cloud, what a failure is called, and what the native side's
 * rejections become. The native module is absent in Jest, as in a build made before it was added.
 */
import { backupId } from '@/core/backup/cloudBackup';
import { CloudError, type CloudStore } from '@/core/backup/cloudStore';

import { CLOUD_ERROR_TEXT, CLOUD_UNUSABLE_RESTORE, cloudErrorLine, cloudStore, listCloudBackups, openCloudBackup, saveCloudBackup, setCloudStoreForTest } from '../cloudBackup';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('@/core/crypto/kdf', () => {
  const actual = jest.requireActual('@/core/crypto/kdf');
  return { ...actual, deriveKey: (secret: Uint8Array, salt: Uint8Array, p: object) => actual.deriveKey(secret, salt, { ...p, m: 64, t: 1 }) };
});

afterEach(() => setCloudStoreForTest(undefined));

it('a build without the native module has no cloud: every call says so, none throws anything else', async () => {
  expect(cloudStore()).toBeNull();
  await expect(listCloudBackups()).rejects.toMatchObject({ code: 'unavailable' });
  await expect(saveCloudBackup('x', 'y')).rejects.toMatchObject({ code: 'unavailable' });
  await expect(openCloudBackup('a', 'y')).rejects.toMatchObject({ code: 'unavailable' });
});

it("names a failure by its code (iCloud); the owner's own closing of the sheet is not a failure to speak of", () => {
  const cloudErrorText = (e: unknown, restoring = false) => cloudErrorLine(e, restoring)?.text ?? null;
  expect(cloudErrorText(new CloudError('cancelled'))).toBeNull();
  expect(cloudErrorText(new CloudError('offline'))).toBe(CLOUD_ERROR_TEXT.offline);
  expect(cloudErrorText(new CloudError('full'))).toBe(CLOUD_ERROR_TEXT.full);
  // What the native side rejects with: an object with a code.
  expect(cloudErrorText({ code: 'no-account' })).toBe(CLOUD_ERROR_TEXT['no-account']);
  expect(cloudErrorText({ code: 'setup' })).toBe(CLOUD_ERROR_TEXT.setup);
  // Signed in, but the account is to be checked in the settings: not a phone without iCloud, saving or restoring (audit A4-I67).
  expect(cloudErrorText({ code: 'account-check' })).toBe('iCloud のアカウントの確認が要ります。スマホの設定で iCloud を開いてから、もう一度ためしてください。');
  expect(cloudErrorText({ code: 'account-check' }, true)).toBe(CLOUD_ERROR_TEXT['account-check']);
  // Google's sheet was already up: as if the second press was not made.
  expect(cloudErrorText({ code: 'busy' })).toBeNull();
  // Anything the app does not know.
  expect(cloudErrorText({ code: 'ERR_SOMETHING' })).toBe(CLOUD_ERROR_TEXT.failed);
  expect(cloudErrorText(new Error('boom'))).toBe(CLOUD_ERROR_TEXT.failed);
  expect(cloudErrorText(null)).toBe(CLOUD_ERROR_TEXT.failed);
  // While restoring, the owner is not sent to 「紙に書く」: the words are typed in instead.
  expect(cloudErrorText({ code: 'setup' }, true)).toBe(CLOUD_UNUSABLE_RESTORE);
  expect(cloudErrorText(new CloudError('unavailable'), true)).toBe(CLOUD_UNUSABLE_RESTORE);
  expect(cloudErrorText(new CloudError('offline'), true)).toBe(CLOUD_ERROR_TEXT.offline);
});

it("iCloud's own states are told apart: busy is not no signal, an account to check is not a phone without iCloud (audit A4-I67)", () => {
  const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, enc: 'utf8'): string };
  const swift = readFileSync('modules/ethpay-cloud/ios/CloudBackupStore.swift', 'utf8');
  /** What the `case` that names `state` gives: the first failure after it. */
  const gives = (state: string) => new RegExp(`case [^:\\n]*\\.${state}\\b[^:]*:[^]*?(?:return |CloudBackupFailure)\\.(\\w+)`).exec(swift)?.[1];
  expect(gives('temporarilyUnavailable')).toBe('accountCheck');
  expect(gives('accountTemporarilyUnavailable')).toBe('accountCheck');
  expect(gives('couldNotDetermine')).toBe('failed');
  for (const busy of ['serviceUnavailable', 'requestRateLimited', 'zoneBusy']) expect(gives(busy)).toBe('failed');
  for (const cut of ['networkUnavailable', 'networkFailure']) expect(gives(cut)).toBe('offline');
  expect(gives('restricted')).toBe('unavailable');
  expect(swift).toContain('case accountCheck = "account-check"');
});

it("iCloud's list never passes over a backup it could not read: the whole list fails, as on Google Drive (audit A4-I202)", () => {
  const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, enc: 'utf8'): string };
  const swift = readFileSync('modules/ethpay-cloud/ios/CloudBackupStore.swift', 'utf8');
  const list = swift.slice(swift.indexOf('func list()'), swift.indexOf('func save('));
  // get() throws a record's own failure, inside the do whose catch words it; only a record of another kind is skipped.
  expect(list).toMatch(/for \(_, result\) in page\.modificationResultsByID \{[^{}]*guard let entry = Self\.entry\(try result\.get\(\)\.record\) else \{ continue \}/);
  expect(list).not.toContain('case .success');
});

it('the cloud is asked before anything is encrypted: a cloud that says no gets no file', async () => {
  const saved: string[] = [];
  setCloudStoreForTest({
    kind: 'google',
    list: async () => Promise.reject(new CloudError('cancelled')),
    save: async (name, text) => {
      saved.push(text);
      return { id: '1', name, at: 1 };
    },
    read: async () => '',
    remove: async () => {},
  });
  // Not a phrase: encrypting it would throw something else. The cloud's answer comes first.
  await expect(saveCloudBackup('not a phrase', 'correct horse')).rejects.toMatchObject({ code: 'cancelled' });
  expect(saved).toEqual([]);
});

describe('one file for one phrase, whichever install saved it (audit A4-L57)', () => {
  // Public dev phrases.
  const PHRASE = 'test test test test test test test test test test test junk';
  const OTHER = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

  it('a save after a restore, or from a second phone, removes the file under the earlier password, and no other', async () => {
    let files: { id: string; name: string; at: number; text: string }[] = [];
    let n = 0;
    const store: CloudStore = {
      kind: 'icloud',
      list: async () => files.map(({ id, name, at }) => ({ id, name, at })),
      save: async (name, text) => {
        n++;
        files.push({ id: `f${n}`, name, at: n, text });
        return { id: `f${n}`, name, at: n };
      },
      read: async (id) => files.find((f) => f.id === id)!.text,
      remove: async (id) => void (files = files.filter((f) => f.id !== id)),
    };
    setCloudStoreForTest(store);
    await saveCloudBackup(PHRASE, 'the old horse 77');
    await saveCloudBackup(OTHER, 'another horse 77');
    // Nothing is handed over from the first save: this is what any other install, with the same words, sends.
    await expect(saveCloudBackup(`  ${PHRASE.toUpperCase()} `, 'the new horse 88')).resolves.toMatchObject({ oldLeft: false });
    expect(files.map((f) => f.id)).toEqual(['f2', 'f3']);
    await expect(openCloudBackup('f3', 'the new horse 88')).resolves.toEqual({ ok: true, mnemonic: PHRASE });
    await expect(openCloudBackup('f2', 'another horse 77')).resolves.toEqual({ ok: true, mnemonic: OTHER });
  });

  it('the name is the same for ever, and says nothing', () => {
    // A change here would leave every earlier file behind.
    expect(backupId(PHRASE)).toBe('55288a40e01a8740e4ee47623f6a8830');
    expect(backupId(OTHER)).toMatch(/^[0-9a-f]{32}$/);
    expect(backupId(OTHER)).not.toBe(backupId(PHRASE));
    expect(() => backupId('not a phrase')).toThrow();
  });
});

it('the save pressed last is the backup that stays, also when the cloud is slow to answer the one before (J09)', async () => {
  const PHRASE = 'test test test test test test test test test test test junk';
  let files: { id: string; name: string; at: number; text: string }[] = [];
  let n = 0;
  let answer: () => void = () => {};
  const slow = new Promise<void>((r) => (answer = r));
  let asked = 0;
  setCloudStoreForTest({
    kind: 'icloud',
    list: async () => {
      if (++asked === 1) await slow;
      return files.map(({ id, name, at }) => ({ id, name, at }));
    },
    save: async (name, text) => {
      n++;
      files.push({ id: `f${n}`, name, at: n, text });
      return { id: `f${n}`, name, at: n };
    },
    read: async (id) => files.find((f) => f.id === id)!.text,
    remove: async (id) => void (files = files.filter((f) => f.id !== id)),
  });
  const first = saveCloudBackup(PHRASE, 'the old horse 77');
  const second = saveCloudBackup(PHRASE, 'the new horse 88');
  // Time for the second one to go ahead, if it could.
  await new Promise((r) => setTimeout(r, 200));
  answer();
  await Promise.all([first, second]);
  expect(files).toHaveLength(1);
  await expect(openCloudBackup(files[0].id, 'the new horse 88')).resolves.toEqual({ ok: true, mnemonic: PHRASE });
});
