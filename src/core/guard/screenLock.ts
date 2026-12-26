import EthpayGuard from '../../../modules/ethpay-guard';

/**
 * Whether the phone has a screen lock that asks for something (docs/DEVICE_LOCK.md 1.4, 5.2), from modules/ethpay-guard.
 * 'none' only when the system says exactly that; 'unknown' for everything else, a build without the function included.
 */
export type ScreenLock = 'set' | 'none' | 'unknown';

export function screenLock(): ScreenLock {
  try {
    const answer: unknown = EthpayGuard?.getScreenLock?.();
    return answer === 'set' || answer === 'none' ? answer : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Opens the phone's settings for a screen lock. False where there is no way to (iPhone, or no such screen). */
export async function openScreenLockSettings(): Promise<boolean> {
  try {
    return (await EthpayGuard?.openScreenLockSettings?.()) ?? false;
  } catch {
    return false;
  }
}
