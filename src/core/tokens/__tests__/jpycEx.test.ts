import { decideNav } from '@/core/browser/navPolicy';
import { parseWebUrl } from '@/core/browser/siteUrl';
import { NETWORKS } from '@/core/chain/networks';
import { siteWarnings } from '@/core/provider/phishing';

import { JPYC_EX_OFFERED, JPYC_EX_URL, jpycExOffered } from '../jpycEx';
import { DEFAULT_TOKENS, type Token } from '../registry';

/**
 * 発行・償還 (docs/JPYC_EX.md, the owner's order of 2026-12-17): the one page the app opens for it, and the cards it
 * is offered under.
 */
const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const jpycOn = (network: 'ethereum' | 'polygon' | 'local') => DEFAULT_TOKENS[network].find((x) => x.symbol === 'JPYC') as Token;

describe("the page opened for JPYC's issuance and redemption", () => {
  it("is JPYC EX's login as JPYC's own notice gives it: https, that host, nothing of the owner's in it", () => {
    expect(JPYC_EX_URL).toBe('https://ex.jpyc.co.jp/login/');
    const u = new URL(JPYC_EX_URL);
    expect(u.protocol).toBe('https:');
    expect(u.host).toBe('ex.jpyc.co.jp');
    expect(u.username + u.password + u.search + u.hash + u.port).toBe('');
    expect(JPYC_EX_URL).not.toMatch(/0x[0-9a-fA-F]{6}/);
  });

  it('is a page the in-app browser loads, of a site it knows, with no warning', () => {
    expect(decideNav({ url: JPYC_EX_URL })).toEqual({ load: true });
    const p = parseWebUrl(JPYC_EX_URL);
    expect(p.ok && p.url.registrable).toBe('jpyc.co.jp');
    expect(p.ok && p.url.scheme).toBe('https');
    expect(siteWarnings(JPYC_EX_URL)).toEqual([]);
  });

  it('look-alikes of it are warned of by the browser, as ever', () => {
    for (const fake of ['https://ex.jpyc.co.jp.evil.example/login/', 'https://ex-jpyc.co.jp/login/', 'https://jpyc-ex.com/login/', 'http://ex.jpyc.co.jp/login/']) {
      expect(siteWarnings(fake).length).toBeGreaterThan(0);
    }
  });
});

describe('where 発行・償還 is offered', () => {
  it('is on (one switch takes it out)', () => {
    expect(JPYC_EX_OFFERED).toBe(true);
  });

  it('under the listed JPYC on Ethereum and on Polygon, each on its own network', () => {
    expect(jpycExOffered(jpycOn('ethereum'), NETWORKS.ethereum)).toBe(true);
    expect(jpycExOffered(jpycOn('polygon'), NETWORKS.polygon)).toBe(true);
    // Never across networks: the card of one is not offered while another is in use.
    expect(jpycExOffered(jpycOn('ethereum'), NETWORKS.polygon)).toBe(false);
    expect(jpycExOffered(jpycOn('polygon'), NETWORKS.ethereum)).toBe(false);
  });

  it('not under other currencies, nor where there is no JPYC, nor for the mock on the local chain', () => {
    for (const x of DEFAULT_TOKENS.ethereum.filter((x) => x.symbol !== 'JPYC')) expect(jpycExOffered(x, NETWORKS.ethereum)).toBe(false);
    for (const x of DEFAULT_TOKENS.base) expect(jpycExOffered(x, NETWORKS.base)).toBe(false);
    for (const x of DEFAULT_TOKENS.sepolia) expect(jpycExOffered(x, NETWORKS.sepolia)).toBe(false);
    expect(jpycExOffered(jpycOn('local'), NETWORKS.local)).toBe(false);
    expect(jpycExOffered(undefined, NETWORKS.ethereum)).toBe(false);
    expect(jpycExOffered(null, NETWORKS.ethereum)).toBe(false);
  });

  it('not under a token that only calls itself JPYC', () => {
    const fakeAddress = '0x00000000000000000000000000000000000000aa';
    // Added by hand: its id is its address, whatever its symbol says.
    const added: Token = { id: `ethereum:${fakeAddress}`, network: 'ethereum', symbol: 'JPYC', name: 'JPY Coin', note: '', decimals: 18, address: fakeAddress, mark: '¥' };
    expect(jpycExOffered(added, NETWORKS.ethereum)).toBe(false);
    // The listed id over another contract (it cannot be made in the app; the rule holds anyway).
    expect(jpycExOffered({ ...jpycOn('ethereum'), address: fakeAddress }, NETWORKS.ethereum)).toBe(false);
    expect(jpycExOffered({ ...jpycOn('ethereum'), address: null }, NETWORKS.ethereum)).toBe(false);
    // The real contract in any case of letters is the same contract.
    expect(jpycExOffered({ ...jpycOn('ethereum'), address: JPYC.toLowerCase() as `0x${string}` }, NETWORKS.ethereum)).toBe(true);
  });

  it('not on a network that only carries a listed name or number', () => {
    const jpyc = jpycOn('ethereum');
    // The built-in id over another chain.
    expect(jpycExOffered(jpyc, { id: 'ethereum', chain: { id: 5 } })).toBe(false);
    // A network the owner added with Ethereum's chain id: its tokens are not the listed ones.
    expect(jpycExOffered({ ...jpyc, id: 'custom:1:JPYC', network: 'custom:1' }, { id: 'custom:1', chain: { id: 1 } })).toBe(false);
    // Names every object has are no network.
    for (const id of ['constructor', '__proto__', 'toString']) {
      expect(jpycExOffered({ ...jpyc, id: `${id}:JPYC`, network: id as Token['network'] }, { id: id as never, chain: { id: 1 } })).toBe(false);
    }
  });
});
