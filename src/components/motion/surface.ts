import { createContext, useContext } from 'react';

/**
 * What a part is sitting on. Sheets are white, so parts that are white on
 * the sky background (fields, quiet buttons, number keys) take the
 * background colour there instead, without each screen having to say so.
 * The browser's sheets are made of the screens' ground, not of white
 * (BottomSheet `ground`): the parts in them are told `screen`.
 */
export const SurfaceContext = createContext<'screen' | 'sheet'>('screen');

export function useOnSheet(): boolean {
  return useContext(SurfaceContext) === 'sheet';
}
