// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
/**
 * Picking a number for the new key (the owner's design of 2026-12-04):
 * the first number believed unused is recommended and picked to start
 * with, any other unused number may be picked without a limit, and picking
 * far ahead asks once more.
 */

/** "Far ahead": this many or more past the number picked to start with. */
export const FAR_AHEAD = 20;

export function isFarAhead(picked: number, recommended: number): boolean {
  return picked - recommended >= FAR_AHEAD;
}

/**
 * How a number is shown to people: 1番目, 2番目 ... like the addresses of a
 * phrase (6-5). The number itself (ERC-8499's `account`) starts at 0.
 */
export const ordinal = (number: number): number => number + 1;

/** The caution for a pick far ahead. The wording is the owner's; do not change it. */
export function farAheadCaution(number: number): string {
  return `鍵を見失うリスクがあるため、小さい番号から詰めて使うことが推奨されています。この${ordinal(number)}番目の鍵でよろしいですか？`;
}

/** `0x9feb56…8298`: enough of a public key to tell two apart on a row. */
export function shortKey(publicKey: string): string {
  const hex = publicKey.replace(/^0x/, '');
  return hex.length <= 14 ? hex : `${hex.slice(0, 8)} ・・ ${hex.slice(-6)}`;
}
