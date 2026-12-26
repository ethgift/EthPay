import { Redirect, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';

import { Button, Screen } from '@/components/ui';
import { extrasOk, TokenOptionsEditor } from '@/components/wallet/TokenOptionsEditor';
import { defaultMemo, type Token } from '@/core/tokens/registry';
import { t } from '@/i18n';
import { useFlowSteps } from '@/wallet/flowSteps';
import { tokenDraft } from '@/wallet/tokenDraft';
import { useTokenSite } from '@/wallet/tokenSiteState';

/**
 * 7-8 トークンの追加 ③: an address and a note for the new token. Both are
 * the owner's own and optional. Each field starts with what the app
 * found: the note with the name the token's contract gave, the address
 * with the site the public list gives for the token, when it has one
 * (wallet/tokenSiteState). The owner keeps, changes or deletes them;
 * つぎへ can be pressed straight away.
 */
export default function TokenOptionsScreen() {
  // The token found on the first screen; opened any other way, there is nothing to add.
  const [token] = useState(() => tokenDraft.get());
  return token ? <OptionsStep token={token} /> : <Redirect href="/manage/token-add" />;
}

function OptionsStep({ token }: { token: Token }) {
  const router = useRouter();
  const visited = useFlowSteps('token', 3);
  const site = useTokenSite(token);
  // What the owner typed, null for a field not touched yet. Kept if they go back and come here again.
  const [typed, setTyped] = useState(() => tokenDraft.extras());
  const offered = typed.url === null && !!site;
  const shown = { url: typed.url ?? site ?? '', memo: typed.memo ?? defaultMemo(token) };
  const { url, memo } = shown;
  useEffect(() => {
    tokenDraft.setExtras(typed, { url, memo });
  }, [typed, url, memo]);

  const ok = extrasOk(shown);
  const next = ok ? () => router.push('/manage/token-amount') : undefined;
  return (
    <Screen
      title={t('URL とメモ')}
      back
      scroll
      step={[3, 4, visited]}
      onSwipeNext={next}
      footer={<Button label={t('つぎへ')} trailingIcon="arrowRight" disabled={!next} onPress={next} />}
    >
      <TokenOptionsEditor
        extras={shown}
        found={offered}
        onChange={(e) => setTyped({ url: e.url === shown.url ? typed.url : e.url, memo: e.memo === shown.memo ? typed.memo : e.memo })}
      />
    </Screen>
  );
}
