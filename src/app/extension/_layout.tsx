// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { Stack } from 'expo-router';
import { useEffect } from 'react';

import { extensionRun } from '@/wallet/extensionRun';
import { runDraft } from '@/wallet/runDraft';

/** AI拡張: the steps of running an extension, and talking with the AI to make one. */
export default function ExtensionLayout() {
  // When these screens go away all together (closed, or taken away by a lock), a run that has sent nothing and
  // what its screens gathered are forgotten, and a run under way keeps no step on the sheet (audit R2-L13).
  useEffect(
    () => () => {
      extensionRun.putAside();
      runDraft.reset();
    },
    [],
  );
  return <Stack screenOptions={{ headerShown: false, animation: 'ios_from_right' }} />;
}
