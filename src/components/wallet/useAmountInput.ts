import { useState } from 'react';

import { parseAmount, toDecimalString } from '@/core/tokens/amount';

/** Largest whole part people can type (well above any real balance). */
const MAX_WHOLE_DIGITS = 15;

/**
 * Text typed on the number pad for an amount, kept valid as it is typed:
 * one dot, no more decimals than the token has, no leading zeros.
 */
export function nextAmountText(text: string, key: string, decimals: number): string {
  if (key === '.') {
    if (decimals === 0 || text.includes('.')) return text;
    return text === '' ? '0.' : `${text}.`;
  }
  if (!/^\d$/.test(key)) return text;
  const [whole, frac] = text.split('.');
  if (frac !== undefined) return frac.length >= Math.min(decimals, 8) ? text : text + key;
  if (whole === '0') return key;
  if (whole.length >= MAX_WHOLE_DIGITS) return text;
  return text + key;
}

export function useAmountInput(decimals: number, initial = '') {
  const [text, setText] = useState(initial);
  return {
    text,
    /** Smallest unit, or null while empty or unfinished ("1."). */
    value: text && !text.endsWith('.') ? parseAmount(text, decimals) : null,
    onDigit: (k: string) => setText((s) => nextAmountText(s, k, decimals)),
    onDelete: () => setText((s) => s.slice(0, -1)),
    /** Shows an exact amount (slider, "全部"). */
    setRaw: (raw: bigint) => setText(raw === 0n ? '' : toDecimalString(raw, decimals)),
    clear: () => setText(''),
  };
}
