import { CONSENT_PARTS, CONSENT_TITLE, CONSENT_VERSION, consentGiven, legalUrl, parseConsentAnswer } from '../consent';

describe('what is agreed to before the first wallet', () => {
  it("keeps the owner's own wording (2026-12-25, the headings 2026-12-26) as the Japanese text, with its lines and paragraphs", () => {
    expect([CONSENT_TITLE, ...CONSENT_PARTS.map((p) => p.heading)]).toEqual(['ご利用についての注意', '少額での利用を推奨', 'オープンソース']);
    expect(CONSENT_PARTS.map((p) => p.text).join('\n\n')).toBe(
      [
        'EthPayはリリースされたばかりの、小さな会社が開発しているプロジェクトです。',
        'なので当面は、少額でのご利用にとどめることを推奨します。',
        '安全性についてはAIによる検証・テストを入念に行っていますが、完全に脆弱性がないとは保証できません。',
        '',
        'またEthPay はオープンソースのプロジェクトです。ソースコードは公開されており、だれでも、AI などを使って安全性を確かめることができます。ご自身で確かめ、納得したうえで、ご自身の判断と責任でご利用ください。',
      ].join('\n'),
    );
  });

  it('is agreed to only by a kept answer for the text as it stands now', () => {
    expect(consentGiven(parseConsentAnswer(null))).toBe(false);
    expect(consentGiven(parseConsentAnswer('{'))).toBe(false);
    expect(consentGiven({ agreed: CONSENT_VERSION - 1, at: 1 })).toBe(false);
    expect(consentGiven(parseConsentAnswer(JSON.stringify({ agreed: CONSENT_VERSION, at: 5 })))).toBe(true);
  });

  it("opens the site's Japanese pages in Japanese and its English ones in every other language", () => {
    expect(legalUrl('terms', 'ja')).toBe('https://ethpay.dev/terms/');
    expect(legalUrl('privacy', 'ja')).toBe('https://ethpay.dev/privacy/');
    for (const l of ['en', 'de', 'fr', 'it', 'zh-Hant', 'zh-Hans'] as const) {
      expect([legalUrl('terms', l), legalUrl('privacy', l)]).toEqual(['https://ethpay.dev/en/terms/', 'https://ethpay.dev/en/privacy/']);
    }
  });
});
