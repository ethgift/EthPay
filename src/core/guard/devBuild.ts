import EthpayGuard from '../../../modules/ethpay-guard';

/**
 * Whether this is a development build (audit L35, A2-L70): the bundle says so (__DEV__), or the native build is a
 * debuggable one (modules/ethpay-guard: Android FLAG_DEBUGGABLE, iOS DEBUG), which is the development client. That
 * client loads JavaScript from wherever a link says even when the bundle it runs was made with `--no-dev` (__DEV__
 * false). Release builds (preview, production) are never debuggable. Builds made before the native answer existed,
 * Jest and the web: __DEV__ alone. Both are read at each call, never kept from when this file was loaded.
 */
export function isDevelopmentBuild(): boolean {
  if (__DEV__) return true;
  try {
    return EthpayGuard?.isDebuggableBuild?.() === true;
  } catch {
    return false;
  }
}
