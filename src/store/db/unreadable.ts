/**
 * The app's database could not be opened, or what is saved in it could not be read (audit A4-L28). Never taken for
 * "nothing is saved": the wallet's keys are elsewhere (Keychain/Keystore) and are still there.
 */
export class DataUnreadable extends Error {
  constructor() {
    super('The saved data could not be read.');
    this.name = 'DataUnreadable';
  }
}
