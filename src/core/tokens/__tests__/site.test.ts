import { MAX_TOKEN_INFO_BYTES, parseTokenSite, tokenInfoUrl } from '../site';

// PEPE on Ethereum: a public token contract.
const PEPE = '0x6982508145454ce325ddbe47a25d4ec3d2311933';

describe("a token's site on the public list", () => {
  it('is asked for beside its picture, by the checksum address', () => {
    expect(tokenInfoUrl(1, PEPE)).toBe(
      'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x6982508145454Ce325dDbE47a25d4ec3d2311933/info.json',
    );
    expect(tokenInfoUrl(137, PEPE)).toContain('/blockchains/polygon/assets/');
    // A test network is not on the list; nor is something that is no address.
    expect(tokenInfoUrl(31337, PEPE)).toBeNull();
    expect(tokenInfoUrl(1, 'pepe')).toBeNull();
  });

  it('takes the website the list gives', () => {
    expect(parseTokenSite('{"name": "Pepe", "website": "https://www.pepe.vip/", "symbol": "PEPE", "status": "active"}')).toBe('https://www.pepe.vip');
    expect(parseTokenSite('{"website": "https://example.com/token/page", "status": "active"}')).toBe('https://example.com/token/page');
    expect(parseTokenSite('{"website": "example.com", "status": "active"}')).toBe('https://example.com');
  });

  it('takes none of a token the list does not call active (audit A4-L5)', () => {
    for (const status of ['"abandoned"', '"spam"', '"scam"', '""', 'null', '1', '["active"]']) {
      expect([status, parseTokenSite(`{"website": "https://example.com", "status": ${status}}`)]).toEqual([status, null]);
    }
    expect(parseTokenSite('{"website": "https://example.com"}')).toBeNull();
  });

  it('takes nothing it would not keep if the owner typed it', () => {
    for (const bad of [
      '',
      'not json',
      'null',
      '[]',
      '{}',
      '{"status": "active"}',
      '{"status": "active", "website": ""}',
      '{"status": "active", "website": 7}',
      '{"status": "active", "website": "http://example.com"}',
      '{"status": "active", "website": "javascript:alert(1)"}',
      '{"status": "active", "website": "https://real.example@evil.example"}',
      '{"status": "active", "website": "https://exa mple.com"}',
    ]) {
      expect(parseTokenSite(bad)).toBeNull();
    }
    expect(parseTokenSite(`{"status": "active", "website": "https://example.com", "pad": "${'x'.repeat(MAX_TOKEN_INFO_BYTES)}"}`)).toBeNull();
  });
});
