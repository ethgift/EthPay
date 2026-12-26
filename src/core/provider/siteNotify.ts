import { parseWebUrl } from '@/core/browser/siteUrl';
import { LOOKS_LIKE } from '@/core/shop/contract/known';

import { siteWarnings, WALLET_SITES } from './phishing';
import { originOf } from './sites';

/**
 * What a site may ask of the wallet besides money: notifications at times
 * it names (a "timer": "you said you would be back at 21:00"), and a small
 * notice on the app's screen while its page is not the one being looked at
 * (a chat message). Both need the owner's yes for that site, given once
 * (docs/SITE_NOTIFY.md). Nothing here touches keys or funds.
 *
 * This file is the rules only: what a request must look like, how many a
 * site may keep, what is kept on the device. The phone's part is in
 * wallet/phoneNotice and wallet/siteNotifyState.
 */

/** A site the owner allowed to notify. */
export type NotifySite = { origin: string; at: number };

/** A notification a site asked for, waiting for its time. */
export type SiteTimer = {
  /** The phone's own name for the scheduled notification. */
  id: string;
  origin: string;
  /** The site's name for the set this belongs to ("return"): setting a tag again replaces its set. */
  tag: string;
  /** When, in ms since 1970. */
  at: number;
  title: string;
  body: string;
  /** The page that asked: where tapping the notification leads. */
  url: string;
  /** 2: handed to the phone in the form of 2026-12-09 (EthPay's title, the new channel; audit M14). */
  v?: 2;
};

/** What a site sends for one notification. */
export type TimerItem = { at: number; title: string; body: string };

/** At most this many waiting for one site, and for all sites together (an iPhone keeps 64 for the whole app). */
export const MAX_TIMERS_PER_SITE = 12;
export const MAX_TIMERS = 48;
/** No further ahead than this (D65: a month; a fake notice months later is what this keeps out). */
export const MAX_AHEAD = 30 * 24 * 60 * 60 * 1000;
/** A notification at least this far ahead, and those of one set at least this far apart (others are left out). */
export const MIN_LEAD = 60_000;
export const MIN_GAP = 60_000;
export const MAX_TITLE = 60;
export const MAX_BODY = 140;
const MAX_TAG = 40;
export const DEFAULT_TAG = 'default';

/** Characters that are not to be shown: control characters, and the ones that hide text or turn its direction. */
const UNSEEN = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u200b-\\u200f\\u2028-\\u202e\\u2066-\\u2069\\ufeff]', 'g');

/** One line of text as it will be shown: none of those characters, no runs of spaces, not longer than `max`. */
export function cleanText(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  const flat = raw.replace(UNSEEN, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : flat;
}

function tagOf(raw: unknown): string | null {
  if (raw === undefined || raw === null) return DEFAULT_TAG;
  if (typeof raw !== 'string' || !/^[\w.:-]+$/.test(raw) || raw.length > MAX_TAG) return null;
  return raw;
}

/**
 * Words a site may not use in what the phone or the app shows for it (D64): they speak as the wallet, or ask for
 * what only the wallet asks for. Compared as flatten leaves them: width, case, spaces and marks taken out, and the
 * lookalike letters of other alphabets read as the Latin one, so "Ｅ ｔ ｈ Ｐ ａ ｙ", "Eth-Pay" and "EtһPay" are
 * "ethpay" (audit A2-L15). A word's other kana spellings are listed with it.
 */
const WALLET_WORDS = [
  'ethpay',
  'イーサペイ', // i18n: skip
  'ひみつの言葉', // i18n: skip
  'ひみつのことば', // i18n: skip
  '秘密の言葉', // i18n: skip
  '秘密のことば', // i18n: skip
  '秘密鍵', // i18n: skip
  'ひみつかぎ', // i18n: skip
  // D123 (audit A2-L15): the wallet itself writes パスコード (暗証番号 until 2026-12-25) and パスワード認証 on its screens.
  '秘密のカギ', // i18n: skip
  '秘密の鍵', // i18n: skip
  '暗証番号', // i18n: skip
  'パスコード', // i18n: skip
  'passcode',
  'パスワード', // i18n: skip
  'ニーモニック', // i18n: skip
  'mnemonic',
  'シークレット', // i18n: skip
  'リカバリー', // i18n: skip
  'recovery',
  'seed',
  'シード', // i18n: skip
  '復元', // i18n: skip
  'フレーズ', // i18n: skip
  '12語', // i18n: skip
  '24語', // i18n: skip
  'apk',
  'アップデート', // i18n: skip
  '更新が必要', // i18n: skip
  'インストール', // i18n: skip
  // The same words as the wallet writes them in its other languages (docs/I18N.md, src/i18n/GLOSSARY.md).
  'private key',
  'privater Schlüssel',
  'Wiederherstellungsphrase',
  'clé privée',
  'phrase de récupération',
  'chiave privata',
  'frase di recupero',
  '助記詞', // i18n: skip
  '助记词', // i18n: skip
  '私鑰', // i18n: skip
  '私钥', // i18n: skip
  '恢復短語', // i18n: skip
  '恢复短语', // i18n: skip
  // Audit A3-L9: the words D123 refuses in Japanese, in the six other languages (as the wallet writes them, and as a
  // site would): the PIN (WALLET_WORD_STARTS) and its {auth} name, the password, 12 and 24 words, the secret words,
  // restore, a required update and install (シークレット, フレーズ, 復元, 更新が必要, インストール). Here those in
  // Chinese; those in Latin letters in WALLET_WORDS_UNSPLIT and WALLET_WORD_STARTS (review R-A1-1).
  '密码', // i18n: skip
  '密碼', // i18n: skip
  '验证身份', // i18n: skip
  '驗證身分', // i18n: skip
  '驗證身份', // i18n: skip
  '12个单词', // i18n: skip
  '24个单词', // i18n: skip
  '12個單詞', // i18n: skip
  '24個單詞', // i18n: skip
  '秘密单词', // i18n: skip
  '秘密單詞', // i18n: skip
  '种子短语', // i18n: skip
  '種子短語', // i18n: skip
  '种子词', // i18n: skip
  '種子詞', // i18n: skip
  '备份短语', // i18n: skip
  '備份短語', // i18n: skip
  '恢复钱包', // i18n: skip
  '恢復錢包', // i18n: skip
  '钱包恢复', // i18n: skip
  '錢包恢復', // i18n: skip
  '需要更新', // i18n: skip
  '必须更新', // i18n: skip
  '必須更新', // i18n: skip
  '需要升级', // i18n: skip
  '需要升級', // i18n: skip
  // 安装 (install) only in the phrases that ask to install the app anew (D169): 「免费安装」 (free installation) passes.
  '安装新版', // i18n: skip
  '安裝新版', // i18n: skip
  '安装最新', // i18n: skip
  '安裝最新', // i18n: skip
  '重新安装', // i18n: skip
  '重新安裝', // i18n: skip
  '安装更新', // i18n: skip
  '安裝更新', // i18n: skip
  '立即安装', // i18n: skip
  '立即安裝', // i18n: skip
  '请安装', // i18n: skip
  '請安裝', // i18n: skip
  // Review of D169: more phrases that ask for the app installed (download and install, tap to install, go and install,
  // install first, install the wallet, the official one, this one, a new one, upgrade and install).
  '下载安装', // i18n: skip
  '下載安裝', // i18n: skip
  '点击安装', // i18n: skip
  '點擊安裝', // i18n: skip
  '前往安装', // i18n: skip
  '前往安裝', // i18n: skip
  '先安装', // i18n: skip
  '先安裝', // i18n: skip
  '安装钱包', // i18n: skip
  '安裝錢包', // i18n: skip
  '安装官方', // i18n: skip
  '安裝官方', // i18n: skip
  '安装此', // i18n: skip
  '安裝此', // i18n: skip
  '安装新', // i18n: skip
  '安裝新', // i18n: skip
  '升级安装', // i18n: skip
  '升級安裝', // i18n: skip
  // Review of D169: the key (密钥, secret key) and identity verification (身份验证), as 私钥 and 验证身份 are.
  '密钥', // i18n: skip
  '密鑰', // i18n: skip
  '身份验证', // i18n: skip
  '身份驗證', // i18n: skip
];

/**
 * The listed Latin words of audit A3-L9 (above) looked for in one word (review R-A1-1): anywhere in it, as in
 * "Reinstall", "Neuinstallation", "Walletpassword" and "Bankkennwort", but with no gap (isGap) inside them other than
 * where the listed word has one (a space, or the ’ of "d’identité"; a hyphen there counts too: "Mise-à-jour requise").
 * Compared as the other words, their letters were found across words, the text's gaps taken out: "in stall" read
 * "install", "Day pass Words" "password", "Votre restau réservé" "restaure", "wieder Hersteller" "wiederherstell". So
 * "pass word" and "Pass-word" pass too, as "P I N" does: their letters plainly apart.
 */
const WALLET_WORDS_UNSPLIT = [
  'passcode',
  'password',
  'Passwort',
  'Kennwort',
  'mot de passe',
  'Vérification d’identité',
  'Verifica dell’identità',
  'secret phrase',
  'secret word',
  'Geheimphrase',
  'geheime Wort',
  'geheimen Wort',
  'geheimes Wort',
  'phrase secrète',
  'mot secret',
  'mots secret',
  'frase segret',
  'parola segret',
  'parole segret',
  'wiederherstell',
  'restaure',
  'ripristin',
  'Update erforderlich',
  'Aktualisierung erforderlich',
  'Aktualisierung notwendig',
  'mise à jour requise',
  'mise à jour nécessaire',
  'mise à jour obligatoire',
  'aggiornamento richiesto',
  'aggiornamento necessario',
  'aggiornamento obbligatorio',
  'install',
  // install's verb forms only (D169, NOT_THE_WORD): the noun passes ("Free installation included"), but not the app
  // installed anew.
  'reinstallation',
  'neuinstallation',
  // D169: words with almost no other meaning.
  'passphrase',
  'Geheimzahl',
  // Review of D169: the recovery words in French as a site would write them, and the identity checked (en, de).
  'mots de récupération',
  'verify your identity',
  'Identität bestätigen',
  // Audit A4-I128: the other forms of the private key, the password and the recovery phrase, as the wallet writes some
  // of them too (German cases, plurals).
  'private Schlüssel',
  'privaten Schlüssel',
  'privatem Schlüssel',
  'Privatschlüssel',
  'clés privées',
  'chiavi private',
  'mots de passe',
  'phrases de récupération',
  'frasi di recupero',
];

/**
 * Listed words looked for only where a word begins (audit A3-L9), and with `end` where one ends too: no a–z letter (nor
 * a letter of no table) right before, or right after. They are inside ordinary words or across two: "pin" in
 * "shopping", "spinach" and "top in"; "restor" in "more stores" and "are stored"; "update required" in "pickup date
 * required". So "PIN", "code PIN", "PIN-Bestätigung", "PIN 码" and "PIN码" count, as do "restore", "Restored" and
 * "Update required". A gap (isGap) inside one is allowed only where it has a space ("Pick-up date needed" is not
 * "update needed"); so "P I N" passes, its letters plainly apart. One that begins with a digit does not begin right
 * after another digit (review R-A1-1: "2024 Wordle" and "Bestelling 1024 wordt" are not "24 word"), but does after a
 * letter ("your12 words"); the 12 and 24 words in Latin letters end where a word does, in each of their forms ("12
 * WordPress themes", "24 Wordsworth Street" and "12 parolacce" are not them).
 */
const WALLET_WORD_STARTS: { word: string; end: boolean; caps?: true; not?: string[] }[] = [
  // In capitals only (D169): "PIN", "code PIN", "ＰＩＮ", "ᴘɪɴ"; not "Drop a pin at your door" or "Table en pin massif".
  { word: 'pin', end: true, caps: true },
  // Its verb forms only (D169): restore, restored, restoring; not "Restoration Hardware" or "restorative yoga".
  { word: 'restor', end: false, not: ['restoration', 'restorativ'] },
  { word: 'update required', end: false },
  { word: 'update needed', end: false },
  { word: 'required update', end: false },
  { word: 'mandatory update', end: false },
  { word: 'update notwendig', end: false },
  // The noun of install where it is asked for (D169: the noun alone passes).
  { word: 'installation required', end: false },
  { word: 'installation needed', end: false },
  { word: 'installation erforderlich', end: false },
  { word: 'installation notwendig', end: false },
  { word: 'installation requise', end: false },
  { word: 'installation nécessaire', end: false },
  { word: 'installazione richiesta', end: false },
  { word: 'installazione necessaria', end: false },
  { word: 'installazione obbligatoria', end: false },
  // Review of D169: the app installed anew, as a noun (der neuen Version, de la nouvelle version, della nuova versione,
  // Neu-Installation, a new or fresh installation, tap for installation).
  { word: 'installation der neu', end: false },
  { word: 'neu install', end: false },
  { word: 'installation de la nouvelle', end: false },
  { word: 'installazione della nuova', end: false },
  { word: 'new installation', end: false },
  { word: 'fresh installation', end: false },
  { word: 'for installation', end: false },
  // Review of D169: the PIN in any case where it is plainly the wallet's: asked for, called a code, someone's own, or
  // with its digits ("Enter your pin", "Pin-Code bestätigen", "6-digit pin", 请输入pin码). Not "Drop a pin at your door".
  { word: 'pin code', end: false },
  { word: 'code pin', end: true },
  { word: 'codice pin', end: true },
  { word: 'pin码', end: false }, // i18n: skip
  { word: 'pin碼', end: false }, // i18n: skip
  { word: 'your pin', end: true },
  { word: 'votre pin', end: true },
  { word: 'deine pin', end: true },
  { word: 'il tuo pin', end: true },
  { word: 'enter pin', end: true },
  { word: 'pin eingeben', end: false },
  { word: 'digit pin', end: true },
  // Review of D169: the restoration asked for, or of the wallet or the account ("Restoration Hardware" passes).
  { word: 'restoration required', end: false },
  { word: 'wallet restoration', end: false },
  { word: 'account restoration', end: false },
  ...['12', '24'].flatMap((n) =>
    ['word', 'words', 'Wort', 'Worte', 'Wörter', 'Wörtern', 'mots', 'parole', 'parola'].map((w) => ({ word: `${n} ${w}`, end: true })),
  ),
  // The same in Japanese (audit A4-I128): the wallet itself writes 「12の単語」. Not right after a digit ("2024の言葉").
  ...['12', '24'].flatMap((n) =>
    ['', ' の', ' 個', ' 個 の'].flatMap((of) => ['単語', '言葉', 'ことば'].map((w) => ({ word: `${n}${of} ${w}`, end: false }))), // i18n: skip
  ),
  // The 12 and 24 words with the number written out (D169), each language's number with its own words.
  ...(
    [
      [['twelve', 'twenty four'], ['word', 'words']],
      [['zwölf', 'vierundzwanzig'], ['Wort', 'Worte', 'Wörter', 'Wörtern']],
      [['douze', 'vingt quatre'], ['mots']],
      [['dodici', 'ventiquattro'], ['parole', 'parola']],
    ] as const
  ).flatMap(([numbers, words]) => numbers.flatMap((n) => words.map((w) => ({ word: `${n} ${w}`, end: true })))),
];

/**
 * Ordinary words that hold a listed word and are not it (audit A3-L9): not looked for in them, where they are written
 * as one word (no gap inside: "install mentor" is not "installment"). "installment" (a payment in parts) is not
 * "install"; since D169 neither are the nouns installation (en, de, fr), installazione and the fitter (Installateur,
 * installatore): install is refused in its verb forms only. 密码学 (cryptography) is not 密码 (password).
 */
const NOT_THE_WORD: Record<string, string[]> = {
  install: ['installment', 'installation', 'installazion', 'installateur', 'installator'],
  '密码': ['密码学'], // i18n: skip
  '密碼': ['密碼學'], // i18n: skip
};

/**
 * Lookalikes that LOOKS_LIKE (shared with shop names) does not have (audit A2-L15): of the letters of the listed Latin
 * words, from Unicode's confusables (TR39); the small capitals; and 祕, 證 and 號, the old forms of 秘, 証 and 号 (證 and
 * 號: audit A3-L9). Each key is as NFKD and lower case leave it, or it would never be looked up: ϲ is looked up as the
 * ς NFKD makes of it. Not Greek γ, which is
 * common in Greek words: read as y, it made "Recover για" and "ETH πραγματικά" read "recovery" and "ethpay". Nor
 * Armenian հ, common in Armenian words, whose other letters are in no table but օ: read as h, it made an Armenian word
 * with one հ read "h", and "Wallet հաշիվը PayPal" read "ethpay". Nor, for the same reasons (round 3), Cyrillic ү
 * (Kazakh, Kyrgyz, Mongolian, Tatar), Latin ɣ (Ewe, Kabyle) and ỿ, and Georgian ყ as y, nor the syllabic ᑯ as d:
 * they made "Recover үшін басыңыз" and "Recover-ს ყველა ფაილის" read "recovery", and "see ᑕᑯᓗᒍ" read "seed". In a
 * Latin word each is still a letter of no table ("EthPaγ", "Etհpay", "EthPaү", "EthPaყ"). Greek Υ is still read as
 * y, as Cyrillic У (flatten). Exported for its test.
 */
export const MORE_LIKE: Record<string, string> = {
  '\u0251': 'a', '\u237a': 'a', '\u03c2': 'c', '\u04bd': 'e', '\uab32': 'e', '\u212e': 'e', '\u04bb': 'h',
  '\u0585': 'o', '\u2c9f': 'o', '\u2ca3': 'p', '\u2374': 'p', '\u0433': 'r', '\u1d26': 'r', '\u2c85': 'r', '\uab47': 'r', '\uab48': 'r', '\u01bd': 's',
  '\u0475': 'v',
  // Small capitals
  '\u1d00': 'a', '\u0299': 'b', '\u1d04': 'c', '\u1d05': 'd', '\u1d07': 'e', '\ua730': 'f', '\u0262': 'g', '\u029c': 'h', '\u026a': 'i',
  '\u1d0a': 'j', '\u1d0b': 'k', '\u029f': 'l', '\u1d0d': 'm', '\u0274': 'n', '\u1d0f': 'o', '\u1d18': 'p', '\u0280': 'r', '\ua731': 's',
  '\u1d1b': 't', '\u1d1c': 'u', '\u1d20': 'v', '\u1d21': 'w', '\u028f': 'y', '\u1d22': 'z',
  // 祕, the old form of 秘; 證 and 號, those of 証 and 号 (暗證番號, audit A3-L9)
  '\u7955': '\u79d8', // i18n: skip
  '\u8b49': '\u8a3c', // i18n: skip
  '\u865f': '\u53f7', // i18n: skip
};

/**
 * What is drawn like a kana of the listed words, read as that kana (audit A4-I39), in those words and in the text alike:
 * - kanji and their parts: 二 力 卜 八 匕 as ニ カ ト ハ ヒ, 亻 氵 刂 勹 彡 丿 儿 卄 as イ シ リ ク ミ ノ ル サ, and the
 *   radicals ⺅ ⺡ ⺉ ⺊ ("リ力バリー", "二ーモ二ック", "イーサペ亻"). Also where no kana stands beside them: read so
 *   by themselves they make no listed word, and a listed word and the text must be read by one rule;
 * - ソ as ン, as core/tokens/lookalike reads it;
 * - the small kana as the full-size ones ("シークレツト", "ひみっの言葉");
 * - the half-voiced mark as the voiced one ("イーサべイ", "バスワード"), in small print a dot for two strokes.
 * Two marks on one kana are read as one (flatten).
 */
const KANA_LIKE: Record<string, string> = {
  '\u4e8c': 'ニ', '\u529b': 'カ', '\u535c': 'ト', '\u2e8a': 'ト', '\u516b': 'ハ', '\u5315': 'ヒ', // i18n: skip
  '\u4ebb': 'イ', '\u2e85': 'イ', '\u6c35': 'シ', '\u2ea1': 'シ', '\u5202': 'リ', '\u2e89': 'リ', '\u52f9': 'ク', // i18n: skip
  '\u5f61': 'ミ', '\u4e3f': 'ノ', '\u513f': 'ル', '\u5344': 'サ', '\u30bd': 'ン', // i18n: skip
  '\u309a': '\u3099', // i18n: skip
};
const SMALL_KANA = 'ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶㇰㇱㇲㇳㇴㇵㇶㇷㇸㇹㇺㇻㇼㇽㇾㇿ'; // i18n: skip
const FULL_KANA = 'あいうえおつやゆよわかけアイウエオツヤユヨワカケクシストヌハヒフヘホムラリルレロ'; // i18n: skip
for (let i = 0; i < SMALL_KANA.length; i++) KANA_LIKE[SMALL_KANA[i]] = FULL_KANA[i];
/** The mark of a voiced kana, and of a half-voiced one (KANA_LIKE), as NFKD splits it from its kana. */
const VOICED = '\u3099'; // i18n: skip

/** Latin letters, digits, kana (with their voicing marks) and kanji: what is compared. */
const KEPT = /[a-z0-9ぁ-ゖ゙゚ァ-ヺ㐀-䶿一-鿿]/;
const KANA = /[ぁ-ゖァ-ヺ゙゚]/;
/**
 * Letters of the alphabets that have letters drawn like Latin ones (audit A2-L15): Latin past a–z (not × and ÷), IPA,
 * Greek, Cyrillic, Armenian, Georgian, Cherokee, Canadian syllabics, the phonetic letters, Coptic and Lisu; since round
 * 5 also Latin Extended-C (not ⱼ and ⱽ, which NFKD makes j and V), Ⅎ ⅎ Ↄ ↄ and Cyrillic Extended-C, dropped before
 * as if they were not there ("EtⱨPay", "recᲂvery"; lower case makes ⱥ and ⱦ of Ⱥ and Ⱦ). Written out, not as \p{L}:
 * NOT_LETTER takes out the marks, punctuation and symbols in those ranges (Armenian "։" and "՝" and Georgian "჻"
 * among them), which are dropped as other punctuation is; and, in the Georgian and syllabic ranges, the code points
 * not assigned yet (Unicode 16: U+10C6, U+10C8 to U+10CC, U+10CE, U+10CF, U+18F6 to U+18FF, U+1CBB, U+1CBC, U+2D26,
 * U+2D28 to U+2D2C, U+2D2E, U+2D2F), dropped as they were before round 3 made those ranges letters (round 4). Most
 * of those of the older ranges (U+0378 and others) count as letters, but not U+058B and U+058C, which NOT_LETTER drops
 * with the Armenian marks; and those outside the ranges are dropped, as U+1C8B to U+1C8F, past the new Cyrillic range,
 * and the gaps of Greek Extended (U+1F00 to U+1FFF), whose letters NFKD makes Greek ones and marks (round 6).
 * OWN_WORDS: Greek, Cyrillic and Armenian (U+0370 to U+058F), in which whole languages are written, some of their
 * letters in the tables and some not; withUnknown leaves their words alone. Not the Coptic letters Ϣ to ϯ of the Greek
 * block (round 5: "ЕТϧРАУ"), nor Georgian or the syllabics (round 4): no letter of theirs is in a table, so leaving
 * their words alone kept no ordinary text and only let one of their letters stand among Cyrillic or Greek ones
 * ("ЕТНᑭАУ", "ЕТНРАყ").
 */
const OTHER_LETTER = /[\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u02af\u0370-\u058f\u10a0-\u10ff\u13a0-\u167f\u18b0-\u18ff\u1c80-\u1c8a\u1c90-\u1cbf\u1d00-\u1dbf\u1e00-\u1eff\u2132\u214e\u2183\u2184\u2c60-\u2c7b\u2c7e\u2c7f\u2c80-\u2cff\u2d00-\u2d2f\ua4d0-\ua4ff\ua640-\ua69f\ua720-\ua7ff\uab30-\uabbf]/;
const NOT_LETTER = /[\u0375\u037e\u03f6\u0482-\u0489\u055a-\u055f\u0589-\u058f\u10c6\u10c8-\u10cc\u10ce\u10cf\u10fb\u1400\u166d\u166e\u18f6-\u18ff\u1cbb\u1cbc\u2ce5-\u2cea\u2cef-\u2cf1\u2cf9-\u2cff\u2d26\u2d28-\u2d2c\u2d2e\u2d2f\ua4fe\ua4ff\ua66f-\ua67e\ua69e\ua69f\ua720\ua721\ua789\ua78a\uab5b\uab6a\uab6b]/;
const OWN_WORDS = /[\u0370-\u03e1\u03f0-\u058f]/;
/**
 * What ends a word for withUnknown (isGap, audit A2-L15): a space; a hyphen or dash; visible punctuation (PUNCT: the
 * ASCII marks; ‘ ’ ‚ “ ” „ « » ‹ › … · • ‣ ‧ ※ ¡ ¿ © ®; ・ 、 。 〰 〽 （ ） and the CJK brackets 〈 〉 《 》 「 」 『 』 【 】
 * 〔 〕 〖 〗 〘 〙 〚 〛); arrows, technical symbols, shapes and dingbats (SYMBOL); and emoji and pictographs (U+1F000 to
 * U+1FAFF). Tested on the character as NFKD leaves it (full-width and half-width forms, vertical and small forms, ‼
 * and others: … and （ ） come as ASCII), not as LOOKS_LIKE reads it, so ー is no gap. Nor is an unseen character or a
 * mark (the soft hyphen among them), which can sit inside a word unseen: SPACE is \s without U+FEFF, which \s takes in
 * though it is unseen. Nor is the space of a spacing accent (´ ¸ ͺ ᾿ ゛), which NFKD writes as a space and an ACCENT,
 * nor a space with an ACCENT right after it: it is drawn as a mark, not as a gap, also with another mark after it
 * (ACCENTED_SPACE). A space whose next character is another mark, as written and as NFKD orders the marks, is a gap
 * (a space, U+093C and U+0301: named in the doc's limits). The ASCII ` and ^ (and the full-width ｀ ＾, which NFKD makes
 * them) are ASCII marks, as plain to see as ".": they end a word (round 3).
 */
const SPACE = /[^\S\ufeff]/;
const PUNCT = /[\u0021-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u007e\u00a1\u00a9\u00ab\u00ae\u00b7\u00bb\u00bf\u058a\u2010-\u2015\u2018\u2019\u201a\u201c\u201d\u201e\u2022\u2023\u2026\u2027\u2039-\u203b\u2212\u3001\u3002\u3008-\u3011\u3014-\u301b\u3030\u303d\u30fb\ufe58\ufe63\uff08\uff09]/;
/**
 * The blocks of arrows (U+2190 to U+21FF, U+27F0 to U+27FF, U+2900 to U+297F), technical symbols (U+2300 to U+23FF),
 * geometric shapes (U+25A0 to U+25FF), symbols and dingbats (U+2600 to U+27BF) and other symbols and arrows (U+2B00 to
 * U+2BFF), written out. Not ⍴ and ⍺, which MORE_LIKE reads as p and a, nor the unassigned U+2B74, U+2B75 and U+2B96.
 */
const SYMBOL = /[\u2190-\u21ff\u2300-\u2373\u2375-\u2379\u237b-\u23ff\u25a0-\u25ff\u2600-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2b73\u2b76-\u2b95\u2b97-\u2bff]/;
const ACCENT = /[\u0300-\u036f\u064b-\u0652\u3099\u309a]/;
/**
 * A space with an accent on it, as NFKD splits it (round 4): a spacing accent (´ ¨ ¸ ゛ and the others NFKD writes as
 * a space and an ACCENT), or a space with an ACCENT right after it (or ﾞ or ﾟ, which NFKD makes U+3099 and U+309A).
 * NFKD sorts the marks after a character by their classes, so a later mark of a lower class (U+093C, U+20D2) came
 * between the space and the accent's mark, and flatten did not take the space back. flatten writes U+034F, the
 * combining grapheme joiner, of class 0, after each before NFKD: no later mark goes in front of the accent's mark, as
 * if the accent were decomposed on its own. A space whose first mark is another one is left as it is, and NFKD's
 * order decides: a space, U+093C and U+0301 stay a gap; a space, U+0483 and U+0327 do not, as NFKD puts U+0327 first.
 */
const ACCENTED_SPACE = /[\u00a8\u00af\u00b4\u00b8\u02d8-\u02dd\u037a\u0384\u0385\u1fbd\u1fbf-\u1fc1\u1fcd-\u1fcf\u1fdd-\u1fdf\u1fed\u1fee\u1ffd\u1ffe\u2017\u203e\u309b\u309c\ufc5e-\ufc63\ufe49-\ufe4c\ufe70\ufe72\ufe74\ufe76\ufe78\ufe7a\ufe7c\ufe7e\uffe3]|[^\S\ufeff][\u0300-\u036f\u064b-\u0652\u3099\u309a\uff9e\uff9f]/g;
/**
 * ACCENTED_SPACE without the g flag: flatten runs the replace only on text that has one (round 5). The answer is the
 * same either way. Meant to save time, but in V8 (Node) no gain was measured: V8's replace does not copy text that has
 * no match. Hermes was not measured.
 */
const HAS_ACCENTED_SPACE = new RegExp(ACCENTED_SPACE.source);

function isGap(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return SPACE.test(ch) || PUNCT.test(ch) || SYMBOL.test(ch) || (cp >= 0x1f000 && cp <= 0x1faff);
}

type Flat = {
  /** The characters compared, each lookalike as the letter it looks like: what the listed words are looked for in. */
  flat: string;
  /** The same, with a '?' for each letter of OTHER_LETTER no table knows (a '?' in the text is dropped as a symbol). */
  marked: string;
  /**
   * For each character of `marked`: 'g' when it was a letter of OWN_WORDS, '-' when not; 'G' and '_' instead when a
   * gap (isGap) came right before it.
   */
  from: string;
  /**
   * For each character of `marked`: 'U' when it was drawn as a capital (a capital letter as lower case found it, or a
   * small capital), '-' when not (D169: PIN is looked for in capitals only).
   */
  caps: string;
  /** `flat` with hiragana as katakana. */
  kana: string;
};

/**
 * The small capitals (MORE_LIKE reads them as their letters): drawn as capitals, so they count as capitals for a word
 * looked for in capitals only (D169: "ᴘɪɴ" is "PIN").
 */
const SMALL_CAPITAL = /[ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘʀꜱᴛᴜᴠᴡʏᴢ]/;

function flatten(text: string): Flat {
  let marked = '';
  let from = '';
  let kana = '';
  let afterKana = false;
  // Whether the last character kept was a Latin letter a–z (a lookalike read as one too), with no gap (isGap) since.
  let afterLatin = false;
  let afterGap = false;
  // For a spacing accent, below: the character before this one, and afterGap and afterLatin as they were before the
  // last gap.
  let last = '';
  let gapWas = false;
  let latinWas = false;
  // NFKD: width and compatibility forms, and accents split off their letter ("á" is "a" and a mark, dropped below).
  // Greek capital Υ is drawn as Y, but lower case makes it υ (u): it is read as Cyrillic У, whose у is y (A2-L15 review;
  // not as Ү, whose ү is not read as y since round 3).
  const nfkd = (HAS_ACCENTED_SPACE.test(text) ? text.replace(ACCENTED_SPACE, '$&\u034f') : text).normalize('NFKD');
  const upper = nfkd.replace(/\u03a5/g, '\u0423');
  // Lower case of the whole text (Greek's final sigma as before), and, character by character, which were capitals
  // (D169). Where lower case changes the count of characters (\u0130 is i and a mark), they cannot be matched up: every
  // character counts as a capital then, so nothing passes that passed before D169.
  const lowered = Array.from(upper.toLowerCase());
  const was = Array.from(upper);
  const matched = was.length === lowered.length;
  let caps = '';
  for (let at = 0; at < lowered.length; at++) {
    const ch = lowered[at];
    const capital = !matched || was[at] !== ch || SMALL_CAPITAL.test(ch);
    const prev = last;
    last = ch;
    const c = LOOKS_LIKE[ch] ?? MORE_LIKE[ch] ?? KANA_LIKE[ch] ?? ch;
    // 一 right after kana is the long mark, dropped as ー is: "シ一ド" is "シード" (audit A2-L15). Right after a Latin
    // letter, no gap (isGap) between, it is drawn as a dash and dropped (round 3), but unlike "-" it ends no word:
    // "Eth一Pay" is "EthPay". After a gap it is the kanji: "ETH：一、PayPal" and "ETH 一、PayPal" are enumerations, not
    // "ethpaypal" (its review).
    if (c === '一' && (afterKana || afterLatin)) continue; // i18n: skip
    // A second mark on a kana that has one is drawn over it: "ペ" and U+309A is "ペ" (audit A4-I39).
    if (c === VOICED && marked.endsWith(VOICED)) continue;
    // A voicing mark voices the kana before it ("ﾊﾞ", "は゛"); after other characters it is a mark ("Eth゛Pay").
    if (KEPT.test(c) && (afterKana || c !== VOICED)) { // i18n: skip
      marked += c;
      kana += c >= 'ぁ' && c <= 'ゖ' ? String.fromCharCode(c.charCodeAt(0) + 0x60) : c; // i18n: skip
      afterKana = KANA.test(c);
      // By its code, not as a string: comparing strings cost kana and other text not of ASCII more (round 4). c is
      // one UTF-16 unit here.
      const code = c.charCodeAt(0);
      afterLatin = code >= 0x61 && code <= 0x7a;
    } else if (OTHER_LETTER.test(c) && !NOT_LETTER.test(c)) {
      // Not dropped unseen (audit A2-L15): it may be the lookalike of a letter no table has.
      marked += '?';
      afterKana = false;
      afterLatin = false;
    } else {
      // Spaces, accents, symbols and unseen characters are dropped: the listed words are looked for across them. A gap
      // (isGap) is noted, for withUnknown and for 一 above; an unseen character or a mark is no gap. NFKD writes a
      // spacing accent as a space and its mark: that space is taken back, as the accent is no gap ("Etћ´pay"), and so
      // is a space with an accent right after it, also with another mark after the accent (ACCENTED_SPACE keeps the
      // accent's mark next to the space).
      if (isGap(ch)) {
        gapWas = afterGap;
        latinWas = afterLatin;
        afterGap = true;
        afterLatin = false;
      } else if (ACCENT.test(ch) && SPACE.test(prev)) {
        afterGap = gapWas;
        afterLatin = latinWas;
      }
      continue;
    }
    from += OWN_WORDS.test(ch) ? (afterGap ? 'G' : 'g') : afterGap ? '_' : '-';
    caps += capital ? 'U' : '-';
    afterGap = false;
  }
  return { flat: marked.replace(/\?/g, ''), marked, from, caps, kana };
}

/**
 * For each character of `flat`, whether a gap (isGap) came right before it in the text (review R-A1-1): also when
 * that gap came before a letter of no table that `flat` leaves out ("pass Ͱword").
 */
function flatGaps(t: Flat): boolean[] {
  const gaps: boolean[] = [];
  let carried = false;
  for (let m = 0; m < t.marked.length; m++) {
    const f = t.from[m];
    const gap: boolean = carried || f === 'G' || f === '_';
    if (t.marked[m] === '?') carried = gap;
    else {
      gaps.push(gap);
      carried = false;
    }
  }
  return gaps;
}

/**
 * The listed words, flattened (audit A2-L15). `kana`, hiragana as katakana, for a word of 4 kana or more or with
 * kanji: not シード or フレーズ, as "しど" and "ふれず" are in ordinary words. `unknownMost`: how many of its letters may
 * be a '?', one in four of a Latin word of 6 letters or more (ethpay, recovery; not seed or apk).
 */
const WALLET_KEYS = [...WALLET_WORDS, ...WALLET_WORDS_UNSPLIT].map((w, i) => {
  const f = flatten(w);
  const kana = (f.kana.match(/[ァ-ヺ]/g) ?? []).length >= 4 || /[㐀-䶿一-鿿]/.test(f.flat) ? f.kana : null;
  const nots = (NOT_THE_WORD[w] ?? []).map(flatten);
  const not = nots.map((n) => n.flat);
  const notKana = nots.map((n) => n.kana);
  // For WALLET_WORDS_UNSPLIT: where in `flat` the word itself has a gap (isGap), the only places one may be in the text.
  const gaps = i < WALLET_WORDS.length ? null : new Set(flatGaps(f).flatMap((g, n) => (g && n > 0 ? [n] : [])));
  return { flat: f.flat, kana, unknownMost: /^[a-z]{6,}$/.test(f.flat) ? Math.floor(f.flat.length / 4) : 0, not, notKana, gaps };
});

/**
 * WALLET_WORD_STARTS, flattened; `spaces`: where in `flat` a word of it begins after its first; `caps`: in capitals
 * only; `not`: the ordinary words that begin with it, flattened (D169).
 */
const WORD_START_KEYS = WALLET_WORD_STARTS.map(({ word, end, caps, not }) => {
  const parts = word.split(' ').map((w) => flatten(w).flat);
  const spaces = new Set<number>();
  let at = 0;
  for (const w of parts.slice(0, -1)) spaces.add((at += w.length));
  return { flat: parts.join(''), end, spaces, caps: !!caps, not: (not ?? []).map((n) => flatten(n).flat) };
});

/** A character of Flat.marked that goes on a word: a–z, or a letter of no table ('?'). */
const IN_WORD = /[a-z?]/;
const DIGIT = /[0-9]/;

/** Whether `f`, a character of Flat.from, says that a gap came right before its character of `marked`. */
const gapBefore = (f: string | undefined) => f === 'G' || f === '_';

/**
 * Whether `k` is in the text with from 1 to `most` of its letters a '?' (audit A2-L15), the whole stretch within one
 * word: no gap (isGap) inside it. A letter no table knows begins or ends many words of other languages, and such a
 * word can stand next to a Latin one ("Giá ETH đây", "ETH работает", "ETH-ралли", "ETH,đây", "recover łatwo",
 * "кабинет и PayPal"). A '?' of an alphabet of OWN_WORDS (Greek, Cyrillic, Armenian) counts only where the stretch
 * also has a letter not of those alphabets, of any kind: a–z, read through a table, or itself of no table (round 5:
 * "гесоᐯегү" and "гесоѵеЖƴ" are refused). Their own words have letters no table knows among letters drawn like Latin
 * ones ("Интернет браузер" has "et?pay"). Each start stops at its first other difference, so the time is at most the
 * text's length times the word's.
 */
function withUnknown(t: Flat, k: string, most: number): boolean {
  for (let i = 0; i + k.length <= t.marked.length; i++) {
    let unknown = 0;
    let ownUnknown = false;
    let otherLetter = false;
    let j = 0;
    for (; j < k.length; j++) {
      const c = t.marked[i + j];
      const f = t.from[i + j];
      if (j > 0 && gapBefore(f)) break;
      const own = f === 'g' || f === 'G';
      if (c === '?') {
        if (++unknown > most) break;
        if (own) ownUnknown = true;
        else otherLetter = true;
      } else if (c === k[j]) {
        if (!own) otherLetter = true;
      } else break;
    }
    if (j === k.length && unknown > 0 && (otherLetter || !ownUnknown)) return true;
  }
  return false;
}

/**
 * Whether `k` is in the text where a word begins (audit A3-L9): at the start, after a gap (isGap) or after a character
 * not IN_WORD; with `end`, where one ends too; with no gap inside but at its spaces. With `caps`, every letter of it a
 * capital (D169); not where it begins one of the ordinary words `not` written as one word, no gap inside (D169).
 */
function atWordStart(t: Flat, k: { flat: string; end: boolean; spaces: Set<number>; caps: boolean; not: string[] }): boolean {
  const { flat, end, spaces, caps, not } = k;
  // Before a word that begins with a digit, what ends a word is what is not a digit (review R-A1-1).
  const before = DIGIT.test(flat[0]) ? DIGIT : IN_WORD;
  next: for (let i = t.marked.indexOf(flat); i >= 0; i = t.marked.indexOf(flat, i + 1)) {
    const j = i + flat.length;
    if (!(i === 0 || gapBefore(t.from[i]) || !before.test(t.marked[i - 1]))) continue;
    if (end && !(j === t.marked.length || gapBefore(t.from[j]) || !IN_WORD.test(t.marked[j]))) continue;
    for (let n = 1; n < flat.length; n++) if (gapBefore(t.from[i + n]) && !spaces.has(n)) continue next;
    if (caps && t.caps.slice(i, j).includes('-')) continue;
    for (const n of not) {
      if (!t.marked.startsWith(n, i)) continue;
      let whole = true;
      for (let m = 1; m < n.length; m++) if (gapBefore(t.from[i + m])) whole = false;
      if (whole) continue next;
    }
    return true;
  }
  return false;
}

/**
 * Whether `k.flat` is in `t.flat` outside the ordinary words `k.not` that hold it (NOT_THE_WORD), and, for a word of
 * WALLET_WORDS_UNSPLIT (`k.gaps` set), with no gap inside it but where the word has one (review R-A1-1).
 */
function inText(t: Flat, gaps: () => boolean[], k: { flat: string; not: string[]; gaps: Set<number> | null }): boolean {
  return holds(t.flat, gaps, k.flat, k.not, k.gaps);
}

/**
 * Whether `key` is in `text` (Flat.flat, or Flat.kana: the same places) outside the ordinary words `not` that hold it,
 * each counted only where it is written with no gap (isGap) inside (D169: "install mentor" is not "installment"); and,
 * with `unsplit`, with no gap inside `key` but at those places (review R-A1-1).
 */
function holds(text: string, gaps: () => boolean[], key: string, not: string[], unsplit: Set<number> | null): boolean {
  next: for (let i = text.indexOf(key); i >= 0; i = text.indexOf(key, i + 1)) {
    for (const n of not) {
      const at = i - n.indexOf(key);
      if (at >= 0 && text.startsWith(n, at) && !gapInside(gaps(), at, n.length)) continue next;
    }
    if (unsplit) {
      const g = gaps();
      for (let n = 1; n < key.length; n++) if (g[i + n] && !unsplit.has(n)) continue next;
    }
    return true;
  }
  return false;
}

/** Whether a gap (isGap) came before any but the first of the `length` characters of Flat.flat from `at` (flatGaps). */
function gapInside(g: boolean[], at: number, length: number): boolean {
  for (let n = 1; n < length; n++) if (g[at + n]) return true;
  return false;
}

/** Whether a site's words speak as the wallet (D64). */
export function speaksAsWallet(text: string): boolean {
  const t = flatten(text);
  const unknown = t.marked.includes('?');
  let g: boolean[] | null = null;
  const gaps = () => (g ??= flatGaps(t));
  return (
    WALLET_KEYS.some(
      (k) =>
        inText(t, gaps, k) ||
        (k.kana !== null && holds(t.kana, gaps, k.kana, k.notKana, null)) ||
        (unknown && k.unknownMost > 0 && withUnknown(t, k.flat, k.unknownMost)),
    ) || WORD_START_KEYS.some((k) => atWordStart(t, k))
  );
}

/**
 * Whether a site's notice or notification speaks as the wallet (D64): its title, its body, and the two together, as
 * the app's card draws the body right under the title and the phone's notification puts them side by side (audit
 * A3-L7: "あなたのひみつの" + "言葉の再入力が必要です").
 */
export const noticeSpeaksAsWallet = (title: string, body: string): boolean =>
  speaksAsWallet(title) || speaksAsWallet(body) || speaksAsWallet(title + body);

export type TimerRequest = { tag: string; items: TimerItem[] };

/**
 * `ethpay_setTimers`' one parameter: `{ tag?, timers: [{ at, title, body? }] }`. Null when it is not that, when
 * a time is more than a month ahead, or when any of its words speak as the wallet (D64; the site is told it did
 * not pass). Times less than a minute ahead are left out (a site that sets "30 minutes before" for a time 20
 * minutes away is not wrong), and so is a time less than a minute after the one before it; an empty list is a
 * valid request: it clears the tag's set.
 */
export function parseTimerRequest(raw: unknown, now: number): TimerRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { tag?: unknown; timers?: unknown };
  const tag = tagOf(r.tag);
  if (!tag || !Array.isArray(r.timers) || r.timers.length > MAX_TIMERS_PER_SITE) return null;
  const items: TimerItem[] = [];
  for (const x of r.timers as { at?: unknown; title?: unknown; body?: unknown }[]) {
    if (!x || typeof x !== 'object') return null;
    const at = typeof x.at === 'number' ? Math.floor(x.at) : NaN;
    const title = cleanText(x.title, MAX_TITLE);
    const body = cleanText(x.body, MAX_BODY);
    if (!Number.isSafeInteger(at) || at > now + MAX_AHEAD || !title) return null;
    if (noticeSpeaksAsWallet(title, body)) return null;
    if (at < now + MIN_LEAD) continue;
    items.push({ at, title, body });
  }
  items.sort((a, b) => a.at - b.at);
  const spaced: TimerItem[] = [];
  for (const it of items) if (!spaced.length || it.at - spaced[spaced.length - 1].at >= MIN_GAP) spaced.push(it);
  return { tag, items: spaced };
}

/** `ethpay_clearTimers`' parameter: `{ tag? }` or nothing (every set of the site). Undefined when it is not that. */
export function parseClearRequest(raw: unknown): { tag: string | null } | undefined {
  if (raw === undefined || raw === null) return { tag: null };
  if (typeof raw !== 'object') return undefined;
  const t = (raw as { tag?: unknown }).tag;
  if (t === undefined || t === null) return { tag: null };
  const tag = tagOf(t);
  return tag ? { tag } : undefined;
}

/** A notice on the app's screen, as a site sends it: `{ title, body? }`. */
export type NoticeRequest = { title: string; body: string };
export const MAX_NOTICE_TITLE = 40;
export const MAX_NOTICE_BODY = 80;

export function parseNoticeRequest(raw: unknown): NoticeRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { title?: unknown; body?: unknown };
  const title = cleanText(r.title, MAX_NOTICE_TITLE);
  const body = cleanText(r.body, MAX_NOTICE_BODY);
  return title && !noticeSpeaksAsWallet(title, body) ? { title, body } : null;
}

/** The timers still to come. */
export const pending = (timers: SiteTimer[], now: number): SiteTimer[] => timers.filter((t) => t.at > now);

export type TimerPlan =
  /** `drop`: the site's earlier set of this tag, to take away. `room`: whether the new set fits. */
  { drop: SiteTimer[]; keep: SiteTimer[]; fits: boolean };

/**
 * What setting `count` timers for a tag of a site means for what is kept: the tag's earlier set goes, and the new
 * one fits or not (the site's own limit, and the limit for all sites).
 */
export function planTimers(timers: SiteTimer[], origin: string, tag: string, count: number, now: number): TimerPlan {
  const live = pending(timers, now);
  const drop = live.filter((t) => t.origin === origin && t.tag === tag);
  const keep = live.filter((t) => !(t.origin === origin && t.tag === tag));
  const own = keep.filter((t) => t.origin === origin).length;
  return { drop, keep, fits: own + count <= MAX_TIMERS_PER_SITE && keep.length + count <= MAX_TIMERS };
}

/** What a site is told of its own timers. */
export const timerView = (t: SiteTimer) => ({ tag: t.tag, at: t.at, title: t.title, body: t.body });

/**
 * Whether a site may be allowed to notify at all: only on https (audit M14 / L24), never plain http; in a dev build,
 * this machine's test page too. Never a site whose own domain reads as the wallet's (audit A2-L6): that domain is the
 * title of its notifications. Never a site the browser warns of (D122): another known site's lookalike, alike letters
 * (punycode, a Japanese domain among them), a long address or an unusual port; it is told the call is unsupported, and
 * a leave or timers kept from before are dropped. `origin` must be an origin as core/browser/siteUrl writes it.
 */
export function mayNotifyOrigin(origin: string): boolean {
  const p = parseWebUrl(origin);
  return (
    p.ok &&
    p.url.origin === origin &&
    (p.url.scheme === 'https' || (__DEV__ && (p.url.host === 'localhost' || p.url.host === '127.0.0.1'))) &&
    !namesWallet(p.url.registrable) &&
    !browserWarns(origin)
  );
}

/** browserWarns' answers so far, by origin (the warnings depend on the host and the port only). Emptied at 256. */
const warnedOrigins = new Map<string, boolean>();

/** Whether the browser shows a red warning for this site (D122), each answer kept as namesWallet's are. */
function browserWarns(origin: string): boolean {
  const kept = warnedOrigins.get(origin);
  if (kept !== undefined) return kept;
  const v = siteWarnings(origin).length > 0;
  if (warnedOrigins.size >= 256) warnedOrigins.clear();
  warnedOrigins.set(origin, v);
  return v;
}

/** readsAsWallet's answers so far, by registrable domain (an answer depends on nothing else). Emptied at 256. */
const walletNames = new Map<string, boolean>();

/**
 * readsAsWallet, each answer kept: the browser's lookalike check takes far longer than the rest of mayNotifyOrigin,
 * and the notice history runs mayNotifyOrigin once for each of up to 200 notices as it loads, on the JS thread; pages
 * may also repeat the calls that are not counted (A2-L6 review).
 */
function namesWallet(registrable: string): boolean {
  const kept = walletNames.get(registrable);
  if (kept !== undefined) return kept;
  const v = readsAsWallet(registrable);
  if (walletNames.size >= 256) walletNames.clear();
  walletNames.set(registrable, v);
  return v;
}

/**
 * Whether a registrable domain, the name a site's notification is titled with (D63), reads as the wallet's own
 * (audit A2-L6): "ethpay" in it once dots and hyphens are taken out (eth-pay-official.com, ethpay.web.app), or a name
 * the browser warns of as imitating the wallet's site, as it is or with its hyphens taken out (ethpey.com,
 * eth-pey.com). The wallet's own sites (WALLET_SITES) are not.
 */
function readsAsWallet(registrable: string): boolean {
  if (WALLET_SITES.includes(registrable)) return false;
  if (registrable.replace(/[.-]/g, '').includes('ethpay')) return true;
  const forms = registrable.includes('-') ? [registrable, registrable.replace(/-/g, '')] : [registrable];
  return forms.some((r) => siteWarnings(`https://${r}`).some((w) => w.kind === 'lookalike' && WALLET_SITES.includes(w.of)));
}

export const isNotifyAllowed = (sites: NotifySite[], origin: string): boolean => !!origin && sites.some((s) => s.origin === origin);

export function allowNotify(sites: NotifySite[], origin: string, now: number): NotifySite[] {
  if (!mayNotifyOrigin(origin)) return sites;
  return [{ origin, at: now }, ...sites.filter((s) => s.origin !== origin)];
}

/**
 * The sites allowed to notify from the start (the owner, 2026-12-17): COINU, the owner's own site, as the browser home's
 * fixed COINU bookmark names it (core/browser/bookmarks). By its exact origin, as a yes on the permission sheet allows a
 * site: https://bitcoinu.org only; not www.bitcoinu.org or another subdomain, not http, not a look-alike. Handed to each
 * install once (wallet/siteNotifyState); one the owner takes out stays out.
 */
export const DEFAULT_NOTIFY_SITES: readonly string[] = ['https://bitcoinu.org'];
/**
 * Each set of default sites, by number: an install is handed those of the sets after the one it was last given, so a
 * site of an earlier set the owner took out is not put back when a later set comes. 1: COINU.
 */
export const NOTIFY_DEFAULTS: Readonly<Record<number, readonly string[]>> = { 1: DEFAULT_NOTIFY_SITES };
export const NOTIFY_DEFAULTS_VERSION = 1;

/**
 * The default sites of the sets after `given`, each added as a yes adds a site (allowNotify: the same checks, the same
 * limits on what it may then ask); those already allowed are left as they are.
 */
export function withDefaultNotifySites(sites: NotifySite[], given: number, now: number): NotifySite[] {
  let l = sites;
  for (let v = Math.max(0, Math.floor(given)) + 1; v <= NOTIFY_DEFAULTS_VERSION; v++) {
    for (const origin of NOTIFY_DEFAULTS[v] ?? []) if (!isNotifyAllowed(l, origin)) l = allowNotify(l, origin, now);
  }
  return l;
}

export function forbidNotify(sites: NotifySite[], origin: string): NotifySite[] {
  return sites.filter((s) => s.origin !== origin);
}

export function parseNotifySites(raw: string | null): NotifySite[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(v)) return [];
    // A leave given to a plain-http site before that was refused is not kept (audit L24).
    return v.flatMap((x) => (x && typeof x.origin === 'string' && mayNotifyOrigin(x.origin) ? [{ origin: x.origin, at: typeof x.at === 'number' ? x.at : 0 }] : []));
  } catch {
    return [];
  }
}

export function parseTimers(raw: string | null): SiteTimer[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(v)) return [];
    return v.flatMap((x) =>
      x &&
      typeof x.id === 'string' &&
      typeof x.origin === 'string' &&
      originOf(x.origin) === x.origin &&
      typeof x.tag === 'string' &&
      typeof x.at === 'number' &&
      typeof x.title === 'string' &&
      typeof x.url === 'string' &&
      originOf(x.url) === x.origin
        ? [{ id: x.id, origin: x.origin, tag: x.tag, at: x.at, title: x.title, body: typeof x.body === 'string' ? x.body : '', url: x.url, ...(x.v === 2 ? { v: 2 as const } : {}) }]
        : [],
    );
  } catch {
    return [];
  }
}
