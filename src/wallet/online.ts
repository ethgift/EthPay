import { useNetworkState, type NetworkState } from 'expo-network';
import { useEffect, useState } from 'react';

/**
 * How long the phone must stay without the internet before the app says so (ms). A Wi-Fi network that has just
 * been joined is checked by Android for a moment before it counts as reaching the internet; a short wait keeps the
 * red strip from blinking on at every such change. Coming back is shown at once.
 */
export const OFFLINE_AFTER_MS = 2000;

/**
 * Whether a state from expo-network means the phone cannot reach the internet. Only a definite "no" counts: the
 * fields are absent until the first answer comes, and nothing is said then.
 *
 * - Android: `isInternetReachable` is true only when the active network has been checked by the system (the
 *   network's VALIDATED capability). A Wi-Fi that is joined but leads nowhere (a hotel's sign-in page, a router
 *   with no line) reports `isConnected: true, isInternetReachable: false`, and counts as offline here too.
 * - iOS: `isInternetReachable` is the same as `isConnected`.
 * - Web: both follow `navigator.onLine`.
 */
export function isOffline(state: NetworkState): boolean {
  return state.isInternetReachable === false || state.isConnected === false;
}

/**
 * True while the phone cannot reach the internet. It listens for the system's changes (expo-network's listener),
 * never polls, and says "offline" only after {@link OFFLINE_AFTER_MS} without the internet.
 */
export function useOffline(): boolean {
  const offlineNow = isOffline(useNetworkState());
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!offlineNow) return;
    const timer = setTimeout(() => setShown(true), OFFLINE_AFTER_MS);
    return () => {
      clearTimeout(timer);
      // Back online: the next drop waits again before it is shown.
      setShown(false);
    };
  }, [offlineNow]);
  return offlineNow && shown;
}
