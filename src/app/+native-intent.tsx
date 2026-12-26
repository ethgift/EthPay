import { incomingRoute } from '@/core/links/incoming';

/**
 * Every link that opens EthPay from outside passes here first (expo-router, native only). The decision is
 * core/links/incoming's; nothing here touches the stores or React. A link that is not allowed goes nowhere; at
 * launch it opens the start screen instead, as tapping the app's icon would. A link that only opens the app
 * ("ethpay://") changes nothing while the app is open: the phone brings it to the front, and the screen the owner was
 * on stays (audit A4-L67).
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  let to: string | null = null;
  try {
    to = incomingRoute(path, { dev: __DEV__ });
  } catch {
    to = null;
  }
  if (initial) return to ?? '/';
  return to === '/' ? null : to;
}
