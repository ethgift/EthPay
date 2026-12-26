/**
 * The ways out of the app to its developer (D17, 2026-12-24): what the mail says before its writer adds a word, and
 * which pages of EthPay's site the app opens. The app sends nothing itself, and tells the site nothing.
 */
import { LANGUAGES, setLanguage } from '@/i18n';

import { CONTACT_MAIL, contactMail, describeDevice, ownPage } from '../contact';

const PHONE = { app: '1.0.0', os: 'Android 16', model: 'Google Pixel 9' };

afterEach(() => setLanguage('ja'));

/** A mailto: link as a mail app reads it. */
function read(link: string) {
  const u = new URL(link);
  return { to: decodeURIComponent(u.pathname), subject: decodeURIComponent(/subject=([^&]*)/.exec(u.search)?.[1] ?? ''), body: decodeURIComponent(/body=([^&]*)/.exec(u.search)?.[1] ?? '') };
}

describe('contactMail', () => {
  it('goes to the address the site gives, with room to write first', () => {
    const { to, subject, body } = read(contactMail(PHONE));
    expect(to).toBe(CONTACT_MAIL);
    expect(subject).toBe('EthPay へのお問い合わせ');
    expect(body.split('\r\n')).toEqual([
      '',
      '',
      '',
      '――――',
      'EthPay 1.0.0 / Google Pixel 9 / Android 16',
      'ひみつの言葉と秘密鍵は、書かないでください。EthPay がたずねることはありません。',
    ]);
  });

  it('is one address a phone can read: no bare space, line break or letter that is not ASCII', () => {
    for (const l of LANGUAGES) {
      setLanguage(l);
      const link = contactMail({ ...PHONE, model: 'a&b=c#d?e\n長い名前' });
      expect(link).toMatch(/^mailto:ethpay@ethgift\.cc\?subject=[\x21-\x7e]+&body=[\x21-\x7e]+$/);
      expect(link.split('&')).toHaveLength(2);
      expect(link).not.toContain('#');
      expect(read(link).body).toContain('a&b=c#d?e');
    }
  });

  it('is in the language in use', () => {
    setLanguage('de');
    const { subject, body } = read(contactMail(PHONE));
    expect(subject).toBe('Nachricht an EthPay');
    expect(body).toMatch(/EthPay 1\.0\.0 \/ Google Pixel 9 \/ Android 16\r\nSchreib hier nie deine geheime Wiederherstellungsphrase/);
  });

  it('leaves out what is not known', () => {
    expect(read(contactMail({ app: '1.0.0', os: 'Android', model: '' })).body).toContain('\r\nEthPay 1.0.0 / Android\r\n');
    expect(read(contactMail({})).body).toContain('\r\nEthPay\r\n');
  });
});

describe('ownPage', () => {
  it('is the Japanese page in Japanese and the English one in every other language', () => {
    expect([ownPage('/'), ownPage('/privacy/')]).toEqual(['https://ethpay.dev/', 'https://ethpay.dev/privacy/']);
    for (const l of LANGUAGES.filter((x) => x !== 'ja')) {
      setLanguage(l);
      expect([ownPage('/'), ownPage('/privacy/')]).toEqual(['https://ethpay.dev/en/', 'https://ethpay.dev/en/privacy/']);
    }
  });

  it('carries nothing about the phone or its owner', () => {
    for (const p of ['/', '/privacy/', '/terms/'] as const) expect(ownPage(p)).not.toMatch(/[?#@]/);
  });
});

describe('describeDevice', () => {
  it('names an Android phone by its maker, model and release', () => {
    expect(describeDevice('android', 36, { Manufacturer: 'Google', Model: 'Pixel 9', Release: '16' }, false)).toEqual({ os: 'Android 16', model: 'Google Pixel 9' });
    expect(describeDevice('android', 34, { Manufacturer: 'samsung', Model: 'SM-S921Q', Release: '14' }, false)).toEqual({ os: 'Android 14', model: 'samsung SM-S921Q' });
    // The maker is not said twice.
    expect(describeDevice('android', 35, { Manufacturer: 'Google', Model: 'google Pixel 8', Release: '15' }, false).model).toBe('google Pixel 8');
    expect(describeDevice('android', 35, {}, false)).toEqual({ os: 'Android', model: '' });
  });

  it('says iPhone or iPad and the version on iOS, where the model is not known', () => {
    expect(describeDevice('ios', '26.1', {}, false)).toEqual({ os: 'iOS 26.1', model: 'iPhone' });
    expect(describeDevice('ios', '26.1', {}, true)).toEqual({ os: 'iPadOS 26.1', model: 'iPad' });
  });

  it('says nothing elsewhere', () => {
    expect(describeDevice('web', '', {}, false)).toEqual({});
  });
});
