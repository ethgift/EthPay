import type { ImageRef } from 'expo-image-manipulator';

import { middleSquare, REGISTER_ICON_SIDE, registerIconFromJpeg } from '@/core/shop/registerIcon';

import { deletePictureCopies } from './pictureCopies';

type Picker = typeof import('expo-image-picker');
type Manipulator = typeof import('expo-image-manipulator');

/**
 * The two native modules, loaded when a photo is chosen and not before: a build without them (an APK from before
 * they were added, running a newer bundle) shows the register's screens as before, and only choosing fails.
 */
function load(): { picker: Picker; manipulator: Manipulator } | null {
  try {
    return {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- guarded, see above
      picker: require('expo-image-picker') as Picker,
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- guarded, see above
      manipulator: require('expo-image-manipulator') as Manipulator,
    };
  } catch {
    return null;
  }
}

/** A photo larger than this on either edge is made smaller while it is read, so a camera's full size is never held. */
const READ_SIDE = 1024;

/**
 * Lets the owner choose a photo for a レジ's icon (docs/SHOP.md) and makes
 * the icon from it: cut square, REGISTER_ICON_SIDE pixels, written again as
 * a JPEG with nothing but the picture (core/shop/registerIcon.ts).
 *
 * The system's own photo picker is used (on Android the Photo Picker,
 * which needs no storage permission; on iPhone the picker that only hands
 * over the photo chosen), so the app asks for no permission and sees only
 * the one photo. Nothing is uploaded: the photo is read and written on the
 * phone. The copies made on the way are deleted, whatever came of it
 * (audit A4-I42).
 *
 * `null`: the owner closed the picker. `'failed'`: the photo could not be
 * made into an icon. Throws when the picker cannot be opened (this build
 * does not have it).
 */
export async function pickRegisterIcon(): Promise<string | null | 'failed'> {
  const lib = load();
  if (!lib) throw new Error('no image picker in this build');
  try {
    const picked = await lib.picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1, exif: false, base64: false });
    if (picked.canceled || !picked.assets?.length) return null;
    return await iconFrom(picked.assets[0].uri, lib.manipulator);
  } finally {
    await deletePictureCopies();
  }
}

/** The icon made from the photo the picker handed over, or `'failed'`. */
async function iconFrom(uri: string, { ImageManipulator, SaveFormat }: Manipulator): Promise<string | 'failed'> {
  const refs: ImageRef[] = [];
  try {
    // Read no larger than needed; the picker's square crop is not certain on every phone, so the middle is cut again.
    const read = await ImageManipulator.manipulate(uri, { maxWidth: READ_SIDE, maxHeight: READ_SIDE }).renderAsync();
    refs.push(read);
    const square = middleSquare(read.width, read.height);
    if (!square) return 'failed';
    const side = Math.min(square.width, REGISTER_ICON_SIDE);
    const small = await ImageManipulator.manipulate(read).crop(square).resize({ width: side, height: side }).renderAsync();
    refs.push(small);
    const saved = await small.saveAsync({ format: SaveFormat.JPEG, compress: 0.82, base64: true });
    return (saved.base64 && registerIconFromJpeg(saved.base64)) || 'failed';
  } catch {
    return 'failed';
  } finally {
    for (const r of refs) r.release();
  }
}
