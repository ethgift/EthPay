import type { Address, Hex } from 'viem';

import type { SendRecord } from '@/core/history/history';
import { setLanguage, type Language } from '@/i18n';

import { twinText } from '../twinText';

/** What the notice about paying twice says of a payment made longer ago (audit A4, J29): not 「先ほど」, and never 1400 minutes. */
const send = (over: Partial<SendRecord> = {}): SendRecord => ({
  hash: `0x${'1'.repeat(64)}` as Hex,
  network: 'ethereum',
  tokenId: 'ethereum:JPYC',
  from: '0x00000000000000000000000000000000000000Aa' as Address,
  to: '0x00000000000000000000000000000000000000bB' as Address,
  amount: '5000000000000000000000',
  at: 0,
  status: 'pending',
  ...over,
});
const signed = send({ kind: 'signed', status: 'confirmed' });
const H = 60;
const DAY = 24 * H;
const JUST = '同じ相手に先ほど送金しています。';
const OUT = '同じ相手への送金が、まだ終わっていません。';
const GIVEN = '同じ相手に送金しています。';
const SURE = 'よろしいですか？';

afterEach(() => setLanguage('ja'));

it.each([
  [send(), 29, JUST, '（29分前、5,000 JPYC）'],
  [signed, 29, JUST, '（29分前、5,000 JPYC）'],
  [send(), 30, OUT, '（30分前、5,000 JPYC）'],
  [send(), 59, OUT, '（59分前、5,000 JPYC）'],
  [send(), H, OUT, '（1時間前、5,000 JPYC）'],
  [send(), DAY - 1, OUT, '（23時間前、5,000 JPYC）'],
  [send(), DAY, OUT, '（1日前、5,000 JPYC）'],
  [send(), 3 * DAY + 5, OUT, '（3日前、5,000 JPYC）'],
  [signed, 30, GIVEN, '（30分前、5,000 JPYC）'],
  [signed, 1400, GIVEN, '（23時間前、5,000 JPYC）'],
  [send({ tokenId: 'ethereum:gone' }), 2 * H, OUT, '（2時間前）'],
  [send({ tokenId: 'ethereum:gone' }), 2 * DAY, OUT, '（2日前）'],
  // Taken off the owner's list since: as the row kept it (audit A4-J200).
  [send({ tokenId: 'ethereum:gone', amount: '1500000', named: { symbol: 'GONE', decimals: 6 } }), 2 * H, OUT, '（2時間前、1.5 GONE）'],
])('case %#: how long ago, in minutes, hours or days', (s, minutes, says, when) => {
  expect(twinText({ send: s, minutes })).toBe([says, when, SURE].join('\n'));
});

it.each<[Language, string, string]>([
  ['en', 'A payment to the same person has not finished yet.\n(1 hour ago, 5,000 JPYC)\nContinue?', '(23 hours ago, 5,000 JPYC)'],
  ['de', 'Eine Zahlung an denselben Empfänger ist noch nicht abgeschlossen.\n(vor 1 Stunde, 5’000 JPYC)\nTrotzdem fortfahren?', '(vor 23 Stunden, 5’000 JPYC)'],
])('in %s', (lang, whole, hours) => {
  setLanguage(lang);
  expect(twinText({ send: send(), minutes: H })).toBe(whole);
  expect(twinText({ send: signed, minutes: 1400 })).toContain(hours);
});
