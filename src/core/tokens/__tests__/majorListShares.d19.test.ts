/**
 * The owner's decision D19 of 2026-12-24 (audit A4-I34): a share token of which one is far from one share is not on the
 * list of major tokens. Robinhood Chain's keep the number of tokens when a share is split; the app shows that number and
 * says nothing of shares, so 8 SNDK sent for 8 shares were 64. Three left the list, and the script that makes the list
 * leaves such ones out by itself (scripts/token-list-shares.mjs, token-list-check.js: sharesPerToken).
 */
import type { NetworkId } from '../../chain/networks';
import COLOURS from '../majorColours.json';
import { MAJOR_ICONS } from '../majorIcons';
import { majorTokens } from '../majorList';

type Row = { address: string; symbol: string; name: string };
type Question = { token: Row; functionName: string; args?: bigint[] };
type Check = {
  sharesPerToken(now: bigint | null, next: bigint | null): string | null;
  shareQuestions(network: string, tokens: Row[]): Question[];
  readShares(network: string, questions: Question[], answers: (bigint | null)[]): { off: Map<string, string>; silent: string[] };
};
const { sharesPerToken, shareQuestions, readShares } = jest.requireActual('../../../../scripts/token-list-check.js') as Check;
const { existsSync, readFileSync } = jest.requireActual('fs') as { existsSync(path: string): boolean; readFileSync(path: string, as: 'utf8'): string };
const { execFileSync } = jest.requireActual('child_process') as { execFileSync(file: string, args: string[], o: { encoding: 'utf8' }): string };

/** A multiplier as the contract gives it, from thousandths. */
const x = (thousandths: number) => BigInt(thousandths) * 10n ** 15n;

describe('D19: one token that is not one share', () => {
  it.each([
    ['SNDK', '0xB90A19fF0Af67f7779afF50A882A9CfF42446400'],
    ['CRWD', '0xea72Ecca2d0f6bFA1394DBBCff85b52CD4233931'],
    ['SOXX', '0x75742c18BC1f1C5c5f448f4C9D9C6F66dafAAa38'],
  ])('%s is not on the list, nor is its picture carried', (symbol, address) => {
    const list = majorTokens('custom:4663');
    expect(list.filter((t) => t.symbol === symbol || t.address === address)).toEqual([]);
    const key = `robinhood:${address.toLowerCase()}`;
    expect(Object.keys(MAJOR_ICONS)).not.toContain(key);
    expect(Object.keys(COLOURS)).not.toContain(key);
    expect(existsSync(`assets/tokens/list/robinhood/${address.toLowerCase()}.webp`)).toBe(false);
  });

  it('the other shares stay (the owner’s decision of 2026-12-16), and Arbitrum’s, which count in shares', () => {
    expect(majorTokens('custom:4663').map((t) => t.symbol)).toEqual(expect.arrayContaining(['AAPL', 'EWY', 'TSLA']));
    expect(majorTokens('custom:42161').map((t) => t.symbol)).toEqual(expect.arrayContaining(['AAPLx', 'CRWDx', 'NFLXx']));
  });
});

describe('the script that makes the list', () => {
  it.each([
    ['one share', x(1000), x(1000), null],
    ['dividends put back into it', x(1077), x(1077), null],
    ['a tenth over', x(1100), x(1100), null],
    ['a little more than a tenth over', x(1101), x(1101), '1.101'],
    ['a tenth under', x(900), x(900), null],
    ['a little less', x(899), x(899), '0.899'],
    ['a split, eight for one', x(8000), x(8000), '8'],
    ['shares put together, one for ten', x(100), x(100), '0.1'],
    ['nothing', 0n, 0n, '0'],
    ['a split to come', x(1000), x(8000), '8'],
    ['a contract without such a number', null, null, null],
    ['one without the number to come', x(4000), null, '4'],
  ])('%s', (_, now, next, said) => {
    expect(sharesPerToken(now, next)).toBe(said);
  });

  it('says it in few digits', () => {
    expect(sharesPerToken(3_004_572_590_126_348_700n, null)).toBe('3.005');
  });

  const rows = (network: NetworkId): Row[] => majorTokens(network).map(({ address, symbol, name }) => ({ address, symbol, name }));
  /** The answers of tokens of which one is a share, with some that are another number, or none (null). */
  const answered = (questions: Question[], other: Record<string, bigint | null> = {}) => questions.map(({ token }) => (token.symbol in other ? other[token.symbol] : x(1000)));

  it('asks all of Robinhood Chain’s, the wrapped xStocks of Arbitrum, and no other network’s: old tokens of Ethereum use up all the gas on it', () => {
    const robinhood = rows('custom:4663');
    const asked = shareQuestions('robinhood', robinhood);
    expect(asked.map((q) => `${q.token.symbol} ${q.functionName}`)).toEqual(robinhood.flatMap((t) => [`${t.symbol} uiMultiplier`, `${t.symbol} newUIMultiplier`]));
    const wrapped = shareQuestions('arbitrum', rows('custom:42161'));
    expect(wrapped).toHaveLength(52);
    expect(wrapped.every((q) => /^w.+x$/.test(q.token.symbol) && q.functionName === 'convertToAssets' && q.args?.[0] === x(1000))).toBe(true);
    for (const id of ['ethereum', 'polygon', 'base'] as const) {
      expect(rows(id).length).toBeGreaterThan(5);
      expect([id, shareQuestions(id, rows(id))]).toEqual([id, []]);
    }
  });

  it('leaves out what is far from a share, and names what has no such number', () => {
    const asked = shareQuestions('robinhood', rows('custom:4663'));
    const { off, silent } = readShares('robinhood', asked, answered(asked, { AAPL: x(8000), EWY: x(1077), USDG: null, WETH: null }));
    expect([...off]).toEqual([[asked.find((q) => q.token.symbol === 'AAPL')!.token.address, '8']]);
    expect(silent).toEqual(['USDG', 'WETH']);
    // One wrapped before its share was split, four for one.
    const wrapped = shareQuestions('arbitrum', rows('custom:42161'));
    expect([...readShares('arbitrum', wrapped, answered(wrapped, { wCRWDx: x(4000) })).off.values()]).toEqual(['4']);
  });

  it('stops where most say nothing: it is not the tokens that are read wrongly then', () => {
    const asked = shareQuestions('robinhood', rows('custom:4663'));
    expect(() => readShares('robinhood', asked, asked.map(() => null))).toThrow('did not say how many shares one is');
  });

  // The script itself, in Node, as it is run (an ES module), with a made-up node behind the library that reads the chain.
  it('goes on only with an answer: a node that fails, or is cut short, stops it', () => {
    const said = execFileSync(process.execPath, ['--input-type=module', '-e', String.raw`
      import { createPublicClient, custom, decodeFunctionData, encodeAbiParameters, encodeFunctionResult, multicall3Abi } from 'viem';
      import { robinhood } from 'viem/chains';
      import { notOneShare } from './scripts/token-list-shares.mjs';
      const ONE = 10n ** 18n;
      const tokens = [['AAPL', '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9'], ['SNDK', '0xB90A19fF0Af67f7779afF50A882A9CfF42446400']].map(([symbol, address]) => ({ symbol, name: symbol, address }));
      const word = (n) => ({ success: true, returnData: encodeAbiParameters([{ type: 'uint256' }], [n]) });
      const none = { success: false, returnData: '0x' };
      const all = (one) => (calls) => encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: calls.map((_, i) => one(i < 2 ? 'AAPL' : 'SNDK')) });
      const nodes = {
        'a share each': all(() => word(ONE)),
        'one is eight': all((s) => word(s === 'SNDK' ? 8n * ONE : ONE)),
        'one has no such number': all((s) => (s === 'SNDK' ? none : word(ONE))),
        'none has': all(() => none),
        'it fails': () => { throw new Error('limit exceeded'); },
        'nothing comes back': () => '0x',
        'cut short': (calls) => all(() => word(ONE))(calls.slice(1)),
      };
      for (const [name, answer] of Object.entries(nodes)) {
        const request = async ({ params }) => answer(decodeFunctionData({ abi: multicall3Abi, data: params[0].data }).args[0]);
        const client = createPublicClient({ chain: robinhood, transport: custom({ request }, { retryCount: 0 }) });
        const says = await notOneShare(client, { id: 'robinhood' }, tokens).then(({ off, silent }) => 'out: ' + [...off.values()].join() + ', silent: ' + silent.join(), () => 'stops');
        console.log(name + ': ' + says);
      }
    `], { encoding: 'utf8' });
    expect(said.trim().split('\n')).toEqual([
      'a share each: out: , silent: ',
      'one is eight: out: 8, silent: ',
      'one has no such number: out: , silent: SNDK',
      'none has: stops',
      'it fails: stops',
      'nothing comes back: stops',
      'cut short: stops',
    ]);
  });

  it('is asked before anything is written', () => {
    const script = readFileSync('scripts/token-list.mjs', 'utf8');
    const asked = script.indexOf('await notOneShare(client, network, kept)');
    expect(asked).toBeGreaterThan(0);
    expect(asked).toBeLessThan(script.indexOf('rmSync(dir'));
    expect(script).toContain('!refused.has(t.address) && !shares.off.has(t.address)');
  });
});
