/**
 * How many blocks a payment must be in, counting its own, before a register says 受け取りました
 * (audit H4, L12, L20). A payment in the newest block can still be undone when the chain goes another
 * way for a block or two.
 *
 * Provisional (DECISIONS D92: the numbers and the words are decided when the shop is released): these are
 * the design's recommendation (docs/security/fixes/clock-send.md §13), to be checked against how deep each
 * chain has lately been rewritten. A network the owner added waits the longest of these.
 */
const BY_NETWORK: Record<string, number> = {
  ethereum: 2,
  sepolia: 2,
  base: 5,
  optimism: 5,
  arbitrum: 20,
  polygon: 16,
  local: 1,
};
export const ADDED_NETWORK_CONFIRMATIONS = 20;

export function confirmationsFor(networkId: string): number {
  return BY_NETWORK[networkId] ?? ADDED_NETWORK_CONFIRMATIONS;
}

/** How many blocks a payment in block `at` is in, when the newest block is `head`. */
export function confirmationsOf(at: bigint, head: bigint): number {
  return head < at ? 0 : Number(head - at + 1n);
}
