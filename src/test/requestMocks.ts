import { useMemo } from 'react';
import type { Address } from 'viem';

import { knownAddresses, type KnownSources } from '@/core/contacts/lookalike';
import type { Right } from '@/core/decode/rights';
import type { Amount, Deposits } from '@/wallet/holdings';
import { forgetPairs, useWarnedPairs } from '@/wallet/lookalikeMemory';

/**
 * What the request sheet stands on, for its tests of the amounts (the owner's decisions D7 and D8 of 2026-12-24): what the
 * owner has is what the test says, and nothing is asked of a server. A test file takes each with
 *   jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
 */

/** What the owner has, and what is being read: undefined, no answer comes; null (or 'unknown'), nobody said. */
export const has: {
  balance: bigint | null | undefined;
  /** Of one token, by its address in small letters, where it is another than `balance`. */
  balances: Record<string, bigint | null | undefined>;
  nfts: bigint | null | undefined;
  deposits: Deposits | undefined;
  lent: Omit<Amount, 'amount'> | null | undefined;
  /** The contracts that are markets of Compound III, in small letters. Any other token says that it is none. */
  markets: Set<string>;
  /** Every read that was asked for. */
  asked: string[];
} = nobodySays();
/** Nothing is known of what the owner has, and no look-alike was warned about yet: how each test begins. */
export function nobodySays(): typeof has {
  forgetPairs();
  return { balance: null, balances: {}, nfts: null, deposits: { kind: 'unknown' }, lent: null, markets: new Set(), asked: [] };
}

const said = <T>(what: string, answer: T | undefined): Promise<T> => {
  has.asked.push(what);
  return answer === undefined ? new Promise(() => {}) : Promise.resolve(answer);
};
const at = (network: { id: string }, a: Address) => `${network.id} ${a.toLowerCase()}`;

const balanceNow = (network: { id: string }, _owner: Address, token: Address) => said(`balance ${at(network, token)}`, token.toLowerCase() in has.balances ? has.balances[token.toLowerCase()] : has.balance);
/** In place of wallet/holdings.ts. */
export const holdings = {
  HOLDINGS_WAIT_MS: 3_500,
  balanceNow,
  balancesNow: async (network: { id: string }, owner: Address, tokens: readonly Address[]) => new Map(await Promise.all(tokens.map(async (t) => [t.toLowerCase(), await balanceNow(network, owner, t)] as const))),
  nftsNow: (network: { id: string }, _owner: Address, collection: Address) => said(`nfts ${at(network, collection)}`, has.nfts),
  depositsFor: (network: { id: string }, _owner: Address, contract: Address, right: Right): Promise<Deposits> =>
    said(`${right.read ?? 'deposits'} ${at(network, contract)}`, right.read === 'comet' && !has.markets.has(contract.toLowerCase()) ? { kind: 'unknown' } : has.deposits),
  tokenLent: (network: { id: string }, contract: Address) => said(`lent ${at(network, contract)}`, has.lent),
};

/** The wallet's list: JPYC, USDC, WETH and DAI on Ethereum, USDC on Base. */
export const LISTED = {
  JPYC: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29',
  USDC: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  WETH: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
  DAI: '0x6B175474E89094C44Da98b954EedeAC495271d0F',
} as const satisfies Record<string, Address>;
export const BASE_USDC: Address = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const decimals = (symbol: string) => (symbol === 'USDC' ? 6 : 18);
export const tokenState = {
  allTokens: (network: string) =>
    network === 'ethereum'
      ? Object.entries(LISTED).map(([symbol, address]) => ({ id: `ethereum:${symbol}`, address, symbol, decimals: decimals(symbol) }))
      : network === 'base'
        ? [{ id: 'base:USDC', address: BASE_USDC, symbol: 'USDC', decimals: 6 }]
        : [],
  removedTokens: () => [],
};

/** Tokens that the wallet does not list (one a market of Compound III, one that calls itself USDC), and an NFT collection; anything else does not answer. */
export const VAULT: Address = '0xBEEF01735c132Ada46AA9aA4c54623cAA92A64CB';
export const COMET: Address = '0xc3d688B66703497DAA19211EEdff47f25384cdc3';
export const FAKE_USDC: Address = '0xFa4e000000000000000000000000000000005dC0';
const TOKENS: Record<string, { symbol: string; decimals: number }> = {
  [VAULT.toLowerCase()]: { symbol: 'steakUSDC', decimals: 18 },
  [COMET.toLowerCase()]: { symbol: 'cUSDCv3', decimals: 6 },
  [FAKE_USDC.toLowerCase()]: { symbol: 'USDC', decimals: 6 },
};
export const COLLECTION: Address = '0xC36442b4a4522E871399CD717aBDD847Ab11FE88';
const is = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const chainState = {
  getClient: () => ({
    readContract: async ({ address, functionName }: { address: string; functionName: string }) => {
      if (functionName === 'supportsInterface') return is(address, COLLECTION);
      const token = TOKENS[address.toLowerCase()];
      if (token && functionName === 'symbol') return token.symbol;
      if (token && functionName === 'decimals') return token.decimals;
      throw new Error('revert');
    },
  }),
  getHistoryStore: () => ({ get: () => [] }),
};

/** Whom the wallet knows, and what the owner set: a test fills in what it needs. */
export const sources: { contacts: { id: string; address: Address; name: string; icon: string; color: string; trusted: boolean; createdAt: number }[]; history: never[]; own: never[] } = { contacts: [], history: [], own: [] };
/** With the pairs of look-alikes that a sheet has warned about, as in the app: drawing one changes what the next one compares with. */
const useSources = (): KnownSources => {
  const warned = useWarnedPairs();
  return useMemo(() => ({ ...sources, warned }), [warned]);
};
export const knownRecipients = {
  useRecipientSources: useSources,
  useKnownAddresses: () => {
    const from = useSources();
    return useMemo(() => knownAddresses(from), [from]);
  },
};
export const protectedStores = {
  getContactsStore: () => ({ get: () => sources.contacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
};
export const router = { useRouter: () => ({ back: () => {}, canGoBack: () => true, replace: () => {} }) };
