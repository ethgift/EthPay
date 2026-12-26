import { requireNativeView } from 'expo';
import type { ComponentType } from 'react';
import { Platform, View, type ViewProps } from 'react-native';

import EthpayGuard from '../../../modules/ethpay-guard';

type NativeProps = ViewProps & { sensitive?: boolean; keepClear?: boolean; secretInputs?: boolean };

/** modules/ethpay-guard's SensitiveView, on Android with a build that has it (it came with the accessibility functions). */
const NativeSensitive: ComponentType<NativeProps> | null =
  Platform.OS === 'android' && typeof EthpayGuard?.getA11yState === 'function' ? requireNativeView<NativeProps>('EthpayGuard') : null;

/**
 * Content kept from accessibility services that do not declare themselves a tool (audit R2-H1, R2-M1, R2-M4;
 * accessibility-secrets.md §3): on Android 14 and later, such a service gets nothing of what is inside, and cannot
 * click or type into it. TalkBack and Switch Access still can. Not stopped (audit A2-M1): a service that declares
 * itself a tool (its own say), and gestures a service injects. Android 16 throws away a non-tool's gesture at a
 * data-sensitive view (in its first release only behind a bugfix flag, in QPR2 always), but React Native and Gesture
 * Handler take each touch at their root views, before any view inside sees it. So this view's own setting stops no
 * press or swipe they handle: such a gesture is thrown away only while the whole window is data-sensitive, as it is
 * while other apps' windows are kept off it (filterTouchesWhenObscured on its decor view; core/guard/protect.ts).
 * Elsewhere a plain View. Lay it out as the View it stands in for (pass the style).
 *
 * `secretInputs`: something secret is typed in the text fields inside on the phone's keyboard (the password of a cloud
 * backup; the words and a key never are, D9). The keyboard is told that it is, and asked to learn nothing: React Native
 * 0.88 does not say it properly (SecretInput.kt; audit A4-L9). In a build made before, the fields are as they were.
 */
export function Sensitive({ children, keepClear, secretInputs, ...rest }: ViewProps & { keepClear?: boolean; secretInputs?: boolean }) {
  if (!NativeSensitive) return <View {...rest}>{children}</View>;
  // Always a boolean: the Kotlin prop takes a non-null Boolean, and an undefined one reaches it as null
  // ("Cannot set prop 'keepClear' … AssertionError" on every sheet that does not ask; device check 2026-12-13). A build
  // made before the prop ignores it, as it did `true`.
  return (
    <NativeSensitive sensitive keepClear={keepClear === true} secretInputs={secretInputs === true} {...rest}>
      {children}
    </NativeSensitive>
  );
}

/**
 * The key rows of a confirmation (the amount, the recipient, the warnings, the swipe): on Android 13 and later, other
 * apps' picture-in-picture windows are asked to keep clear of it while it shows (View.setPreferKeepClear; D142, audit
 * A2-L59). The system decides whether they move; makers' floating windows are not asked, and Android 12 and below
 * have no such request. `<Sensitive keepClear>` does both. Elsewhere, and in a build made before (the prop is left
 * out there), a plain View. Lay it out as the View it stands in for (pass the style).
 */
export function KeepClear({ children, ...rest }: ViewProps) {
  if (!NativeSensitive) return <View {...rest}>{children}</View>;
  return (
    <NativeSensitive keepClear {...rest}>
      {children}
    </NativeSensitive>
  );
}
