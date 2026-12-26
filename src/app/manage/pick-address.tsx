/**
 * Same screen as the first-run one, opened from ウォレットの管理 while
 * unlocked. It needs its own route: the first-run routes close as soon as
 * a wallet exists, which is what takes a new user from the PIN to home.
 */
export { default } from '@/wallet/screens/PickAddressScreen';
