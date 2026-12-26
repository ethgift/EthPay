import { concat, getAddress, isAddressEqual, parseAbi, zeroAddress, type Address } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import type { Network } from '@/core/chain/networks';
import { asCall, heldKey, poolKey, POSITIONS_BEHIND, type PositionCheck, type PositionWord } from '@/core/decode/payee';
import { failedRead } from '@/core/tokens/readFailure';

import { opinions } from './opinions';

/**
 * How long a site's transaction waits at most for the network's RPCs to say whose positions it adds to. Longer than
 * the code read (CODE_READ_MS): no answer makes the call red, and the owner's own position should not turn red on a
 * slow network (Claude's choice; the swipe waits for the fee as well).
 */
export const POSITION_READ_MS = 3000;

const ABI = parseAbi([
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function positionManager() view returns (address)',
  // (More words follow, others at each exchange: these four stand first at all of them.)
  'function positions(uint256 tokenId) view returns (uint96 nonce, address operator, address token0, address token1)',
  'function nonfungiblePositionManager() view returns (address)',
  'function WETH9() view returns (address)',
  'function WNativeToken() view returns (address)',
  // (V4's, and those made as V4 is: the pool's own words, five or six of them, then the position's.)
  'function getPoolAndPositionInfo(uint256 tokenId) view returns (bytes32, bytes32, bytes32, bytes32, bytes32, bytes32)',
]);

/** Positions contracts that the app knows: they are nobody's farm. */
const POSITIONS_KNOWN: ReadonlySet<Address> = new Set(POSITIONS_BEHIND.values());

/** One RPC answered, and named no owner: a position that does not exist (yet), or a contract that is no positions one. */
const NO_OWNER = 'no owner';
/** One RPC answered with nothing at all: there is no such contract, or not with this function; or it has not seen it yet. */
const NO_WORD = 'no word';
/** Not all of what is taken out stays the owner's: one of a position's two tokens is left on the contract, for anyone to take (PositionCheck's `sent`), or it goes into another pool (`pool`). */
const LEFT = 'left';

/**
 * What `first` says, or `second` where the contract answers that it has no such thing: both asked at once, since one
 * after another took a slow RPC past the time given (audit A4-J190).
 */
async function either<T>(first: Promise<T>, second: Promise<T>): Promise<T> {
  // (Nobody waits for the second one while the first has an answer.)
  second.catch(() => {});
  return first.catch((e: unknown) => {
    if (failedRead(e) !== 'answered') throw e;
    return second;
  });
}

/** The wrapped coin a router or a positions contract unwraps, by the name Uniswap's give it, or by that of those built on Algebra's (QuickSwap's). */
async function wrappedCoin(c: ChainClient, address: Address): Promise<Address> {
  const ask = (functionName: 'WETH9' | 'WNativeToken') => c.readContract({ address, abi: ABI, functionName });
  return getAddress(await either(ask('WETH9'), ask('WNativeToken')));
}

/** Whether both tokens of a position taken out were sent on from the contract they were left on (audit A4-M16). */
async function sentOn(c: ChainClient, via: Address, tokenId: bigint, sent: readonly string[]): Promise<boolean> {
  const bothSent = async (address: Address) => {
    const [, , token0, token1] = await c.readContract({ address, abi: ABI, functionName: 'positions', args: [tokenId] });
    const left = [token0, token1].filter((t) => !sent.includes(heldKey(t)));
    // Its wrapped coin, on a network whose own the app does not know (one the owner added): as the contract has it.
    if (left.length !== 1 || !sent.includes('wrapped')) return !left.length;
    return isAddressEqual(left[0], await wrappedCoin(c, address));
  };
  // A farm that holds positions for their owners (PancakeSwap's) has the same calls, and names the contract they are at.
  const known = POSITIONS_BEHIND.get(via.toLowerCase()) ?? (POSITIONS_KNOWN.has(via) ? via : undefined);
  if (known) return bothSent(known);
  const behind = c.readContract({ address: via, abi: ABI, functionName: 'nonfungiblePositionManager' });
  return either(bothSent(via), behind.then((at) => bothSent(getAddress(at))));
}

/** Whether these positions are all in one pool, and in that of `key` (audit A4-M20). */
async function inOnePool(c: ChainClient, via: Address, { ids, key }: NonNullable<PositionCheck['pool']>): Promise<boolean> {
  const each = await Promise.all(ids.map(async (id) => poolKey(asCall(concat(await c.readContract({ address: via, abi: ABI, functionName: 'getPoolAndPositionInfo', args: [id] }))))));
  return new Set([...(key ? [key] : []), ...each]).size === 1;
}

/**
 * What one RPC says of one check: 'mine', the owner of a position that is somebody else's, or LEFT when what is taken out
 * goes elsewhere. With no word, it throws what the read threw.
 */
async function askThis(c: ChainClient, x: PositionCheck, self: Address): Promise<'mine' | Address | typeof LEFT> {
  if (x.sent) return (await sentOn(c, x.via, x.tokenId, x.sent)) ? 'mine' : LEFT;
  if (x.pool) return (await inOnePool(c, x.via, x.pool)) ? 'mine' : LEFT;
  if (x.coin) return isAddressEqual(x.coin, await wrappedCoin(c, x.via)) ? 'mine' : LEFT;
  try {
    const at = x.router ? (POSITIONS_BEHIND.get(x.via.toLowerCase()) ?? getAddress(await c.readContract({ address: x.via, abi: ABI, functionName: 'positionManager' }))) : x.via;
    const owner = getAddress(await c.readContract({ address: at, abi: ABI, functionName: 'ownerOf', args: [x.tokenId] }));
    // (A lock that is not there: its contract says 0, and refuses the call.)
    return isAddressEqual(owner, self) || (x.soft && isAddressEqual(owner, zeroAddress)) ? 'mine' : owner;
  } catch (e) {
    // A plain name, and a contract that knows no owner of that number: it means something else by it.
    if (x.soft && failedRead(e) !== 'not reached') return 'mine';
    throw e;
  }
}

/** The same, with a read that failed told apart: NO_OWNER when the RPC answered without one (failedRead), NO_WORD, or null when it did not answer. */
async function askOne(c: ChainClient, x: PositionCheck, self: Address): Promise<'mine' | Address | typeof LEFT | typeof NO_OWNER | typeof NO_WORD | null> {
  return askThis(c, x, self).catch((e: unknown) => {
    const how = failedRead(e);
    return how === 'answered' ? NO_OWNER : how === 'no word' ? NO_WORD : null;
  });
}

/**
 * Whose the V3 or V4 positions are that a site's call adds the owner's tokens to (audit A3-M1, A4-M4), asked of every
 * RPC of the network (opinions) side by side, as codeAt asks for code, and of all positions at the same time (one after
 * another, two of them took a slow RPC past the time given, and the owner's own turned red; audit A4-J176). Each position
 * is settled by itself: one RPC naming another owner is enough; it is the owner's when, by `ms`, two of them say so, or
 * the only one that answered does. "No such position" is an answer too (audit A4-I130): positions are numbered one after
 * another, so a site could name the next one, which one lying RPC called the owner's while the others said there was none.
 *
 * 'other' with everyone who was named, not the first alone: a sheet that names one says there is no other (audit A4-C280).
 * At once when that settles every position; else the others are waited for, and `open` says that one stayed unsettled: its
 * owner was left out without a word (audit A4-J233). Else 'mine' when every one is the owner's, or 'unknown' (the call is
 * then red); `silent`, when that is only because no RPC answered: over a limit, slow or not reached (audit A4-J179).
 *
 * The same for the positions whose tokens a call leaves on the contract for a moment (audit A4-M16), and for those it
 * takes out and puts into a pool (A4-M20): one RPC that says a token stays there, or goes into another pool, is enough
 * for 'unknown', at once; two have to say that it does not. Never throws, and never waits longer than `ms`.
 */
export function positionOwners(network: Network, checks: readonly PositionCheck[], self: Address, ms = POSITION_READ_MS): Promise<PositionWord> {
  return new Promise((resolve) => {
    // What was said of each so far, and by how many.
    const heard = checks.map(() => ({ mine: 0, none: 0, wordless: 0, owners: new Set<Address>() }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    const end = (word: PositionWord) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(word);
    };
    const sum = (): PositionWord => {
      const [owner, ...more] = new Set(heard.flatMap((h) => [...h.owners]));
      const open = heard.filter((h) => !h.owners.size && h.mine < 2 && (!h.mine || h.none));
      if (owner) return { kind: 'other', owner, ...(more.length ? { more } : null), ...(open.length ? { open: true as const } : null) };
      if (heard.length && !open.length) return { kind: 'mine' };
      return { kind: 'unknown', ...(open.some((h) => h.mine || h.none || h.wordless) ? null : { silent: true as const }) };
    };
    timer = setTimeout(() => end(sum()), ms);
    let clients: ChainClient[] = [];
    try {
      clients = opinions(network);
    } catch {
      // No RPC to ask: no word.
    }
    let left = clients.length * checks.length;
    if (!left) return end(sum());
    for (const c of clients) {
      checks.forEach((x, i) => {
        void askOne(c, x, self).then((said) => {
          if (said === LEFT) return end({ kind: 'unknown' });
          if (said === 'mine') heard[i].mine += 1;
          else if (said === NO_OWNER) heard[i].none += 1;
          else if (said === NO_WORD) heard[i].wordless += 1;
          else if (said !== null) heard[i].owners.add(said);
          left -= 1;
          if (!left || heard.every((h) => h.owners.size)) end(sum());
        });
      });
    }
  });
}
