import { Stack, useGlobalSearchParams, usePreventRemove, useRouter, useSegments } from 'expo-router';
import { useEffect } from 'react';

import { useToast } from '@/components/motion/Toast';
import { HELD_TEXT, heldMayShow, shopSession, useShopSession } from '@/wallet/shopState';
import { useWallet } from '@/wallet/WalletProvider';
import { t } from '@/i18n';

/**
 * お店のレジ (docs/SHOP.md): the register, the QR with
 * the wait for the payment, and the shop's settings.
 *
 * While the register is held (a locked shop), these screens are not left
 * by the back button, the back gesture or the phone's own back: only by
 * 「レジを閉じる」, which asks for Face ID or the PIN and goes back to the
 * shop's settings (the register itself guards that step: register/index). A screen opened over
 * them from outside (a link) is closed again. The app's own lock still
 * comes first: after it, the owner has confirmed with the same thing, and
 * the app goes back to the register (shopState: the register through the lock).
 */
export default function ShopLayout() {
  const session = useShopSession();
  const { status } = useWallet();
  const router = useRouter();
  const toast = useToast();
  const segments = useSegments();
  const held = session.held && status === 'unlocked';

  usePreventRemove(held, () => toast.show(t(HELD_TEXT)));

  // While held, only this shop's register, its payment screen and the scanner (opened from them) are where the
  // phone may be (audit I1): a link to the settings, to making a register or to joining a shop is closed again.
  const { id } = useGlobalSearchParams<{ id?: string }>();
  const outside = held && !heldMayShow(segments, id, session.shopId);
  useEffect(() => {
    if (!outside || !session.shopId) return;
    // A payment screen under it stays up, with its watch: the customer may have read its QR (audit A4-L81).
    const pay = shopSession.payUp();
    router.dismissTo(pay ? { pathname: '/register/pay', params: pay } : { pathname: '/register', params: { id: session.shopId } });
  }, [outside, router, session.shopId]);

  // Gone from the stack: the register starts afresh next time. Not when the app's lock dropped it: it is gone back to
  // after the unlock, with its order (shopState: the register through the lock).
  useEffect(
    () => () => {
      if (!shopSession.isAway()) shopSession.close();
    },
    [],
  );

  return <Stack screenOptions={{ headerShown: false, animation: 'ios_from_right', gestureEnabled: !held }} />;
}

