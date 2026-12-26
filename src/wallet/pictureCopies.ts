import { requireOptionalNativeModule } from 'expo';

/**
 * The part of expo-file-system's native module that is used here. The module is in every build, as a part of `expo`
 * itself, so it is asked for by its name: the app needs no package of its own for it (pictureCopies.a4I42.test.ts
 * tells when `expo` no longer brings it).
 */
type Files = { cacheDirectory?: string | null; deleteAsync?(uri: string, options: { idempotent: boolean }): Promise<void> };

/** Where expo-image-picker and expo-image-manipulator put what they write, in the app's cache folder. Nothing else writes there. */
const FOLDERS = ['ImagePicker', 'ImageManipulator'];

/**
 * Deletes the copies that choosing a photo leaves in the app's cache folder (audit A4-I42): the photo as the system's
 * editor cut it, a second copy of it on Android (with the day it was taken and the phone's name in both), and the
 * small picture the icon is made of. The two parts never delete them, and the app is told where only one of them is,
 * so both folders go, each made again when it is next written to.
 *
 * Called when a photo was chosen, given up or could not be used, and once as the app starts, for what a run that was
 * closed in between, or an earlier build, left. It never throws: a photo is not refused because its copy stayed.
 */
export async function deletePictureCopies(): Promise<void> {
  try {
    const files = requireOptionalNativeModule<Files>('ExponentFileSystem');
    const cache = files?.cacheDirectory;
    if (!cache || !files.deleteAsync) return;
    const root = cache.endsWith('/') ? cache : `${cache}/`;
    await Promise.allSettled(FOLDERS.map((f) => files.deleteAsync!(root + f, { idempotent: true })));
  } catch {
    // A build without the module: nothing can be deleted from here.
  }
}
