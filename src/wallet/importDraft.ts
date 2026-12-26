import { whenLocked } from './lockSignal';

/**
 * The checked phrase between the import screen (or the restore from the cloud) and "pick addresses". Kept in memory
 * only, and cleared as soon as it is handed to the wallet.
 */
let draft: string | null = null;
/** The cloud the phrase was just read back from, when it was: the wallet is then marked as saved there. */
let from: 'icloud' | 'google' | null = null;

export const importDraft = {
  set(mnemonic: string, cloud: 'icloud' | 'google' | null = null) {
    draft = mnemonic;
    from = cloud;
  },
  get(): string | null {
    return draft;
  },
  /** Where the phrase came from: a cloud backup, or null when it was typed in. */
  cloud(): 'icloud' | 'google' | null {
    return draft === null ? null : from;
  },
  clear() {
    draft = null;
    from = null;
  },
};

// Not kept through a lock: at the first run the auto-lock has no keys to drop, and this stayed (audit A2-L13).
whenLocked(() => importDraft.clear());
