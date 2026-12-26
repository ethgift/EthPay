/**
 * A4-I39 (docs/security/AUDIT_2026-12-23.md): the words a site may not speak as the wallet with (D64) passed when they
 * were written with letters drawn like theirs: a second mark on a kana, ゛ for ゜, a small kana for a full-size one,
 * and kanji or their parts for katakana. In a notification's small print they read the same. The filter now reads them
 * as the kana they look like, for a notice, a timer and the name a page gives itself.
 */
import { cleanName } from '@/core/browser/siteMeta';
import { parseNoticeRequest, parseTimerRequest, speaksAsWallet } from '@/core/provider/siteNotify';

const NOW = 1_800_000_000_000;
const passes = (words: string) => [
  parseNoticeRequest({ title: words }) !== null,
  parseTimerRequest({ timers: [{ at: NOW + 3_600_000, title: words }] }, NOW) !== null,
  cleanName(words) !== null,
];

describe('A4-I39: a listed word in letters drawn like its own is refused', () => {
  it.each([
    ['イーサペイ', 'イーサペ\u309aイ', 'the mark twice'],
    ['イーサペイ', 'イーサヘ\u309a\u3099イ', 'two marks, of both kinds'],
    ['イーサペイ', 'イーサペ亻', '亻 for イ'],
    ['イーサペイ', '⺅ーサペイ', '⺅ for イ'],
    ['イーサペイ', 'イーサべイ', 'the hiragana べ'],
    ['イーサペイ', 'イー卄ペイ', '卄 for サ'],
    ['パスワード', 'パ\u309aスワード', 'the mark twice'],
    ['パスワード', 'バスワード', '゛ for ゜'],
    ['パスワード', 'パスヮード', 'a small ヮ'],
    ['アップデート', 'アップデ\u3099ート', 'the mark twice'],
    ['アップデート', 'アップデー卜', '卜 for ト'],
    ['アップデート', 'アツプデート', 'ツ for ッ'],
    ['シークレット', 'シークレッ卜', '卜 for ト'],
    ['シークレット', 'シークレツト', 'ツ for ッ'],
    ['シークレット', '氵ー勹レット', '氵 and 勹'],
    ['リカバリー', 'リ力バリー', '力 for カ'],
    ['リカバリー', '刂カバリー', '刂 for リ'],
    ['リカバリー', 'リカパリー', '゜ for ゛'],
    ['ニーモニック', '二ーモ二ック', '二 for ニ'],
    ['インストール', 'インス卜ール', '卜 for ト'],
    ['インストール', '亻ンストール', '亻 for イ'],
    ['インストール', 'イソストー儿', 'ソ for ン, 儿 for ル'],
    ['ひみつの言葉', 'ひみっの言葉', 'っ for つ'],
    ['ひみつのことば', '匕彡ツ丿コトバ', '匕, 彡 and 丿'],
    ['ひみつのことば', 'ひみつのことぱ', '゜ for ゛'],
    ['フレーズ', 'フレーズ\u3099', 'the mark twice'],
    ['シード', 'シード\u3099', 'the mark twice'],
    ['シード', 'ㇱード', 'the small ㇱ'],
  ])('%s written %s (%s)', (word, like) => {
    expect(passes(word)).toEqual([false, false, false]);
    expect(passes(like)).toEqual([false, false, false]);
    expect(passes(`大切：${like}の確認`)).toEqual([false, false, false]);
  });
});

describe('A4-I39: ordinary words with the same letters pass as before', () => {
  it.each([
    '二人で力を合わせよう',
    'ポイント二倍、八時まで',
    '本日の売り上げは八千円',
    'バスの時間です',
    'バスはワード岬行き',
    'シャツとニットの新作',
    'カードの有効期限が近づいています',
    'ソロモン諸島ツアー',
    'ペットのえさ、残り二つ',
    'バックアップの力持ち',
    'アップルパイが焼けました',
    '占いの卜者より',
    '匕首の展示、二十日から',
    'ウォッチパーティーのお知らせ',
    'おしどり夫婦、ふれずに見守る',
    '实力一流，八折优惠',
    '第二輪抽籤結果',
    'レストランのテーブル、二名様',
    'ひみつきちであそぼう',
    'シートの二列目',
  ])('%s', (words) => {
    expect(speaksAsWallet(words)).toBe(false);
    expect(passes(words)).toEqual([true, true, true]);
  });
});
