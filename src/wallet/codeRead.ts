import type { Address, Hex } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import type { Network } from '@/core/chain/networks';
import { asPlainSend, asSelfCall, paysOther, riskOf, type Decoded } from '@/core/decode/decode';

import { opinions } from './opinions';

/** How long a site's transaction waits at most for the network's RPCs to say whether its target runs code. */
export const CODE_READ_MS = 1500;

/**
 * What the network's RPCs say is at an address: 'code' when any one says there is code (a contract, or an account
 * delegated by EIP-7702, whose code is 0xef0100 and the delegate's address), 'none' when those that answered all say
 * there is none, 'unknown' when none answered.
 */
export type CodeWord = 'code' | 'none' | 'unknown';

/**
 * Asks every RPC of the network (opinions) side by side what is at `address`, as the register asks of a payer
 * (couponSend.usePayerKind). Code from any one of them is enough, at once: one RPC cannot hide it while another
 * answers. 'none' only once every RPC has answered, or `ms` has passed with one of them having said so; on a network
 * the owner added, that is its one RPC's word. `need`: how many must say 'none' (as many as there are, where there are
 * fewer); short of it, 'unknown'. Never throws, and never waits longer than `ms` (audit A2-M4).
 */
export function codeAt(network: Network, address: Address, ms = CODE_READ_MS, need = 1): Promise<CodeWord> {
  return new Promise((resolve) => {
    // What the RPCs have said so far: true for code, false for none (one that fails says nothing).
    const said: boolean[] = [];
    let clients: ChainClient[] = [];
    const heard = (): CodeWord => (said.includes(true) ? 'code' : said.length && said.length >= Math.min(need, clients.length) ? 'none' : 'unknown');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (word: CodeWord) => {
      clearTimeout(timer);
      resolve(word);
    };
    timer = setTimeout(() => end(heard()), ms);
    try {
      clients = opinions(network);
    } catch {
      // No RPC to ask: no word.
    }
    let left = clients.length;
    if (!left) return end('unknown');
    for (const c of clients) {
      void Promise.resolve()
        .then(() => c.getCode({ address }))
        .then(
          // undefined or 0x: no code. null is no answer (review of b81a300): as silence, never as "none".
          (code: Hex | null | undefined) => (code === null ? null : !!code && code !== '0x'),
          () => null,
        )
        .then((has) => {
          if (has !== null) said.push(has);
          left -= 1;
          if (has || !left) end(heard());
        });
    }
  });
}

/**
 * How many RPCs must say that there is no code (codeAt): two for a call that is red now, since "none" takes its warning
 * away and one RPC alone must not.
 */
export const wordsNeeded = (d: Decoded): number => (paysOther(d) ? 2 : 1);

/**
 * The address a site's transaction is to be asked about before its swipe (codeAt), or null for none: a plain call to
 * the signing account itself, or a multicall to it, that is not red already (audit A2-M4); and such a call that carries
 * coin, whoever it goes to (audit A2-L22), one red for naming someone else as who receives too: with no code there the
 * coin is not theirs, it stays at the address called (A4-M1, follow-up). Anything else red is confirmed whatever the
 * chain says.
 */
export function codeReadFor(d: Decoded, self: Address): Address | null {
  if (d.kind !== 'contract-call' && d.kind !== 'batch') return null;
  if (paysOther(d)) return d.value > 0n ? d.to : null;
  if (riskOf(d) === 'danger') return null;
  return d.to.toLowerCase() === self.toLowerCase() || d.value > 0n ? d.to : null;
}

/**
 * A site's transaction read with what the chain said of its target (codeAt). A call to the signing account itself is
 * red when the account runs code there (an EIP-7702 delegation made in another wallet: EthPay makes none, and offers
 * no way to batch calls through one), or when no RPC could say: the delegate may move everything the account holds
 * (audit A2-M4). A call that carries coin to an address with no code, the account itself too, is read as the plain
 * send it is on chain (audit A2-L22; decode.asPlainSend). Anything else is left as it was read.
 */
export function withCode(d: Decoded, self: Address, word: CodeWord): Decoded {
  if (d.kind !== 'contract-call' && d.kind !== 'batch') return d;
  if (word === 'none') return d.value > 0n ? asPlainSend(d) : d;
  return d.to.toLowerCase() === self.toLowerCase() ? asSelfCall(d, word === 'code') : d;
}
