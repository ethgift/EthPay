/**
 * Whether a register with 「画面をロックする」 is open, facing customers
 * (told by shopState as its session changes). A notice pressed then opens
 * nothing (audit A4-L81): the history or a site's page would lie over the
 * payment screen, and it is no customer's to see. Apart from shopState, so
 * that the notices, which every sheet draws, do not load it. Memory only.
 */
let held = false;

export const registerHeld = (): boolean => held;
export function setRegisterHeld(next: boolean): void {
  held = next;
}
