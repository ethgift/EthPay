import { NativeModule, requireOptionalNativeModule } from 'expo';

import type { NativeCloudEntry } from './EthpayCloud.types';

/**
 * The app's own way to the owner's cloud, for the encrypted backup (M1-7, screen 6-3). Absent (null) in Jest, on the
 * web and in a build made before it was added: the app then says the cloud cannot be used.
 *
 * Android: only hands out a short-lived Google access token for the Drive "application data folder"
 * (`drive.appdata`, fixed in the native code: JS cannot ask for another permission). The requests to Drive are made
 * in JS (src/core/backup/drive.ts).
 *
 * iOS: keeps the files in the app's own iCloud container (CloudKit, the owner's private database); there is no token.
 */
declare class EthpayCloudModule extends NativeModule {
  /** Android: whether Google Play services are there. */
  googleAvailable?(): boolean;
  /** Android: Google Play services' ConnectionResult (0 there, 1 missing, 2 too old, 3 off, 9 not genuine, 18 updating). */
  googleStatus?(): number;
  /**
   * Android: an access token for the Drive app folder. Shows Google's own account chooser or consent when needed;
   * with `choose`, the account chooser always (to look in another account).
   */
  authorizeDrive?(choose: boolean): Promise<string>;
  /** Android: this token was refused; Google Play services are not to hand it out again. */
  forgetToken?(token: string): Promise<void>;

  /** iOS: whether this build has an iCloud container at all. */
  icloudAvailable?(): boolean;
  icloudList?(): Promise<NativeCloudEntry[]>;
  icloudSave?(name: string, text: string): Promise<NativeCloudEntry>;
  icloudRead?(id: string): Promise<string>;
  icloudRemove?(id: string): Promise<void>;
}

export default requireOptionalNativeModule<EthpayCloudModule>('EthpayCloud');
