/**
 * A3-L8 (docs/security/AUDIT_2026-12-13.md), from the PoC docs/security/poc/2026-12-13/web/nav/portRotation.poc.test.ts,
 * the expectations turned: A2-L14 made a site's other names one site, but not its other ports. A page that moved on
 * to the next port after each "no" was asked again without end, a block held one port only, and each port had a read
 * budget of its own. Now what stops a site goes by its registrable domain, any port.
 */
import { siteKey } from '@/core/browser/siteUrl';
import { pageRateOk, resetPageRate } from '@/core/provider/pageRate';

import { blockSite, resetSiteAsks, siteBlocked, siteMayAsk, siteRefused } from '../siteAsks';
import { notifyTurnedDown, turnDownNotify } from '../siteNotifyFlow';

jest.mock('@/wallet/txActivity', () => ({ checkAll: jest.fn(), getActivityStore: jest.fn(), onTxEnded: jest.fn() }));

beforeEach(() => {
  resetSiteAsks();
  resetPageRate();
});

describe('A3-L8 one host on many ports is one site', () => {
  it('subdomains are one site (A2-L14, still)', () => {
    expect(siteRefused('https://a.evil.example')).toBe(0);
    expect(siteRefused('https://b.evil.example')).toBe(0);
    expect(siteRefused('https://c.evil.example')).toBeGreaterThan(0);
    expect(siteMayAsk('https://d.evil.example')).toBe(false);
  });

  it('three "no" on three ports of one host start the pause; no other port asks', () => {
    expect(siteRefused('https://evil.example:8443')).toBe(0);
    expect(siteRefused('https://evil.example:8444')).toBe(0);
    expect(siteRefused('https://evil.example:8445')).toBeGreaterThan(0);
    expect(siteMayAsk('https://evil.example:8446')).toBe(false);
    expect(siteMayAsk('https://evil.example')).toBe(false);
    expect(siteMayAsk('https://a.evil.example:9000')).toBe(false);
    expect(new Set(['https://evil.example:8443', 'https://evil.example:8444', 'https://evil.example'].map(siteKey)).size).toBe(1);
  });

  it('a block of one port blocks the host on every port, and its subdomains', () => {
    blockSite('https://evil.example:8443');
    expect(siteMayAsk('https://evil.example:8443')).toBe(false);
    expect(siteMayAsk('https://evil.example:8444')).toBe(false);
    expect(siteMayAsk('https://evil.example')).toBe(false);
    expect(siteMayAsk('https://a.evil.example:8443')).toBe(false);
    expect(siteBlocked('http://evil.example:8080')).toBe(true);
    expect(siteMayAsk('https://other.example:8443')).toBe(true);
  });

  it("the page's read budget (M13) is one for all ports: 40, not 40 per port", () => {
    let ok = 0;
    for (let p = 8443; p < 8448; p++) for (let i = 0; i < 40; i++) if (pageRateOk(`https://evil.example:${p}`, 'eth_blockNumber', [], 1000)) ok++;
    expect(ok).toBe(40);
  });

  it('a no to notifying holds for the other ports too', () => {
    turnDownNotify('https://evil.example:8443');
    expect(notifyTurnedDown('https://evil.example:8444')).toBe(true);
    expect(notifyTurnedDown('https://evil.example')).toBe(true);
    expect(notifyTurnedDown('https://other.example')).toBe(false);
  });
});
