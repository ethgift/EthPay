import { isStorageFull, STORAGE_FULL_SAVE_TEXT } from '@/core/vault/storageFull';
import { msg, t } from '@/i18n';

/** Why something could not be saved: the phone is full, or `otherwise`. Never a guess at another reason (audit A4 C258). */
export function saveErrorText(e: unknown, otherwise: string = msg('保存できませんでした')): string {
  return t(isStorageFull(e) ? STORAGE_FULL_SAVE_TEXT : otherwise);
}

/**
 * Saves with `save`, and says so when it could not be written: true only once it is. What was done is said only after
 * it (「消しました」 over a list that comes back at the next start; audit A4 C258).
 */
export async function trySave(toast: { show(text: string): void }, save: () => unknown): Promise<boolean> {
  try {
    await save();
    return true;
  } catch (e) {
    toast.show(saveErrorText(e));
    return false;
  }
}
