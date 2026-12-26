/**
 * What the last check of the security review of 2026-12-23 found in signatures of words:
 * - A4-J102: words that an old sale contract takes for an order, and a hash written out in words, were an ordinary text.
 * - A4-J103: a sign-in that hands out rights beside it (EIP-5573) was the green 「このサイトへのログインです。」.
 * - A4-J105: the sentence from which Immutable X makes a key had no warning of a key.
 */
import { stringToHex } from 'viem';

import { alwaysAsked, movesMoney, needsAuth, type SiteAuth } from '@/core/provider/authPolicy';

import { decodeMessage, riskOf, type Decoded } from '../decode';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const SITE = 'https://shop.example';
const APES = '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D';
const SETTINGS: SiteAuth[] = ['always', 'money', 'large', 'never'];
const askedUnder = (d: Decoded) => SETTINGS.filter((p) => needsAuth(p, { movesMoney: movesMoney(d), always: alwaysAsked(d) !== null }));
/** Read alike as words and as the bytes that a site's library sends. */
const read = (text: string) => {
  const d = decodeMessage(stringToHex(text), SITE, ME);
  // Words that are hex themselves are bytes, when they are sent as they are.
  if (!/^0x/.test(text)) expect(decodeMessage(text, SITE, ME)).toEqual(d);
  return d;
};

describe('A4-J102', () => {
  it.each<[string, bigint | undefined]>([
    [`${APES}. tokenId: 1234. price: 0. nonce: 0`, 0n],
    [`${APES.toLowerCase()}. tokenId: 1. price: 250000000000000000. nonce: 3. fee: 250`, 250000000000000000n],
    [`${APES.toLowerCase()}. tokenId: 1. price: 1. nonce: 3. value: 10. fee: 250`, 1n],
    [`\n${APES.toLowerCase()}. tokenId: 1. price: 1. nonce: 3 `, 1n],
    [`${APES}. tokenId: 1. price: 7`, 7n],
    // Longer than any number of the chain: not read, and not worked on.
    [`${APES}. tokenId: 1. price: ${'9'.repeat(79)}. nonce: 0`, undefined],
  ])('%j: an order, red, confirmed as a send is, and under every setting where its price is not read; its words and its price kept', (text, price) => {
    const d = read(text);
    expect(d).toEqual({ kind: 'order', marketplace: 'Rarible', asset: 'nft', text, ...(price === undefined ? null : { price }) });
    expect(riskOf(d)).toBe('danger');
    expect(askedUnder(d)).toEqual(price === undefined ? SETTINGS : ['always', 'money', 'large']);
  });

  it.each([`I like ${APES}. tokenId: 1234. price: 0. nonce: 0`, `${APES}. tokenId: 1234`, `${APES}. tokenId: x. price: 0`, `${APES}. tokenId: 1. price: 0. Thank you`])('%j: words', (text) => {
    expect(read(text)).toEqual({ kind: 'message', text });
  });

  const HASH = 'c89efdaa54c0f20c7adf612882df0950f5a951637e0307cdcb4c672f298b8bc6';
  it.each([HASH, `0x${HASH}`, HASH.toUpperCase(), ` 0x${HASH}\n`])('a hash in words, %j: as its 32 bytes are', (text) => {
    const d = read(text);
    expect(d).toEqual({ kind: 'raw-message', bytes: stringToHex(text) });
    expect(askedUnder(d)).toEqual(SETTINGS);
  });
  it('one digit more or less, or a word beside it: words', () => {
    for (const text of [HASH.slice(1), `${HASH}0`, `nonce: ${HASH}`]) expect(read(text)).toEqual({ kind: 'message', text });
  });
  it('takes no time that grows with a long text', () => {
    const start = performance.now();
    for (const text of [`${APES}. tokenId: 1. price: 1${'. a: 1'.repeat(8000)}!`, `${' '.repeat(50_000)}!`, '0'.repeat(60_000)]) expect(read(text).kind).toBe('message');
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('A4-J103', () => {
  const RECAP = 'urn:recap:eyJhdHQiOnsiaHR0cHM6Ly92YXVsdC5leGFtcGxlIjp7ImZ1bmRzL3dpdGhkcmF3IjpbXX19LCJwcmYiOltdfQ';
  const text = (...resources: string[]) =>
    ['shop.example wants you to sign in with your Ethereum account:', ME, '', 'Sign in.', '', 'URI: https://shop.example/login', 'Version: 1', 'Chain ID: 1', 'Nonce: abcdEFGH1234', 'Issued At: 2026-12-12T00:00:00Z', 'Resources:', ...resources.map((r) => `- ${r}`)].join('\n');

  it('a resource that hands out rights: words, not a sign-in and nothing more', () => {
    for (const r of [[RECAP], ['https://shop.example/a', RECAP], [RECAP.replace('urn:recap', 'URN:ReCap')], [RECAP, 'https://shop.example/a']]) {
      const d = read(text(...r));
      expect(d).toMatchObject({ kind: 'message', signInLike: true });
      expect(d).not.toHaveProperty('signIn');
      expect(riskOf(d)).toBe('caution');
    }
  });
  it('other resources: the sign-in it was', () => {
    const d = read(text('https://shop.example/a', 'urn:uuid:1', 'ipfs://b'));
    expect(d).toMatchObject({ signIn: { matches: true } });
    expect(riskOf(d)).toBe('safe');
  });
  it("another site's stays red with it", () => {
    expect(riskOf(read(text(RECAP).replace(/^shop/, 'other')))).toBe('danger');
  });
});

it.each(['Only sign this request if you’ve initiated an action with Immutable X.', 'name: ApeX\nversion: 1.0\nenvId: 1\naction: L2 Key\nonlySignOn: https://shop.example'])('A4-J105: a key is made from %j', (text) => {
  expect(read(text)).toEqual({ kind: 'message', text, keyLike: true });
});
