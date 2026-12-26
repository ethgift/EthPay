import { createContext, useEffect, useId } from 'react';

/**
 * The sheets on the screen (BottomSheet, and the app's other windows over it: the open tabs, a transaction's card),
 * counted once for the whole app (audit A4 C262, J41). An iPhone shows one at a
 * time: one that is to come up while another is there, or still on its way down, is refused without a word and never
 * drawn, and what waits for its answer (パスワード認証, and every confirmation after it) waits for ever. So there a
 * sheet waits here until the others have gone. Android draws each in a window of its own: none waits.
 */
const up = new Set<string>();
const waiting = new Set<() => void>();

/** However long the others stay: a sheet that never said it had gone must not keep the next one away. */
export const SHEET_WAIT_MS = 1500;
/**
 * One that the phone did not say it has shown within this goes back to waiting: the others may not have gone, and a
 * window that is not the app's own (the phone's share sheet, a page's file picker) is not counted here.
 */
export const SHEET_SHOWN_MS = 1000;

/** Drawn inside another sheet: an iPhone shows such a one over it. */
export const InSheet = createContext(false);

export function sheetUp(id: string): void {
  up.add(id);
}

export function sheetGone(id: string): void {
  if (up.delete(id)) for (const look of [...waiting]) look();
}

/** For a window that is not a BottomSheet: counted as one while `up`. */
export function useSheetUp(up: boolean): void {
  const id = useId();
  useEffect(() => {
    if (!up) return;
    sheetUp(id);
    return () => sheetGone(id);
  }, [up, id]);
}

/** `come` once no other sheet is up or after SHEET_WAIT_MS all the same. Returns how to call it off. */
export function whenSheetsGone(id: string, come: () => void): () => void {
  const over = () => {
    waiting.delete(look);
    clearTimeout(timer);
  };
  const go = () => {
    over();
    // Taken at once: another that waited too sees this one.
    up.add(id);
    come();
  };
  const look = () => {
    if ([...up].every((x) => x === id)) go();
  };
  const timer = setTimeout(go, SHEET_WAIT_MS);
  waiting.add(look);
  look();
  return over;
}
