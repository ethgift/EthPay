/**
 * The question after the swipe says how much before it says to whom, in every language (audit A4-J21): the phone's own
 * sheet for a fingerprint may cut it off after its first words. Of an account with a short name, the amount of an
 * allowance, of a Permit and of a send by a signature alone is within the first 60 characters.
 */
import { getAddress } from 'viem';

import type { Decoded } from '@/core/decode/decode';
import { LANGUAGES, setLanguage } from '@/i18n';

import { confirmQuestion, signerPrompt, type SheetSaid } from '../requestFlow';

jest.mock('@/wallet/tokenState', () => ({ removedTokens: () => [], allTokens: () => [{ id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 }] }));
jest.mock('@/wallet/chainState', () => ({ getHistoryStore: () => ({ get: () => [] }), getClient: () => ({}) }));
jest.mock('@/wallet/protectedStores', () => ({ getSiteAuthStore: () => ({ get: () => 'large' }), getLimitsStore: () => ({ get: () => ({}) }), getContactsStore: () => ({ get: () => [] }) }));

const token = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const other = getAddress('0x0000000000000000000000000000000000c0ffee');
const spender = getAddress('0xbad0000000000000000000000000000000000bad');
const E18 = 10n ** 18n;
const approve = { kind: 'approve' as const, token, spender, amount: 1000n * E18, unlimited: false };
const permit = { kind: 'permit' as const, token, spender, amount: 1000n * E18, unlimited: false, permit2: false };
const signedSend = { kind: 'signed-transfer' as const, receive: false, token, from: getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8'), to: spender, amount: 1000n * E18, validAfter: 0n, validBefore: 1798729200n };
/** What the sheet hands over of the token that the wallet does not list: its name, or that it has NFTs, or that nothing is read. */
const [XYZ, NFTS]: SheetSaid[] = [{ read: [{ address: other, name: { symbol: 'XYZ', decimals: 0, stranger: true } }] }, { read: [{ address: other, unread: 'nft' }] }];
const CASES: [string, Decoded, RegExp, SheetSaid?][] = [
  ['an allowance', approve, /1\D?000 JPYC/],
  ['more than before', { ...approve, increase: true }, /1\D?000 JPYC/],
  ['all of it', { ...approve, unlimited: true }, /JPYC/],
  ['a Permit', permit, /1\D?000 JPYC/],
  ['a Permit for all of it', { ...permit, unlimited: true }, /JPYC/],
  ['a send by a signature', signedSend, /1\D?000 JPYC/],
  ['an allowance of a token not listed', { ...approve, token: other, amount: 42n }, /42 XYZ/, XYZ],
  ['more than before of one', { ...approve, token: other, amount: 42n, increase: true }, /42 XYZ/, XYZ],
  ['all of one', { ...approve, token: other, unlimited: true }, /XYZ/, XYZ],
  ['a Permit for a token not listed', { ...permit, token: other, amount: 42n }, /42 XYZ/, XYZ],
  ['an NFT by its number', { ...approve, token: other, amount: 42n }, /42/, NFTS],
  ['tokens that a right names, each up to so much', { kind: 'contract-call', to: other, value: 0n, selector: '0x12345678', redFlag: 'right', right: { kind: 'take', to: spender, allowed: true, takes: [{ token, amount: 1000n * E18 }, { token: other, amount: 42n }] } }, /1\D?000 JPYC.*42 XYZ/, XYZ],
  ['how many kinds of them, where one has no limit', { kind: 'contract-call', to: other, value: 0n, selector: '0x12345678', redFlag: 'right', right: { kind: 'take', to: spender, allowed: true, takes: [{ token, amount: 1000n * E18 }, { token: other, amount: null }] } }, /2/, XYZ],
  ['a Permit2 batch', { ...permit, permit2: true, batch: [{ token, amount: 1n }, { token: other, amount: 1n }] }, /2/],
];

afterEach(() => setLanguage('ja'));

describe.each([...LANGUAGES])('A4-J21 in %s', (lang) => {
  // (Every row with a fourth word: without one Jest hands the test its `done`.)
  it.each(CASES.map(([name, decoded, much, said]) => [name, decoded, much, said] as const))('%s: how much, then to whom', (name, decoded, much, said) => {
    setLanguage(lang);
    const q = confirmQuestion({ decoded, isTransaction: decoded.kind !== 'permit' && decoded.kind !== 'signed-transfer', networkId: 'ethereum', plain: 'x', self: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', said });
    const at = q.search(much);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(at).toBeLessThan(q.indexOf('0xBAd0…0Bad'));
    if (['an allowance', 'a Permit', 'a send by a signature', 'more than before'].includes(name)) expect([...signerPrompt({ name: 'Main', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }, q)].slice(0, 60).join('')).toMatch(much);
  });
});
