import { useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';

import { useProtectedSurface } from '@/core/guard/protect';
import { pinWeakness, WEAK_PIN_TEXT } from '@/core/vault/pinRules';
import { msg, t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { useHoldSiteNotices } from '@/wallet/siteNotice';

import { PinPad, type PinResult } from './PinPad';

/** Someone who saw the phone's own number typed would otherwise have this one too (audit A4-I113). */
export const OWN_NUMBER = msg('スマホのロックとは別の番号にしてください');

type Props = {
  /** The line under the title at the first step. */
  detail?: string;
  /** Called with the digits put in twice. 'clear' starts over from the first step. `started`: what onStart gave. */
  onSet: (pin: string, started?: number) => Promise<PinResult>;
  /** At each sixth digit, before anything waits; `second`: at the one that sets the passcode (PinPad's onStart). */
  onStart?: (second: boolean) => number;
  /** The two were not the same. */
  onMismatch?: (started?: number) => void;
  /** After the done animation. */
  onDone?: () => void;
  /**
   * What was typed is let go when the app is left (audit A4-M7): somebody else could have begun, for the owner to end. Not
   * at the first run, which has a rule of its own (D107).
   */
  dropOnLeave?: boolean;
};

/**
 * アプリ専用のパスコード, chosen: 6 digits, then the same again; an easy one is refused at once (audit L1). A whole screen:
 * at the first run on a phone without a screen lock, from Settings, and from the lock screen (docs/DEVICE_LOCK.md 1.4, 1.5,
 * 3.4, 5.2).
 */
export function NewPasscode({ detail = tl(OWN_NUMBER), onSet, onStart, onMismatch, onDone, dropOnLeave }: Props) {
  // The PIN is kept out of screenshots, recordings and the app switcher (audit R2-M4).
  useProtectedSurface('pin');
  // No site's notice over a PIN screen, as over the PIN sheet (audit L27, A2-L29): they wait until it has gone.
  useHoldSiteNotices(true);
  const t = useTheme();
  const [first, setFirst] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState(false);
  // The pad starts empty again with each round.
  const [round, setRound] = useState(0);
  const working = useRef(false);

  const startOver = () => {
    setFirst(null);
    setMismatch(false);
    setRound((n) => n + 1);
  };
  useEffect(() => {
    if (!dropOnLeave) return;
    // 'background' only: 'inactive' is also a Face ID prompt or the notification shade (iOS).
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background' && !working.current) startOver();
    });
    return () => sub.remove();
  }, [dropOnLeave]);

  const onSubmit = async (pin: string, started?: number): Promise<PinResult> => {
    if (first === null) {
      if (pinWeakness(pin)) return { kind: 'wrong', message: tl(WEAK_PIN_TEXT) };
      setFirst(pin);
      setMismatch(false);
      return { kind: 'clear' };
    }
    if (pin !== first) {
      onMismatch?.(started);
      setFirst(null);
      setMismatch(true);
      return { kind: 'wrong' };
    }
    working.current = true;
    let set = false;
    try {
      const r = await onSet(pin, started);
      set = r.kind === 'ok' || r.kind === 'opened';
      if (r.kind === 'clear') startOver();
      return r;
    } finally {
      // Set: the pad plays its ring, and the screen goes.
      if (!set) working.current = false;
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.bg, backgroundImage: t.gradients.screen }}>
      <PinPad
        key={`${round}:${first === null ? 'first' : 'confirm'}`}
        title={first !== null ? tl('もう一度入れてください') : mismatch ? tl('ちがう番号でした。決めなおしてください') : tl('EthPay のパスコードを決めてください')}
        detail={first === null ? detail : undefined}
        step={[first !== null ? 2 : 1, 2]}
        onStart={onStart && (() => onStart(first !== null))}
        onSubmit={onSubmit}
        onDone={onDone}
      />
    </View>
  );
}
