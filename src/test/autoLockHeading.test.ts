/**
 * Question 4 of the 2026-12-14 emulator check: the heading of the auto-lock sheet, 「アプリを閉じてから、ロックするまで」,
 * broke wherever the line ran out and left 「で」 alone on the last line. It is now broken after the comma, as the
 * heading of the auth-amount screen was then (core/limits/words.ts), and no line of it is one character.
 */
import { catalogOf, LANGUAGES, type Language } from '@/i18n';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const i18n = require('../../scripts/i18n.js') as { readAll(): { rel: string; keys: { key: string; at: string }[] }[] };

const HEADING = 'アプリを閉じてから、\nロックするまで';

describe('the auto-lock sheet’s heading', () => {
  it('is the one the settings screen shows', () => {
    const at = i18n.readAll().flatMap((f) => f.keys.filter((k) => k.key === HEADING).map((k) => k.at));
    expect(at.some((a) => a.includes('settings.tsx'))).toBe(true);
  });

  it.each(LANGUAGES)('in %s, breaks only between words, leaving no line of one character', (lang: Language) => {
    const text = lang === 'ja' ? HEADING : catalogOf(lang)[HEADING];
    expect(typeof text).toBe('string');
    for (const line of (text as string).split('\n')) expect([...line.trim()].length).toBeGreaterThan(1);
    if (lang === 'ja') expect(HEADING.split('\n')).toEqual(['アプリを閉じてから、', 'ロックするまで']);
  });
});
