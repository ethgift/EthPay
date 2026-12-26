/**
 * A3-L12 (docs/security/AUDIT_2026-12-13.md), from the PoC docs/security/poc/2026-12-13/i18n/askableApps.poc.test.ts,
 * the expectations turned: ASKABLE_APPS was looked up as a plain object, so a page going to "constructor://x" found
 * Object there and was asked about as another app (D61: mail and phone only), named "undefined" through t().
 */
import { askableApp, decideNav } from '@/core/browser/navPolicy';
import { setLanguage, t } from '@/i18n';

afterEach(() => setLanguage('ja'));

describe('A3-L12 constructor: and the other names every object has', () => {
  it('constructor: is no app a page may ask to open', () => {
    const d = decideNav({ url: 'constructor://x?y', isTopFrame: true });
    expect(d).toEqual({ load: false, why: 'other-app', scheme: 'constructor' });
    expect(askableApp((d as { scheme: string }).scheme)).toBeNull();
  });

  it.each(['constructor', 'tostring', 'valueof', 'hasownproperty', 'isprototypeof', '__proto__', 'propertyisenumerable', 'tolocalestring'])(
    '%s is no app',
    (s) => {
      expect(askableApp(s)).toBeNull();
    },
  );

  it('mail and phone still are', () => {
    expect(askableApp('mailto')).toBe('メール');
    expect(askableApp('tel')).toBe('電話');
    expect(askableApp('sms')).toBeNull();
  });

  it.each(['ja', 'en', 'de', 'zh-Hans'] as const)('%s: t() gives a name every object has back as it is, not undefined', (lang) => {
    setLanguage(lang);
    for (const k of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) expect(t(k)).toBe(k);
    expect(t('{site} が、ほかのアプリ（{app}）を開こうとしています', { site: 'evil.example', app: t('constructor') })).not.toContain('undefined');
  });
});
