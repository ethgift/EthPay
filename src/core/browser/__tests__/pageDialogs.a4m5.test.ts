/**
 * Audit A4-M5: the windows a page opens by itself are titled with the registrable domain of the page shown; for an
 * address the app does not read there is no name, and so no window.
 */
import { setLanguage } from '@/i18n';

import { NO_PAGE_DIALOGS, pageDialogsFor } from '../pageDialogs';

describe('A4-M5: what a page\'s own windows are shown as', () => {
  it.each([
    ['https://app.uniswap.org/swap', 'uniswap.org', 'uniswap.org からのメッセージ'],
    ['http://jpyc.co.jp/', 'jpyc.co.jp', 'jpyc.co.jp からのメッセージ'],
    ['https://a.evil.github.io/x', 'evil.github.io', 'evil.github.io からのメッセージ'],
    // The port is not part of the site the phone's side compares with; the title names it (D68).
    ['https://dapp.example.com:8443/', 'example.com', 'example.com:8443 からのメッセージ'],
    ['http://192.168.1.5:3000/', '192.168.1.5', '192.168.1.5:3000 からのメッセージ'],
    ['https://xn--unswap-t5a.org/', 'xn--unswap-t5a.org', 'xn--unswap-t5a.org からのメッセージ'],
  ])('%s: %s', (url, site, title) => {
    expect(pageDialogsFor(url)).toEqual({ site, title, ok: 'OK', cancel: 'キャンセル' });
  });

  it.each(['', 'about:blank', 'about:srcdoc', 'data:text/html,<script>alert(1)</script>', 'https://jpyc.co.jp@evil.example/', 'https://evil.example\\@jpyc.co.jp/', 'ethpay://web'])(
    'no name for "%s"',
    (url) => {
      expect(pageDialogsFor(url)).toBe(NO_PAGE_DIALOGS);
    },
  );

  it('in the language of the app', () => {
    setLanguage('de');
    try {
      expect(pageDialogsFor('https://app.uniswap.org/')).toEqual({ site: 'uniswap.org', title: 'Nachricht von uniswap.org', ok: 'OK', cancel: 'Abbrechen' });
    } finally {
      setLanguage('ja');
    }
  });
});
