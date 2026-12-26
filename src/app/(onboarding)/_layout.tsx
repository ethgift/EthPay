import { Stack, useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';

import { useConsentGiven } from '@/wallet/consent';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * First-run screens (no wallet yet) and the backup steps (wallet unlocked)
 * share this group. When the wallet is saved the first-run screens close and the
 * app goes on to the backup question, or home for an imported wallet.
 *
 * Before any of them, once for the phone: the terms of use and the privacy
 * policy (consent). Until they are agreed to, every first-run screen leads
 * there, a link straight to one of them too.
 */
export default function OnboardingLayout() {
  const { status, backupWalletId, setupRound } = useWallet();
  const agreed = useConsentGiven();
  const router = useRouter();
  // Away for longer than the auto-lock time before the PIN was set: the wallet being set up was let go, and the
  // first-run screens go back to the first one, taking what they held with them (D107, audit A2-L13).
  const round = useRef(setupRound);
  useEffect(() => {
    if (setupRound === round.current) return;
    round.current = setupRound;
    if (status === 'new') router.dismissTo('/welcome');
  }, [setupRound, status, router]);
  const first = status === 'new';
  const onward = backupWalletId ? '/backup-ask' : '/';
  return (
    <Stack screenOptions={{ headerShown: false, animation: 'ios_from_right' }}>
      <Stack.Protected guard={first && !agreed} redirectTo={first ? '/welcome' : onward}>
        <Stack.Screen name="consent" options={{ gestureEnabled: false, animation: 'fade' }} />
      </Stack.Protected>
      <Stack.Protected guard={first && agreed} redirectTo={first ? '/consent' : onward}>
        <Stack.Screen name="welcome" />
        <Stack.Screen name="import" />
        <Stack.Screen name="cloud-restore" />
        <Stack.Screen name="pick-address" />
        <Stack.Screen name="pin-setup" options={{ gestureEnabled: false, animation: 'fade_from_bottom' }} />
      </Stack.Protected>
      <Stack.Protected guard={status === 'unlocked'}>
        <Stack.Screen name="backup-ask" options={{ gestureEnabled: false, animation: 'fade' }} />
        <Stack.Screen name="backup-method" />
        <Stack.Screen name="backup" />
        <Stack.Screen name="word-check" />
        <Stack.Screen name="cloud-backup" />
      </Stack.Protected>
    </Stack>
  );
}
