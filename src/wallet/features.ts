/**
 * AI拡張 (docs/AI_EXTENSIONS.md): the whole feature sits behind this one
 * switch. With it off there is no settings row, no tab and no screen of
 * it, and nothing of it is loaded at start.
 *
 * On in development builds only. Whether and when it goes into a release
 * is the owner's decision (store review and the open points in the memo
 * come first); to release it, set this to `true`.
 */
export const AI_EXTENSIONS: boolean = __DEV__;

/**
 * お店のレジ (docs/SHOP.md): an option of its own, apart from AI拡張. With
 * this off there is no settings row, no tab and no screen of it, and the
 * scanner does not know its 「手数料はお店」 QR. With it on, the owner still
 * has to turn the option on in Settings before the 「お店」 tab appears.
 *
 * On in development builds only: the first release goes without the
 * register, its coupons and 「手数料はお店」 with it (the owner's decision
 * D16 of 2026-12-24; by those of 2026-12-12 and 2026-12-13 it was to
 * ship). Its code stays in the app, and it can come with a later release.
 * To release it, set this to `true`, take `SHOP` out of DEV_ONLY in
 * scripts/releaseGate.js, which stops a release build until then, and do
 * what docs/SHOP.md 「レジを出す時」 lists.
 */
export const SHOP: boolean = __DEV__;

/**
 * コントラクトの形のお店 (docs/SHOP_CONTRACT.md): shops with a contract
 * of their own, and paying them. With this off, a shop can only be the
 * simple kind, the scanner does not read an order's QR, and there is no
 * coupons screen.
 *
 * On in development builds only. The contract has had no outside audit and
 * is on no real chain (src/core/shop/contract/chain.ts lists where it is).
 * Held for now (the owner, 2026-12-12); its code stays in the app behind
 * this switch rather than being taken out (the owner, 2026-12-13).
 */
export const SHOP_CONTRACT: boolean = __DEV__;

/**
 * クーポンを人に渡す: the button on a coupon the shop made transferable.
 * A build-time switch, so that a build for one store can go without it
 * (docs/SHOP_CONTRACT.md, ストアの審査の読み 7). It is never switched from
 * a server.
 */
export const COUPON_HANDOVER: boolean = true;

/**
 * Where a shop whose name or coupons should not be shown can be reported
 * (docs/SHOP_CONTRACT.md, ストアの審査の読み 6). Not decided yet: the
 * operator names a public contact before a release. While it is null the
 * screens offer hiding a shop, and say nothing about reporting.
 */
export const REPORT_CONTACT: string | null = null;
