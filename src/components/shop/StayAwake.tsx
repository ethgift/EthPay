import { useKeepAwake } from 'expo-keep-awake';
import { useEffect, useState } from 'react';

/** How long the simple register keeps the screen on while it waits for a payment, and what 「画面を点けたままにする」 adds (D147). */
export const REGISTER_AWAKE_MS = 5 * 60_000;

/** How long past its ticket's deadline a contract shop's payment screen keeps the screen on (D147). */
export const CONTRACT_AWAKE_AFTER_MS = 60_000;

/** How often the limit is looked at: a long timer is not relied on. */
const LOOK_MS = 5_000;

/** The time now (Date.now), looked at again every few seconds while `until` is ahead. */
export function useNowUntil(until: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // Looked at at once (a new limit may be past already), then every few seconds until the limit is.
    let timer: ReturnType<typeof setInterval> | undefined;
    const look = () => {
      const at = Date.now();
      setNow(at);
      if (at >= until) clearInterval(timer);
    };
    const first = setTimeout(look, 0);
    timer = setInterval(look, LOOK_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [until]);
  return now;
}

/**
 * Keeps the screen on while a payment is waited for, and only until `until` (Date.now time; audit A2-L71, decision
 * D147). Drawn only on the screen that shows the QR: on 「受け取りました」 or an error the screen goes dark as usual.
 * Past the limit the phone's own screen lock and the app's auto lock work as they always do. No lock of the app's own
 * is added for a screen left untouched (D147).
 */
export function StayAwake({ until }: { until: number }) {
  return useNowUntil(until) < until ? <Awake /> : null;
}

function Awake() {
  useKeepAwake();
  return null;
}
