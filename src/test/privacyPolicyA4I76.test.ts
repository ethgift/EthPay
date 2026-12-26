/**
 * Audit A4-I76: both drafts of the privacy policy (docs/store, Japanese and English) say what the app does. What can be
 * read from the code is compared here: the public nodes, the built-in bookmarks whose icon is really fetched, the sites
 * allowed to notify from the start, and how often a token's picture is looked for.
 *
 * They tell of a release, and so of お店のレジ only when a release has it: SHOP in src/wallet/features.ts, read here as
 * text. The first release goes without (the owner's decision D16 of 2026-12-24). While the switch is off, neither draft
 * has a word of the register, its coupons or the photo for its icon; once it is on, the chapter and the rows that were
 * taken out are asked for again in both (docs/store/PRIVACY_NOTES.md, 5). What is asked of them then is asked until then
 * of the lines as they were (`was`), so that it is still right on that day.
 *
 * With them the questions that the iPhone itself asks with words of EthPay's: Face ID, the photos, the camera and the
 * microphone.
 */
import { DEFAULT_FAVORITES } from '@/core/browser/bookmarks';
import { NETWORKS } from '@/core/chain/networks';
import { DEFAULT_NOTIFY_SITES } from '@/core/provider/siteNotify';
import { siteMark } from '@/wallet/siteMark';

// (The project has no type definitions for Node's own modules: these are named here as far as they are used.)
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
const ROOT = expect.getState().testPath!.replace(/\/src\/test\/[^/]+$/, '');

const hostOf = (url: string) => new URL(url).host;
const hostsIn = (text: string) => [...text.matchAll(/[a-z0-9-]+(?:\.[a-z0-9-]+)+/g)].map((m) => m[0]);
const NODES = [NETWORKS.ethereum, NETWORKS.polygon, NETWORKS.base].flatMap((n) => n.rpcs.map(hostOf));

const SHOP = /^export const SHOP: boolean = (.+);$/m.exec(readFileSync(`${ROOT}/src/wallet/features.ts`, 'utf8'))?.[1];
/** Whether a release has the register: `__DEV__` is false there. */
const REGISTER = SHOP === 'true';

/** What a draft says of the register once a release has it. */
type RegisterWords = {
  /** Any word of it, where it is not to be spoken of. */
  any: RegExp;
  chapter: string;
  qr: string;
  qrName: string;
  signed: string;
  stored: string;
  coupon: string;
  photos: string;
  /** The lines asked for, as they were in commit 0bf97aa2 (cut to what is asked). */
  was: string[];
};

const DRAFTS = [
  {
    file: 'privacy-policy.md',
    nodes: '本アプリが最初から使う公開の接続先',
    icons: '最初から入っているブックマーク',
    list: 'raw.githubusercontent.com',
    often: '多くて7日に一度',
    notices: '| 通知 |',
    cloud: '. クラウドへのバックアップ（',
    saved: '「クラウドに保存」',
    fileField: 'サイトのファイルを選ぶ欄',
    camera: '| カメラ |',
    microphone: '| マイク（iPhone） |',
    register: {
      any: /レジ|クーポン|お店|お客|アイコンの写真|アイコンにする写真/,
      chapter: 'レジ（お店の方が使う機能）',
      qr: '**支払いの QR コード**',
      qrName: 'レジの名前',
      signed: '10分だけ',
      stored: 'レジの設定（',
      coupon: 'レジがクーポンを送ると',
      photos: '| 写真 |',
      was: [
        '### 3-7. レジ（お店の方が使う機能）',
        '- **支払いの QR コード**には、お店の受け取りのアドレス、ネットワーク、トークン、金額が入ります。「手数料はお店」（手数料をお店が払う支払い）の QR コードには、レジの名前も入ります。',
        '- **手数料をお店が払う時**：お客さんのスマートフォンは、お客さんのアドレスと、その支払いの署名（10分だけ使えます）を、画面の QR コードでお店のスマートフォンに渡します。',
        '| 手数料の記録（31 日）、レジの設定（お店の名前、アイコンの写真、トークン、メニューと値段、クーポンの設定。12 件まで） | 本アプリのデータベースに保存します |',
        '- レジがクーポンを送ると、送り先（お客さん）のアドレスと金額が、送金の記録に残ります（ふつうの送金と同じ）。',
        '| 写真 | レジのアイコンにする写真を、あなたが選ぶ時だけ使います |',
      ],
    } satisfies RegisterWords,
  },
  {
    file: 'privacy-policy.en.md',
    nodes: 'The public nodes the App uses by default',
    icons: 'bookmarks included from the start',
    list: 'raw.githubusercontent.com',
    often: 'at most once every 7 days',
    notices: '| Notifications |',
    cloud: '. Cloud backup (',
    saved: '"Save to the cloud"',
    fileField: "a site's field for choosing a file",
    camera: '| Camera |',
    microphone: '| Microphone (iPhone) |',
    register: {
      // "You register your own AI API key" is not the register.
      any: /(?<!\byou )\bregister\b|\bcoupon|\bshops?\b|\bcustomer|\bicon picture\b|\bpicture for\b[^|.]*\bicon\b/i,
      chapter: 'The register (for shop staff)',
      qr: '**The payment QR code**',
      qrName: "register's name",
      signed: '10 minutes',
      stored: 'register settings (',
      coupon: 'When the register sends a coupon',
      photos: '| Photos |',
      was: [
        '### 3-7. The register (for shop staff)',
        '- **The payment QR code** contains the shop\'s receiving address, the network, the token and the amount. The QR code of "Shop pays the fee" also contains the register\'s name.',
        "- **When the shop pays the fee**: the customer's phone hands the shop's phone, through a QR code on its screen, the customer's address and the signature for that payment (usable for 10 minutes).",
        "| fee history (31 days), register settings (shop name, icon picture, token, menu and prices, coupon settings; up to 12) | The App's database |",
        '- When the register sends a coupon, the recipient (customer) address and amount stay in the send history, as with any payment.',
        "| Photos | Only when you choose a picture for a register's icon |",
      ],
    } satisfies RegisterWords,
  },
];

/** A draft's lines as its readers see them: without the note at its top, which is for whoever edits it. */
const linesOf = (file: string) =>
  readFileSync(`${ROOT}/docs/store/${file}`, 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n');

/** The one line of `lines` that has this text. */
function lineWith(lines: readonly string[], text: string): string {
  const found = lines.filter((l) => l.includes(text));
  expect(found).toHaveLength(1);
  return found[0];
}

/** The numbers its headings have: 1, 2, 3, 3-1, 3-2, … */
const sectionsOf = (lines: readonly string[]) => lines.flatMap((l) => /^#{2,3} (\d+(?:-\d+)?)\. /.exec(l)?.[1] ?? []);
/** The sections of chapter 3 that a text sends its reader to. */
const namedIn = (text: string) => [...text.matchAll(/(?<![\d-])3-\d+/g)].map((m) => m[0]);

/** The chapter and the rows on the register, with what its QR holds when the shop pays the fee and what the customer hands back. */
function tellsOfRegister(lines: readonly string[], r: RegisterWords) {
  expect(lineWith(lines, r.chapter)).toMatch(/^### 3-\d+\. /);
  expect(lineWith(lines, r.qr)).toContain(r.qrName);
  for (const text of [r.signed, r.stored, r.coupon, r.photos]) expect(lineWith(lines, text)).toBeTruthy();
}

describe.each(DRAFTS)('the privacy policy draft $file', (d) => {
  const lines = linesOf(d.file);
  const line = (text: string) => lineWith(lines, text);

  it('names every public node the app asks, and no other', () => {
    const named = hostsIn(line(d.nodes));
    expect([...named].sort()).toEqual([...NODES].sort());
  });

  it('names the built-in bookmarks whose icon is fetched, by their address, and only those', () => {
    const asked = DEFAULT_FAVORITES.filter((f) => !siteMark(f.url)).map((f) => hostOf(f.url));
    expect(asked.length).toBeGreaterThan(0);
    expect(hostsIn(line(d.icons)).sort()).toEqual([...asked].sort());
  });

  it("says a token's picture is looked for again every seven days until it is found, not once more", () => {
    expect(line(d.list)).toContain(d.often);
  });

  it('says which site may notify from the start', () => {
    for (const site of DEFAULT_NOTIFY_SITES) expect(line(d.notices)).toContain(hostOf(site));
  });

  // On the iPhone the field is WebKit's own (WKFileUploadPanel.mm in its sources, read 2026-12-24: the photos, the camera
  // and the files). On Android EthPay never opens the camera for it (patches/react-native-webview, R2-L10).
  it("says that a site's field for a file opens the camera on the iPhone, of sites, of the camera and of the microphone", () => {
    const [ofSites, ofCamera, ofMicrophone, ...more] = lines.filter((l) => l.includes(d.fileField));
    expect(more).toEqual([]);
    expect(ofCamera).toBe(line(d.camera));
    expect(ofMicrophone).toBe(line(d.microphone));
    for (const l of [ofSites, ofCamera, ofMicrophone]) expect(l).toMatch(/^[^〔]*iPhone[^〔]*$/);
  });

  it(REGISTER ? 'tells of the register, its coupons and the photo for its icon' : 'has no word of the register, its coupons or the photo for its icon: a release goes without', () => {
    if (REGISTER) tellsOfRegister(lines, d.register);
    else expect(lines.filter((l) => d.register.any.test(l))).toEqual([]);
  });

  // Both checks above, on the text that was taken out: each line of it would be noticed, and it would do once it is back.
  it('knows what it said of the register', () => {
    expect(d.register.was.filter((l) => !d.register.any.test(l))).toEqual([]);
    tellsOfRegister(d.register.was, d.register);
  });

  it('counts its sections without a gap, and sends its readers to ones that are there', () => {
    const sections = sectionsOf(lines);
    const chapters = sections.filter((s) => !s.includes('-'));
    const parts = sections.filter((s) => s.startsWith('3-'));
    expect(chapters).toEqual(chapters.map((_, i) => `${i + 1}`));
    expect(parts).toEqual(parts.map((_, i) => `3-${i + 1}`));
    const named = namedIn(lines.filter((l) => !l.startsWith('#')).join('\n'));
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((n) => !parts.includes(n))).toEqual([]);
    // The backup's section moves when one before it goes or comes: the two places that name it go along.
    const cloud = namedIn(line(d.cloud));
    expect(namedIn(lines.filter((l) => l.includes(d.saved)).join('\n'))).toEqual([...cloud, ...cloud]);
  });
});

it('the switch of the register is one the drafts know', () => {
  expect(['__DEV__', 'true']).toContain(SHOP);
});

it('the two drafts have the same sections', () => {
  const [ja, en] = DRAFTS.map((d) => sectionsOf(linesOf(d.file)));
  expect(ja).toContain('3-1');
  expect(en).toEqual(ja);
});

/** What the iPhone itself asks with: `locales` has it in the seven languages, a plugin in app.json for every other. */
const APP = JSON.parse(readFileSync(`${ROOT}/app.json`, 'utf8')) as { expo: { locales: Record<string, string>; plugins: (string | [string, Record<string, string>])[] } };
const asksWith = (key: string) =>
  Object.fromEntries(Object.entries(APP.expo.locales).map(([lang, file]) => [lang, (JSON.parse(readFileSync(`${ROOT}/${file}`, 'utf8')) as { ios: Record<string, string> }).ios[key]]));
const ofPlugin = (name: string) => APP.expo.plugins.find((p) => p[0] === name)?.[1] as Record<string, string>;

// Asked for on the iPhone the first time Face ID is used: not only for unlocking and paying, as the policy says too.
it("the iPhone's own question about Face ID names what it is for, in all seven languages", () => {
  const other: Record<string, string> = { ja: '大事な操作', en: 'other important actions', de: 'anderen wichtigen Aktionen', fr: 'autres opérations importantes', it: 'altre operazioni importanti', 'zh-Hant': '其他重要操作', 'zh-Hans': '其他重要操作' };
  const asked = asksWith('NSFaceIDUsageDescription');
  expect(Object.keys(asked).sort()).toEqual(Object.keys(other).sort());
  for (const [lang, words] of Object.entries(other)) expect(asked[lang]).toContain(words);
  expect(ofPlugin('expo-local-authentication').faceIDPermission).toBe(asked.ja);
});

/**
 * The photos, in the same seven languages. Apple wants a reason that is so of the version it is given ("Requesting access
 * to protected resources"), from every app whose code names their API: libraries here do, used or not. Two things in
 * EthPay take a photo from the phone: a site's field for a file, which every version has, and the icon of a register
 * (wallet/pickRegisterIcon). So the register is named once a release has it, and not before. `was`: as it was asked for
 * the register in commit 0bf97aa2.
 *
 * The sentence is part of the native build: a new one goes out with a new build only.
 */
const PHOTOS: Record<string, { browser: string; register: RegExp; was: string }> = {
  ja: { browser: 'ブラウザで開いたサイト', register: /レジ|お店/, was: 'レジのアイコンにする写真を選ぶために、写真を使います。' },
  en: { browser: 'a site you opened in its browser', register: /\bregister|\bshop/i, was: 'EthPay uses your photos so you can choose a picture for a register’s icon.' },
  de: { browser: 'eine Website weiterzugeben, die du im EthPay-Browser', register: /Kasse|\bLaden\b/, was: 'EthPay verwendet deine Fotos, damit du ein Bild als Symbol für eine Kasse auswählen kannst.' },
  fr: { browser: 'un site ouvert dans son navigateur', register: /caisse|boutique/i, was: 'EthPay utilise vos photos pour que vous puissiez choisir une image comme icône d’une caisse.' },
  it: { browser: 'un sito aperto nel suo browser', register: /cassa|negozio/i, was: 'EthPay usa le tue foto per permetterti di scegliere un’immagine come icona di una cassa.' },
  'zh-Hant': { browser: '在瀏覽器中開啟的網站', register: /收銀|商店/, was: 'EthPay 會使用你的照片，讓你選擇一張圖片作為收銀機的圖示。' },
  'zh-Hans': { browser: '在浏览器中打开的网站', register: /收银|商店/, was: 'EthPay 会使用你的照片，让你选择一张图片作为收银台的图标。' },
};

describe("the iPhone's own question about the photos, in all seven languages", () => {
  const asked = asksWith('NSPhotoLibraryUsageDescription');
  const langs = (which: (lang: string) => boolean) => Object.keys(PHOTOS).filter(which);

  it('names the sites opened in the browser', () => {
    expect(Object.keys(asked).sort()).toEqual(Object.keys(PHOTOS).sort());
    expect(langs((l) => !asked[l].includes(PHOTOS[l].browser))).toEqual([]);
    expect(ofPlugin('expo-image-picker').photosPermission).toBe(asked.ja);
  });

  it(REGISTER ? 'names the register too: a release has it' : 'names no register: a release goes without', () => {
    expect(langs((l) => PHOTOS[l].register.test(asked[l]))).toEqual(REGISTER ? Object.keys(PHOTOS) : []);
  });

  it('would notice the register in each', () => {
    expect(langs((l) => !PHOTOS[l].register.test(PHOTOS[l].was))).toEqual([]);
  });
});

/**
 * The camera and the microphone: EthPay itself reads QR codes and records nothing. A site's field for a file, which is
 * WebKit's, can take a photo or a video on the spot, and the iPhone then asks with these sentences.
 */
describe("the iPhone's own questions about the camera and the microphone, in all seven languages", () => {
  const SITE: Record<string, RegExp> = {
    ja: /ブラウザで開いたサイト/,
    en: /a site you opened in its browser/,
    de: /Website .*, die du im EthPay-Browser geöffnet hast/,
    fr: /un site ouvert dans son navigateur/,
    it: /un sito aperto nel suo browser/,
    'zh-Hant': /在瀏覽器中開啟的網站/,
    'zh-Hans': /在浏览器中打开的网站/,
  };
  const camera = asksWith('NSCameraUsageDescription');
  const microphone = asksWith('NSMicrophoneUsageDescription');

  it('name the sites opened in the browser, and the camera’s the QR codes too', () => {
    for (const asked of [camera, microphone]) {
      expect(Object.keys(asked).sort()).toEqual(Object.keys(SITE).sort());
      expect(Object.keys(SITE).filter((l) => !SITE[l].test(asked[l]))).toEqual([]);
    }
    expect(Object.keys(SITE).filter((l) => !/QR/.test(camera[l]))).toEqual([]);
  });

  it('are the same from both libraries that bring them', () => {
    for (const plugin of ['expo-camera', 'expo-image-picker']) {
      expect(ofPlugin(plugin).cameraPermission).toBe(camera.ja);
      expect(ofPlugin(plugin).microphonePermission).toBe(microphone.ja);
    }
  });
});
