import { useEffect, useRef, useState } from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';

import { formatAmount } from '@/core/tokens/amount';

import { useMotion } from './useMotion';

type Props = {
  /** Smallest unit. */
  value: bigint;
  decimals: number;
  maxFraction?: number;
  style?: StyleProp<TextStyle>;
};

const MS = 700;

/**
 * An amount that counts to its new value when it changes (a balance after a
 * send or a refresh), instead of jumping. The first value is shown at once.
 */
export function AnimatedNumber({ value, decimals, maxFraction = 4, style }: Props) {
  const { reduced } = useMotion();
  const [shown, setShown] = useState(value);
  const from = useRef(value);

  useEffect(() => {
    const start = from.current;
    from.current = value;
    if (start === value) return;
    if (reduced) {
      // Next tick, so the state is not set inside the effect itself.
      const id = setTimeout(() => setShown(value), 0);
      return () => clearTimeout(id);
    }
    const t0 = Date.now();
    let raf = 0;
    const frame = () => {
      const p = Math.min(1, (Date.now() - t0) / MS);
      const eased = 1 - (1 - p) ** 3;
      const step = BigInt(Math.round(eased * 10_000));
      setShown(p >= 1 ? value : start + ((value - start) * step) / 10_000n);
      if (p < 1) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [reduced, value]);

  return (
    <Text style={style} numberOfLines={1} adjustsFontSizeToFit>
      {formatAmount(shown, decimals, maxFraction)}
    </Text>
  );
}
