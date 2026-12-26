import type { ImperativeRouter } from 'expo-router';

import { routerState, topRoute } from './browserScreen';

/** The last press, and the router's state it found: until that state changes, the press has not been carried out. */
let asked: { state: object; at: number } | null = null;
/** But no longer than this, in ms: a press the router let go of does not keep the next ones out. */
const ASKED_FOR = 1000;

/**
 * Puts the register's payment screen up, once for an order (audit A4 C285). The second of two quick presses of
 * 「QRコードを出す」 does nothing, by the router's state as the browser's screen does (browserScreen, audit A4-L3):
 * neither before the router has carried out the first, nor on the register the payment screen is coming up over. After
 * 「戻る」 or 「つぎの会計へ」 the state is another one, and it comes up again.
 */
export function toPayScreen(router: Pick<ImperativeRouter, 'push'>, params: Record<string, string>): void {
  const state = routerState();
  if (state && asked?.state === state && Math.abs(Date.now() - asked.at) < ASKED_FOR) return;
  if (topRoute(state) === 'pay') return;
  asked = state ? { state, at: Date.now() } : null;
  router.push({ pathname: '/register/pay', params });
}
