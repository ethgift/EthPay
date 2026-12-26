import { catalogOf, LANGUAGES } from '@/i18n';
import { authAct, authAmountName, authAmountSays, PIN_AUTH } from '../words';

describe('the name of the amount above which a send is confirmed', () => {
  it('is 「送金認証の設定」, on one line, whichever way the phone confirms (the owner, 2026-12-17)', () => {
    expect(authAmountName()).toBe('送金認証の設定');
    expect(authAmountName()).not.toContain('\n');
  });

  it.each(LANGUAGES.filter((l) => l !== 'ja'))('is short and on one line in %s too (it is a heading beside the back button)', (lang) => {
    const text = catalogOf(lang)['送金認証の設定'];
    expect(typeof text).toBe('string');
    expect(text).not.toContain('\n');
    expect([...(text as string)].length).toBeLessThanOrEqual(18);
  });

  it('tells the way in the sentence under it', () => {
    expect(authAmountSays(PIN_AUTH)).toBe('ここで設定した金額を超える送金をやるときにはパスワード認証を求めます。');
    expect(authAmountSays('指紋認証')).toContain('指紋認証を求めます');
  });

  it('never puts a brand name in the sentence', () => {
    expect(authAct('Face ID')).toBe('顔認証');
    expect(authAct('Touch ID')).toBe('指紋認証');
    expect(authAmountSays('Face ID')).toContain('顔認証を求めます');
  });
});
