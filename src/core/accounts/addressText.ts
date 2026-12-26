/**
 * How an own address is written where someone must tell it from a look-alike (audit R2-M3): 0x, then the hex in
 * groups of four. The long form keeps 8 characters at each end; 4 and 4 can be matched on a PC in seconds.
 */
const groups = (hex: string) => hex.match(/.{1,4}/g)?.join(' ') ?? hex;

/** 0x1234 abcd … 9876 fedc */
export function longAddress(address: string): string {
  const hex = address.slice(2);
  return `0x${groups(hex.slice(0, 8))} … ${groups(hex.slice(-8))}`;
}

/** 0x1234 abcd 5678 … all forty characters, in groups of four. */
export function groupedAddress(address: string): string {
  return `0x${groups(address.slice(2))}`;
}

/** One line for a sentence: 0x1234abcd…9876fedc */
export function midAddress(address: string): string {
  return `${address.slice(0, 10)}…${address.slice(-8)}`;
}
