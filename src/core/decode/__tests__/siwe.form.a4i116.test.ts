/**
 * A4-I116 (the security review of 2026-12-23): the green 「このサイトへのログインです」 went by a sign-in's first line and its
 * URI alone. It is now said only of a text in the whole form of EIP-4361 that carries the signer's own address and no
 * words of a key; any other text of this site's is read as words (blue). Another site's stays red.
 */
import { stringToHex } from 'viem';
import { createSiweMessage } from 'viem/siwe';

import { decodeMessage, riskOf } from '../decode';

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const OTHER = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const SITE = 'https://shop.example';
const HEAD = 'shop.example wants you to sign in with your Ethereum account:';
const FIELDS = ['URI: https://shop.example/login', 'Version: 1', 'Chain ID: 1', 'Nonce: abcdEFGH1234', 'Issued At: 2026-12-12T00:00:00Z'];
const text = (over: { head?: string; address?: string; between?: string[]; fields?: string[] } = {}) =>
  [over.head ?? HEAD, over.address ?? ME, ...(over.between ?? ['', 'Sign in.', '']), ...(over.fields ?? FIELDS)].join('\n');
const read = (t: string, signer: string | undefined = ME) => decodeMessage(stringToHex(t), SITE, signer);
const green = (t: string) => {
  const d = read(t);
  return d.kind === 'message' && d.signIn?.matches === true && riskOf(d) === 'safe';
};
const swap = (i: number, line: string) => FIELDS.map((f, n) => (n === i ? line : f));

it('the whole form is green, as viem writes it with everything the standard has', () => {
  const fields = { address: ME, chainId: 137, domain: 'shop.example', nonce: 'abcdEFGH1234', uri: 'https://shop.example/login', version: '1' } as const;
  const day = new Date('2020-01-01T00:00:00Z');
  expect(green(createSiweMessage({ ...fields }))).toBe(true);
  expect(green(createSiweMessage({ ...fields, statement: 'ログインします。' }))).toBe(true);
  // No clock: one that ran out long ago is the site's to refuse; the phone's clock may be off.
  expect(
    green(createSiweMessage({ ...fields, scheme: 'https', statement: 'Sign in.', issuedAt: day, expirationTime: day, notBefore: day, requestId: 'r-1', resources: ['https://shop.example/a', 'ipfs://b'] })),
  ).toBe(true);
});

it.each([
  ['no statement, one blank line', text({ between: [''] })],
  ['no statement, two', text({ between: ['', ''] })],
  ['the address in small letters', text({ address: ME.toLowerCase() })],
  ['blank lines round it', `\n\n${text()}\n`],
  ['CR LF', text().replace(/\n/g, '\r\n')],
])('%s: green too', (_, t) => {
  expect(green(t)).toBe(true);
});

it.each([
  ["another's address", text({ address: OTHER })],
  ['no address', text({ address: '' })],
  ['words after the first line', text({ head: HEAD.replace(':', ' and I give everything I own to shop.example.') })],
  ['the first line alone', HEAD],
  ['Version 2', text({ fields: swap(1, 'Version: 2') })],
  ['no URI', text({ fields: FIELDS.slice(1) })],
  ['no nonce', text({ fields: FIELDS.filter((f) => !f.startsWith('Nonce')) })],
  ['a short nonce', text({ fields: swap(3, 'Nonce: abc') })],
  ['a chain that is no number', text({ fields: swap(2, 'Chain ID: one') })],
  ['a time that is none', text({ fields: swap(4, 'Issued At: today') })],
  ['another order', text({ fields: [FIELDS[1], FIELDS[0], ...FIELDS.slice(2)] })],
  ['a statement of two lines', text({ between: ['', 'Sign in.', 'And pay.', ''] })],
  ['words after it', text({ fields: [...FIELDS, 'I give everything I own.'] })],
  ['a line break that is not seen', text({ between: ['', 'Sign in.\u2028And pay.', ''] })],
])('%s: read as words, blue, and not called this site\'s sign-in', (_, t) => {
  const d = read(t);
  expect(d).toMatchObject({ kind: 'message' });
  expect(d).not.toHaveProperty('signIn');
  expect(riskOf(d)).toBe('caution');
});

it('words of a key in a sign-in of the whole form: the key\'s warning', () => {
  const d = read(text({ between: ['', 'Sign this message to generate your encryption key.', ''] }));
  expect(d).toMatchObject({ kind: 'message', keyLike: true });
  expect(d).not.toHaveProperty('signIn');
  expect(riskOf(d)).toBe('caution');
});

it('another site\'s stays red, whatever its form, address or words', () => {
  const head = HEAD.replace('shop', 'victim');
  for (const t of [text({ head }), text({ head, address: OTHER }), head, text({ head, between: ['', 'Generate your encryption key.', ''] }), text({ fields: swap(0, 'URI: https://victim.example/') })]) {
    expect(riskOf(read(t))).toBe('danger');
  }
});

it('without the account that signs, no text is this site\'s sign-in', () => {
  expect(riskOf(decodeMessage(stringToHex(text()), SITE))).toBe('caution');
});

it('a long text is read in no time to speak of', () => {
  const t0 = performance.now();
  read(text({ between: ['', 'a '.repeat(32_000), ''] }));
  read(text({ fields: [...FIELDS, 'Resources:', ...Array.from({ length: 3_000 }, () => '- https://shop.example/')] }));
  expect(performance.now() - t0).toBeLessThan(1_000);
});
