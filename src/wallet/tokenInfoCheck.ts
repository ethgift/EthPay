import { erc20Abi, parseAbi, type Address } from 'viem';

import { getNetwork, type NetworkId } from '@/core/chain/networks';
import { readTokenInfo, type TokenInfo } from '@/core/tokens/info';
import { failedRead } from '@/core/tokens/readFailure';

import { getClient } from './chainState';
import { publicOpinions } from './opinions';

/** How long a public RPC's answer is waited for before it is left out, as the fee quote's second view (feeQuote). */
const SECOND_WAIT_MS = 4_000;

// A copy of feeQuote's, not imported from it: several tests mock that module whole.
const within = <T,>(ms: number, p: Promise<T>): Promise<T | null> =>
  new Promise((resolve) => {
    const id = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      () => {
        clearTimeout(id);
        resolve(null);
      },
    );
  });

type Said = { symbol: string; decimals: number };

/** A public RPC reached the contract, and it did not answer as a token does (failedRead). */
const UNREADABLE = 'unreadable';

/** Every public RPC that answered says the same symbol and decimals; one that did not answer (null) is not counted. */
const agree = (said: Said, others: readonly (Said | typeof UNREADABLE | null)[]) =>
  others.every((o) => o === null || (o !== UNREADABLE && o.symbol === said.symbol && o.decimals === said.decimals));

/**
 * A token the app does not know, read as readTokenInfo reads it, from the wallet's RPC and, alongside, from the
 * network's public RPCs (publicOpinions, each waited for 4 s at most). null when the wallet's RPC finds no token, or
 * when a public RPC that answers gives another symbol or other decimals (audit A2-L33: one lying RPC's 18 decimals for
 * a 6-decimal token would show 5,000 USDC as dust, up to the PIN's question), or says that the contract is no token (it
 * turned the call back, or answered in another shape: audit A4-L69). Public RPCs that do not answer (nothing reached,
 * an internal error, an empty answer) are not counted, and a network the owner added has none: read as before. Fails
 * when the wallet's RPC could not be asked (audit A4-I80): the address may be right, so it is not said to be no token.
 */
export async function readTokenInfoChecked(networkId: NetworkId, address: string): Promise<TokenInfo | null> {
  const others = Promise.all(publicOpinions(getNetwork(networkId)).map((c) => within(SECOND_WAIT_MS, readTokenInfo<typeof UNREADABLE>(c, address, UNREADABLE))));
  const info = await readTokenInfo(getClient(networkId), address);
  return info && agree(info, await others) ? info : null;
}

/**
 * For a site's sheet, which reads symbol() and decimals() itself (audit A2-L33): the same two reads, started at once
 * on the network's public RPCs, and a check of what the wallet's RPC said against them (as readTokenInfoChecked).
 */
export function publicAgree(networkId: NetworkId, address: Address): (said: Said) => Promise<boolean> {
  const others = Promise.all(
    publicOpinions(getNetwork(networkId)).map((c) =>
      within(
        SECOND_WAIT_MS,
        Promise.all([c.readContract({ address, abi: erc20Abi, functionName: 'symbol' }), c.readContract({ address, abi: erc20Abi, functionName: 'decimals' })]).then(
          ([symbol, decimals]) => ({ symbol: String(symbol), decimals: Number(decimals) }),
          (e: unknown) => (failedRead(e) === 'answered' ? UNREADABLE : null),
        ),
      ),
    ),
  );
  return (said) => others.then((o) => agree(said, o));
}

const ERC165 = parseAbi(['function supportsInterface(bytes4 id) view returns (bool)']);
const ERC721_ID = '0x80ac58cd';

/**
 * Whether the contract says it is an NFT collection (ERC-721), asked of the wallet's RPC and of the public ones
 * alongside: one that says so is enough, at once (audit A4-L69: asked of one RPC alone, that one could hide it, and an
 * NFT's number would be read as an amount). Never fails; no answer is no yes.
 */
export function saysNft(networkId: NetworkId, address: Address): Promise<boolean> {
  const yes = (c: ReturnType<typeof getClient>) =>
    Promise.resolve()
      .then(() => c.readContract({ address, abi: ERC165, functionName: 'supportsInterface', args: [ERC721_ID] }))
      .then((x) => x === true, () => false);
  const asked = [yes(getClient(networkId)), ...publicOpinions(getNetwork(networkId)).map((c) => within(SECOND_WAIT_MS, yes(c)))];
  return new Promise((resolve) => {
    for (const a of asked) void a.then((x) => x && resolve(true));
    void Promise.all(asked).then(() => resolve(false));
  });
}
