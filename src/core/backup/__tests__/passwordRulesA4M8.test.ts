/**
 * Audit A4-M8: the cloud backup's password was judged by its length alone, so 123456789012, password1234 and a PIN typed
 * twice were 「強いパスワードです」. Whoever gets into the Google / Apple account can guess at the file with no limit, and
 * starts with exactly these.
 */
import { backupPasswordLevel, checkBackupPassword, decryptBackup, encryptBackup } from '../cloudBackup';
import { effectiveLength } from '../passwordRules';

const PHRASE = 'test test test test test test test test test test test junk';
const FAST = { alg: 'argon2id' as const, m: 64, t: 1, p: 1 };

const refused = (p: string) => expect([p, checkBackupPassword(p)]).toEqual([p, { ok: false, reason: 'easy' }]);

it('refuses what is tried first, however long: the audit’s own list', () => {
  for (const p of [
    '123456789012', 'passwordpassword', 'password1234', 'qwertyuiop12', 'aaaaaaaaaaab', '199004011990', '482915482915',
    'ethpayethpay', 'abababababab', 'password', '12345678', '19900401', '09012345678',
  ]) refused(p);
});

it('the same written another way: full width, capitals, look-alikes, spaces and hyphens', () => {
  for (const p of [
    '１２３４５６７８９０１２', 'PassWord1234', 'P@ssw0rd!!', 'p a s s w o r d 1 2', '1990-04-01', '090-1234-5678', '+81 90 1234 5678',
    'Ethpay_2026', '1qaz2wsx3edc', 'zaq12wsx', 'mnbvcxz987', 'abcdefgh1234', 'zyxwvuts', 'あいうえおかきくけこ', 'パスワード1234', 'sakura19900401',
  ]) refused(p);
});

it('the check of the fix: the keyboard held with Shift, its rows and columns three keys at a time, a word backwards, a PIN twice with a space', () => {
  for (const p of [
    '!QAZ@WSX#EDC', '!QAZ@WSX', '!qaz"wsx#edc', '123qweasdzxc', 'qweasdzxc123', 'QweAsdZxc!@#', 'qazwsxedc123', 'drowssap1234', 'nimda_yaphte',
    '482913 482913', '482913-482913',
  ]) refused(p);
  // What stands between digits is no letter of its own: four groups are the digits they hold.
  expect(effectiveLength('8305 9174 6028')).toBe(effectiveLength('830591746028'));
});

it('short, and one letter over and over, keep their own reasons', () => {
  expect(checkBackupPassword('xK3!vq9')).toEqual({ ok: false, reason: 'short' });
  expect(checkBackupPassword('aaaaaaaaaaaa')).toEqual({ ok: false, reason: 'same-char' });
  expect(checkBackupPassword('ａａａａａａＡＡ')).toEqual({ ok: false, reason: 'same-char' });
});

it('digits alone are never more than weak', () => {
  expect(backupPasswordLevel('40719283')).toEqual({ level: 'weak', reason: 'digits' });
  expect(backupPasswordLevel('8305 9174 6028 5513')).toEqual({ level: 'weak', reason: 'digits' });
});

it('a long one that leans on well-known parts is weak: a long word and a birthday do not make it good', () => {
  expect(backupPasswordLevel('murasakino19850401')).toEqual({ level: 'good' });
  expect(backupPasswordLevel('kitamura19850401')).toEqual({ level: 'weak', reason: 'parts' });
  expect(backupPasswordLevel('sunshine-dragon-monkey')).toEqual({ level: 'weak', reason: 'parts' });
});

it('ordinary good ones pass: random letters, a few words, Japanese, emoji', () => {
  for (const p of ['vK7#mQx2!pLz', 'correct horse', 'quiet lamp 7 river', 'きょうはいいてんきですね', '🐎🌙🍎🎈🚲🎻🐢🌵🎲🧊🪁🧭', 'Tr0ub4dor&3xyzzyq'])
    expect([p, backupPasswordLevel(p)]).toEqual([p, { level: 'good' }]);
  // 8 to 11 letters: taken, and a longer one is recommended (PLAN.md).
  expect(backupPasswordLevel('vK7#mQx2')).toEqual({ level: 'weak', reason: 'length' });
});

it('random passwords are almost never taken for easy ones', () => {
  let state = 7;
  const next = (n: number) => (state = (state * 48271) % 2147483647) % n;
  const SET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!#%&*+-=?@';
  let low = 0;
  for (let i = 0; i < 2000; i++) {
    const p = Array.from({ length: 16 }, () => SET[next(SET.length)]).join('');
    if (backupPasswordLevel(p).level !== 'good') low++;
  }
  expect(low).toBeLessThan(5);
});

it('a very long one is judged quickly, and a long easy one is still easy', () => {
  expect(effectiveLength('ab'.repeat(500))).toBeLessThan(8);
  const at = Date.now();
  // Judged with every key typed.
  for (let i = 0; i < 20; i++) expect(checkBackupPassword('x7Kq!m2Pz9'.repeat(40)).ok).toBe(true);
  expect(Date.now() - at).toBeLessThan(1500);
});

it('refused when saving, never when opening: a backup made with such a password before still opens', () => {
  expect(() => encryptBackup(PHRASE, 'password1234', FAST)).toThrow('Password too weak.');
  // Made by the app as it was, with 「password1234」 (the same small KDF settings).
  const made = jest.requireActual<{ file: unknown }>('./easyPasswordBackup.json');
  expect(decryptBackup(made.file, 'password1234')).toEqual({ ok: true, mnemonic: PHRASE });
});
