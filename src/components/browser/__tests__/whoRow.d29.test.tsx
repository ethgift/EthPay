/**
 * Who gets something by a site's request stands below their label: the name that the owner has for them in a line, and
 * their address in one, whole (the owner's decision D29 of 2026-12-26: 「1行ずつにして縦に並べてください。アドレスも縮約
 * しないで1行で表示して。」). Whoever is to be compared letter by letter (somebody new, one who only looks like an address the
 * owner knows, one who gets a lasting right) stays by fours in two lines; and nobody is whole twice on one screen (D3),
 * but one whose ends somebody else there has too.
 */
import { cleanup, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from 'viem';

import { groupedLines } from '@/core/contacts/lookalike';
import type { Decoded } from '@/core/decode/decode';
import { bodyOf, carried, detailsOf, drawn, E18, f, flow, JPYC, MAX, ME, multi, openDetails, permit, PORTAL, read, requestOf, seen, SERVICE, sheet, signed, SOON, THIEF, twice, USDC, WETH, wordsNow } from '@/test/drawRequest';
import { renderWithTheme } from '@/test/render';
import { has, nobodySays, sources } from '@/test/requestMocks';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const SHOP = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const SECOND = getAddress('0x90F79bf6EB2c4f870365E785982E1f101E93b906');
/** Another address with the ends of this one. */
const twin = (a: Address, digit: string): Address => getAddress(`${a.slice(0, 6)}${digit.repeat(32)}${a.slice(-4)}`);
const ALIKE = twin(SHOP, '0');
const CAN_USE = '使えるようになる相手';
const CAN_TAKE = '引き出せるようになる相手';
const SENT_TO = '送り先';
const sentBySignature = (to: Address): Decoded =>
  signed(JPYC, { TransferWithAuthorization: 'address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce' }, { from: ME, to, value: `${1_000n * E18}`, validAfter: '0', validBefore: `${SOON}`, nonce: `0x${'07'.repeat(32)}` });
/** `n` strangers, no two of them alike. */
const crowd = (n: number): Address[] => Array.from({ length: n }, (_, i) => getAddress(`0x${(0xa000 + i).toString(16)}${'7'.repeat(32)}${(0xb000 + i).toString(16)}`));

beforeEach(() => {
  Object.assign(has, nobodySays());
  Object.assign(sources, {
    contacts: [{ id: 'c1', address: SHOP, name: 'お店', icon: 'person', color: 'blue', trusted: true, createdAt: 0 }],
    own: [{ address: ME, name: 'Main' }, { address: SECOND, name: '貯金' }],
    history: [],
  });
});
afterAll(() => void Object.assign(sources, { contacts: [], own: [], history: [] }));

it.each<[string, Decoded, boolean, string[]]>([
  // The sheet of the owner's picture: 「1,000 JPYC の引き出し権限を与える署名をしますか？」.
  ['an allowance by a signature', permit(JPYC, THIEF, 1_000n * E18), false, [CAN_TAKE, THIEF]],
  ['the same for a contact: their name in a line of its own', permit(JPYC, SHOP, 1_000n * E18), false, [CAN_TAKE, 'お店', SHOP]],
  ['an allowance up to an amount', read(JPYC, f('approve', THIEF, 5n * E18)), true, [CAN_USE, THIEF]],
  ['one without a limit', read(JPYC, f('approve', THIEF, MAX)), true, [CAN_USE, THIEF]],
  ['a collection of NFTs', read(SERVICE, f('setApprovalForAll', THIEF, true)), true, [CAN_USE, THIEF]],
  ['a send to a contact', read(JPYC, f('transfer', SHOP, 5n * E18)), true, [SENT_TO, 'お店', SHOP]],
  ['of coin', read(SHOP, '0x', E18), true, [SENT_TO, 'お店', SHOP]],
  ['to another account of the owner', read(JPYC, f('transfer', SECOND, 5n * E18)), true, [SENT_TO, '貯金', SECOND]],
  ['a send by a signature to a contact', sentBySignature(SHOP), false, [CAN_TAKE, 'お店', SHOP]],
  ['two contacts and one whom the owner does not know', read(JPYC, multi(f('approve', SHOP, 5n * E18), f('approve', SECOND, 6n * E18), f('approve', THIEF, 7n * E18))), true, [CAN_USE, THIEF, '貯金', SECOND, 'お店', SHOP]],
])('%s: the label, the name, the address, each in a line; and nowhere again', async (_name, d, isTransaction, row) => {
  const x = await drawn(d, isTransaction);
  const lines = bodyOf(x.closed);
  const at = lines.indexOf(row[0]);
  expect(lines.slice(at, at + row.length)).toEqual(row);
  // (The box of a signature says how much once more, in the owner's own sentence: D27.)
  for (const all of [x.closed, x.open]) expect(twice(all).filter((l) => l !== '1,000 JPYC')).toEqual([]);
  // By its ends nobody is there any more.
  expect(lines.join('\n')).not.toContain('・・');
  // One is named once, open or not (a multicall's list of its calls names each, by an earlier decision).
  if (d.kind !== 'batch') {
    const who = row[row.length - 1];
    expect(bodyOf(x.open).filter((l) => l.includes(who))).toEqual([who]);
    expect(detailsOf(x).map(([, v]) => v)).not.toContain(who);
  }
});

it('the address is in one line however narrow the sheet is, below its label over the whole width, and can be copied', async () => {
  for (const [d, isTransaction, label] of [
    [permit(JPYC, SHOP, 5n * E18), false, CAN_TAKE],
    [read(JPYC, f('transfer', SHOP, 5n * E18)), true, SENT_TO],
  ] as const) {
    await renderWithTheme(sheet(requestOf(d, isTransaction)));
    const address = await screen.findByText(SHOP);
    expect(address.props).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true, selectable: true });
    // (A line height would stay as it is where the letters are made smaller.)
    expect(StyleSheet.flatten(address.props.style).lineHeight).toBeUndefined();
    const box = screen.getByText(label).parent!;
    expect(StyleSheet.flatten(box.props.style).flexDirection).toBeUndefined();
    await cleanup();
  }
});

it('there is nothing to open where the sheet has said it all: a send of coin to a contact', async () => {
  await renderWithTheme(sheet(requestOf(read(SHOP, '0x', E18), true)));
  expect(await screen.findByText(SHOP)).toBeTruthy();
  expect(screen.queryByText(/^くわしく見る/)).toBeNull();
});

it('up to four each in a row; of more the first, whole, and how many', async () => {
  for (const n of [4, 5]) {
    const who = crowd(n);
    await renderWithTheme(sheet(requestOf(read(JPYC, multi(...who.map((a) => f('approve', a, 5n * E18)))), true)));
    await screen.findByText(CAN_USE);
    const lines = bodyOf(wordsNow());
    const at = lines.indexOf(CAN_USE);
    expect(lines.slice(at + 1, at + 1 + (n === 4 ? 4 : 2))).toEqual(n === 4 ? who : [who[0], 'など 5 人']);
    expect(lines.filter((l) => /^0x[0-9a-fA-F]{40}$/.test(l))).toHaveLength(n === 4 ? 4 : 1);
    // All of them once くわしく見る is open: in the list of the calls, and there alone.
    await openDetails();
    const open = wordsNow().join('\n');
    for (const a of who) expect(open.split(a)).toHaveLength(2);
    await cleanup();
  }
});

describe('one who takes the site’s fee as well', () => {
  const abi = parseAbi([
    'function exactInputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160)) payable',
    'function sweepTokenWithFee(address,uint256,address,uint256,address) payable',
  ]);
  const swapped = encodeFunctionData({ abi, functionName: 'exactInputSingle', args: [[USDC, WETH, 500, SERVICE, 9999999999n, 100_000000n, 1n, 0n]] });
  const fee = (taker: Address, of = 50n): Hex => encodeFunctionData({ abi, functionName: 'sweepTokenWithFee', args: [WETH, 1n, ME, of, taker] });
  /** A trade of which `taker` gets 0.5 %, and more in the same call. */
  const trade = (taker: Address, ...more: Hex[]): Decoded => read(SERVICE, f('multicall', [swapped, fee(taker), ...more]));
  const TAKES = '手数料の受け取り先';
  const takers = (x: Awaited<ReturnType<typeof drawn>>) => detailsOf(x).filter(([k]) => k.startsWith(TAKES)).map(([, v]) => v);

  it('a contact who is paid besides is called both, and is not named again', async () => {
    const x = await drawn(trade(SHOP, f('transfer', SHOP, 5n)), true);
    const lines = bodyOf(x.closed);
    const at = lines.indexOf(`${TAKES}、${SENT_TO}`);
    expect([lines.slice(at + 1, at + 3), takers(x), twice(x.closed), twice(x.open)]).toEqual([['お店', SHOP], [], [], []]);
  });

  it('one who may use something, and is whole there while くわしく見る is open, is named in it by their ends', async () => {
    const x = await drawn(trade(THIEF, f('approve', THIEF, 5n), f('transferOwnership', SECOND)), true);
    const lines = bodyOf(x.open);
    expect(lines.slice(lines.indexOf(CAN_USE)).slice(0, 2)).toEqual([CAN_USE, THIEF]);
    expect(takers(x)).toEqual(['0xBAd0 ・・ 0Bad']);
    // With nobody else above the box their row goes, and it is whole.
    const alone = await drawn(trade(THIEF, f('approve', THIEF, 5n)), true);
    expect([bodyOf(alone.closed).includes(THIEF), bodyOf(alone.open).includes(CAN_USE), takers(alone)]).toEqual([true, false, [THIEF]]);
  });

  it('one whom a warning has whole is named in it by their name too: their ends are also those of the other one', async () => {
    for (const more of [f('transfer', ALIKE, 5n), f('approve', ALIKE, 5n)]) {
      const x = await drawn(trade(SHOP, more), true);
      // (Whole there, once: by fours, beside the other one.)
      for (const all of [x.closed, x.open]) expect(all.filter((l) => l === SHOP || l === groupedLines(SHOP)[0])).toEqual([groupedLines(SHOP)[0]]);
      expect(takers(x)).toEqual(['お店 0x3C44 ・・ 93BC']);
    }
  });

  const [one, other] = [twin(THIEF, '1'), twin(THIEF, '2')];
  it.each<[string, Address, Hex[], Address[]]>([
    ['may use something too', one, [f('approve', other, 6n)], [one]],
    ['takes a fee too', one, [fee(other, 25n)], [one, other]],
    ['is the contract that is called', twin(SERVICE, '1'), [], [twin(SERVICE, '1')]],
    ['is moved something from', one, [f('transferFrom', other, ME, 7n)], [one]],
    ['may use nothing any more', one, [f('setApprovalForAll', other, false)], [one]],
    ['takes a fee, and one of the two is a contact', SHOP, [fee(ALIKE, 25n)], [SHOP, ALIKE]],
  ])('one whose ends somebody else here has too, whole there as well: the other one %s', async (_name, taker, more, all) => {
    const x = await drawn(trade(taker, f('approve', taker, 5n), ...more, f('transferOwnership', SECOND)), true);
    // (Beside the new owner their row stays while くわしく見る is open: the first address in it.)
    const lines = bodyOf(x.open);
    expect(lines.slice(lines.indexOf(CAN_USE)).find((l) => l.startsWith('0x'))).toBe(taker);
    expect(takers(x)).toEqual(all);
  });

  it('and keeps that row where a sentence has them whole for something else: who may use something too, on another network', async () => {
    const onBase = (...more: Hex[]) => read(PORTAL, f('depositTransaction', SERVICE, 0n, 200_000n, false, f('multicall', [swapped, fee(one), f('approve', one, 5n), ...more])));
    // By their ends in the sentence; but where another one here has the same ends (who gets the most, by fours above), whole.
    for (const [most, name] of [
      [crowd(1)[0], '0xBAD0 ・・ 0bAd'],
      [other, one],
    ] as const) {
      const x = await drawn(onBase(f('approve', most, MAX)), true);
      expect([bodyOf(x.open).some((l) => l.includes(`${name} が使えるようにする`)), takers(x)]).toEqual([true, [one]]);
    }
  });

  it('and so is one whose ends a token has that trying it showed', async () => {
    const trial = seen({ in: [flow(one, 'XYZ', 5n * E18, 18, { listed: false })] });
    const x = await drawn(trade(THIEF, f('approve', THIEF, 5n), f('transferOwnership', SECOND)), true, trial);
    expect([takers(x), detailsOf(x).some(([, v]) => v.startsWith(one))]).toEqual([[THIEF], true]);
  });
});

describe('in the sentences of a request inside this one, whoever else would be there by their ends', () => {
  const onBase = (to: Address, data: Hex) => read(PORTAL, f('depositTransaction', to, 0n, 200_000n, false, data));
  const [newOne] = crowd(1);
  it.each<[string, Decoded, boolean, Address]>([
    ['whom something is moved from', carried(JPYC, multi(f('transfer', THIEF, 5n * E18), f('transfer', newOne, 6n * E18), f('transferFrom', twin(THIEF, '2'), ME, 7n * E18))), false, THIEF],
    ['the contract that is called there', onBase(SERVICE, multi(f('transferFrom', twin(SERVICE, '2'), ME, 5n))), true, twin(SERVICE, '2')],
    ['who may use something too', carried(JPYC, multi(f('approve', twin(THIEF, '2'), 7n * E18), f('approve', THIEF, 5n * E18))), false, THIEF],
  ])('is whole in it from the start where another one has the same ends: %s', async (_name, d, isTransaction, who) => {
    const x = await drawn(d, isTransaction);
    // (Without the top of the sheet, which has the account that signs by its ends, as the sentence of a move to it does.)
    for (const all of [bodyOf(x.closed), bodyOf(x.open)]) {
      expect(all.filter((l) => l !== who && l.includes(who)).length).toBeGreaterThan(0);
      expect(twice(all)).toEqual([]);
    }
  });
});

it('what trying it showed, and the contract that is called, keep their rows where a sentence has the address whole for a request inside this one', async () => {
  const onBase = (to: Address, ...calls: Hex[]) => read(PORTAL, f('depositTransaction', to, 0n, 200_000n, false, multi(...calls)));
  const [one, other] = [twin(THIEF, '1'), twin(THIEF, '2')];
  const XYZ = 'XYZ（未登録のトークン）';
  // Two whose ends are the same: who gets the most, by fours above, and a token of the other one's address here.
  const token = await drawn(onBase(SERVICE, f('approve', other, MAX), f('approve', one, 5n)), true, seen({ out: [flow(one, 'XYZ', 5n * E18, 18, { listed: false })] }));
  expect(token.open.some((l) => l.includes(`${one} が使えるようにする`))).toBe(true);
  expect(detailsOf(token).filter(([k]) => k === XYZ)).toEqual([[XYZ, one]]);
  // The contract on Base looks like the one that is called here, from which something is moved there.
  const called = await drawn(onBase(twin(PORTAL, '1'), f('transferFrom', PORTAL, ME, 5n)), true);
  expect(called.open.some((l) => l.includes(`${PORTAL} から`))).toBe(true);
  expect(detailsOf(called).filter(([k]) => k === '相手')).toEqual([['相手', PORTAL]]);
});

describe('somebody the owner knows, who is both sent something and may use something', () => {
  const both = [CAN_USE, SENT_TO];
  it.each<[string, Decoded, string[]]>([
    ['a contact', read(JPYC, multi(f('transfer', SHOP, 5n * E18), f('approve', SHOP, 7n * E18))), ['お店', SHOP]],
    ['another account of the owner', read(JPYC, multi(f('approve', SECOND, 7n * E18), f('transfer', SECOND, 5n * E18))), ['貯金', SECOND]],
    ['the account that signs', read(JPYC, multi(f('transfer', ME, 5n * E18), f('approve', ME, 7n * E18))), [ME]],
    ['the same, of a collection', read(SERVICE, multi(f('safeTransferFrom', SHOP, ME, 7n), f('setApprovalForAll', ME, true))), [ME]],
  ])('%s: called both, in the same form as for either of these', async (_name, d, who) => {
    const x = await drawn(d, true);
    const lines = bodyOf(x.closed);
    const at = lines.indexOf(who[0]);
    // (But for the account that signs, which every sheet has at its top, by its ends: not among these lines.)
    expect([lines[at - 1].split('、').sort(), lines.slice(at, at + who.length), twice(lines)]).toEqual([both, who, []]);
    expect(lines.join('\n').split(who[who.length - 1])).toHaveLength(2);
  });

  it('and by fours, as ever, where they are the one that somebody else here looks like, or are new', async () => {
    for (const [d, who] of [
      [read(JPYC, multi(f('transfer', SHOP, 5n * E18), f('approve', SHOP, 7n * E18), f('approve', ALIKE, 1n * E18))), SHOP],
      [read(JPYC, multi(f('transfer', THIEF, 5n * E18), f('approve', THIEF, 7n * E18))), THIEF],
    ] as const) {
      const { closed } = await drawn(d, true);
      const at = closed.indexOf(groupedLines(who)[0]);
      expect([closed.slice(at, at + 2), closed.includes(who), twice(closed)]).toEqual([groupedLines(who), false, []]);
    }
  });
});

it('the contract that is called is not named again by くわしく見る where the row of an allowance has it whole', async () => {
  const d = read(SERVICE, f('multicall', [f('setAuthorization', THIEF, true), f('approve', SERVICE, 5n)]));
  const x = await drawn(d, true);
  const lines = bodyOf(x.open);
  // (Who gets the lasting right stands before it, by fours.)
  expect(lines.slice(lines.indexOf(SERVICE) - 1)[0]).toBe(CAN_USE);
  expect(lines.filter((l) => l === SERVICE)).toEqual([SERVICE]);
  expect(detailsOf(x).map(([k]) => k)).not.toContain('相手');
});

it('one who is to be compared letter by letter stays by fours, in two lines', async () => {
  for (const [d, isTransaction, who] of [
    [read(USDC, f('transfer', THIEF, 5n)), true, THIEF],
    [sentBySignature(THIEF), false, THIEF],
    [read(JPYC, f('approve', ALIKE, 5n * E18)), true, ALIKE],
    [permit(JPYC, ALIKE, 5n * E18), false, ALIKE],
    [read(SERVICE, f('setAuthorization', THIEF, true)), true, THIEF],
    [read(SERVICE, f('transferOwnership', THIEF)), true, THIEF],
  ] as const) {
    const x = await drawn(d, isTransaction);
    const lines = bodyOf(x.closed);
    const at = lines.indexOf(groupedLines(who)[0]);
    expect(lines.slice(at, at + 2)).toEqual(groupedLines(who));
    expect(x.open.join('\n')).not.toContain(who);
  }
});

it('the tool of these tests (twice) hears of one who is there twice, and of ends that do not say whose they are', () => {
  const [one, other] = [twin(THIEF, '1'), twin(THIEF, '2')];
  const ends = '0xBAd0 ・・ 0Bad';
  const [found, fine]: string[][][] = [
    [
      [...groupedLines(THIEF), THIEF],
      [THIEF, `5 JPYC を ${ends} に送る`],
      [one, other, SENT_TO, ends],
      [one, other, 'コントラクト', ends],
      [one, other, `5 JPYC を ${ends} に送る`],
      [...groupedLines(one), ...groupedLines(other), `5 JPYC を ${ends} に送る`],
      [one, other, one],
    ],
    [
      [one, other, 'お店', ends],
      [one, other, `5 JPYC を アドレス帳の「お店」 ${ends} に送る`],
      // Of several by fours above, the ends say who is meant; but where two have them, whole in the sentence too.
      [...groupedLines(THIEF), ...groupedLines(SERVICE), `5 JPYC を ${ends} に送る`],
      [...groupedLines(one), ...groupedLines(other), `5 JPYC を ${one} に送る`],
    ],
  ];
  expect(found.map(twice)).toEqual(found.map(() => ['0xbad0…0bad']));
  expect(fine.map(twice)).toEqual(fine.map(() => []));
});
