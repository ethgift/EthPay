import type { Fetcher } from '../source';

/** Addresses of a made-up vault behind a proxy, and of something nobody published. */
export const PROXY = '0x3333333333333333333333333333333333333333';
export const IMPL = '0x4444444444444444444444444444444444444444';
export const UNKNOWN = '0x5555555555555555555555555555555555555555';
export const PLAIN = '0x6666666666666666666666666666666666666666';

const vaultAbi = [
  { type: 'constructor', inputs: [] },
  { type: 'event', name: 'Deposit', inputs: [] },
  { type: 'function', name: 'deposit', stateMutability: 'nonpayable', inputs: [{ name: 'assets', type: 'uint256', internalType: 'uint256' }, { name: 'receiver', type: 'address' }], outputs: [{ name: 'shares', type: 'uint256' }] },
  { type: 'function', name: 'deposit', stateMutability: 'nonpayable', inputs: [{ name: 'assets', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'previewDeposit', stateMutability: 'view', inputs: [{ name: 'assets', type: 'uint256' }], outputs: [{ name: '', type: 'uint256' }], constant: true },
  { type: 'function', name: 'vote', stateMutability: 'nonpayable', inputs: [{ name: 'proposal', type: 'uint256' }, { name: 'support', type: 'bool' }], outputs: [] },
  { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }] },
  // A type a recipe cannot fill: left out.
  { type: 'function', name: 'callback', stateMutability: 'nonpayable', inputs: [{ name: 'f', type: 'function' }], outputs: [] },
];

/** What the public source repository answers, in the shape read on 2026-12-04. */
const ANSWERS: Record<string, { status: number; body: unknown }> = {
  [`1/${PLAIN.toLowerCase()}`]: {
    status: 200,
    body: { match: 'exact_match', creationMatch: 'exact_match', runtimeMatch: 'exact_match', chainId: '1', address: PLAIN, abi: vaultAbi, compilation: { name: 'Vault' }, proxyResolution: { isProxy: false, proxyType: null, implementations: [] } },
  },
  [`1/${PROXY.toLowerCase()}`]: {
    status: 200,
    body: {
      match: 'match',
      chainId: '1',
      address: PROXY,
      abi: [{ type: 'function', name: 'admin', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'address' }] }],
      compilation: { name: 'TransparentProxy' },
      proxyResolution: { isProxy: true, proxyType: 'EIP1967Proxy', implementations: [{ address: IMPL, name: 'Vault' }] },
    },
  },
  [`1/${IMPL.toLowerCase()}`]: { status: 200, body: { match: 'exact_match', chainId: '1', address: IMPL, abi: vaultAbi, compilation: { name: 'Vault' }, proxyResolution: { isProxy: false, implementations: [] } } },
  [`1/${UNKNOWN.toLowerCase()}`]: { status: 404, body: { match: null, creationMatch: null, runtimeMatch: null, chainId: '1', address: UNKNOWN } },
};

export const SOURCE_FILES = { 'src/Vault.sol': { content: 'contract Vault { /* … */ }' }, 'src/lib/Math.sol': { content: 'library Math {}' } };

/** Stands in for the source repository. `calls` counts what was asked. */
export function fakeSourcify(): { fetcher: Fetcher; calls: string[] } {
  const calls: string[] = [];
  const fetcher: Fetcher = async (url) => {
    calls.push(url);
    const m = /\/v2\/contract\/(\d+)\/(0x[0-9a-fA-F]{40})\?fields=(.+)$/.exec(url);
    if (!m) return { status: 500, json: async () => ({}) };
    const [, chain, address, fields] = m;
    if (chain !== '1') return { status: 400, json: async () => ({ customCode: 'unsupported_chain', message: `Chain ${chain} not found` }) };
    const answer = ANSWERS[`${chain}/${address.toLowerCase()}`] ?? { status: 404, body: { match: null } };
    if (fields === 'sources') return { status: answer.status, json: async () => (answer.status === 200 ? { ...(answer.body as object), sources: SOURCE_FILES } : answer.body) };
    return { status: answer.status, json: async () => answer.body };
  };
  return { fetcher, calls };
}
