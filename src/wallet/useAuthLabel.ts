import { useEffect, useState } from 'react';

import { PHONE_AUTH, PIN_AUTH } from '@/core/limits/words';
import { t } from '@/i18n';
import { useSetting } from '@/store/settings';

import { useWallet } from './WalletProvider';

/** What confirming will ask for: "顔認証" / "指紋認証" / "Face ID"… or, without one, "パスワード認証" or "スマホの認証". */
export function useAuthLabel(): string {
  const wallet = useWallet();
  const [bio] = useSetting('biometrics');
  const device = wallet.mode === 'device';
  const other = device ? PHONE_AUTH : PIN_AUTH;
  const [label, setLabel] = useState(other);
  const { biometricSupport, biometricLabel } = wallet;
  useEffect(() => {
    let live = true;
    (async () => {
      const ok = (device || bio) && (await biometricSupport()) === 'ok';
      const l = ok ? await biometricLabel() : other;
      if (live) setLabel(l);
    })();
    return () => {
      live = false;
    };
  }, [bio, device, other, biometricSupport, biometricLabel]);
  // Both are kept as their keys (msg): shown in the app's language.
  return t(label);
}
