import { NOTICE_TEXT, NOTICE_VERSION, noticeAgreed, parseNoticeAnswer } from '../homeNotice';

describe("the browser's first-use notice", () => {
  it("keeps the owner's own wording (2026-12-17) as the Japanese text", () => {
    expect(NOTICE_TEXT).toBe(
      'この画面にあるWebアプリは全て外部サイトが提供するものであり、ユーザーの自己責任において利用するものとします。これらのWebアプリのご利用において生じた如何なる損害もEthPayは補償しません。',
    );
  });

  it('is not agreed to until an answer is kept', () => {
    expect(noticeAgreed(parseNoticeAnswer(null))).toBe(false);
    expect(parseNoticeAnswer(null)).toEqual({ agreed: 0, at: 0 });
  });

  it('is agreed to once the answer for this text is kept', () => {
    const kept = JSON.stringify({ agreed: NOTICE_VERSION, at: 1_800_000_000_000 });
    expect(parseNoticeAnswer(kept)).toEqual({ agreed: NOTICE_VERSION, at: 1_800_000_000_000 });
    expect(noticeAgreed(parseNoticeAnswer(kept))).toBe(true);
  });

  it('asks again when the text has changed since: an answer to an older one does not count', () => {
    expect(noticeAgreed({ agreed: NOTICE_VERSION - 1, at: 1 })).toBe(false);
    expect(noticeAgreed({ agreed: NOTICE_VERSION + 1, at: 1 })).toBe(true);
  });

  it('reads anything that is no answer as none', () => {
    for (const raw of ['', '{', 'true', '[]', '{"agreed":true}', '{"agreed":"1"}', '{"agreed":0.5}', '{"agreed":-1}', '{"agreed":null,"at":5}']) {
      expect([raw, parseNoticeAnswer(raw)]).toEqual([raw, { agreed: 0, at: 0 }]);
    }
  });
});
