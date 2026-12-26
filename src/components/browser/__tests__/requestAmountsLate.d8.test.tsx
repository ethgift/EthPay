/**
 * What a request puts at stake is read, and what it takes is tried, while its sheet is already up (the owner's decision
 * D8 of 2026-12-24). Until then the swipe takes no finger; what comes then sends the sheet back to its top, makes the
 * swipe wait once more, and is said aloud once, whole. A sheet that is hidden, drawn anew with a fee, or lowered by the
 * owner asks nothing again; and what was read for one request is never on the sheet of another.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useEffect, useState, type ReactElement } from 'react';
import { AccessibilityInfo } from 'react-native';
import { getAddress } from 'viem';

import type { Trial } from '@/core/chain/trial';
import type { Decoded } from '@/core/decode/decode';
import type { SigCheckInput } from '@/core/extensions/sigCheck';
import { bodyOf, carried, detailsOf, E18, f, flow, JPYC, MAX, ME, openDetails, read, requestOf, seen, SERVICE, sheet, USDC, WETH, wordsNow } from '@/test/drawRequest';
import { renderWithTheme } from '@/test/render';
import { COMET } from '@/test/requestMocks';
import type { Deposits } from '@/wallet/holdings';

import { ARM_MS } from '../RequestSheet';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

/** Every read that was asked for: it is answered when the test says so. */
type Answer = bigint | null | Deposits;
const mockReads: { what: string; answer: (a: Answer) => void }[] = [];
jest.mock('@/wallet/holdings', () => {
  const ask = (what: string) => (n: { id: string }, ...[owner, at]: string[]) => new Promise((answer) => mockReads.push({ what: `${what} ${n.id} ${at ?? owner}`, answer }));
  const balanceNow = ask('balance');
  // (The app's own tokens: one request for all of them, answered here one by one.)
  const balancesNow = async (n: { id: string }, owner: string, tokens: string[]) => new Map(await Promise.all(tokens.map(async (t) => [t.toLowerCase(), await balanceNow(n, owner, t)] as const)));
  return { balanceNow, balancesNow, nftsNow: ask('nfts'), depositsFor: ask('deposits'), tokenLent: ask('lent') };
});
// The owner's own AI: what it would be sent.
const mockSent: SigCheckInput[] = [];
jest.mock('../AiCheck', () => ({ AI_PANEL_LABEL: '', useSigCheckAvailable: () => 'An AI', AiCheckPanel: () => null, AiCheckBox: ({ input }: { input: SigCheckInput }) => (mockSent.push(input), null) }));

const mockScrollTo = jest.fn();
jest.mock('react-native-gesture-handler', () => {
  const real = jest.requireActual('react-native-gesture-handler');
  const React = jest.requireActual('react');
  const { ScrollView } = jest.requireActual('react-native');
  return {
    ...real,
    ScrollView: ({ ref, ...props }: { ref?: unknown }) => {
      React.useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }));
      return React.createElement(ScrollView, props);
    },
  };
});

// A public development address, no real funds.
const WHO = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const NO_MARKET: Deposits = { kind: 'unknown' };
const M = 10n ** 6n;
const TO = ['使えるようになる相手', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'];
const BOX = 'この相手が、いつでも全部を動かせるようになります。これから入る USDC も同じです。';
const all = read(USDC, f('approve', WHO, MAX));
/** Of a token that the app does not bring itself two things are read: how much of it there is, and whether it is a market of Compound III. */
const stranger = read(COMET, f('approve', WHO, MAX));
const claim = read(SERVICE, f('claim'));

let mockDraw: ((next: ReactElement) => void) | null = null;
function Host({ first }: { first: ReactElement }) {
  const [ui, setUi] = useState(first);
  useEffect(() => {
    mockDraw = setUi;
  }, []);
  return ui;
}
const show = async (first: ReactElement) => {
  await renderWithTheme(<Host first={first} />);
  await layOut();
};
const redraw = (next: ReactElement) => act(async () => mockDraw!(next));
const swipe = () => screen.getByLabelText(/^スワイプで/);
const usable = () => !swipe().props['aria-disabled'];
const layOut = () => act(async () => void fireEvent(swipe(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 340, height: 72 } } }));
const pass = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
const answer = (i: number, a: Answer) => act(async () => mockReads[i].answer(a));
const title = () => bodyOf(wordsNow())[0];
const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
const queued = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockImplementation(() => {});
/** The request as it comes anew with each fee. */
const again = (d: Decoded, trial?: Trial | null, more?: Parameters<typeof requestOf>[3], key = 1) => sheet(requestOf({ ...d } as Decoded, true, trial, more), key);

beforeEach(() => {
  mockReads.length = 0;
  mockSent.length = 0;
  mockScrollTo.mockClear();
  said.mockClear();
  queued.mockClear();
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
});
afterEach(() => jest.useRealTimers());

describe('what an allowance reaches, read while its sheet is up', () => {
  it('the swipe waits for all of it, then for 0.7 s; the sheet is back at its top; it is said aloud once, whole', async () => {
    await show(again(stranger));
    await pass(2 * ARM_MS);
    expect(mockReads.map((r) => r.what)).toEqual([`balance ethereum ${COMET}`, `deposits ethereum ${COMET}`]);
    expect([title(), usable()]).toEqual(['あなたの\n… cUSDCv3\nの送金許可を相手に与えますか？', false]);
    mockScrollTo.mockClear();
    // One of the two: still nothing to be said, and nothing to be swiped.
    await answer(0, 1250n * M);
    await pass(2 * ARM_MS);
    expect([usable(), said.mock.calls]).toEqual([false, []]);
    await answer(1, NO_MARKET);
    expect(bodyOf(wordsNow())).toEqual(['あなたの\n1,250 cUSDCv3\nの送金許可を相手に与えますか？', ...TO, BOX.replace('USDC', 'cUSDCv3'), 'スワイプで許可する']);
    expect(mockScrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 0 }));
    expect(said.mock.calls).toEqual([[expect.stringMatching(/1,250 cUSDCv3\s*の送金許可を相手に与えますか？この相手が、いつでも全部を/)]]);
    expect(usable()).toBe(false);
    await pass(ARM_MS - 50);
    expect(usable()).toBe(false);
    await pass(50);
    expect(usable()).toBe(true);
  });

  it('of a token that the app brings itself: only how much of it there is', async () => {
    await show(again(all));
    await pass(2 * ARM_MS);
    expect(mockReads.map((r) => r.what)).toEqual([`balance ethereum ${USDC}`]);
    expect([title(), usable()]).toEqual(['あなたの\n… USDC\nの送金許可を相手に与えますか？', false]);
    await answer(0, 1250n * M);
    expect(bodyOf(wordsNow())).toEqual(['あなたの\n1,250 USDC\nの送金許可を相手に与えますか？', ...TO, BOX, 'スワイプで許可する']);
    expect(usable()).toBe(false);
    await pass(ARM_MS);
    expect(usable()).toBe(true);
  });

  it('a fee, the details: nothing is asked again, nothing is said again, and the sheet stays where it is', async () => {
    await show(again(all));
    await answer(0, 1250n * M);
    await pass(2 * ARM_MS);
    mockScrollTo.mockClear();
    said.mockClear();
    await redraw(again(all, undefined, { fee: { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 15n, likelyFee: 10n ** 15n } }));
    await act(async () => void fireEvent.press(screen.getByText('くわしく見る・上限を決める')));
    expect([mockReads.length, said.mock.calls.length, mockScrollTo.mock.calls.length, usable()]).toEqual([1, 0, 0, true]);
    expect(title()).toContain('1,250 USDC');
  });

  it('hidden while something else is in front (D119), and back: what was read is there, and not asked again', async () => {
    await show(again(all));
    await answer(0, 1250n * M);
    await redraw(sheet(requestOf(all, true), 1, { hidden: true }));
    expect(screen.queryByRole('header')).toBeNull();
    await redraw(again(all));
    expect(title()).toContain('1,250 USDC');
    expect(mockReads).toHaveLength(1);
    // Also when it was hidden before all of it had come.
    await redraw(sheet(requestOf(read(JPYC, f('approve', WHO, MAX)), true), 2, { hidden: true }));
    await answer(1, 7n * E18);
    await redraw(again(read(JPYC, f('approve', WHO, MAX)), undefined, undefined, 2));
    expect(title()).toBe('あなたの\n7 JPYC\nの送金許可を相手に与えますか？');
    expect(mockReads).toHaveLength(2);
  });

  it('the next request comes while this one is still read: what comes late is not on its sheet', async () => {
    await show(again(stranger));
    await redraw(again(read(JPYC, f('approve', WHO, MAX)), undefined, undefined, 2));
    expect(mockReads.map((r) => r.what).slice(2)).toEqual([`balance ethereum ${JPYC}`]);
    await answer(0, 1250n * M);
    await answer(1, { kind: 'known', amounts: [{ symbol: 'WETH', decimals: 18, amount: E18 }], unnamed: 0 });
    expect(title()).toBe('あなたの\n… JPYC\nの送金許可を相手に与えますか？');
    expect(usable()).toBe(false);
    await answer(2, 7n * E18);
    expect(title()).toBe('あなたの\n7 JPYC\nの送金許可を相手に与えますか？');
  });
  it('nor does it take away what was read for the next one', async () => {
    await show(again(all));
    await redraw(again(read(JPYC, f('approve', WHO, MAX)), undefined, undefined, 2));
    await answer(1, 7n * E18);
    await answer(0, 1250n * M);
    expect(title()).toBe('あなたの\n7 JPYC\nの送金許可を相手に与えますか？');
    await layOut();
    await pass(ARM_MS);
    expect(usable()).toBe(true);
  });

  // The title of this one never changes: what is read is in the box alone.
  it('in a call that someone else carries out: the top of the sheet, the wait and the words aloud, all the same', async () => {
    await show(sheet(requestOf(carried(USDC, f('approve', WHO, MAX)), false)));
    await pass(2 * ARM_MS);
    expect(usable()).toBe(false);
    mockScrollTo.mockClear();
    await answer(0, 1250n * M);
    expect(mockScrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 0 }));
    expect(said.mock.calls).toEqual([[expect.stringContaining('USDC を全部（今は 1,250）、0x3C44 ・・ 93BC が使えるようにする')]]);
    expect(usable()).toBe(false);
    await pass(ARM_MS);
    expect(usable()).toBe(true);
  });

  it('found to be a market of Compound III: the words of that right, said aloud', async () => {
    await show(again(stranger));
    await pass(2 * ARM_MS);
    await answer(0, 5n * M);
    await answer(1, { kind: 'known', amounts: [{ symbol: 'WETH', decimals: 18, amount: (32n * E18) / 10n }], unnamed: 0 });
    expect(title()).toBe('預けてある\n3.2 WETH\nの引き出し許可を相手に与えますか？');
    expect(said).toHaveBeenCalledTimes(1);
    expect(said.mock.calls[0][0]).toMatch(/3\.2 WETH[^]*引き出せるようになります/);
    expect(screen.queryByText(/上限を決める/)).toBeNull();
  });
});

describe('the owner lowers the amount', () => {
  it('the sheet speaks of that amount alone; cleared, of all of it again; nothing is asked anew', async () => {
    await show(again(all));
    await answer(0, 1250n * M);
    await act(async () => void fireEvent.press(screen.getByText('くわしく見る・上限を決める')));
    const field = () => screen.getByLabelText('許可する量（USDC）');
    await act(async () => void fireEvent.changeText(field(), '20'));
    expect(title()).toBe('このサイトに\n20 USDC まで使う許可を出しますか？');
    expect(wordsNow().join()).not.toMatch(/1,250|これから入る/);
    // It stays red, as the site asked for all of it.
    expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();
    await act(async () => void fireEvent.changeText(field(), ''));
    expect(title()).toBe('あなたの\n1,250 USDC\nの送金許可を相手に与えますか？');
    expect(mockReads).toHaveLength(1);
  });
});

describe('numbers that a contract makes up', () => {
  const withBalance = async (balance: bigint) => {
    await show(again(all));
    await answer(0, balance);
    const closed = wordsNow();
    await openDetails();
    return { closed, open: wordsNow() };
  };
  it('one that no title can hold: that it is very large, and every digit in くわしく見る; never a smaller number', async () => {
    const x = await withBalance(2n ** 127n);
    expect(x.closed.join()).toContain('とても大きな数の USDC');
    expect(x.closed.join()).not.toMatch(/\d,\d{3}/);
    expect(detailsOf(x)).toContainEqual(['正確な量（USDC）', '170,141,183,460,469,231,731,687,303,715,884.105728']);
  });
  it('one that nobody can have (78 digits): not known', async () => {
    const x = await withBalance(MAX);
    expect(bodyOf(x.closed)).toEqual(['あなたの\nUSDC 全部\nの送金許可を相手に与えますか？', ...TO, `今の残高は分かりません。${BOX}`, 'スワイプで許可する']);
  });
});

describe('a transaction that is tried while its sheet is up', () => {
  const trial = seen({ out: [flow(USDC, 'USDC', 100n * M, 6)], in: [flow(WETH, 'WETH', (3n * E18) / 100n)] });
  it('the swipe waits; then the amounts, the top of the sheet, 0.7 s, and the words aloud once, with the row', async () => {
    await show(again(claim, null));
    await pass(2 * ARM_MS);
    expect([title(), usable()]).toEqual(['このサイトの操作を実行しますか？', false]);
    mockScrollTo.mockClear();
    await redraw(again(claim, trial));
    expect(title()).toBe('サイトの操作で\n100 USDC 出ていく見込みです');
    expect(mockScrollTo).toHaveBeenCalled();
    expect(usable()).toBe(false);
    await pass(ARM_MS);
    expect(usable()).toBe(true);
    await redraw(again(claim, { ...trial } as Trial, { feeFailed: true }));
    expect(said.mock.calls).toEqual([[expect.stringMatching(/100 USDC 出ていく見込みです。入ってくる見込み：0\.03 WETH。送る前に試した結果です。/)]]);
  });
  it('a title that is no question ends before the row begins, of coin that is sent along too', async () => {
    const paid = read(SERVICE, f('claim'), E18);
    await show(again(paid, null));
    await pass(2 * ARM_MS);
    await redraw(again(paid, seen({ out: [flow(null, 'ETH', E18)], in: [flow(WETH, 'WETH', E18)] })));
    expect(said.mock.calls).toEqual([[expect.stringMatching(/1 ETH 出ていきます。入ってくる見込み：1 WETH。/)]]);
  });
  it('under a title of its own the swipe waits too, though nothing says so', async () => {
    const right = read(SERVICE, f('setAuthorization', WHO, true));
    await show(again(right, null));
    await pass(2 * ARM_MS);
    expect(usable()).toBe(false);
    await redraw(again(right, seen()));
    await pass(ARM_MS);
    expect(usable()).toBe(true);
  });
  it('what comes in is in a row alone there: it is a change like any other', async () => {
    const right = read(SERVICE, f('setAuthorization', WHO, true));
    await show(again(right, null));
    await pass(2 * ARM_MS);
    mockScrollTo.mockClear();
    await redraw(again(right, seen({ in: [flow(WETH, 'WETH', (3n * E18) / 100n)] })));
    expect(mockScrollTo).toHaveBeenCalled();
    expect(said.mock.calls).toEqual([[expect.stringContaining('入ってくる見込み：0.03 WETH。')]]);
  });
  it('found to pay somebody else while it is still being tried: said once, when that is known too', async () => {
    const red = { ...(claim as Extract<Decoded, { kind: 'contract-call' }>), redFlag: 'payee', payee: WHO } as Decoded;
    await show(again(claim, null));
    await pass(2 * ARM_MS);
    await redraw(again(red, null));
    expect(said).not.toHaveBeenCalled();
    await redraw(again(red, trial));
    expect(said.mock.calls).toEqual([[expect.stringMatching(/100 USDC 出ていく見込みです[^]*受け取り先があなたではありません。/)]]);
  });
  it('each row is one element for a screen reader', async () => {
    await show(again(claim, trial));
    const rows = screen.getAllByTestId('amount-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].props.accessible).toBe(true);
    expect(rows[0]).toHaveTextContent(/入ってくる見込み\s*0\.03 WETH/);
  });
});

describe('up again after the yes, with something worse', () => {
  const CHANGED = 'さっき見せた内容から変わったので、まだ送っていません。もう一度確かめてください。';
  const worse = seen({ out: [flow(USDC, 'USDC', 900n * M, 6)] });
  it('says so right under the title, and nowhere else; the swipe waits as on a new sheet', async () => {
    await show(again(claim, seen({ out: [flow(USDC, 'USDC', 100n * M, 6)] })));
    await pass(ARM_MS);
    expect(usable()).toBe(true);
    // As the browser does it: away after the yes, and up again under a new number.
    await redraw(sheet(requestOf(claim, true), 1, { hidden: true }));
    await redraw(again(claim, worse, { changed: true }, 2));
    expect(wordsNow().slice(0, 3)).toEqual(['サイトの操作で\n900 USDC 出ていく見込みです', CHANGED, 'app.example からの依頼']);
    expect(wordsNow().filter((l) => l === CHANGED)).toHaveLength(1);
    expect(usable()).toBe(false);
    // Heard, once: by VoiceOver after what it is reading, by TalkBack as a region that has come.
    expect(queued.mock.calls).toEqual([[CHANGED, { queue: true }]]);
    expect(screen.getByTestId('changed').props.accessibilityLiveRegion).toBe('polite');
    expect(said).not.toHaveBeenCalled();
    await layOut();
    await pass(ARM_MS);
    expect(usable()).toBe(true);
  });
  it('the owner’s own AI is told so', async () => {
    const raw = { method: 'eth_sendTransaction', tx: { to: SERVICE, value: 0n, data: f('claim') } } as const;
    await show(again(claim, worse, { raw }));
    expect(mockSent.at(-1)!.changed).toBeUndefined();
    await redraw(again(claim, worse, { raw, changed: true }, 2));
    expect(mockSent.at(-1)!.changed).toBe(true);
  });
});

it('nothing that was read or tried goes to the owner’s AI: the request as it was decoded, and no amount of theirs', async () => {
  const market = read(COMET, f('approve', WHO, MAX));
  const raw = { method: 'eth_sendTransaction', tx: { to: COMET, value: 0n, data: f('approve', WHO, MAX) } } as const;
  await show(again(market, undefined, { raw }));
  await answer(0, 1234n * M);
  await answer(1, { kind: 'known', amounts: [{ symbol: 'WETH', decimals: 18, amount: (32n * E18) / 10n }], unnamed: 0 });
  expect(title()).toContain('3.2 WETH');
  const sent = mockSent.at(-1)!;
  expect(sent.decoded).toEqual(market);
  expect(sent.self).toBe(ME);
  const words = JSON.stringify(sent, (_, v) => (typeof v === 'bigint' ? `${v}` : v));
  expect(words).not.toMatch(/1234|3200000000000000000|WETH|3\.2/);
});
