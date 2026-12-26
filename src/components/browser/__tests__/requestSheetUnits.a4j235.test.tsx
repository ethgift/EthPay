/**
 * A4-J235, A4-J236 (the security review of 2026-12-23): a multicall's own sends and moves were said in the units of the
 * token that leads the sheet, which Permit2's form of an allowance names itself: 5,000 USDC went out as 「< 0.000001 VLT
 * も出ていきます。」. Beside a whole collection handed over no token was read, and the sheet said 「… … も出ていきます。」.
 * Here every pair of such calls is drawn: each amount is in the units of its own token, what goes out is said above the
 * details, and no sentence stands there twice. And A4-J237 to A4-J239, what the reader of those fixes found, and
 * A4-J240 to A4-J243, what the reader of these found.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { encodeFunctionData, getAddress, parseAbi, type Address, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, type Decoded } from '@/core/decode/decode';
import { withPayee } from '@/core/decode/payee';
import { clockNow } from '@/core/guard/clock';
import { renderWithTheme } from '@/test/render';
import { markUnlocked } from '@/wallet/unlockClock';

import { RequestSheet } from '../RequestSheet';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockNone: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'never' }),
}));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', decimals: 6 },
    { id: 'ethereum:VLT', address: '0x46A15B0b27311cedF172AB29E4f4766fbE7F4364', symbol: 'VLT', decimals: 18 },
  ],
}));
/** A token that is on no list (`mockSays`: its symbol, and when it answers), a collection, and one that nothing is read of. */
const mockSays: { symbol: string; when: Promise<void> | null } = { symbol: 'RDB', when: null };
const mockRead = async ({ address, functionName }: { address: string; functionName: string }) => {
  if (address.startsWith('0x88')) {
    await mockSays.when;
    return functionName === 'symbol' ? mockSays.symbol : functionName === 'decimals' ? 8 : false;
  }
  if (address.startsWith('0x77') && functionName === 'supportsInterface') return true;
  throw new Error('not read');
};
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [{ readContract: mockRead }], opinions: () => [{ readContract: mockRead }] }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: mockRead }), getHistoryStore: () => ({ get: () => mockNone }) }));

// Public contracts and made-up addresses, no real funds.
const TOKENS = {
  USDC: { at: getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'), decimals: 6 },
  VLT: { at: getAddress('0x46A15B0b27311cedF172AB29E4f4766fbE7F4364'), decimals: 18 },
  RDB: { at: getAddress('0x8888888888888888888888888888888888888888'), decimals: 8 },
  NFT: { at: getAddress('0x7777777777777777777777777777777777777777'), decimals: 0 },
  UNREAD: { at: getAddress('0x5555555555555555555555555555555555555555'), decimals: 0 },
} as const;
type Name = keyof typeof TOKENS;
const SPENDER = getAddress('0x700b6A60ce7EaaEA56F065753d8dcB9653dbAD35');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const enc = (f: string, args: readonly unknown[]) => encodeFunctionData({ abi: parseAbi([`function ${f}`] as never), args } as never) as Hex;

/** `n`: how much, in whole tokens of `of`, or of the contract called. `out`: it goes out by itself; `as`, said in these words. */
type Call = { name: string; n?: number; of?: Name; out?: true; as?: string; data: (unit: (n: number) => bigint) => Hex };
const send = (n: number, to: Address = THIEF): Call => ({ name: `send ${n}`, n, out: true, data: (unit) => enc('transfer(address,uint256)', [to, unit(n)]) });
const move = (n: number): Call => ({ name: `move ${n}`, n, out: true, data: (unit) => enc('transferFrom(address,address,uint256)', [ME, THIEF, unit(n)]) });
const byPermit2 = (of: Name): Call => ({ name: `Permit2 ${of}`, n: 7, of, data: () => enc('approve(address,address,uint160,uint48)', [TOKENS[of].at, SPENDER, 7n * 10n ** BigInt(TOKENS[of].decimals), 1_999_999_999]) });
const approve: Call = { name: 'approve 2', n: 2, data: (unit) => enc('approve(address,uint256)', [SPENDER, unit(2)]) };
const allOf: Call = { name: 'approve all', data: () => enc('approve(address,uint256)', [SPENDER, 2n ** 256n - 1n]) };
const all: Call = { name: 'the whole collection', data: () => enc('setApprovalForAll(address,bool)', [SPENDER, true]) };
const nft = (id: number): Call => ({ name: `NFT ${id}`, out: true, as: `NFT（${id} 番）`, data: () => enc('safeTransferFrom(address,address,uint256)', [ME, THIEF, BigInt(id)]) });
/** ERC-1155's: `n` of the number `id`. */
const several = (id: number, n: number): Call => ({ name: `${n} of ${id}`, out: true, as: `NFT（${id} 番を ${n} 個）`, data: () => enc('safeTransferFrom(address,address,uint256,uint256,bytes)', [ME, THIEF, BigInt(id), BigInt(n), '0x']) });

/** ERC-1155's bundle: `n` of each number. */
const kinds = (ids: number[], n: number): Call => ({ name: `${n} each of ${ids}`, out: true, data: () => enc('safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)', [ME, THIEF, ids.map(BigInt), ids.map(() => BigInt(n)), '0x']) });

type Node = { type?: string; children?: unknown } | string | null;
const words = (n: Node): string => (typeof n === 'string' ? n : ((n?.children ?? []) as Node[]).map(words).join(''));
const texts = (n: Node | Node[]): string[] => (!n || typeof n === 'string' ? [] : Array.isArray(n) ? n.flatMap(texts) : n.type === 'Text' ? [words(n)] : texts((n.children ?? []) as Node[]));

const settle = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => {});
};
/** Draws the sheet of these calls in one multicall of `own` (one that goes on when a call in it fails). */
async function draw(own: Name, calls: Call[]) {
  const unit = (n: number) => BigInt(n) * 10n ** BigInt(TOKENS[own].decimals);
  const tx = { to: TOKENS[own].at, value: 0n, data: enc('batch(bytes[],bool)', [calls.map((c) => c.data(unit)), false]) };
  const decoded = withPayee(decodeTransaction(tx), tx, ME);
  await renderWithTheme(<RequestSheet request={{ kind: 'sign', host: 'app.example', decoded, isTransaction: true, fee, feeSymbol: 'ETH', self: ME }} requestKey={1} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />);
  await settle();
}

/** Its texts, before the details are opened and after. */
async function sheet(own: Name, calls: Call[]): Promise<{ above: string[]; whole: string[] }> {
  await draw(own, calls);
  const above = texts(screen.toJSON() as Node);
  await act(async () => fireEvent.press(screen.getByText('くわしく見る')));
  const whole = texts(screen.toJSON() as Node);
  await screen.unmount();
  return { above, whole };
}

/** One request alone: the sheet's title, and the rows of its details (label, value). */
async function alone(decoded: Decoded): Promise<{ title: string; rows: Record<string, string> }> {
  await renderWithTheme(<RequestSheet request={{ kind: 'sign', host: 'app.example', decoded, isTransaction: true, fee, feeSymbol: 'ETH', self: ME }} requestKey={1} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />);
  await settle();
  const title = texts(screen.toJSON() as Node).find((x) => x.endsWith('？')) ?? '';
  await act(async () => fireEvent.press(screen.getByText(/^くわしく見る/)));
  const whole = texts(screen.toJSON() as Node);
  await screen.unmount();
  const at = (label: string) => whole.flatMap((x, i) => (x === label ? [whole[i + 1]] : []));
  const labels = ['量', '番号・量', ...[1, 2, 3].map((i) => `番号・量 ${i}`)].filter((label) => at(label).length);
  return { title: title.replace(/\s+/g, ' '), rows: Object.fromEntries(labels.map((label) => [label, at(label).join(' | ')])) };
}

/** Every amount with a symbol: is it one of that token's calls, or some of them together? */
function wrongAmounts(own: Name, calls: Call[], said: string[]): string[] {
  const sums = (token: string) => calls.filter((c) => c.n !== undefined && (c.of ?? own) === token).reduce<number[]>((list, c) => [...list, ...list.map((x) => x + c.n!)], [0]);
  return said.filter((text) => /… …|^…/.test(text) || [...text.matchAll(/(< )?([\d.,]+) (USDC|VLT|RDB)/g)].some(([, less, n, token]) => !!less || !sums(token).includes(Number(n.replace(/,/g, '')))));
}

beforeEach(() => {
  markUnlocked(clockNow());
  mockSays.symbol = 'RDB';
  mockSays.when = null;
});

it.each(['VLT', 'USDC', 'RDB', 'NFT', 'UNREAD'] as const)('a multicall of %s: every pair of calls', async (own) => {
  const PALETTE = [approve, send(3), move(5), all, nft(3743), several(7, 500), byPermit2(own === 'USDC' ? 'VLT' : 'USDC'), byPermit2('UNREAD')];
  // Every pair, and every one beside two NFTs that name their numbers.
  for (const calls of [...PALETTE.flatMap((a) => PALETTE.filter((b) => b !== a).map((b) => [a, b])), ...PALETTE.map((a) => [a, nft(61), several(8, 40)])]) {
    const { above, whole } = await sheet(own, calls);
    const which = calls.map((c) => c.name).join(' + ');
    expect([which, wrongAmounts(own, calls, whole)]).toEqual([which, []]);
    const top = above.join('\n');
    // What goes out: its amount (or that of all of it), an NFT's number, or that nothing is read of it.
    for (const c of calls.filter((x) => x.out)) {
      const what = c.as ?? (own === 'NFT' ? `NFT（${c.n} 番）` : own === 'UNREAD' ? '読めないトークン' : new RegExp(`\\b(${c.n}|8) ${own}`));
      expect([which, top]).toEqual([which, typeof what === 'string' ? expect.stringContaining(what) : expect.stringMatching(what)]);
    }
    const sentences = above.flatMap((x) => x.split(/(?<=。)/)).filter((x) => x.endsWith('。'));
    expect([which, sentences.filter((x, i) => sentences.indexOf(x) !== i)]).toEqual([which, []]);
  }
  // (64 sheets are drawn, which a busy computer has not done in Jest's 5 seconds.)
}, 60_000);

it('an NFT with the number 0 beside a call that is not read: it leads, as it does alone', async () => {
  const { above } = await sheet('NFT', [move(0), { name: 'not read', data: () => '0x12345678' }]);
  expect(above.join('\n')).toMatch(/NFT（0 番） を送りますか？/);
});

const alsoOut = (above: string[]) => above.join('\n').match(/[^。\n]*も出ていきます。/g);

it('several that nothing is read of: how many, not the same words again', async () => {
  const { above } = await sheet('UNREAD', [approve, send(3), send(4, SPENDER), move(5)]);
  expect(alsoOut(above)).toEqual(['NFT か読めないトークン 2 件 も出ていきます。']);
});

// ERC-1155's contracts say neither a symbol nor that they are ERC-721's: "not read", as a whole (audit A4-J237).
it.each([
  ['three of ERC-1155', 'UNREAD', [several(1, 1), several(2, 1), several(3, 500)], ['NFT（2 番を 1 個） も出ていきます。', 'NFT（3 番を 500 個） も出ていきます。']],
  ['two NFTs beside an allowance of a token that is not read', 'NFT', [byPermit2('UNREAD'), nft(61), nft(62)], ['NFT（61 番） も出ていきます。', 'NFT（62 番） も出ていきます。']],
  ['two that name their number beside two that nothing is read of', 'UNREAD', [byPermit2('USDC'), several(1, 9), send(3), move(5), nft(61)], ['NFT（1 番を 9 個） も出ていきます。', 'NFT（61 番） も出ていきます。', 'NFT か読めないトークン 2 件 も出ていきます。']],
  ['five', 'UNREAD', [byPermit2('USDC'), nft(1), nft(2), nft(3), nft(4), several(5, 1)], ['NFT 5 種類 も出ていきます。']],
  // Each number once, with how many of it in all (audit A4-J241), and NFTs are counted, not calls (audit A4-J242).
  ['the same number to two people', 'UNREAD', [byPermit2('USDC'), several(7, 500), several(7, 400)], ['NFT（7 番を 900 個） も出ていきます。']],
  ['two calls of several kinds', 'UNREAD', [byPermit2('USDC'), kinds([1, 2, 3], 9), kinds([3, 4, 5], 9)], ['NFT 5 種類 も出ていきます。']],
  ['one call of two kinds, one of them twice and one of nothing', 'UNREAD', [byPermit2('USDC'), kinds([1, 2, 2], 9), kinds([6], 0)], ['NFT（1 番を 9 個） も出ていきます。', 'NFT（2 番を 18 個） も出ていきます。']],
  ['five calls of 20 kinds', 'UNREAD', [byPermit2('USDC'), ...[0, 1, 2, 3, 4].map((i) => kinds(Array.from({ length: 20 }, (_, k) => i * 20 + k), 9))], ['NFT 100 種類 も出ていきます。']],
  ['five kinds beside three that nothing is read of', 'UNREAD', [byPermit2('USDC'), kinds([1, 2, 3, 4, 5], 1), send(3), send(3), move(5)], ['NFT 5 種類 も出ていきます。', 'NFT か読めないトークン 3 件 も出ていきます。']],
] as const)('NFTs whose numbers are read are named: %s', async (_name, own, calls, said) => {
  const { above } = await sheet(own, [...calls]);
  expect(alsoOut(above)).toEqual(said);
});

describe('A4-J238: the own token read after the one that leads', () => {
  it('what goes out is said aloud once it is read, once', async () => {
    let answer = () => {};
    mockSays.when = new Promise<void>((done) => (answer = done));
    const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    await draw('RDB', [byPermit2('USDC'), send(3)]);
    await act(async () => new Promise((done) => setTimeout(done, 700)));
    said.mockClear();
    expect(alsoOut(texts(screen.toJSON() as Node))).toEqual(['… … も出ていきます。']);
    answer();
    await settle();
    expect(alsoOut(texts(screen.toJSON() as Node))).toEqual(['3 RDB も出ていきます。']);
    expect(said.mock.calls).toEqual([[expect.stringContaining('3 RDB も出ていきます。')]]);
    await screen.unmount();
    said.mockRestore();
  });
});

describe('A4-J239: a symbol is whatever its contract says', () => {
  const RTL = String.fromCharCode(0x202e);
  it.each([
    ['the line turned around', `${RTL}CDSU`, '3 CDSU も出ていきます。'],
    // (More than one word: in quotes, so that it cannot finish the wallet's own sentence.)
    ['new lines', 'RD\n\n\nB', '3 「RD B」 も出ていきます。'],
    ['nothing', '', '読めないトークンか NFT も出ていきます。'],
    ['nothing that is drawn', `${RTL}\u200b `, '読めないトークンか NFT も出ていきます。'],
  ])('%s', async (_name, symbol, said) => {
    mockSays.symbol = symbol;
    const { above, whole } = await sheet('RDB', [byPermit2('USDC'), send(3)]);
    expect(alsoOut(above)).toEqual([said]);
    expect(whole.join('')).not.toContain(RTL);
  });
});

describe('A4-J240, A4-J243: how much, in the title or in the details: somewhere, and not twice', () => {
  const tx = (own: Name, c: Call): Decoded => {
    const call = { to: TOKENS[own].at, value: 0n, data: c.data((n) => BigInt(n) * 10n ** BigInt(TOKENS[own].decimals)) };
    return withPayee(decodeTransaction(call), call, ME);
  };
  it.each([
    ['a send of a token', 'RDB', send(3), '3 RDB を送りますか？', {}],
    ['a send of what cannot be read', 'UNREAD', send(3), '読めないトークンか NFT を送りますか？', { '番号・量': '3' }],
    ["a send of an NFT's contract", 'NFT', send(3), 'NFT（3 番） を送りますか？', {}],
    ['a move of a token', 'USDC', move(5), '5 USDC を送りますか？', {}],
    ['a move of what cannot be read', 'UNREAD', move(5), '読めないトークンか NFT を送りますか？', { '番号・量': '5' }],
    ["a move of an NFT's contract", 'NFT', move(5), 'NFT（5 番） を送りますか？', {}],
    ['an NFT', 'UNREAD', nft(61), 'NFT（61 番） を送りますか？', {}],
    ['several of one number', 'UNREAD', several(7, 500), 'NFT（7 番を 500 個） を送りますか？', {}],
    ['one number twice in one call', 'UNREAD', kinds([7, 7], 500), 'NFT（7 番を 1000 個） を送りますか？', {}],
    ['two kinds', 'UNREAD', kinds([7, 8], 500), 'NFT 2 種類 を送りますか？', { '番号・量 1': '7・500', '番号・量 2': '8・500' }],
    ['an allowance of a token', 'USDC', approve, 'このサイトに 2 USDC まで使う許可を出しますか？', {}],
    ['an allowance of what cannot be read', 'UNREAD', approve, 'このサイトに 読めないトークンか NFTを動かす許可を出しますか？', { 量: '2' }],
    ['an allowance of an NFT', 'NFT', approve, 'このサイトに NFT（2 番）を動かす許可を出しますか？', {}],
    ['an allowance of everything, of a contract that says it is an NFT\'s', 'NFT', allOf, `このサイトに NFT（${2n ** 256n - 1n} 番）を動かす許可を出しますか？`, { 量: '無制限' }],
  ] as const)('%s', async (_name, own, call, title, rows) => {
    expect(await alone(tx(own, call))).toEqual({ title, rows });
  });

  it('a token whose contract says an empty symbol', async () => {
    mockSays.symbol = '';
    expect(await alone(tx('RDB', send(3)))).toEqual({ title: '読めないトークンか NFT を送りますか？', rows: { '番号・量': '300000000' } });
  });

  it('a signature that sends what cannot be read', async () => {
    const signed = (own: Name): Decoded => ({ kind: 'signed-transfer', token: TOKENS[own].at, from: ME, to: THIEF, amount: 7n, validAfter: 0n, validBefore: 1_999_999_999n, chainId: 1, receive: false }) as Decoded;
    expect(await alone(signed('UNREAD'))).toEqual({ title: '読めないトークンの 引き出し権限を与える 署名をしますか？', rows: { 量: '7' } });
    expect((await alone(signed('USDC'))).rows).toEqual({});
  });
});
