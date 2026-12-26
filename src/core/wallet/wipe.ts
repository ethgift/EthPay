/**
 * Overwrites secret bytes once they are no longer needed. JS cannot promise
 * the engine kept no copy, but this keeps the window as short as we can.
 */
export function wipe(...buffers: (Uint8Array | null | undefined)[]): void {
  for (const b of buffers) b?.fill(0);
}
