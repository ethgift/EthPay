import { hexToBytes, type Hex } from 'viem';

/**
 * A place that Bitcoin pays to, as bitcoin wallets show it (audit A4-J172). What turns a token back into bitcoin names it
 * as a script, in bytes that nobody can compare with an address of their own. The forms in use today (BIP 141, BIP 341;
 * written as BIP 173 and BIP 350 say): to a key, to a script, and Taproot's. Null for any other script.
 */
export function bitcoinAddress(script: Hex): string | null {
  const [, op, program] = script.toLowerCase().match(/^0x(0014|0020|5120)(.*)$/) ?? [];
  if (!op || program.length !== parseInt(op.slice(2), 16) * 2) return null;
  const version = op.startsWith('51') ? 1 : 0;
  return bech32('bc', [version, ...fives(hexToBytes(`0x${program}`))], version ? 0x2bc830a3 : 1);
}

const LETTERS = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

/** Groups of five bits as letters, behind what the network's addresses begin with and before a checksum (BIP 173; `end` 1, or BIP 350's). */
export function bech32(begin: string, data: readonly number[], end = 1): string {
  const codes = Array.from(begin, (c) => c.charCodeAt(0));
  const sum = checksum([...codes.map((c) => c >>> 5), 0, ...codes.map((c) => c & 31), ...data, 0, 0, 0, 0, 0, 0]) ^ end;
  return `${begin}1${[...data, ...[25, 20, 15, 10, 5, 0].map((by) => (sum >>> by) & 31)].map((v) => LETTERS[v]).join('')}`;
}

const TURNS = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

/** Bytes as groups of five bits, the last one filled up with zeros. */
export function fives(bytes: Uint8Array): number[] {
  const bits = Array.from(bytes, (b) => b.toString(2).padStart(8, '0')).join('');
  return (bits.match(/.{1,5}/g) ?? []).map((g) => parseInt(g.padEnd(5, '0'), 2));
}

function checksum(values: number[]): number {
  let c = 1;
  for (const v of values) {
    const top = c >>> 25;
    c = ((c & 0x1ffffff) << 5) ^ v;
    TURNS.forEach((turn, i) => {
      if ((top >>> i) & 1) c ^= turn;
    });
  }
  return c;
}
