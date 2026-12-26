import {
  allowNotify,
  cleanText,
  forbidNotify,
  isNotifyAllowed,
  MAX_AHEAD,
  MAX_TIMERS,
  MAX_TIMERS_PER_SITE,
  parseClearRequest,
  parseNoticeRequest,
  parseNotifySites,
  parseTimerRequest,
  parseTimers,
  pending,
  planTimers,
  timerView,
  type SiteTimer,
} from '../siteNotify';

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const A = 'https://a.example';
const B = 'https://b.example';
const timer = (id: string, over: Partial<SiteTimer> = {}): SiteTimer => ({ id, origin: A, tag: 'return', at: NOW + 10 * MIN, title: 't', body: '', url: `${A}/room`, ...over });

describe('siteNotify', () => {
  it('reads a request for timers: sorted, cleaned, the past ones left out', () => {
    const r = parseTimerRequest(
      {
        tag: 'return',
        timers: [
          { at: NOW + 30 * MIN, title: '  復帰の\n時刻です ', body: 'ルーム 3' },
          { at: NOW - 1, title: '30分前' },
          { at: NOW + 20 * MIN + 0.7, title: '10分前' },
        ],
      },
      NOW,
    );
    expect(r).toEqual({
      tag: 'return',
      items: [
        { at: NOW + 20 * MIN, title: '10分前', body: '' },
        { at: NOW + 30 * MIN, title: '復帰の 時刻です', body: 'ルーム 3' },
      ],
    });
  });

  it('takes an empty list (it clears the tag) and a missing tag', () => {
    expect(parseTimerRequest({ timers: [] }, NOW)).toEqual({ tag: 'default', items: [] });
    expect(parseTimerRequest({ tag: 'join', timers: [{ at: NOW - 5, title: 'x' }] }, NOW)).toEqual({ tag: 'join', items: [] });
  });

  it('refuses what is not a request for timers', () => {
    const ok = { at: NOW + MIN, title: 'x' };
    expect(parseTimerRequest(null, NOW)).toBeNull();
    expect(parseTimerRequest({ timers: 'soon' }, NOW)).toBeNull();
    expect(parseTimerRequest({ tag: 'a tag', timers: [ok] }, NOW)).toBeNull();
    expect(parseTimerRequest({ tag: 'x'.repeat(41), timers: [ok] }, NOW)).toBeNull();
    expect(parseTimerRequest({ timers: [{ at: '2030-01-01', title: 'x' }] }, NOW)).toBeNull();
    expect(parseTimerRequest({ timers: [{ at: NOW + MIN, title: '  ' }] }, NOW)).toBeNull();
    expect(parseTimerRequest({ timers: [{ at: NOW + MAX_AHEAD + 1, title: 'x' }] }, NOW)).toBeNull();
    expect(parseTimerRequest({ timers: Array.from({ length: MAX_TIMERS_PER_SITE + 1 }, () => ok) }, NOW)).toBeNull();
  });

  it('shows text as one plain line of a set length', () => {
    expect(cleanText('a‮b\u0000c​d', 60)).toBe('a b c d');
    expect(cleanText('あ'.repeat(70), 60)).toBe(`${'あ'.repeat(59)}…`);
    expect(cleanText(12, 60)).toBe('');
  });

  it('reads a request to clear, and a notice', () => {
    expect(parseClearRequest(undefined)).toEqual({ tag: null });
    expect(parseClearRequest({})).toEqual({ tag: null });
    expect(parseClearRequest({ tag: 'return' })).toEqual({ tag: 'return' });
    expect(parseClearRequest({ tag: 'not a tag' })).toBeUndefined();
    expect(parseClearRequest('return')).toBeUndefined();
    expect(parseNoticeRequest({ title: 'さくら', body: 'こんにちは\nみなさん' })).toEqual({ title: 'さくら', body: 'こんにちは みなさん' });
    expect(parseNoticeRequest({ body: 'no title' })).toBeNull();
    expect(parseNoticeRequest({ title: 'x'.repeat(50) })?.title).toHaveLength(40);
  });

  it("replaces a tag's set and leaves the rest", () => {
    const kept = [timer('1'), timer('2', { tag: 'join' }), timer('3', { origin: B, url: `${B}/` }), timer('old', { at: NOW - 1 })];
    const plan = planTimers(kept, A, 'return', 3, NOW);
    expect(plan.drop.map((t) => t.id)).toEqual(['1']);
    expect(plan.keep.map((t) => t.id)).toEqual(['2', '3']);
    expect(plan.fits).toBe(true);
    expect(pending(kept, NOW).map((t) => t.id)).toEqual(['1', '2', '3']);
  });

  it('holds a site, and all sites together, to their limits', () => {
    const own = Array.from({ length: MAX_TIMERS_PER_SITE - 2 }, (_, i) => timer(`o${i}`, { tag: 'join' }));
    expect(planTimers(own, A, 'return', 2, NOW).fits).toBe(true);
    expect(planTimers(own, A, 'return', 3, NOW).fits).toBe(false);
    // Its own earlier set of the same tag makes room.
    expect(planTimers(own, A, 'join', MAX_TIMERS_PER_SITE, NOW).fits).toBe(true);
    const others = Array.from({ length: MAX_TIMERS - 1 }, (_, i) => timer(`x${i}`, { origin: `https://s${i}.example`, url: `https://s${i}.example/` }));
    expect(planTimers(others, A, 'return', 1, NOW).fits).toBe(true);
    expect(planTimers(others, A, 'return', 2, NOW).fits).toBe(false);
  });

  it('tells a site only what it set', () => {
    expect(timerView(timer('1', { title: 'a', body: 'b' }))).toEqual({ tag: 'return', at: NOW + 10 * MIN, title: 'a', body: 'b' });
  });

  it('keeps the allowed sites per origin', () => {
    let s = allowNotify([], A, 1);
    s = allowNotify(s, B, 2);
    s = allowNotify(s, A, 3);
    expect(s).toEqual([
      { origin: A, at: 3 },
      { origin: B, at: 2 },
    ]);
    expect(isNotifyAllowed(s, A)).toBe(true);
    expect(isNotifyAllowed(s, '')).toBe(false);
    s = forbidNotify(s, A);
    expect(isNotifyAllowed(s, A)).toBe(false);
    expect(parseNotifySites(JSON.stringify([...s, { origin: 'javascript:x' }, { origin: 'https://C.example/path' }]))).toEqual(s);
    expect(parseNotifySites('not json')).toEqual([]);
  });

  it('reads back only whole timers that lead to their own site', () => {
    const good = timer('1');
    expect(parseTimers(JSON.stringify([good, { ...good, id: 7 }, { ...good, url: `${B}/` }, { ...good, at: 'soon' }]))).toEqual([good]);
    expect(parseTimers(null)).toEqual([]);
  });
});
