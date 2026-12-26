// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useRouter } from 'expo-router';
import { useEffect } from 'react';

import { useWallet } from '@/wallet/WalletProvider';

/** Dev only: locks straight away so the lock screen can be tried without waiting for auto-lock. */
export default function DevLock() {
  const { lock, status } = useWallet();
  const router = useRouter();
  useEffect(() => {
    if (status === 'unlocked') lock();
    else if (status === 'locked') router.replace('/lock');
  }, [lock, status, router]);
  return null;
}
