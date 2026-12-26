/**
 * The translations found wrong in the fourth audit (A4-I52 to A4-I60). Each text is looked up by its Japanese, as the
 * app does. They were read by Claude only, by the owner's decision (docs/I18N.md).
 */
type Catalog = Record<string, string | Record<string, string>>;
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
const LANGS = ['en', 'de', 'fr', 'it', 'zh-Hant', 'zh-Hans'] as const;
const catalog = Object.fromEntries(LANGS.map((l) => [l, JSON.parse(readFileSync(`src/i18n/catalogs/${l}.json`, 'utf8')) as Catalog])) as Record<(typeof LANGS)[number], Catalog>;
const text = (lang: (typeof LANGS)[number], ja: string) => {
  const v = catalog[lang][ja];
  expect(v).toBeTruthy();
  return typeof v === 'string' ? v : Object.values(v).join('\n');
};

describe('A4-I52: the register, still checking', () => {
  it('does not use the word of 「受け取りました」', () => {
    const checking = '支払いが届きました。確かめています（{have} / {need}）';
    expect(text('fr', '受け取りました')).toBe('Reçu');
    expect(text('fr', checking)).not.toMatch(/reçu/i);
    expect(text('fr', '送りました。入金を確かめています')).not.toMatch(/reçu/i);
    expect(text('zh-Hant', '受け取りました')).toBe('已收款');
    expect(text('zh-Hant', checking)).not.toMatch(/已收/);
    expect(text('de', checking)).not.toMatch(/eingegangen/);
  });
});

it('A4-I53: a site’s notices are set up to 30 days ahead, not until 30 days before', () => {
  const ja = '決めた時刻に、スマホの通知が出る（30日先まで）';
  expect(text('it', ja)).toMatch(/fino a 30 giorni in anticipo/);
  expect(text('fr', ja)).toMatch(/30 jours à l’avance/);
});

it('A4-I54: the red warnings say that this is not done because a site asks, in Chinese too', () => {
  const warnings = Object.keys(catalog['zh-Hant']).filter((ja) => ja.includes('サイトに頼まれてすることはありません'));
  expect(warnings).toHaveLength(6);
  for (const ja of warnings) {
    expect(text('zh-Hant', ja)).toMatch(/切勿因網站要求而進行這項操作。請拒絕。$/);
    expect(text('zh-Hans', ja)).toMatch(/切勿因网站要求而执行这个操作。请拒绝。$/);
  }
});

it('A4-I56: the heading over the imported private keys is a heading, not an instruction', () => {
  const ja = '秘密鍵を読み込み';
  expect(text('de', ja)).toBe('Importierte private Schlüssel');
  expect(text('fr', ja)).toBe('Clés privées importées');
  expect(text('it', ja)).toBe('Chiavi private importate');
  expect(text('zh-Hans', ja)).toBe('已导入的私钥');
  expect(text('zh-Hant', ja)).toBe('已匯入的私鑰');
});

it('A4-I57: 「外す」 on a web app’s sheet does not say "disconnect" in German; ending a connection still does', () => {
  expect(text('de', '外す')).toBe('Entfernen');
  expect(text('de', '接続を外しました')).toMatch(/getrennt/);
});

it('A4-I58: the setting for a site’s requests does not use the word for a token approval', () => {
  for (const ja of ['サイトの承認', 'サイトの承認を「{label}」にします。']) {
    expect(text('zh-Hant', ja)).not.toMatch(/授權/);
    expect(text('en', ja)).not.toMatch(/approval/i);
    expect(text('it', ja)).not.toMatch(/approvazion|autorizzazion/i);
  }
});

it('A4-I59: the red line before an address goes: in Italian it is the phrase that is deleted, not its backup', () => {
  expect(text('it', 'ひみつの言葉のバックアップが、まだです。消すと、このアドレスのお金は、もう動かせません。')).toMatch(/Se la elimini/);
});

describe('A4-I60: one word for one thing (GLOSSARY.md)', () => {
  const NEVER: [(typeof LANGS)[number], string, RegExp][] = [
    ['de', '"ss", never "ß"', /ß/],
    ['de', 'addressed as "du"', /\b(können|Fügen|Zeigen|Lassen|schliessen|haben|Geben|Prüfen|Tippen|Wählen) Sie\b|\ban den Sie\b|\bIhre?[mnrs]?\b(?= [A-ZÄÖÜ])/],
    ['de', '"Backup" and "Telefon"', /Sicherung|Handy/],
    ['de', '"die Wallet"', /\b([Ee]in|[Dd]as|[Mm]ein|[Dd]ein|[Kk]ein) Wallet\b/],
    ['en', '"canceled"', /cancell(ed|ing)/i],
    ['it', '"wallet"', /portafogli/i],
    ['zh-Hans', '网络费', /手续费/],
    ['zh-Hant', '網絡費', /手續費/],
    ['zh-Hant', 'its own words', /網路|收銀台|這支手機|此手機|紀錄|簽名只/],
  ];
  it.each(NEVER)('%s: %s', (lang, _what, never) => {
    const wrong = Object.values(catalog[lang]).flatMap((v) => (typeof v === 'string' ? [v] : Object.values(v))).filter((v) => never.test(v));
    expect(wrong).toEqual([]);
  });

  it('simplified Chinese: a permission is 许可 in every text', () => {
    const permissions = Object.entries(catalog['zh-Hans']).filter(([ja]) => ja.includes('許可'));
    expect(permissions.length).toBeGreaterThan(20);
    expect(permissions.filter(([, v]) => JSON.stringify(v).includes('授权'))).toEqual([]);
  });

  it('traditional Chinese: a key for a door is only the name of the icon', () => {
    expect(Object.keys(catalog['zh-Hant']).filter((ja) => JSON.stringify(catalog['zh-Hant'][ja]).includes('鑰匙'))).toEqual(['鍵']);
    expect(text('zh-Hant', '読み込んだ鍵も、この電話から消します。')).toContain('私鑰');
  });

  it('a payment’s token that is not on the wallet’s list does not read as an empty balance', () => {
    const ja = 'このお支払いのトークンが、ウォレットのトークンにありません。';
    expect(text('de', ja)).toMatch(/Token-Liste/);
    expect(text('zh-Hant', ja)).toMatch(/列表/);
  });
});

it('French: no line can break before a mark that stands apart from its word, or inside « »', () => {
  const texts = Object.values(catalog.fr).flatMap((v) => (typeof v === 'string' ? [v] : Object.values(v)));
  expect(texts.filter((v) => / [?!;»]| :(\s|$)|« /.test(v))).toEqual([]);
});

describe('A4-L53: the red warning of a payout to someone else', () => {
  it('names the address by whose it is, never by where it stands (the only address below it is the contract called)', () => {
    const ja = '受け取り先があなたではありません。この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます。';
    for (const l of LANGS) expect(text(l, ja)).not.toMatch(/below|above|unten|oben|ci-dessous|ci-dessus|qui sotto|qui sopra|下面|上面/);
  });

  it('in Italian the address called has a word of its own', () => {
    expect(text('it', '相手')).toBe('Controparte');
    expect(text('it', '相手')).not.toBe(text('it', '受け取り先'));
  });
});
