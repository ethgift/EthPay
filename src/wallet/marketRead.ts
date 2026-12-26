import { parseAbi, type Address } from 'viem';

import type { Network } from '@/core/chain/networks';
import { decodeTransaction, type Decoded, type TxParams } from '@/core/decode/decode';
import { asNotRead, heldKey, marketTokensIn, withPayee } from '@/core/decode/payee';
import { majorTokens } from '@/core/tokens/majorList';
import { failedRead } from '@/core/tokens/readFailure';
import { tokensFor } from '@/core/tokens/registry';

import { opinions } from './opinions';
import { POSITION_READ_MS } from './positionRead';
import { allTokens } from './tokenState';

/**
 * An order at an NFT market says itself which of its things are tokens and which are NFTs, and the market believes it: a
 * token is sent by the same function by which a collection moves one of its NFTs, the amount then being its number. So an
 * order that calls the owner's collection a token took NFT 3743 as "3743 of a token", on the blue sheet of an ordinary
 * purchase (audit A4-J110). Here the chain is asked, before the swipe, which of the contracts that a call names as
 * tokens are collections; the call is then read with that.
 */
const ABI = parseAbi(['function supportsInterface(bytes4 id) view returns (bool)', 'function decimals() view returns (uint8)']);
const ERC721_ID = '0x80ac58cd';

/** How many contracts that the app does not know as tokens a call may name as such: with more, it is one not read. */
const MOST_ASKED = 4;

/**
 * USDC on the networks whose list (majorList) does not have it: with the wrapped coins, what most orders there are priced
 * in. Without these an ordinary purchase on Base waited for the chain, and WETH called an NFT passed for one (A4-J133).
 */
const ALSO_KNOWN = new Set(['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359']);

/**
 * Which contracts of a site's call to an NFT market are to be asked about (`ask`), and the call as it is shown: as one
 * not read when it names too many, or when it calls a token that the app knows a collection (the number would be an
 * amount of it, A4-J111). Any other call comes back as it is. What is not asked about is what the app itself lists or
 * knows: a token that the owner added may be a collection, put there at a site's own request.
 */
export function marketCheck(network: Network, d: Decoded, tx: TxParams): { decoded: Decoded; ask: Address[] } {
  const named = marketTokensIn(d, tx);
  if (!named) return { decoded: d, ask: [] };
  const small = (list: readonly { address?: string | null }[]) => new Set(list.flatMap((t) => t.address?.toLowerCase() ?? []));
  const listed = small([...tokensFor(network.id), ...majorTokens(network.id)]);
  const known = (a: string) => listed.has(a.toLowerCase()) || ALSO_KNOWN.has(a.toLowerCase()) || heldKey(a) === 'wrapped';
  const added = small(allTokens(network.id));
  const ask = named.tokens.filter((a) => !known(a));
  if (ask.length > MOST_ASKED || named.nfts.some((a) => known(a) || added.has(a.toLowerCase()))) return { decoded: asNotRead(d), ask: [] };
  return { decoded: d, ask };
}

/**
 * `nfts`: the collections among the contracts asked about, in small letters. `sure`: each of the others answered as a
 * token does. `silent`: it is not sure only because no RPC said anything of one of them (audit A4-J179).
 */
export type TokenKinds = { nfts: ReadonlySet<string>; sure: boolean; silent?: true };

/**
 * Asked of every RPC of the network (opinions) side by side: one that calls a contract an NFT collection (ERC-721) is
 * enough, and so is one that says a token's decimals where none calls it that. A thing counted in whole pieces (no
 * decimals) is not sure to be a token: collections older than the standard are such. All are waited for, by `ms` at most:
 * one RPC alone could hide a collection. Never throws.
 */
export async function tokenKinds(network: Network, addresses: readonly Address[], ms = POSITION_READ_MS): Promise<TokenKinds> {
  const nfts = new Set<string>();
  const tokens = new Set<string>();
  const heard = new Set<string>();
  let clients: ReturnType<typeof opinions> = [];
  try {
    clients = opinions(network);
  } catch {
    // No RPC to ask: nothing is sure.
  }
  const asked = clients.flatMap((c) =>
    addresses.flatMap((address) => [
      c.readContract({ address, abi: ABI, functionName: 'supportsInterface', args: [ERC721_ID] }).then((yes) => yes === true && nfts.add(address.toLowerCase())),
      c.readContract({ address, abi: ABI, functionName: 'decimals' }).then(
        (n) => {
          heard.add(address.toLowerCase());
          if (Number(n) > 0) tokens.add(address.toLowerCase());
        },
        (e) => {
          if (failedRead(e) !== 'not reached') heard.add(address.toLowerCase());
        },
      ),
    ]),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.allSettled(asked), new Promise((r) => (timer = setTimeout(r, ms)))]);
  clearTimeout(timer);
  // What an answer that comes later says does not change what was found.
  const unsure = addresses.map((a) => a.toLowerCase()).filter((a) => !nfts.has(a) && !tokens.has(a));
  return { nfts: new Set(nfts), sure: !unsure.length, ...(unsure.length && unsure.every((a) => !heard.has(a)) ? { silent: true as const } : null) };
}

/** The call read again with what the chain said: its collections as such, and one not read when that is not sure. */
export function withTokenKinds(d: Decoded, tx: TxParams, self: string, { nfts, sure, silent }: TokenKinds): Decoded {
  if (!sure) return asNotRead(d, silent);
  return nfts.size ? withPayee(decodeTransaction(tx), tx, self, nfts) : d;
}
