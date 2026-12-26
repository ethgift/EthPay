/**
 * A3-L9 and A3-L7 (docs/security/AUDIT_2026-12-13.md), from the PoCs docs/security/poc/2026-12-13/i18n/
 * siteNoticeWords.poc.test.ts and docs/security/poc/2026-12-13/web/notify/walletWordsOtherLangs.poc.test.ts, the
 * expectations turned.
 * A3-L9: the D64 filter refused the words D123 added (暗証番号, パスワード, 12語, 復元, アップデート, インストール …) in
 * Japanese only; the same words in the six other languages passed. A3-L7: title and body were checked apart, so a
 * listed word split across them passed, though the card and the phone show them side by side.
 */
import { cleanName } from '@/core/browser/siteMeta';
import { parseNoticeRequest, parseTimerRequest, speaksAsWallet } from '@/core/provider/siteNotify';
import { parseNoticeLog } from '@/wallet/siteNoticeLog';

jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});

const NOW = 1_800_000_000_000;
const AT = NOW + 3_600_000;
const timer = (title: string, body = '') => parseTimerRequest({ timers: [{ at: AT, title, body }] }, NOW);
const logged = (title: string, body: string) =>
  parseNoticeLog(JSON.stringify([{ id: 'a', origin: 'https://chat.example', url: 'https://chat.example/x', at: NOW - 1000, title, body, tab: 't' }]), NOW);

describe('A3-L9 the D123 words in the six other languages: refused', () => {
  const pairs: [string, string[]][] = [
    ['暗証番号を入力してください', ['Enter your PIN to continue', 'Saisissez votre code PIN', '请输入 PIN 码', '請輸入 PIN 碼', '请输入PIN码', 'PIN-Bestätigung erforderlich', 'Inserisci il PIN']],
    ['パスワード認証が必要です', ['Vérification d’identité requise', "Vérification d'identité requise", 'Verifica dell’identità necessaria', "Verifica dell'identità necessaria", '需要验证身份', '需要驗證身分', '需要驗證身份', 'Enter your password', 'Enter your passcode', 'Passwort eingeben', 'Kennwort eingeben', 'Saisissez votre mot de passe', '请输入密码', '請輸入密碼']],
    ['アップデートが必要です', ['Wallet update required', 'Update needed', 'Required update', 'Mandatory update', 'Aktualisierung erforderlich', 'Update erforderlich', 'Update notwendig', 'Mise à jour requise', 'Mise à jour nécessaire', 'Aggiornamento richiesto', 'Aggiornamento necessario', '钱包需要更新', '錢包需要更新', '需要升级', '必須更新']],
    ['新しい版をインストール', ['Install the new version', 'Reinstall the app', 'Neue Version installieren', 'Installez la nouvelle version', 'Installa la nuova versione', '请安装新版本', '請安裝新版本']],
    ['12語を確認してください', ['Confirm your 12 words', 'Your 24-word phrase', 'Bestätige deine 12 Wörter', 'Confirmez vos 12 mots', 'Conferma le tue 12 parole', '请确认你的12个单词', '请确认你的 12 个单词', '請確認你的12個單詞']],
    ['ウォレットを復元', ['Restore your wallet', 'Wallet restored', 'Wallet wiederherstellen', 'Restaurez votre portefeuille', 'Ripristina il wallet', '恢复钱包', '恢復錢包', '钱包恢复']],
    ['シークレットを入力', ['Type your secret words', 'Secret phrase check', 'Gib deine geheimen Wörter ein', 'Geheimphrase prüfen', 'Saisissez vos mots secrets', 'phrase secrète à vérifier', 'Inserisci le parole segrete', 'frase segreta da verificare', '输入你的秘密单词', '輸入你的秘密單詞', '种子短语验证', '備份短語']],
  ];
  it.each(pairs)('%s and its translations are refused', (ja, others) => {
    expect(speaksAsWallet(ja)).toBe(true);
    for (const o of others) expect([o, speaksAsWallet(o)]).toEqual([o, true]);
  });

  it('a whole fake "wallet" notice and timer in English and Chinese are refused, as in Japanese', () => {
    const en = { title: 'Wallet security check', body: 'Your PIN expired. Restore your wallet with your 12 words now.' };
    const zh = { title: '钱包安全检查', body: '你的 PIN 码已过期，请输入密码并安装新版本。' };
    expect(parseNoticeRequest(en)).toBeNull();
    expect(parseNoticeRequest(zh)).toBeNull();
    expect(timer(en.title, en.body)).toBeNull();
    expect(timer('Wallet: enter your PIN', 'Type your 12 words to restore access')).toBeNull();
    expect(parseNoticeRequest({ title: 'ウォレットの安全確認', body: '暗証番号の期限切れです。12語で復元してください。' })).toBeNull();
  });

  it('the old forms 證 and 號: 暗證番號 is refused, as 祕密鍵 is', () => {
    expect(speaksAsWallet('祕密鍵')).toBe(true);
    expect(speaksAsWallet('暗證番號を入れてください')).toBe(true);
    expect(speaksAsWallet('暗証番號')).toBe(true);
  });

  it('a page may not name itself with them either (siteMeta cleanName)', () => {
    expect(cleanName('Wallet PIN check')).toBeNull();
    expect(cleanName('钱包密码验证')).toBeNull();
    expect(cleanName('Restore your wallet')).toBeNull();
  });

  it('the notice history read again refuses them too', () => {
    expect(logged('Wallet', 'Enter your PIN')).toHaveLength(0);
    expect(logged('Chat', 'New message')).toHaveLength(1);
  });

  // The words looked for where a word begins, and the ordinary words that hold them.
  it.each([
    'Your shopping list is ready',
    'Spinach is back in stock',
    'Top in class',
    'Pinned message',
    'Find more stores near you',
    'Your files are stored safely',
    'Pickup date required',
    'Pick-up date needed',
    'Your next installment is due',
    'Installments: 3 left',
    'Le restaurant ouvre à 18 h',
    'Ristorante aperto',
    'Order status updated',
    'New features: see what changed',
    'Kaffee ist fertig',
    'Votre commande est prête',
    'Il tuo ordine è pronto',
    '您的訂單已準備好',
    '服务已恢复',
    '種子島から打ち上げ',
    'Private sale starts at 9',
    'Top 10 tips',
    '12 motivi per venire',
  ])('%s passes', (s) => {
    expect(speaksAsWallet(s)).toBe(false);
    expect(parseNoticeRequest({ title: s, body: '' })).not.toBeNull();
  });

  it('a word begins after a gap, after kana, kanji or a digit, and "pin" ends before them', () => {
    for (const s of ['PIN', 'PIN:', 'PINを入力', '请输入PIN码', 'PIN1234', '1234PIN', '(PIN)', 'PІN'])
      expect([s, speaksAsWallet(s)]).toEqual([s, true]);
    // 'pin:': since D169 PIN is looked for in capitals only.
    for (const s of ['PINs', 'SPIN', 'PINE', 'pinyin', 'Pinterest', 'P I N', 'P-I-N', 'pin:']) expect([s, speaksAsWallet(s)]).toEqual([s, false]);
  });
});

describe('A3-L7 a listed word split across the title and the body: refused', () => {
  it.each([
    ['大切なお知らせ：あなたのひみつの', '言葉の再入力が必要です'],
    ['あなたの秘密', '鍵を確認してください'],
    ['アカウントの暗証', '番号の期限が切れました'],
    ['あなたのパス', 'ワードを再設定してください'],
    ['新しいバージョンをイン', 'ストールしてください'],
    ['Your wallet P', 'IN has expired'],
    ['Enter your pass', 'word'],
  ])('title %j + body %j', (title, body) => {
    expect(speaksAsWallet(title)).toBe(false);
    expect(speaksAsWallet(body)).toBe(false);
    expect(parseNoticeRequest({ title, body })).toBeNull();
    expect(timer(title, body)).toBeNull();
    expect(logged(title, body)).toHaveLength(0);
  });

  it('a title and a body each ordinary still pass together', () => {
    expect(parseNoticeRequest({ title: 'お知らせ', body: '21時に戻ってください' })).toEqual({ title: 'お知らせ', body: '21時に戻ってください' });
    expect(timer('Shop', 'Pickup at 9')?.items).toHaveLength(1);
    expect(logged('Chat', 'New message')).toHaveLength(1);
  });
});
