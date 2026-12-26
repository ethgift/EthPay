/** Audit M17 (D72): one gate per site for every question it puts in front of the owner. */
import { testClock } from '@/test/testClock';

import { blockSite, resetSiteAsks, siteApproved, siteBlocked, siteMayAsk, siteRefused, siteSheetGone, unblockSite } from '../siteAsks';

const { later } = testClock();
const MIN = 60_000;
const A = 'https://a.example';
const B = 'https://b.example';

beforeEach(() => resetSiteAsks());

/** Three noes in a row; the minutes of the pause the third one started. */
const threeNoes = () => [siteRefused(A), siteRefused(A), siteRefused(A)];

describe('M17: the gate of each site', () => {
  it('three noes within a minute stop it for 1, then 2, 4, 8, and at most 10 minutes; other sites go on', () => {
    expect(threeNoes()).toEqual([0, 0, 1]);
    expect(siteMayAsk(A)).toBe(false);
    expect(siteMayAsk(B)).toBe(true);
    later(MIN);
    expect(siteMayAsk(A)).toBe(true);
    expect(threeNoes()).toEqual([0, 0, 2]);
    later(2 * MIN);
    expect(threeNoes()[2]).toBe(4);
    later(4 * MIN);
    expect(threeNoes()[2]).toBe(8);
    later(8 * MIN);
    expect(threeNoes()[2]).toBe(10);
  });

  it('noes further apart than a minute do not add up; a yes starts the count again', () => {
    siteRefused(A);
    siteRefused(A);
    later(MIN);
    expect(siteRefused(A)).toBe(0);
    expect(siteMayAsk(A)).toBe(true);
    siteRefused(A);
    siteApproved(A);
    expect(siteRefused(A)).toBe(0);
    expect(siteRefused(A)).toBe(0);
    expect(siteMayAsk(A)).toBe(true);
  });

  it('a block holds whatever the time, until it is taken back', () => {
    blockSite(A);
    expect(siteBlocked(A)).toBe(true);
    later(24 * 60 * MIN);
    expect(siteMayAsk(A)).toBe(false);
    unblockSite(A);
    expect(siteMayAsk(A)).toBe(true);
  });
});

describe('A2-L14: the gate goes by the name the screen gives the site, not the exact origin', () => {
  it('a block of a.evil.example holds for every name under evil.example, the scheme aside; other sites go on', () => {
    blockSite('https://a.evil.example');
    for (const name of ['https://a.evil.example', 'https://b.evil.example', 'http://evil.example', 'https://x.y.evil.example']) {
      expect(siteBlocked(name)).toBe(true);
      expect(siteMayAsk(name)).toBe(false);
    }
    expect(siteMayAsk('https://other.example')).toBe(true);
    // Someone else's page on a shared host is its own site.
    blockSite('https://evil.github.io');
    expect(siteMayAsk('https://good.github.io')).toBe(true);
    // Taken back from any page of it (its wallet sheet says it is blocked there too).
    unblockSite('https://b.evil.example');
    expect(siteMayAsk('https://a.evil.example')).toBe(true);
  });

  it('three noes on three names within a minute stop the whole domain', () => {
    expect([siteRefused('https://a.evil.example'), siteRefused('https://b.evil.example'), siteRefused('http://c.evil.example')]).toEqual([0, 0, 1]);
    expect(siteMayAsk('https://d.evil.example')).toBe(false);
    expect(siteMayAsk('https://other.example')).toBe(true);
    later(MIN);
    expect(siteMayAsk('https://d.evil.example')).toBe(true);
  });
});

describe('A4-J207: sheets that went because their own page was made anew', () => {
  it('two a minute are free, each one more is a no: the fifth in a minute stops the site, by its registrable domain', () => {
    const names = ['https://a.evil.example', 'https://b.evil.example', 'http://evil.example:8080', 'https://evil.example', 'https://c.evil.example'];
    expect(names.map(siteSheetGone)).toEqual([0, 0, 0, 0, 1]);
    expect(siteMayAsk('https://d.evil.example')).toBe(false);
    expect(siteMayAsk('https://other.example')).toBe(true);
    later(MIN);
    expect(siteMayAsk(A)).toBe(true);
    // The next pause is twice as long, as after three noes.
    expect(names.map(siteSheetGone)).toEqual([0, 0, 0, 0, 2]);
  });

  it('the free ones of a minute ago are free again, and they add up with the owner\'s own noes', () => {
    for (let i = 0; i < 20; i++) {
      expect(siteSheetGone(A)).toBe(0);
      later(MIN / 2);
    }
    expect(siteMayAsk(A)).toBe(true);
    expect([siteRefused(A), siteRefused(A)]).toEqual([0, 0]);
    // The one of half a minute ago still counts among the two.
    expect(siteSheetGone(A)).toBe(0);
    expect(siteSheetGone(A)).toBe(1);
  });

  it('a yes starts this count again too', () => {
    siteSheetGone(A);
    siteSheetGone(A);
    siteSheetGone(A);
    siteSheetGone(A);
    siteApproved(A);
    expect([1, 2, 3, 4].map(() => siteSheetGone(A))).toEqual([0, 0, 0, 0]);
    expect(siteSheetGone(A)).toBe(1);
  });
});
