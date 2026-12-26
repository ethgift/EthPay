import { clockTime, sentAgo } from '../time';

const now = new Date(2026, 11, 2, 15, 0).getTime();

describe('time words', () => {
  it('says when something was sent', () => {
    expect(sentAgo(now - 10_000, now)).toBe('たった今送りました');
    expect(sentAgo(now - 5 * 60_000, now)).toBe('5分前に送りました');
    expect(sentAgo(now - 3 * 3_600_000, now)).toBe('3時間前に送りました');
    expect(sentAgo(new Date(2026, 11, 1, 20, 0).getTime(), now)).toBe('きのう送りました');
    expect(sentAgo(new Date(2026, 10, 28, 9, 0).getTime(), now)).toBe('11月28日に送りました');
  });

  it('shows a clock time, today or tomorrow', () => {
    expect(clockTime(new Date(2026, 11, 2, 18, 5).getTime(), now)).toBe('18:05');
    expect(clockTime(new Date(2026, 11, 3, 9, 30).getTime(), now)).toBe('あした 9:30');
  });
});
