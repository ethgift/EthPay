/**
 * The checked phrase handed from the import screen to 「使うアドレスを選んでください」 is not kept through a lock
 * (audit A2-L13). At the first run there is no key for the auto-lock to drop, and the phrase stayed here with no time
 * limit, as long as the app lived.
 */
import { importDraft } from '../importDraft';
import { tellLocked } from '../lockSignal';

// Not words: the draft keeps whatever string it is handed, and nothing here is derived.
const PHRASE = 'a checked phrase (stand-in)';

afterEach(() => importDraft.clear());

describe('importDraft (audit A2-L13)', () => {
  it('a lock lets the checked phrase go', () => {
    importDraft.set(PHRASE);
    tellLocked();
    expect(importDraft.get()).toBeNull();
  });

  it('without a lock it is kept until it is taken, as before', () => {
    importDraft.set(PHRASE);
    expect(importDraft.get()).toBe(PHRASE);
    importDraft.clear();
    expect(importDraft.get()).toBeNull();
  });
});
