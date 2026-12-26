// i18n: skip-file — words and rows of keys to compare a password with, never shown.
/**
 * How a cloud backup's password stands against guessing (audit A4-M8). The file can be guessed at with no limit once
 * it is out, and what is tried first is not random letters: well-known passwords, dates, phone numbers, runs on the
 * keyboard, a PIN typed twice, the app's name, and these put together (password1234). So letters are not just counted:
 * a part anyone would try early counts as a few letters, whatever its length, and what is left has to be long enough.
 *
 * Used when a password is chosen, never when a backup is opened: one saved earlier must stay readable.
 * It cannot see a password used elsewhere, or someone's own name with a birthday: the screen says so in words.
 */

/** What a well-known part counts for, in letters. */
const RUN = 1;
const WORD = 2;
const YEAR = 2;
const DATE = 3;
const PHONE = 5;

/** Read in either direction; any four in a row are a run. */
const LINES = [
  'abcdefghijklmnopqrstuvwxyz',
  'qwertyuiopasdfghjklzxcvbnm',
  'azertyuiopqsdfghjklmwxcvbn',
  'qwertzuiopasdfghjklyxcvbnm',
  '1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik',
  'qazwsxedcrfvtgbyhnujmikolp',
  '1q2w3e4r5t6y7u8i9o0p',
  'q1w2e3r4t5y6u7i8o9p0',
  '1a2b3c4d5e6f7g8h9i',
  'a1b2c3d4e5f6g7h8i9',
  'zaq12wsxcde34rfvbgt56yhn',
  '147258369',
  '147896325',
  '789456123',
  '!@#$%^&*()',
  '!"#$%&\'()',
  'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん',
  'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン',
  'いろはにほへとちりぬるをわかよたれそつねならむ',
];
/** Digits in a row, over the 9 as well (890123): three are enough. */
const DIGITS = '012345678901234567890';

const reversed = (s: string) => [...s].reverse().join('');
const ALL_LINES = LINES.flatMap((l) => [l, reversed(l)]);
const ALL_DIGITS = [DIGITS, reversed(DIGITS)];

/** Seen again and again at the top of the lists of leaked passwords, and what this app and its cloud are called. */
const WORDS = [
  // This app, its cloud, what the password is for.
  'ethpay ethereum ether bitcoin crypto wallet metamask ledger uniswap jpyc usdc backup restore recovery secret seed phrase mnemonic',
  'google gmail drive apple icloud iphone android samsung pixel sony facebook instagram twitter line youtube amazon netflix microsoft windows yahoo',
  // English.
  'password passwd passw0rd pass passcode login admin administrator root user guest welcome letmein changeme default master access server',
  'iloveyou ilove love lover loveme sunshine princess dragon monkey football baseball basketball soccer hockey superman batman spiderman starwars pokemon',
  'shadow michael jordan jennifer jessica ashley daniel andrew joshua matthew robert thomas charlie michelle nicole hunter ranger buster maggie bailey',
  'ginger pepper cookie cheese chocolate banana orange purple silver golden diamond flower summer winter spring autumn freedom whatever trustno',
  'killer hello hello world computer internet samsung mustang ferrari porsche mercedes corvette harley yankees lakers chelsea liverpool arsenal barcelona',
  'ninja azerty qwerty asdf zxcv test testing tester sample example money lucky happy angel babygirl blink purple secure security private',
  'january february march april june july august september october november december monday tuesday wednesday thursday friday saturday sunday',
  'correcthorsebatterystaple battery staple tokyo osaka japan london paris berlin',
  // German, French, Italian.
  'passwort hallo schatz geheim sommer winter fussball bayern schalke motdepasse soleil bonjour doudou loulou jetaime chouchou marseille',
  'ciao ciaociao amore juventus napoli milano francesca francesco alessandro andrea giuseppe segreto',
  // Chinese (pinyin, and numbers read as words).
  'woaini wodemima mima woaiwojia zhang 5201314 1314520 520520 iloveu',
  // Japanese.
  'pasuwado himitsu sakura himawari arigatou arigato konnichiwa aishiteru daisuki doraemon nintendo playstation purikura nihon nippon fujisan',
  'satou sato suzuki takahashi tanaka itou watanabe yamamoto nakamura kobayashi katou kato yoshida yamada sasaki takashi hiroshi kenji yuki haruka',
  'パスワード ぱすわーど ひみつ 秘密 ひみつのことば ひみつの言葉 暗証番号 さくら サクラ 桜 ひまわり ありがとう こんにちは だいすき 大好き あいしてる 愛してる ウォレット イーサリアム ビットコイン ドラえもん 日本',
  '密码 密碼 我爱你 我愛你 钱包 錢包',
  // The keyboard three keys at a time: its rows, and its columns.
  'qwe asd zxc qaz wsx edc',
]
  .join(' ')
  .split(' ')
  // The longer ones backwards too (drowssap); short ones turn up by chance.
  .flatMap((w) => (/^[a-z0-9]{6,}$/.test(w) || w === 'admin' ? [w, reversed(w)] : [w]))
  .filter((w, i, all) => all.indexOf(w) === i);

/** Letters people swap for a look-alike (p@ssw0rd); 1 and ! stand for both i and l. One character for one. */
const LOOKS: Record<string, string> = { '@': 'a', '4': 'a', '3': 'e', '0': 'o', $: 's', '5': 's', '7': 't', '+': 't', '8': 'b', '9': 'g' };
const plain = (s: string, one: 'i' | 'l') => [...s].map((c) => (c === '1' || c === '!' ? one : (LOOKS[c] ?? c))).join('');

/** The keys of the digits with Shift held, read as the digits: on an English keyboard, and on a Japanese one. */
const SHIFTED = ['!@#$%^&*()', '!"#$%&\'()'].map((row) => (s: string) =>
  [...s].map((c) => (row.includes(c) ? '1234567890'[row.indexOf(c)] : c)).join(''),
);

const isMonth = (s: string) => Number(s) >= 1 && Number(s) <= 12;
const isDay = (s: string) => Number(s) >= 1 && Number(s) <= 31;
const isYear = (s: string) => /^(19|20)\d\d$/.test(s);

/** What a group of digits counts for if it reads as a year, a day or a birthday; null if it does not. */
function dateCost(d: string): number | null {
  const two = (i: number) => d.slice(i, i + 2);
  if (d.length === 4) return isYear(d) || (isMonth(two(0)) && isDay(two(2))) || (isDay(two(0)) && isMonth(two(2))) ? YEAR : null;
  if (d.length === 6) {
    const yymmdd = isMonth(two(2)) && isDay(two(4));
    const mmddyy = isMonth(two(0)) && isDay(two(2));
    const ddmmyy = isDay(two(0)) && isMonth(two(2));
    return yymmdd || mmddyy || ddmmyy || (isYear(d.slice(0, 4)) && isMonth(two(4))) || (isMonth(two(0)) && isYear(d.slice(2))) ? DATE : null;
  }
  if (d.length === 8) {
    const monthDay = (a: string, b: string) => (isMonth(a) && isDay(b)) || (isDay(a) && isMonth(b));
    return (isYear(d.slice(0, 4)) && monthDay(two(4), two(6))) || (isYear(d.slice(4)) && monthDay(two(0), two(2))) ? DATE : null;
  }
  return null;
}

/** Longer ones are judged by their first letters: nobody needs more, and this runs with every key. */
const JUDGED = 64;

/** One unit for one letter: an emoji and the like (two units in a string) stand as one letter of their own. */
function oneUnitEach(s: string): string {
  const seen: string[] = [];
  return [...s]
    .map((c) => {
      if (c.length === 1) return c;
      if (!seen.includes(c)) seen.push(c);
      return String.fromCharCode(0xe000 + seen.indexOf(c));
    })
    .join('');
}

const isDigit = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';

/** The length of `s` (oneUnitEach) with every well-known part counted as a few letters: the least any way of cutting it gives. */
function letters(s: string): number {
  const n = s.length;
  const keys = [s, ...SHIFTED.map((read) => read(s))];
  /** By where they end: [start, cost] of every part found. */
  const endingAt: [number, number][][] = Array.from({ length: n + 1 }, () => []);
  for (const look of new Set([s, plain(s, 'i'), plain(s, 'l')])) {
    for (const word of WORDS) {
      for (let i = look.indexOf(word); i >= 0; i = look.indexOf(word, i + 1)) endingAt[i + word.length].push([i, WORD]);
    }
  }
  for (let i = 0; i < n; i++) {
    // Each is over once it no longer goes on: a longer piece cannot be one again.
    let same = true;
    let digits = true;
    let line = true;
    let again = true;
    for (let j = i + 3; j <= n && (same || digits || line || again || j - i <= 8); j++) {
      const part = s.slice(i, j);
      // One letter over and over; digits in a row; a line of the keyboard or the alphabet; the same as somewhere
      // before (it may run into it: ababab).
      same = same && part === s[i].repeat(j - i);
      digits = digits && keys.some((k) => ALL_DIGITS.some((l) => l.includes(k.slice(i, j))));
      line = line && keys.some((k) => ALL_LINES.some((l) => l.includes(k.slice(i, j))));
      again = again && s.indexOf(part) < i;
      if (same || digits || again || (line && j - i >= 4)) endingAt[j].push([i, RUN]);
      // Dates: a year with its month and day wherever it stands, the rest at one end of the digits.
      if (j - i <= 8 && /^\d+$/.test(part)) {
        const cost = dateCost(part);
        if (cost !== null && (j - i === 8 || !isDigit(s[i - 1]) || !isDigit(s[j]))) endingAt[j].push([i, cost]);
      }
    }
  }
  const best = [0];
  for (let j = 1; j <= n; j++) best[j] = endingAt[j].reduce((least, [from, cost]) => Math.min(least, best[from] + cost), best[j - 1] + 1);
  return best[n];
}

/** What stands between the parts of a date, a phone number or words. */
const BETWEEN = /[\s\-‐-―_./,・:]/gu;
const PHONE_FORM = /^(\+\d{8,14}|0\d{9,10})$/;

/** As the key is made from it (NFKC, kdf.ts), and with capitals read as small letters. */
export const judgedForm = (password: string): string => password.normalize('NFKC').toLowerCase();

/** The length that counts: the letters left when every part anyone would try early is counted as a few. */
export function effectiveLength(password: string): number {
  const s = oneUnitEach(judgedForm(password)).slice(0, JUDGED);
  const joined = s.replace(BETWEEN, '');
  // Between digits alone it adds nothing: a PIN twice with a space is that PIN twice.
  const between = /^\d+$/.test(joined) ? 0 : Math.min(s.length - joined.length, 3);
  // 1990-04-01, 090-1234-5678, p a s s w o r d: the same with nothing between.
  const phone = PHONE_FORM.test(joined.replace(/[()]/g, '')) ? PHONE : Infinity;
  return Math.min(letters(s), letters(joined) + between, phone);
}

export const digitsOnly = (password: string): boolean => /^\d+$/.test(judgedForm(password).replace(BETWEEN, ''));
