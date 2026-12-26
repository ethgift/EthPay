import { useOpeningCover } from '@/wallet/openingCover';

import { A11ySheet } from './A11yNotice';
import { ActiveChangedSheet } from './ActiveChangedSheet';
import { BioChangedSheet } from './BioChangedSheet';
import { CloudOutcomeSheet } from './CloudOutcomeSheet';
import { WeakPinSheet } from './WeakPinSheet';

/**
 * The home screen's sheets that say something once after an unlock, one at a time in this order. Not before the cover
 * from the lock screen has gone (wallet/openingCover): the home screen is drawn under its done ring, and a sheet over
 * the ring was gone for good with one touch meant for nothing (audit A4-I112). A part of its own, so that the cover's
 * going does not draw the home screen again.
 */
export function OneTimeSheets() {
  if (useOpeningCover()) return null;
  return (
    <>
      <WeakPinSheet />
      <BioChangedSheet />
      <A11ySheet />
      <ActiveChangedSheet />
      <CloudOutcomeSheet />
    </>
  );
}
