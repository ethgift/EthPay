import * as Clipboard from 'expo-clipboard';

/**
 * Empties the phone's clipboard once secret words or a private key came in from it: what the app says is gone, or has
 * taken in, is not left there for the next app or the next paste (audit A4-L32). For every way into a field, the
 * phone's own paste menu included. Nothing waits for it, and a phone that refuses stops nothing else.
 */
export async function clearClipboard(): Promise<void> {
  try {
    await Clipboard.setStringAsync('');
  } catch {
    // The field is emptied all the same.
  }
}
