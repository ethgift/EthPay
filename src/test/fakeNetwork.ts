import type { NetworkState } from 'expo-network';
import { useSyncExternalStore } from 'react';

/**
 * expo-network under Jest (jest.setup.ts): there is no phone to ask, so the state is set by the test. Every test
 * starts online; `setNetwork` changes the state and tells the listeners, as the system's callback would.
 */
const ONLINE: NetworkState = { type: 'WIFI' as NetworkState['type'], isConnected: true, isInternetReachable: true };

let state: NetworkState = ONLINE;
const listeners = new Set<(s: NetworkState) => void>();

export function setNetwork(next: NetworkState): void {
  state = next;
  for (const l of [...listeners]) l(next);
}

/** Back online for the next test, quietly: the last test's screens are being taken down. */
export function resetNetwork(): void {
  state = ONLINE;
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

export const fakeNetworkModule = {
  NetworkStateType: { NONE: 'NONE', UNKNOWN: 'UNKNOWN', CELLULAR: 'CELLULAR', WIFI: 'WIFI', ETHERNET: 'ETHERNET' },
  getNetworkStateAsync: async () => state,
  addNetworkStateListener: (fn: (s: NetworkState) => void) => {
    listeners.add(fn);
    return { remove: () => void listeners.delete(fn) };
  },
  useNetworkState: () =>
    useSyncExternalStore(
      subscribe,
      () => state,
      () => state,
    ),
  getIpAddressAsync: async () => '0.0.0.0',
  isAirplaneModeEnabledAsync: async () => false,
};
