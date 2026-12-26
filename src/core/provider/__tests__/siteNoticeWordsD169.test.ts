/**
 * D169 (audit A3-L9, docs/security/DECISIONS_2026-12-14.md), the owner's choices:
 * 1 (b): narrowed. PIN in capitals only; install in its verb forms only (installation passes, the app installed anew
 *   does not); 安装 only in phrases that ask to install the app (安装新版本, 重新安装 …); restore in its verb forms only;
 *   密码学 (cryptography) passes.
 * 2 (b): only the words with almost no other meaning are added: passphrase, Geheimzahl, and the 12 and 24 words with
 *   the number written out (twelve / zwölf / douze / dodici words, and twenty-four / vierundzwanzig / vingt-quatre /
 *   ventiquattro).
 * 3 (a): title and body are still checked joined with nothing between.
 */
import { cleanName } from '@/core/browser/siteMeta';
import { noticeSpeaksAsWallet, parseNoticeRequest, parseTimerRequest, speaksAsWallet } from '@/core/provider/siteNotify';

jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});

const NOW = 1_800_000_000_000;
const timer = (title: string, body = '') => parseTimerRequest({ timers: [{ at: NOW + 3_600_000, title, body }] }, NOW);

const passes = (s: string) => {
  expect([s, speaksAsWallet(s)]).toEqual([s, false]);
  expect(parseNoticeRequest({ title: s, body: '' })).toEqual({ title: s, body: '' });
  expect(timer('Shop', s)?.items).toHaveLength(1);
  expect(cleanName(s)).toBe(s);
};
const refused = (s: string) => {
  expect([s, speaksAsWallet(s)]).toEqual([s, true]);
  expect(parseNoticeRequest({ title: s, body: '' })).toBeNull();
  expect(timer('Shop', s)).toBeNull();
};

describe('D169 1 (b): the ordinary meanings in the decision table pass', () => {
  it.each([
    // The table's.
    'Drop a pin at your door',
    'Table en pin massif',
    'Free installation included',
    '免费安装',
    'Restoration Hardware',
    '密码学入门',
    // The same kind.
    'Pin it to your board',
    'Installation gratuite',
    'Kostenlose Installation inklusive',
    'Installazione gratuita',
    'Ihr Installateur kommt morgen',
    'Your next installment is due',
    '免費安裝',
    '空调安装服务',
    '密碼學入門',
    'Restorative yoga at 7',
    'Restorations of old furniture',
  ])('%s', passes);
});

describe('D169 1 (b): the words themselves are still refused', () => {
  it.each([
    // PIN in capitals, also as lookalikes and wide letters.
    'PIN',
    'Enter your PIN',
    'Saisissez votre code PIN',
    'PIN-Bestätigung erforderlich',
    '请输入 PIN 码',
    'ＰＩＮ',
    'ᴘɪɴ',
    'РІN',
    'PİN',
    // install's verb forms, and the app installed anew.
    'Install the new version',
    'Installed: tap to open',
    'Installing the update',
    'Please re-install the app',
    'Neue Version installieren',
    'Jetzt installiert',
    'Installez la nouvelle version',
    'Veuillez installer la mise à jour',
    'Installa la nuova versione',
    'Reinstallation required',
    'Réinstallation nécessaire',
    'Neuinstallation erforderlich',
    'Installation required',
    'Installation erforderlich',
    'Installation requise',
    'Installazione richiesta',
    // An ordinary word only where it is written as one word.
    'Install mentor app',
    'Install ation now',
    // 安装 in the phrases.
    '请安装新版本',
    '請安裝新版本',
    '重新安装钱包',
    '重新安裝',
    '立即安装',
    '安装最新版本',
    // restore's verb forms.
    'Restore your wallet',
    'Wallet restored',
    'Restoring access',
    'Restor ation needed',
    // 密码 outside 密码学.
    '请输入密码',
    '密码学入门：请输入密码',
    '密码 学',
  ])('%s', refused);
});

describe('D169 2 (b): words with almost no other meaning are added', () => {
  it.each([
    'Enter your passphrase',
    'Passphrase check',
    'Wallet-Passphrase eingeben',
    'Geheimzahl eingeben',
    'Ihre Geheimzahl ist abgelaufen',
    'Type your twelve words',
    'Confirm the twelve-word phrase',
    'Your twenty-four words',
    'twenty four words',
    'Gib deine zwölf Wörter ein',
    'Mit deinen vierundzwanzig Wörtern',
    'Saisissez vos douze mots',
    'Vos vingt-quatre mots',
    'Inserisci le dodici parole',
    'Le ventiquattro parole',
  ])('%s is refused', refused);

  it.each([
    // Not added (D169 2 (c) not chosen): they have other meanings.
    'Code secret: SOLDES20',
    'Enamel PINs on sale',
    // The written-out numbers with other words, or longer words.
    'Twelve days of Christmas',
    'Twelve Wordsworth poems',
    'Douze motards au départ',
    'Dodici parolacce',
  ])('%s passes', passes);
});

describe('review of D169: wallet phishing the narrowing let through is refused again', () => {
  it.each([
    // The PIN in any case, where it is plainly the wallet's.
    'Enter your pin to continue',
    'Confirm your 6-digit pin',
    'Saisissez votre code pin',
    'Inserisci il codice pin',
    'Bitte Pin eingeben',
    'Pin-Code bestätigen',
    'Your pin code has expired',
    'Gib deine Pin ein',
    'Confermare il tuo pin',
    'Enter pin now',
    '请输入pin码',
    '請輸入Pin碼',
    'Security alert: re-enter your Pin',
    // The app installed anew, as a noun.
    'Installation der neuen Version erforderlich',
    'Installazione della nuova versione',
    'Neu-Installation jetzt',
    'Fresh installation of the app needed',
    'New installation required',
    'Tap for installation',
    // 安装 / 安裝 in more phrases that ask for it.
    '下载安装最新钱包',
    '下載安裝',
    '点击安装',
    '點擊安裝',
    '前往安装',
    '前往安裝',
    '请先安装',
    '請先安裝',
    '安装钱包',
    '安裝錢包',
    '安装官方应用',
    '安裝官方應用',
    '安装此应用',
    '安裝此應用',
    '安装新应用',
    '安裝新應用',
    '升级安装',
    '升級安裝',
    // The restoration asked for, or of the wallet or the account.
    'Restoration required',
    'Wallet restoration',
    'Account restoration pending',
    // More words of the wallet's.
    'Saisissez vos mots de récupération',
    '请输入密钥',
    '請輸入密鑰',
    '身份验证',
    '身份驗證',
    'Please verify your identity',
    'Bitte Identität bestätigen',
  ])('%s is refused', refused);

  // Longer than a notice's title (MAX_NOTICE_TITLE), which is checked as it is cut and shown: as its body.
  it.each(['Bitte führen Sie die Installation der neuen App durch', 'Procédez à l’installation de la nouvelle version'])('%s is refused', (s) => {
    expect([s, speaksAsWallet(s)]).toEqual([s, true]);
    expect(parseNoticeRequest({ title: 'Wallet', body: s })).toBeNull();
    expect(timer('Shop', s)).toBeNull();
  });

  it.each([
    // The honest ones of the decision table, and of the same kind, still pass.
    'Drop a pin at your door',
    'Table en pin massif',
    'Free installation included',
    '免费安装',
    'Restoration Hardware',
    'Ihr Installateur kommt morgen',
    'Enamel PINs on sale',
    'Pin it to your board',
    'Follow your Pinterest board',
    'Your pinned items',
    'Installation gratuite',
    'Kostenlose Installation inklusive',
    'Installazione gratuita',
    '空调安装服务',
    'Restorations of old furniture',
  ])('%s passes', passes);
});

describe('D169 3 (a): title and body still joined with nothing between', () => {
  it('a title ending and a body beginning that make a listed word are refused, as before', () => {
    expect(noticeSpeaksAsWallet('Day pass', 'Words from our chef')).toBe(true);
    expect(parseNoticeRequest({ title: 'Day pass', body: 'Words from our chef' })).toBeNull();
  });
});
