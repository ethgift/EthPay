/**
 * Audit A3-M1: whose the V3 positions are that a site's call adds to, asked of every RPC of the network side by side.
 */
import { concat, ContractFunctionRevertedError, getAddress, HttpRequestError, parseAbi, type Address, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import type { PositionCheck } from '@/core/decode/payee';

import { positionOwners } from '../positionRead';

const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const NPM = getAddress('0xC36442b4a4522E871399CD717aBDD847Ab11FE88');
const SWAP02 = getAddress('0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45');

type Read = { address: Address; functionName: string; args?: readonly unknown[] };
const mockRpcs: { answers: ((r: Read) => Promise<unknown>)[]; asked: Read[] } = { answers: [], asked: [] };
jest.mock('@/wallet/opinions', () => ({
  opinions: () =>
    mockRpcs.answers.map((answer) => ({
      readContract: (r: Read) => {
        mockRpcs.asked.push(r);
        return answer(r);
      },
    })),
}));

const net = NETWORKS.ethereum;
const direct: PositionCheck[] = [{ tokenId: 7n, via: NPM, router: false }];
const owners = (map: Record<string, Address>) => async (r: Read) => {
  if (r.functionName === 'positionManager') return NPM;
  const o = map[String(r.args?.[0])];
  if (!o) throw new Error('ERC721: invalid token ID');
  return o;
};
const never = () => new Promise<never>(() => {});

beforeEach(() => {
  mockRpcs.answers = [];
  mockRpcs.asked = [];
});

describe('A4-J123: a lock that something is added to (a call whose name is a plain one)', () => {
  const lock: PositionCheck[] = [{ tokenId: 7n, via: NPM, router: false, soft: true }];
  const reverted = () => Promise.reject(new ContractFunctionRevertedError({ abi: parseAbi(['function ownerOf(uint256) view returns (address)']), functionName: 'ownerOf' }));
  it('somebody else’s is named; the owner’s own is not', async () => {
    mockRpcs.answers = [owners({ 7: ME }), owners({ 7: THIEF })];
    await expect(positionOwners(net, lock, ME)).resolves.toEqual({ kind: 'other', owner: THIEF });
    mockRpcs.answers = [owners({ 7: ME }), owners({ 7: ME })];
    await expect(positionOwners(net, lock, ME)).resolves.toEqual({ kind: 'mine' });
  });
  it('a contract that knows no owners, or a lock that is not there: the call stays as it was read; nobody who says anything: not known (A4-J174)', async () => {
    const none = getAddress('0x0000000000000000000000000000000000000000');
    const down = () => Promise.reject(new HttpRequestError({ url: 'https://rpc.example' }));
    for (const answers of [[reverted, reverted], [owners({ 7: none })], [reverted, down]]) {
      mockRpcs.answers = answers;
      await expect(positionOwners(net, lock, ME)).resolves.toEqual({ kind: 'mine' });
    }
    // (Only because nobody answered: the sheet says so, A4-J179.)
    for (const answers of [[down, down], [never], []]) {
      mockRpcs.answers = answers;
      await expect(positionOwners(net, lock, ME, 20)).resolves.toEqual({ kind: 'unknown', silent: true });
    }
    // A router of the same kind that names no positions contract is no such router.
    mockRpcs.answers = [reverted];
    await expect(positionOwners(net, [{ ...lock[0], via: THIEF, router: true }], ME)).resolves.toEqual({ kind: 'mine' });
    // Beside a position that is asked about in earnest, no word is no yes.
    mockRpcs.answers = [reverted];
    await expect(positionOwners(net, [...lock, ...direct], ME)).resolves.toEqual({ kind: 'unknown' });
  });
});

describe('A3-M1 positionOwners', () => {
  it("the owner's own: mine, asked of the positions contract", async () => {
    mockRpcs.answers = [owners({ 7: ME }), owners({ 7: ME }), owners({ 7: ME })];
    await expect(positionOwners(net, direct, ME)).resolves.toEqual({ kind: 'mine' });
    expect(mockRpcs.asked[0]).toMatchObject({ address: NPM, functionName: 'ownerOf', args: [7n] });
  });

  it("someone else's: that owner, from any one RPC", async () => {
    mockRpcs.answers = [owners({ 7: ME }), owners({ 7: THIEF }), owners({ 7: ME })];
    await expect(positionOwners(net, direct, ME)).resolves.toEqual({ kind: 'other', owner: THIEF });
  });

  it("several positions: one that is not the owner's is enough", async () => {
    mockRpcs.answers = [owners({ 7: ME, 8: THIEF })];
    await expect(positionOwners(net, [...direct, { tokenId: 8n, via: NPM, router: false }], ME)).resolves.toEqual({ kind: 'other', owner: THIEF });
  });

  it("through SwapRouter02: at the positions contract the app knows it has; through any other router, the router's positionManager() first", async () => {
    mockRpcs.answers = [owners({ 9: ME })];
    await expect(positionOwners(net, [{ tokenId: 9n, via: SWAP02, router: true }], ME)).resolves.toEqual({ kind: 'mine' });
    expect(mockRpcs.asked.map((r) => [r.address, r.functionName])).toEqual([[NPM, 'ownerOf']]);
    mockRpcs.asked = [];
    await expect(positionOwners(net, [{ tokenId: 9n, via: THIEF, router: true, soft: true }], ME)).resolves.toEqual({ kind: 'mine' });
    expect(mockRpcs.asked.map((r) => [r.address, r.functionName])).toEqual([
      [THIEF, 'positionManager'],
      [NPM, 'ownerOf'],
    ]);
  });

  it('A4-J176: asked at the same time: two positions, at an RPC that needs two seconds for each answer', async () => {
    jest.useFakeTimers();
    try {
      const slow = (map: Record<string, Address>) => (r: Read) => new Promise<unknown>((resolve) => setTimeout(() => resolve(owners(map)(r)), 2000));
      mockRpcs.answers = [slow({ 7: ME, 8: ME })];
      const said = positionOwners(net, [...direct, { tokenId: 8n, via: SWAP02, router: true }], ME);
      await jest.advanceTimersByTimeAsync(2000);
      await expect(said).resolves.toEqual({ kind: 'mine' });
      // Everyone who has one is named still.
      mockRpcs.answers = [slow({ 7: THIEF, 8: NPM })];
      const others = positionOwners(net, [...direct, { tokenId: 8n, via: NPM, router: false }], ME);
      await jest.advanceTimersByTimeAsync(2000);
      await expect(others).resolves.toEqual({ kind: 'other', owner: THIEF, more: [NPM] });
    } finally {
      jest.useRealTimers();
    }
  });

  it('no answer, a position that does not exist, or no RPC: unknown (red)', async () => {
    mockRpcs.answers = [async () => Promise.reject(new Error('down')), owners({})];
    await expect(positionOwners(net, direct, ME)).resolves.toEqual({ kind: 'unknown' });
    mockRpcs.answers = [];
    await expect(positionOwners(net, direct, ME)).resolves.toEqual({ kind: 'unknown', silent: true });
  });

  it('one RPC failing while another says mine: mine; none answering in time: unknown', async () => {
    mockRpcs.answers = [async () => Promise.reject(new Error('down')), owners({ 7: ME })];
    await expect(positionOwners(net, direct, ME)).resolves.toEqual({ kind: 'mine' });
    mockRpcs.answers = [never, never];
    await expect(positionOwners(net, direct, ME, 20)).resolves.toEqual({ kind: 'unknown', silent: true });
    // An empty answer is one: there is no such contract, so it is not that nobody could be reached (A4-J179).
    mockRpcs.answers = [never, async () => Promise.reject(new Error('0x'))];
    await expect(positionOwners(net, direct, ME, 20)).resolves.toEqual({ kind: 'unknown' });
  });
});

describe('A4-J233: one position of several has an answer, another has none', () => {
  const SITE = getAddress('0x5e5e000000000000000000000000000000005e5e');
  const two: PositionCheck[] = [...direct, { tokenId: 8n, via: NPM, router: false }];
  const limited = () => Promise.reject(new HttpRequestError({ url: 'https://rpc.example', status: 429 }));
  const noSuch = () => Promise.reject(new ContractFunctionRevertedError({ abi: parseAbi(['function ownerOf(uint256) view returns (address)']), functionName: 'ownerOf' }));
  /** One RPC: of 7 it says `first`, of 8 `second`, that after `later` ms. */
  const rpc = (first: () => Promise<unknown>, second: () => Promise<unknown>, later = 0) => async (r: Read) => {
    if (String(r.args?.[0]) === '7') return first();
    if (later) await new Promise((resolve) => setTimeout(resolve, later));
    return second();
  };
  const says = (a: Address) => async () => a;

  it.each([
    ['over a limit', limited],
    ['never', never],
    ['no such position, which the site may make before the call', noSuch],
  ])('%s: whoever is known is named, and that others may receive is not left out', async (_, second) => {
    mockRpcs.answers = [rpc(says(THIEF), second), rpc(says(THIEF), second), rpc(limited, second)];
    await expect(positionOwners(net, two, ME, 20)).resolves.toEqual({ kind: 'other', owner: THIEF, open: true });
  });

  it('another RPC that knows the second is waited for, also when the first calls it the owner’s', async () => {
    for (const second of [limited, says(ME)]) {
      mockRpcs.answers = [rpc(says(THIEF), second), rpc(says(THIEF), says(SITE), 10)];
      await expect(positionOwners(net, two, ME, 500)).resolves.toEqual({ kind: 'other', owner: THIEF, more: [SITE] });
    }
    // Everyone is known: at once, though another RPC never answers.
    mockRpcs.answers = [never, rpc(says(THIEF), says(SITE))];
    await expect(positionOwners(net, two, ME, 60_000)).resolves.toEqual({ kind: 'other', owner: THIEF, more: [SITE] });
  });

  it('the second is the owner’s: said by two, or by the only one that answered; by one that another says no to, it is not', async () => {
    mockRpcs.answers = [rpc(says(THIEF), says(ME)), rpc(limited, says(ME)), noSuch];
    await expect(positionOwners(net, two, ME, 20)).resolves.toEqual({ kind: 'other', owner: THIEF });
    mockRpcs.answers = [rpc(says(THIEF), says(ME)), limited, never];
    await expect(positionOwners(net, two, ME, 20)).resolves.toEqual({ kind: 'other', owner: THIEF });
    mockRpcs.answers = [rpc(says(THIEF), says(ME)), rpc(limited, noSuch)];
    await expect(positionOwners(net, two, ME, 20)).resolves.toEqual({ kind: 'other', owner: THIEF, open: true });
  });

  it('nobody else named: each one is settled by itself, and one that is not leaves the call unread', async () => {
    mockRpcs.answers = [rpc(says(ME), limited), rpc(limited, says(ME))];
    await expect(positionOwners(net, two, ME, 20)).resolves.toEqual({ kind: 'mine' });
    mockRpcs.answers = [rpc(says(ME), limited), rpc(says(ME), never)];
    await expect(positionOwners(net, two, ME, 20)).resolves.toEqual({ kind: 'unknown', silent: true });
    mockRpcs.answers = [rpc(says(ME), noSuch), rpc(says(ME), says(ME)), rpc(says(ME), noSuch)];
    await expect(positionOwners(net, two, ME, 20)).resolves.toEqual({ kind: 'unknown' });
  });
});

describe('A4-I130: "no such position" is an answer, and one RPC alone does not outweigh it', () => {
  // The next number of the counter: made by an attacker just before the owner's transaction.
  const notMade = async () => Promise.reject(new ContractFunctionRevertedError({ abi: parseAbi(['function ownerOf(uint256) view returns (address)']), functionName: 'ownerOf', message: 'execution reverted' }));
  const down = async () => Promise.reject(new Error('down'));

  it('one says mine, another that there is none: unknown (red), whatever the third', async () => {
    for (const third of [notMade, down, never]) {
      mockRpcs.answers = [owners({ 7: ME }), notMade, third];
      await expect(positionOwners(net, direct, ME, 20)).resolves.toEqual({ kind: 'unknown' });
    }
  });

  it('two say mine: mine, though the third has not seen the position yet', async () => {
    mockRpcs.answers = [notMade, owners({ 7: ME }), owners({ 7: ME })];
    await expect(positionOwners(net, direct, ME)).resolves.toEqual({ kind: 'mine' });
  });

  it('only one answers at all: its word, as before', async () => {
    mockRpcs.answers = [down, owners({ 7: ME }), never];
    await expect(positionOwners(net, direct, ME, 20)).resolves.toEqual({ kind: 'mine' });
  });
});

describe('A4-M16: tokens taken out of a position and left on the contract for a moment', () => {
  const PANCAKE = getAddress('0x46A15B0b27311cedF172AB29E4f4766fbE7F4364');
  const FARM = getAddress('0x556B9306565093C855AEA9AE92A594704c2Cd59e');
  const OTHER_FARM = getAddress('0x00000000000000000000000000000000000Fa4b0'); // made up: one the app does not know
  const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
  const DAI = getAddress('0x6B175474E89094C44Da98b954EedeAC495271d0F');
  const WETH = getAddress('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2');
  const WCOIN = getAddress('0x00000000000000000000000000000000000c0117'); // made up: one the app does not know by its address
  const ZERO = getAddress('0x0000000000000000000000000000000000000000');
  const reverted = (functionName: string) => new ContractFunctionRevertedError({ abi: parseAbi(['function positions(uint256) view returns (address)', 'function WETH9() view returns (address)']), functionName, message: 'execution reverted' });
  const down = async () => Promise.reject(new Error('down'));
  /** The positions contract at `at` with a position of these two tokens; its wrapped coin; a farm that names the contract. */
  const at = (where: Address, pair: [Address, Address], coin: Address | null = WETH) => async (r: Read) => {
    if (r.functionName === 'nonfungiblePositionManager' && r.address === OTHER_FARM) return where;
    if (r.address !== where) throw reverted(r.functionName);
    if (r.functionName === 'positions') return [0n, ZERO, ...pair];
    if (r.functionName === 'WETH9' && coin) return coin;
    throw reverted(r.functionName);
  };
  const sent = (...list: string[]): PositionCheck[] => [{ tokenId: 7n, via: PANCAKE, router: false, sent: list }];
  const both = sent('wrapped', USDC.toLowerCase());

  it('both sent on: fine, once two say so', async () => {
    mockRpcs.answers = [at(PANCAKE, [USDC, WETH]), at(PANCAKE, [USDC, WETH]), down];
    await expect(positionOwners(net, both, ME)).resolves.toEqual({ kind: 'mine' });
    expect(mockRpcs.asked[0]).toMatchObject({ address: PANCAKE, functionName: 'positions', args: [7n] });
    expect(mockRpcs.asked.some((r) => r.functionName === 'WETH9')).toBe(false);
  });

  it('another token named in the sweep than the position has: one that says so is enough', async () => {
    mockRpcs.answers = [at(PANCAKE, [USDC, WETH]), at(PANCAKE, [DAI, WETH]), at(PANCAKE, [USDC, WETH])];
    await expect(positionOwners(net, both, ME)).resolves.toEqual({ kind: 'unknown' });
    mockRpcs.answers = [at(PANCAKE, [USDC, WETH])];
    for (const list of [['wrapped'], [USDC.toLowerCase()], ['wrapped', DAI.toLowerCase()]]) await expect(positionOwners(net, sent(...list), ME)).resolves.toEqual({ kind: 'unknown' });
  });

  it('a farm that holds the position: asked of the contract it names', async () => {
    mockRpcs.answers = [at(PANCAKE, [USDC, WETH])];
    for (const via of [FARM, OTHER_FARM]) {
      await expect(positionOwners(net, [{ ...both[0], via }], ME)).resolves.toEqual({ kind: 'mine' });
      await expect(positionOwners(net, [{ ...both[0], via, sent: ['wrapped'] }], ME)).resolves.toEqual({ kind: 'unknown' });
    }
    // PancakeSwap's: at the contract the app knows that it names, with one question.
    mockRpcs.asked = [];
    await positionOwners(net, [{ ...both[0], via: FARM }], ME);
    expect(mockRpcs.asked.map((r) => [r.address, r.functionName])).toEqual([[PANCAKE, 'positions']]);
  });

  it('A4-J190: what one check needs is asked at once, so a slow RPC still answers in time', async () => {
    jest.useFakeTimers();
    try {
      const slow = (ms: number, answer: (r: Read) => Promise<unknown>) => (r: Read) => new Promise<unknown>((resolve, reject) => setTimeout(() => answer(r).then(resolve, reject), ms));
      const algebra = async (r: Read) => {
        if (r.functionName === 'WNativeToken') return WCOIN;
        throw reverted(r.functionName);
      };
      const words = [1n, 2n, 500n, 60n, 0n, 7n].map((n) => `0x${n.toString(16).padStart(64, '0')}` as Hex);
      for (const [ms, answer, check] of [
        [2900, at(PANCAKE, [USDC, WETH]), { ...both[0], via: FARM }],
        // (Its positions contract has to be known before that can be asked.)
        [1450, at(PANCAKE, [USDC, WETH]), { ...both[0], via: OTHER_FARM }],
        [2900, algebra, { tokenId: 0n, via: PANCAKE, router: false, coin: WCOIN }],
        [2900, async () => words, { tokenId: 7n, via: PANCAKE, router: false, pool: { ids: [7n, 8n, 9n] } }],
      ] as [number, (r: Read) => Promise<unknown>, PositionCheck][]) {
        mockRpcs.answers = [slow(ms, answer)];
        const said = positionOwners(net, [check], ME);
        await jest.advanceTimersByTimeAsync(3000);
        await expect(said).resolves.toEqual({ kind: 'mine' });
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it('A4-J169: a token that a swap left there and an unwrap came after: it is the wrapped coin, by either of its names, or it stays', async () => {
    const left = (coin: Address): PositionCheck[] => [{ tokenId: 0n, via: PANCAKE, router: false, coin }];
    const algebra = async (r: Read) => {
      if (r.functionName === 'WNativeToken') return WCOIN;
      throw reverted(r.functionName);
    };
    for (const answer of [at(PANCAKE, [USDC, DAI], WCOIN), algebra]) {
      mockRpcs.answers = [answer];
      await expect(positionOwners(net, left(WCOIN), ME)).resolves.toEqual({ kind: 'mine' });
      await expect(positionOwners(net, left(DAI), ME)).resolves.toEqual({ kind: 'unknown' });
    }
    mockRpcs.answers = [at(PANCAKE, [USDC, DAI], null)];
    await expect(positionOwners(net, left(WCOIN), ME)).resolves.toEqual({ kind: 'unknown' });
  });

  it('on a network the owner added the wrapped coin is what the contract says it is', async () => {
    mockRpcs.answers = [at(PANCAKE, [USDC, WCOIN], WCOIN)];
    await expect(positionOwners(net, both, ME)).resolves.toEqual({ kind: 'mine' });
    mockRpcs.answers = [at(PANCAKE, [USDC, DAI], WCOIN)];
    await expect(positionOwners(net, both, ME)).resolves.toEqual({ kind: 'unknown' });
    // A contract that does not say.
    mockRpcs.answers = [at(PANCAKE, [USDC, WCOIN], null)];
    await expect(positionOwners(net, both, ME)).resolves.toEqual({ kind: 'unknown' });
  });

  it('no answer, or no such position: unknown', async () => {
    mockRpcs.answers = [down, async (r) => Promise.reject(reverted(r.functionName))];
    await expect(positionOwners(net, both, ME)).resolves.toEqual({ kind: 'unknown' });
    mockRpcs.answers = [never];
    await expect(positionOwners(net, both, ME, 20)).resolves.toEqual({ kind: 'unknown', silent: true });
  });

  it("beside a position the owner's tokens are added to: both are asked", async () => {
    const mixed = [...both, { tokenId: 8n, via: NPM, router: false }];
    const answer = (owner: Address) => async (r: Read) => (r.functionName === 'ownerOf' ? owner : at(PANCAKE, [USDC, WETH])(r));
    mockRpcs.answers = [answer(ME)];
    await expect(positionOwners(net, mixed, ME)).resolves.toEqual({ kind: 'mine' });
    mockRpcs.answers = [answer(THIEF)];
    await expect(positionOwners(net, mixed, ME)).resolves.toEqual({ kind: 'other', owner: THIEF });
  });
});

describe('A4-M20: what is taken out of a position and put into another, or into a new one', () => {
  const PM4 = getAddress('0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e');
  const w = (n: bigint) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
  /** A pool's words, V4's five or Infinity's six; the position's own word follows (a V4 answer has it in the sixth place). */
  const v4 = (fee: bigint) => [1n, 2n, fee, 60n, 0n].map(w);
  const six = (fee: bigint) => [1n, 2n, 0n, 0xa0ffb9c1ce1fe56963b0321b32e7a0302114058bn, fee, 7n].map(w);
  const key = (words: Hex[]) => concat(words);
  const down = async () => Promise.reject(new Error('down'));
  const pools = (list: Record<number, Hex[]>) => async (r: Read) => {
    if (r.functionName === 'ownerOf') return ME;
    if (r.address !== PM4 || r.functionName !== 'getPoolAndPositionInfo') throw new Error(`unexpected ${r.functionName}`);
    const id = Number(r.args![0]);
    return [...(list[id] ?? [0n, 0n, 0n, 0n, 0n].map(w)), w(0xabcdefn + BigInt(id))].slice(0, 6);
  };
  const ask = (ids: bigint[], into?: Hex[]): PositionCheck[] => [{ tokenId: ids[0], via: PM4, router: false, pool: { ids, ...(into ? { key: key(into) } : null) } }];

  it.each([
    ['V4', v4],
    ['Infinity', six],
  ])('%s: into the pool it was in: fine, once two say so; into any other: red, by one RPC’s word', async (_name, pool) => {
    mockRpcs.answers = [pools({ 7: pool(500n) }), pools({ 7: pool(500n) }), down];
    await expect(positionOwners(net, ask([7n], pool(500n)), ME)).resolves.toEqual({ kind: 'mine' });
    await expect(positionOwners(net, ask([7n], pool(501n)), ME)).resolves.toEqual({ kind: 'unknown' });
    mockRpcs.answers = [pools({ 7: pool(500n) }), pools({ 7: pool(501n) }), pools({ 7: pool(500n) })];
    await expect(positionOwners(net, ask([7n], pool(500n)), ME)).resolves.toEqual({ kind: 'unknown' });
  });

  it('into another position, or out of several: all of them in one pool', async () => {
    mockRpcs.answers = [pools({ 7: v4(500n), 8: v4(500n), 9: v4(100n) })];
    await expect(positionOwners(net, ask([7n, 8n]), ME)).resolves.toEqual({ kind: 'mine' });
    await expect(positionOwners(net, ask([7n, 9n]), ME)).resolves.toEqual({ kind: 'unknown' });
    await expect(positionOwners(net, ask([7n, 9n], v4(500n)), ME)).resolves.toEqual({ kind: 'unknown' });
  });

  it('no answer, or a contract without it: unknown', async () => {
    mockRpcs.answers = [down, never];
    await expect(positionOwners(net, ask([7n], v4(500n)), ME, 20)).resolves.toEqual({ kind: 'unknown' });
  });

  it('asked beside whose the position is that is added to', async () => {
    const list: PositionCheck[] = [{ tokenId: 9n, via: PM4, router: false }, ...ask([7n, 9n])];
    mockRpcs.answers = [pools({ 7: v4(500n), 9: v4(100n) })];
    await expect(positionOwners(net, list, ME)).resolves.toEqual({ kind: 'unknown' });
    mockRpcs.answers = [pools({ 7: v4(500n), 9: v4(500n) })];
    await expect(positionOwners(net, list, ME)).resolves.toEqual({ kind: 'mine' });
  });
});
