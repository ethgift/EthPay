// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useEffect, useState } from 'react';
import { erc20Abi, getAddress, type Address } from 'viem';

import { keyImported } from '@/core/accounts/accounts';
import { getNetwork, selectableNetworks, type Network } from '@/core/chain/networks';
import { findContact } from '@/core/contacts/contacts';
import type { ViewContext } from '@/core/extensions/describe';
import type { Extension } from '@/core/extensions/store';
import { readCoinBalance } from '@/core/tokens/balances';
import { readTokenInfo } from '@/core/tokens/info';
import { nativeToken, type Token } from '@/core/tokens/registry';
import { useJsonStore } from '@/store/jsonStore';

import { addressCheck } from './addressCheck';
import { getClient } from './chainState';
import { getContactsStore, getExtensionsStore } from './protectedStores';
import { allTokens } from './tokenState';
import { getAccountsStore } from './WalletProvider';

/** The owner's extensions, newest first. */
export function useExtensions(): Extension[] {
  return useJsonStore(getExtensionsStore());
}

/** The wallet's network for a recipe's chain, or null when the wallet has no such network. */
export function networkOfChain(chainId: number): Network | null {
  const n = selectableNetworks(__DEV__).find((x) => x.chain.id === chainId);
  return n ? getNetwork(n.id) : null;
}

/** What is known about a token for showing an amount of it. */
export type TokenFacts = { symbol: string; decimals: number; token: Token | null };

/**
 * What reading a token from its own contract gave. "Could not be read" is
 * only believed for a short while: it is also what a dropped connection
 * looks like, and that must not make a token unusable until the app is
 * started again.
 */
const looked = new Map<string, { facts: TokenFacts | null; at: number }>();
const NOT_A_TOKEN_FOR_MS = 30_000;
const lookedListeners = new Set<() => void>();

/** A token the wallet lists, at once; any other, read from its contract. `null` address: the network's own coin. `undefined`: not known (yet). */
export function knownToken(network: Network, address: Address | null): TokenFacts | null | undefined {
  if (address === null) {
    const t = nativeToken(network.id);
    return { symbol: t.symbol, decimals: t.decimals, token: t };
  }
  const listed = allTokens(network.id).find((x) => x.address?.toLowerCase() === address.toLowerCase());
  if (listed) return { symbol: listed.symbol, decimals: listed.decimals, token: listed };
  const entry = looked.get(`${network.id}:${address.toLowerCase()}`);
  if (!entry) return undefined;
  return entry.facts ?? (Date.now() - entry.at < NOT_A_TOKEN_FOR_MS ? null : undefined);
}

async function lookUp(network: Network, address: Address): Promise<TokenFacts | null> {
  const key = `${network.id}:${address.toLowerCase()}`;
  const had = knownToken(network, address);
  if (had !== undefined) return had;
  const info = await readTokenInfo(getClient(network.id), address).catch(() => null);
  const facts = info ? { symbol: info.symbol, decimals: info.decimals, token: null } : null;
  looked.set(key, { facts, at: Date.now() });
  lookedListeners.forEach((l) => l());
  return facts;
}

/** Asks a token's contract again (the owner's もう一度読む after it could not be read). */
export function readTokenAgain(network: Network, address: Address): void {
  looked.delete(`${network.id}:${address.toLowerCase()}`);
  lookedListeners.forEach((l) => l());
}

/** `undefined` while it is being read; `null` when it could not be read (not a token, or no answer). */
export function useTokenFacts(network: Network | null, address: Address | null | undefined): TokenFacts | null | undefined {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    lookedListeners.add(l);
    return () => void lookedListeners.delete(l);
  }, []);
  const known = network && address !== undefined ? knownToken(network, address) : undefined;
  useEffect(() => {
    if (!network || !address || known !== undefined) return;
    void lookUp(network, address);
  }, [network, address, known]);
  return known;
}

/** The owner's balance of a token (or of the network's own coin); null until read, or when it cannot be. */
export function useBalanceOf(network: Network | null, owner: Address | undefined, token: Address | null | undefined): bigint | null {
  const [state, setState] = useState<{ key: string; value: bigint } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${network?.id}:${owner}:${token}`;
  useEffect(() => {
    if (!network || !owner || token === undefined) return;
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const client = getClient(network.id);
    // The coin through readCoinBalance: a balance no chain can hold is no answer (audit A2-L18).
    const read = token ? client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }) : readCoinBalance(client, { address: owner });
    read.then(
      (value) => live && setState({ key, value }),
      // No answer: asked again in a little while, for as long as the screen is up (an amount is not accepted before it is known).
      () => {
        if (live) again = setTimeout(() => setAttempt((n) => n + 1), 3000);
      },
    );
    return () => {
      live = false;
      clearTimeout(again);
    };
  }, [key, network, owner, token, attempt]);
  return state?.key === key ? state.value : null;
}

/** A deadline as a time of day; one on a later day is said with its day (a recipe's deadline may lie a week ahead). */
export function deadlineTime(at: number, now = Date.now()): string {
  const d = new Date(at);
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  const day = (t: number) => {
    const x = new Date(t);
    return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  };
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  return days === 0 ? hm : days === 1 ? `あした ${hm}` : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

/** How a step's values are said on the sheet: tokens by their symbol, addresses by the names the owner knows them by. */
export function viewContext(network: Network): ViewContext {
  return {
    token: (address) => {
      const f = knownToken(network, address);
      // A token the wallet does not list is known only by what its own contract says: the sheet shows its address with it.
      return f ? { symbol: f.symbol, decimals: f.decimals, listed: f.token !== null } : null;
    },
    nameOf: (address) => {
      const contact = findContact(getContactsStore().get(), address);
      if (contact) return contact.name;
      // Only an address the vault gave at this unlock (audit L31); a key typed in on its own is said so (audit R2-L8).
      const list = getAccountsStore().get();
      const own = list.accounts.find((a) => getAddress(a.address) === getAddress(address) && addressCheck.status(a.id) === 'ok');
      return own ? (keyImported(list, own) ? `${own.name}・鍵から読み込み` : own.name) : null;
    },
    time: (seconds) => deadlineTime(Number(seconds) * 1000),
  };
}

/** Makes sure the tokens a run will show are known (read from their contracts if the wallet does not list them). */
export async function learnTokens(network: Network, addresses: Address[]): Promise<void> {
  await Promise.all(addresses.filter((a) => knownToken(network, a) === undefined).map((a) => lookUp(network, a)));
}
