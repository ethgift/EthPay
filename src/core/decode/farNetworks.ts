import { bytesToHex, concat, hexToBytes, sha256, type Hex } from 'viem';

import { bech32, fives } from './bitcoin';

/**
 * Networks that are not Ethereum's kind, as the bridges of tokens name them, and how the wallets there show an address
 * (audit A4-J172, A4-J180): only of these does the sheet say that it cannot tell whose an address is, and ask for a look
 * at it. Everywhere else a receiver that is not the owner is said to be none of theirs. So one that is not in these
 * tables gets the stricter words, and a site cannot win the plainer ones for an address on a network like Ethereum by
 * writing something in front of it (the other side takes the last twenty bytes, audit A4-J178).
 *
 * From the bridges' own lists, read on 2026-12-24: metadata.layerzero-api.com, hyperlane-registry (chains/metadata.yaml),
 * axelar-contract-deployments (axelar-chains-config/info/mainnet.json). To be read again before a release (docs/EAS.md).
 */
type Form = 'base58' | 'hex' | 'tron' | 'raw' | { begins: string; same?: true };
export type Bridge = 'layerzero' | 'hyperlane' | 'axelar';

/**
 * By the number that stands in the call (Axelar: the name). 'hex': as it is, after 0x. 'raw': shown some other way there,
 * which the app does not have. `same`: a key of Ethereum's has the same twenty bytes there (as on Tron).
 */
const AWAY: Record<Bridge, ReadonlyMap<string, Form>> = {
  // Aptos, Movement, Sui, IOTA, Starknet; Solana; Tron; Initia; TON, Canton, Stellar.
  layerzero: new Map<string, Form>([
    ...['108', '30108', '30325', '30378', '30423', '30500'].map((n): [string, Form] => [n, 'hex']),
    ['30168', 'base58'],
    ...['420', '30420'].map((n): [string, Form] => [n, 'tron']),
    ['30326', { begins: 'init' }],
    ...['30343', '567', '30567', '30600'].map((n): [string, Form] => [n, 'raw']),
  ]),
  // Solana, and those made as it is (Eclipse, Nara, Solaxy, Sonic, SOON, svmBNB); Starknet, Paradex; Tron; Cosmos' own; Aleo, Radix.
  hyperlane: new Map<string, Form>([
    ...['1399811149', '1408864445', '40778959', '1936682104', '507150715', '50075007', '574456'].map((n): [string, Form] => [n, 'base58']),
    ...['358974494', '514051890'].map((n): [string, Form] => [n, 'hex']),
    ['728126428', 'tron'],
    ['1128614981', { begins: 'celestia' }],
    ['1668248429', { begins: 'cosmos' }],
    ['1570310961', { begins: 'dym', same: true }],
    ['6909546', { begins: 'inj', same: true }],
    ['1264145989', { begins: 'kyve' }],
    ['1835625579', { begins: 'milk' }],
    ['1853125230', { begins: 'neutron' }],
    ['1313817164', { begins: 'noble' }],
    ['875', { begins: 'osmo' }],
    ['745', { begins: 'stride' }],
    ['132556', { begins: 'terra' }],
    ...['1634493807', '1633970780'].map((n): [string, Form] => [n, 'raw']),
  ]),
  // (Cosmos' networks, Stellar and XRPL: the address is written there in its own letters.)
  axelar: new Map<string, Form>([
    ['solana', 'base58'],
    ['sui', 'hex'],
    ['stellar', 'raw'],
    ['xrpl', 'raw'],
  ]),
};
/** Axelar's networks of Ethereum's kind: an address there is twenty bytes, never letters. */
const AXELAR_LIKE_HERE = new Set(
  'arbitrum arc avalanche base berachain binance blast celo centrifuge ethereum fantom filecoin flow fraxtal hedera hyperliquid immutable kava linea mantle monad moonbeam optimism plume polygon robinhood scroll xrpl-evm'.split(' '),
);
/** An address written in its own letters: not one of this network's, with its 0x or without. */
export const MOST_LETTERS = 90;
const LETTERS = new RegExp(`^(?!0x|[0-9a-f]{40}$)[a-z0-9]{24,${MOST_LETTERS}}$`, 'i');
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/** Bytes as the letters they stand for, one each: a network's name, or an address written out. */
export const letters = (bytes: Hex): string => String.fromCharCode(...hexToBytes(bytes));

/**
 * An address on such a network, by what a call gives its bridge (`wide`: 32 bytes that a shorter one stands at the end
 * of): as the wallets there show it (`shown`), or the bytes as they are where the app does not have that form. `key`: its
 * twenty bytes where they are those of an Ethereum key here too. null for any other network, one that the app does not
 * know too, and for bytes that are none of that network's addresses though they may be somebody's (Tron's are twenty, as
 * here).
 */
export function awayAddress(bridge: Bridge, network: string, bytes: Hex, wide: boolean): { address: string; shown: boolean; key?: Hex } | null {
  const size = (bytes.length - 2) / 2;
  if (bridge === 'axelar' && !AXELAR_LIKE_HERE.has(network.toLowerCase()) && LETTERS.test(letters(bytes))) return { address: letters(bytes), shown: true };
  const form = AWAY[bridge].get(network);
  if (!form) return null;
  const asItIs = { address: bytes.toLowerCase(), shown: false };
  const twenty: Hex | null = size === 20 ? bytes : wide && /^0x0{24}/.test(bytes) ? `0x${bytes.slice(26)}` : null;
  if (form === 'tron') {
    if (!twenty) return null;
    const named: Hex = `0x41${twenty.slice(2)}`;
    return { address: base58(concat([named, `0x${sha256(sha256(named)).slice(2, 10)}`])), shown: true, key: twenty };
  }
  if (form === 'raw' || size !== 32) return asItIs;
  if (form === 'hex') return { ...asItIs, shown: true };
  if (form === 'base58') return { address: base58(bytes), shown: true };
  // (Accounts have twenty bytes there, contracts all 32.)
  return { address: bech32(form.begins, fives(hexToBytes(twenty ?? bytes))), shown: true, ...(form.same && twenty ? { key: twenty } : null) };
}

/** Bytes in the 58 letters that Solana's and Tron's wallets use: a zero byte in front stays, as a 1. */
function base58(bytes: Hex): string {
  let n = BigInt(bytes);
  let out = '';
  for (; n > 0n; n /= 58n) out = BASE58[Number(n % 58n)] + out;
  const zeros = bytesToHex(hexToBytes(bytes)).slice(2).match(/^(00)*/)![0].length / 2;
  return '1'.repeat(zeros) + out;
}
