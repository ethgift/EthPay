/**
 * A4-L41 (docs/security/AUDIT_2026-12-23.md): the list of known sites was old. Curve left curve.fi in May 2025, when the
 * name was taken over at its registrar (news.curve.finance/curve-domain-incident), and 1inch moved to 1inch.com. The
 * real sites of today were called look-alikes, in red, and the name Curve gave up was not.
 */
import { siteWarnings } from '../phishing';
import { mayNotifyOrigin } from '../siteNotify';

it.each(['https://curve.finance/', 'https://www.curve.finance/dex', 'https://dao.curve.finance/', 'https://1inch.com/', 'https://app.1inch.com/', 'https://1inch.network/', 'https://1inch.io/', 'https://app.1inch.io/'])(
  '%s is the real one: no warning, and it may ask to notify',
  (url) => {
    expect(siteWarnings(url)).toEqual([]);
    expect(mayNotifyOrigin(new URL(url).origin)).toBe(true);
  },
);

it.each(['https://curve.fi/', 'https://www.curve.fi/', 'https://dao.curve.fi/'])('%s, which Curve no longer uses, is warned of and may not', (url) => {
  expect(siteWarnings(url)).toEqual([{ kind: 'lookalike', of: 'curve.finance' }]);
  expect(mayNotifyOrigin(new URL(url).origin)).toBe(false);
});

it.each([
  ['https://curve-finance.app/', 'curve.finance'],
  ['https://1inch-claim.com/', '1inch.io'],
])('%s is still warned of', (url, of) => {
  expect(siteWarnings(url)).toEqual([{ kind: 'lookalike', of }]);
});
