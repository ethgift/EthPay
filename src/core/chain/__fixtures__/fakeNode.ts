import { bytesToHex, concat, custom, encodeAbiParameters, encodeEventTopics, hexToBytes, numberToBytes, pad, parseAbi, RpcRequestError, toEventSelector, toHex, zeroAddress, type Address, type Hex } from 'viem';

import { createChainClient, type ChainClient } from '../client';
import { NETWORKS } from '../networks';

/**
 * A node that tries transactions (eth_simulateV1), for the tests of trial.ts: it answers as the app's public servers
 * were seen to on 2026-12-24. The code a request puts at an address is run here instruction by instruction, as a chain
 * does, so what trial.ts reads comes through its own few lines of code. What the tried transaction does is the test's.
 */

export type Log = { address: Address; topics: Hex[]; data: Hex };

/** How a contract answers a call; 'burns' uses up all the gas it is given. */
export type Said = Hex | 'reverts' | 'burns';

export type Token = {
  /** What each address holds of it, by address in small letters. */
  held: Record<string, bigint>;
  symbol?: string;
  decimals?: number;
  /** Of one that is not like others: its answer to a call's data; undefined to answer as a token does. */
  says?: (data: Hex, now: Chain) => Said | undefined;
};

/** The chain as the transaction finds it. Addresses are in small letters. */
export type Chain = { coin: Record<string, bigint>; tokens: Record<string, Token> };

/** What the transaction does to the chain, and what it logs; 'reverts' when it fails. */
export type Does = (now: Chain) => Log[] | 'reverts';

export type Call = { from?: Address; to: Address; value?: Hex; data: Hex; gas?: Hex; gasPrice?: Hex };
/** What eth_simulateV1 is asked, as far as trial.ts asks it. */
export type Params = [{ blockStateCalls: { blockOverrides: Record<string, Hex>; stateOverrides: Record<string, { code: Hex }>; calls: Call[] }[] }, string];
export type Answered = { status: Hex; returnData: Hex; gasUsed: Hex; logs: Log[]; error?: { code: number; message: string } };
export type Blocks = { calls: Answered[] }[];

/** A node that does not do what it is asked, with the code and the words it says so in. */
export class Refusal extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * What a node answers to one request. `takesFee`: the tried transaction's fee is taken from the balance, and it is not
 * tried at all when that is too little, as Ethereum's and Polygon's servers do it; Base's do neither.
 */
export function simulate(chain: Chain, does: Does, [{ blockStateCalls }]: Params, takesFee = true): Blocks {
  // Each request starts from the same chain.
  const now: Chain = { coin: { ...chain.coin }, tokens: Object.fromEntries(Object.entries(chain.tokens).map(([a, t]) => [a, { ...t, held: { ...t.held } }])) };
  return blockStateCalls.map(({ stateOverrides, calls }) => ({
    calls: calls.map((call): Answered => {
      const code = stateOverrides[call.to]?.code;
      const { ok, back, used, logs } = code ? run(code, call, now) : attempt(now, does, call, takesFee);
      return { status: toHex(ok ? 1 : 0), returnData: back, gasUsed: toHex(used), logs, ...(ok ? null : { error: { code: 3, message: 'execution reverted' } }) };
    }),
  }));
}

type Ran = { ok: boolean; back: Hex; used: bigint; logs: Log[] };
const TRANSACTION_GAS = 150_000n;

/** The tried transaction. */
function attempt(now: Chain, does: Does, call: Call, takesFee: boolean): Ran {
  const [from, to] = [(call.from ?? zeroAddress).toLowerCase(), call.to.toLowerCase()];
  const [value, price] = [BigInt(call.value ?? 0), BigInt(call.gasPrice ?? 0)];
  const has = now.coin[from] ?? 0n;
  const failed: Ran = { ok: false, back: '0x', used: 50_000n, logs: [] };
  if (takesFee && has < value + BigInt(call.gas ?? 50_000_000) * price) throw new Refusal(-38014, `insufficient funds for gas * price + value: have ${has} want ${value}`);
  if (has < value) return failed;
  moveCoin(now, from, to, value);
  const logs = does(now);
  if (logs === 'reverts') return failed;
  if (takesFee) now.coin[from] -= TRANSACTION_GAS * price;
  return { ok: true, back: '0x', used: TRANSACTION_GAS, logs };
}

/** How the contract at an address answers a call that may change nothing. */
function answerOf(address: string, data: Hex, now: Chain): Said {
  const token = now.tokens[address];
  // Where there is no code the call goes through, and nothing comes back.
  if (!token) return '0x';
  const own = token.says?.(data, now);
  if (own !== undefined) return own;
  if (data.startsWith('0x70a08231')) return toHex(token.held[`0x${data.slice(34, 74)}`] ?? 0n, { size: 32 });
  if (data === '0x95d89b41' && token.symbol !== undefined) return encodeAbiParameters([{ type: 'string' }], [token.symbol]);
  if (data === '0x313ce567' && token.decimals !== undefined) return toHex(token.decimals, { size: 32 });
  return 'reverts';
}

/**
 * Runs a contract's code as a chain does. It knows the instructions that trial.ts's reader is made of and no others, so
 * none that could change anything: a CALL in place of its STATICCALL would throw here.
 */
function run(code: Hex, { data, gas = '0x0' }: Call, now: Chain): Ran {
  const [bytes, input, memory] = [hexToBytes(code), hexToBytes(data), new Uint8Array(1024)];
  const stack: bigint[] = [];
  let at = 0;
  let used = 21_000n + 16n * BigInt(input.length);
  let back: Uint8Array = new Uint8Array();
  const push = (x: bigint | number) => void stack.push(BigInt(x));
  const pop = () => {
    const top = stack.pop();
    if (top === undefined) throw new Error('Nothing is on the stack.');
    return top;
  };
  const number = () => Number(pop());
  const address = () => toHex(BigInt.asUintN(160, pop()), { size: 20 });
  const part = (from: Uint8Array, start: number, size: number) => Uint8Array.from({ length: size }, (_, i) => from[start + i] ?? 0);
  for (;;) {
    const instruction = bytes[at++];
    // Values come off the stack in the order they are named here.
    if (instruction === 0x60) push(bytes[at++]); // PUSH1
    else if (instruction === 0x36) push(input.length); // CALLDATASIZE
    else if (instruction === 0x3d) push(back.length); // RETURNDATASIZE
    else if (instruction === 0x5a) push(BigInt(gas) - used); // GAS
    else if (instruction === 0x35) push(BigInt(bytesToHex(part(input, number(), 32)))); // CALLDATALOAD
    else if (instruction === 0x31) push(now.coin[address()] ?? 0n); // BALANCE
    else if (instruction === 0x80) stack.push(stack[stack.length - 1]); // DUP1
    else if (instruction === 0x91) stack.push(...[pop(), pop(), pop()]); // SWAP2: the first and the third change places
    else if (instruction === 0x10) push(pop() < pop() ? 1 : 0); // LT
    else if (instruction === 0x03) push(BigInt.asUintN(256, pop() - pop())); // SUB
    else if (instruction === 0x52) {
      // MSTORE
      const [to, value] = [number(), pop()];
      memory.set(numberToBytes(value, { size: 32 }), to);
    } else if (instruction === 0x37) {
      // CALLDATACOPY
      const [to, start, size] = [number(), number(), number()];
      memory.set(part(input, start, size), to);
    } else if (instruction === 0x57) {
      // JUMPI
      const [to, jumps] = [number(), pop()];
      if (jumps && bytes[to] !== 0x5b) throw new Error('No place to jump to.');
      if (jumps) at = to;
    } else if (instruction === 0xfa) {
      // STATICCALL
      const [given, token, start, size, to, room] = [pop(), address(), number(), number(), number(), number()];
      const said = answerOf(token, bytesToHex(part(memory, start, size)), now);
      const fails = said === 'reverts' || said === 'burns';
      back = fails ? new Uint8Array() : hexToBytes(said);
      used += said === 'burns' ? (given * 63n) / 64n : 5_000n;
      memory.set(back.slice(0, room), to);
      push(fails ? 0 : 1);
    } else if (instruction === 0xf3 || instruction === 0xfd) {
      // RETURN and REVERT
      const [start, size] = [number(), number()];
      return { ok: instruction === 0xf3, back: bytesToHex(part(memory, start, size)), used, logs: [] };
    } else if (instruction !== 0x5b) throw new Error(`An instruction that is not known here: ${instruction}`); // 0x5b: JUMPDEST
  }
}

export type Manner = {
  takesFee?: boolean;
  /** Has the answer to the `nth` request (from 0) be another, or throws in its place. */
  answers?: (blocks: Blocks, nth: number) => unknown;
  /** How long the `nth` answer takes, in ms; Infinity: it never comes. */
  after?: (nth: number) => number;
};

/** A client whose node is this one, and what it was asked. */
export function fakeNode(chain: Chain, does: Does, { takesFee, answers = (blocks) => blocks, after = () => 0 }: Manner = {}): { client: ChainClient; asked: Params[] } {
  const asked: Params[] = [];
  const request = async ({ method, params }: { method: string; params?: unknown }) => {
    if (method !== 'eth_simulateV1') throw new Error(`Not expected: ${method}`);
    const nth = asked.push(params as Params) - 1;
    const wait = after(nth);
    if (wait) await new Promise<void>((resolve) => void (wait === Infinity || setTimeout(resolve, wait)));
    try {
      return answers(simulate(chain, does, params as Params, takesFee), nth);
    } catch (e) {
      // As viem's http transport passes on what a server says.
      throw e instanceof Refusal ? new RpcRequestError({ body: { method }, error: { code: e.code, message: e.message }, url: 'https://node.example' }) : e;
    }
  };
  return { client: createChainClient(NETWORKS.ethereum, [], custom({ request }, { retryCount: 0 })), asked };
}

/** Takes an amount from one and gives it to the other, in a list of who holds what. */
function move(held: Record<string, bigint>, from: string, to: string, amount: bigint): void {
  held[from.toLowerCase()] = (held[from.toLowerCase()] ?? 0n) - amount;
  held[to.toLowerCase()] = (held[to.toLowerCase()] ?? 0n) + amount;
}
/** Moves the coin, as a contract does that pays someone: nothing is logged. */
export const moveCoin = (now: Chain, from: string, to: string, amount: bigint): void => move(now.coin, from, to, amount);
/** Moves an ERC-20 token and logs it, as one does; from the zero address it is made, to it it is destroyed. */
export function moveToken(now: Chain, token: Address, from: Address, to: Address, amount: bigint): Log {
  move(now.tokens[token.toLowerCase()].held, from, to, amount);
  return transferLog(token, from, to, amount);
}

const EVENTS = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Approval(address indexed owner, address indexed spender, uint256 value)',
  'event Deposit(address indexed dst, uint256 wad)',
  'event Withdrawal(address indexed src, uint256 wad)',
  'event TransferSingle(address indexed operator, address indexed from, address indexed to, uint256 id, uint256 value)',
  'event TransferBatch(address indexed operator, address indexed from, address indexed to, uint256[] ids, uint256[] values)',
]);
const signature = (eventName: (typeof EVENTS)[number]['name']): Hex => encodeEventTopics({ abi: EVENTS, eventName })[0];
const numbers = (...x: bigint[]) => concat(x.map((n) => toHex(n, { size: 32 })));

/** The logs alone: a contract can write any of them without moving anything. */
export const transferLog = (token: Address, from: Address, to: Address, amount: bigint): Log => ({ address: token, topics: [signature('Transfer'), pad(from), pad(to)], data: numbers(amount) });
export const approvalLog = (token: Address, owner: Address, spender: Address, amount: bigint): Log => ({ address: token, topics: [signature('Approval'), pad(owner), pad(spender)], data: numbers(amount) });
/** WETH's, which logs no transfer when the coin is wrapped. */
export const depositLog = (token: Address, dst: Address, wad: bigint): Log => ({ address: token, topics: [signature('Deposit'), pad(dst)], data: numbers(wad) });
/** And when it is unwrapped. */
export const withdrawalLog = (token: Address, src: Address, wad: bigint): Log => ({ address: token, topics: [signature('Withdrawal'), pad(src)], data: numbers(wad) });
/** Of an old token that indexes nothing. */
export const plainTransferLog = (token: Address, from: Address, to: Address, amount: bigint): Log => ({ address: token, topics: [signature('Transfer')], data: concat([pad(from), pad(to), numbers(amount)]) });
/** An ERC-721's: its number is indexed as well. */
export const nftLog = (token: Address, from: Address, to: Address, id: bigint): Log => ({ address: token, topics: [signature('Transfer'), pad(from), pad(to), numbers(id)], data: '0x' });
export const singleLog = (token: Address, from: Address, to: Address, id: bigint, value: bigint, mover = from): Log => ({
  address: token,
  topics: [signature('TransferSingle'), pad(mover), pad(from), pad(to)],
  data: numbers(id, value),
});
export const batchLog = (token: Address, from: Address, to: Address, ids: bigint[], values: bigint[], mover = from): Log => ({
  address: token,
  topics: [signature('TransferBatch'), pad(mover), pad(from), pad(to)],
  data: encodeAbiParameters([{ type: 'uint256[]' }, { type: 'uint256[]' }], [ids, values]),
});
/** An ERC-6909's, which has a number as well as an amount: as Uniswap v4's PoolManager and 0xSplits' warehouse log it (read on Ethereum, 2026-12-24). */
export const numberedLog = (token: Address, from: Address, to: Address, id: bigint, amount: bigint, mover = from): Log => ({
  address: token,
  topics: [toEventSelector('Transfer(address,address,address,uint256,uint256)'), pad(from), pad(to), numbers(id)],
  data: concat([pad(mover), numbers(amount)]),
});
