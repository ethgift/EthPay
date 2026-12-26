import { base64 } from '@scure/base';

import { deriveKey } from '@/core/crypto/kdf';

import { backupPasswordLevel, checkBackupPassword, decryptBackup, encryptBackup } from '../cloudBackup';

jest.mock('@/core/crypto/kdf', () => {
  const actual = jest.requireActual('@/core/crypto/kdf');
  return { ...actual, deriveKey: jest.fn(actual.deriveKey) };
});

// Public dev phrase; tiny KDF settings keep the test fast (the app uses BACKUP_KDF).
const PHRASE = 'test test test test test test test test test test test junk';
const FAST = { alg: 'argon2id' as const, m: 64, t: 1, p: 1 };

describe('cloud backup', () => {
  it('round-trips with the right password only', () => {
    const file = encryptBackup(PHRASE, 'correct horse', FAST);
    expect(JSON.stringify(file)).not.toContain('junk');
    expect(decryptBackup(JSON.parse(JSON.stringify(file)), 'correct horse')).toEqual({ ok: true, mnemonic: PHRASE });
    // A phrase of 24 words, typed in (the public one, no real funds), as well.
    const long = [...Array<string>(23).fill('abandon'), 'art'].join(' ');
    expect(decryptBackup(encryptBackup(long, 'correct horse', FAST), 'correct horse')).toEqual({ ok: true, mnemonic: long });
    expect(decryptBackup(file, 'correct horsE')).toEqual({ ok: false, reason: 'wrong-password' });
  });

  it('rejects weak passwords and non-phrases', () => {
    expect(checkBackupPassword('short')).toEqual({ ok: false, reason: 'short' });
    expect(checkBackupPassword('aaaaaaaa')).toEqual({ ok: false, reason: 'same-char' });
    expect(checkBackupPassword('りんごみかんぶどう')).toEqual({ ok: true });
    expect(() => encryptBackup(PHRASE, 'short', FAST)).toThrow();
    expect(() => encryptBackup('not a phrase', 'correct horse', FAST)).toThrow();
  });

  it('grades a password for the meter: refused under 8, one letter repeated or easy, weak under 12, good from 12', () => {
    expect(backupPasswordLevel('')).toEqual({ level: 'empty' });
    expect(backupPasswordLevel('1234567')).toEqual({ level: 'refused', reason: 'short' });
    expect(backupPasswordLevel('aaaaaaaaaaaa')).toEqual({ level: 'refused', reason: 'same-char' });
    expect(backupPasswordLevel('12345678')).toEqual({ level: 'refused', reason: 'easy' });
    expect(backupPasswordLevel('りんごみかんぶどうもも')).toEqual({ level: 'weak', reason: 'length' });
    expect(backupPasswordLevel('correct horse')).toEqual({ level: 'good' });
  });

  it('refuses files that are not backups or have unsafe settings', () => {
    const file = encryptBackup(PHRASE, 'correct horse', FAST);
    expect(decryptBackup(null, 'x')).toEqual({ ok: false, reason: 'not-a-backup' });
    // A salt or body that is not base64: no backup, and nothing is thrown.
    const good = encryptBackup(PHRASE, 'correct horse', FAST);
    expect(decryptBackup({ ...good, salt: '***' }, 'correct horse')).toEqual({ ok: false, reason: 'not-a-backup' });
    expect(decryptBackup({ ...good, data: '***' }, 'correct horse')).toEqual({ ok: false, reason: 'not-a-backup' });
    expect(decryptBackup({ ...file, format: 'other' }, 'correct horse').ok).toBe(false);
    expect(decryptBackup({ ...file, kdf: { ...file.kdf, m: 10 ** 9 } }, 'correct horse').ok).toBe(false);
    expect(decryptBackup({ ...file, kdf: { ...file.kdf, t: 0 } }, 'correct horse').ok).toBe(false);
  });

  it('the calculation failing on the phone is not the file’s fault, nor the password’s (audit A4-I9)', () => {
    const file = encryptBackup(PHRASE, 'correct horse', FAST);
    jest.mocked(deriveKey).mockImplementationOnce(() => {
      throw new Error('Argon2 failed');
    });
    expect(decryptBackup(file, 'correct horse')).toEqual({ ok: false, reason: 'phone' });
    expect(decryptBackup(file, 'correct horse')).toEqual({ ok: true, mnemonic: PHRASE });
  });

  it('a body cut short, or of another version, is no backup: not “wrong password” (audit A4-I9)', () => {
    const file = encryptBackup(PHRASE, 'correct horse', FAST);
    const data = base64.decode(file.data);
    const no = { ok: false, reason: 'not-a-backup' };
    expect(decryptBackup({ ...file, data: base64.encode(data.subarray(0, 28)) }, 'correct horse')).toEqual(no);
    expect(decryptBackup({ ...file, data: base64.encode(Uint8Array.from(data, (v, i) => (i ? v : 2))) }, 'correct horse')).toEqual(no);
    expect(decryptBackup({ ...file, salt: base64.encode(base64.decode(file.salt).subarray(0, 8)) }, 'correct horse')).toEqual(no);
  });

  it('a backup of a later version of the app is called that, whatever else is in it (audit A4-I65)', () => {
    const file = encryptBackup(PHRASE, 'correct horse', FAST);
    expect(decryptBackup({ ...file, v: 2 }, 'correct horse')).toEqual({ ok: false, reason: 'newer' });
    expect(decryptBackup({ format: 'ethpay-backup', v: 3, body: {} }, 'x')).toEqual({ ok: false, reason: 'newer' });
    for (const v of [0, 1.5, '2', null]) expect(decryptBackup({ ...file, v }, 'correct horse')).toEqual({ ok: false, reason: 'not-a-backup' });
    expect(decryptBackup({ ...file, format: 'other', v: 2 }, 'x')).toEqual({ ok: false, reason: 'not-a-backup' });
  });

  it('a file asking for far more work than the app ever wrote is not started on (audit A4-I13)', () => {
    const file = encryptBackup(PHRASE, 'correct horse', FAST);
    const asks = (kdf: object) => {
      jest.mocked(deriveKey).mockClear();
      jest.mocked(deriveKey).mockReturnValueOnce(new Uint8Array(32));
      const r = decryptBackup({ ...file, kdf: { ...file.kdf, ...kdf } }, 'correct horse');
      const started = jest.mocked(deriveKey).mock.calls.length === 1;
      jest.mocked(deriveKey).mockReset();
      jest.mocked(deriveKey).mockImplementation(jest.requireActual('@/core/crypto/kdf').deriveKey);
      return { started, reason: r.ok ? 'opened' : r.reason };
    };
    // What the app writes, and four times it.
    expect(asks({ m: 65_536, t: 3 }).started).toBe(true);
    expect(asks({ m: 262_144, t: 3 }).started).toBe(true);
    for (const kdf of [{ m: 1_048_576, t: 10, p: 4 }, { m: 262_145, t: 1 }, { m: 262_144, t: 4 }, { m: 65_536, t: 7 }, { m: 65_536, t: 3, p: 5 }]) {
      expect(asks(kdf)).toEqual({ started: false, reason: 'not-a-backup' });
    }
  });

  it('the rules look at the letters the key is made from, not at those typed (audit A4-I12)', () => {
    // Half-width and full-width a: the key is that of 'aaaaaaaa'.
    expect(checkBackupPassword('aａaａaａaａ')).toEqual({ ok: false, reason: 'same-char' });
    // Eight typed, four letters.
    expect(checkBackupPassword('ｶﾞｶﾞｶﾞｶﾞ')).toEqual({ ok: false, reason: 'short' });
    // Half-width and full-width spaces.
    expect(checkBackupPassword(' \u3000'.repeat(6))).toEqual({ ok: false, reason: 'same-char' });
    // Sixteen typed, eight letters: long enough to be taken, and called short of twelve.
    expect(backupPasswordLevel('ｶﾞｷﾞｸﾞｹﾞｺﾞﾊﾞﾋﾞﾌﾞ')).toEqual({ level: 'weak', reason: 'length' });
  });
});
