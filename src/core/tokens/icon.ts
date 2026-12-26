import { base64 } from '@scure/base';
import { getAddress, isAddress } from 'viem';

/**
 * Where the picture of a token is looked for: the public list kept by
 * Trust Wallet (github.com/trustwallet/assets, MIT licence), which many
 * wallets use. A token's own contract carries no picture. The list has one
 * folder per chain and, in it, one per token named by its address in
 * checksum form (lowercase is not found), holding `logo.png`.
 *
 * Checked 2026-12-04: Ethereum, Polygon and Base answer with a PNG for
 * tokens the list knows and 404 for the rest. Robinhood Chain's folder added 2026-12-16, with its major tokens
 * (docs/TOKEN_LIST.md). Asking tells that server
 * which token is being looked up, so it is asked once per token and the
 * answer kept on the device (wallet/tokenIconState).
 */
const FOLDERS: Record<number, string> = {
  1: 'ethereum',
  10: 'optimism',
  56: 'smartchain',
  137: 'polygon',
  8453: 'base',
  4663: 'robinhoodchain',
  42161: 'arbitrum',
  43114: 'avalanchec',
};

/** The list's folder for a chain, or null when the chain is not on it (test networks). */
export function tokenListFolder(chainId: number): string | null {
  return FOLDERS[chainId] ?? null;
}

/** The address of a token's picture on the list, or null when the chain is not on it (test networks). */
export function tokenIconUrl(chainId: number, address: string): string | null {
  const folder = FOLDERS[chainId];
  if (!folder || !isAddress(address, { strict: false })) return null;
  return `https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/${folder}/assets/${getAddress(address)}/logo.png`;
}

/** The list asks for PNGs of at most 512 pixels and about 100 kB; a little more is let through, no further. */
export const MAX_TOKEN_ICON_BYTES = 160_000;
const MAX_SIDE = 1024;

/** A PNG's signature, then the header chunk that must come first: its length (13) and its name, IHDR. */
const PNG_WITH_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

/**
 * A downloaded file → the data URI the app keeps, or null. Only a PNG of a
 * sane size is taken, told by its own first bytes and header, never by
 * what the server says it is. The first chunk must be the header (IHDR):
 * with another one before it, the size read here would be that chunk's, and
 * the phone's decoder would read the real one further on (audit A4-I43).
 */
export function describeTokenIcon(file: Uint8Array): string | null {
  if (file.length < 33 || file.length > MAX_TOKEN_ICON_BYTES) return null;
  if (!PNG_WITH_HEADER.every((v, i) => file[i] === v)) return null;
  const width = u32(file, 16);
  const height = u32(file, 20);
  if (!width || !height || width > MAX_SIDE || height > MAX_SIDE) return null;
  return `data:image/png;base64,${base64.encode(file)}`;
}

/** A kept picture, if it is what describeTokenIcon makes. */
export function isTokenIconUri(v: unknown): v is string {
  return typeof v === 'string' && v.length < MAX_TOKEN_ICON_BYTES * 1.4 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v);
}

/** The file inside a kept picture, or null when it is not one. */
export function tokenIconBytes(uri: string): Uint8Array | null {
  if (!isTokenIconUri(uri)) return null;
  try {
    return base64.decode(uri.slice(uri.indexOf(',') + 1));
  } catch {
    return null;
  }
}
