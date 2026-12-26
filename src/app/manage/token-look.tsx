import { Redirect, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';

import { Button, Screen } from '@/components/ui';
import { lookOf, lookToSave, TokenLookEditor, type LookDraft } from '@/components/wallet/TokenLookEditor';
import type { Token } from '@/core/tokens/registry';
import { t } from '@/i18n';
import { useFlowSteps } from '@/wallet/flowSteps';
import { tokenDraft } from '@/wallet/tokenDraft';

/**
 * 7-8 トークンの追加 ②: how the new token looks. Everything starts as the
 * app would choose it (its picture from the public list when there is one,
 * else the first letter of the symbol; a colour from the address), so
 * つぎへ can be pressed straight away.
 */
export default function TokenLookScreen() {
  // The token found on the screen before; opened any other way, there is nothing to add.
  const [token] = useState(() => tokenDraft.get());
  return token ? <LookStep token={token} /> : <Redirect href="/manage/token-add" />;
}

function LookStep({ token }: { token: Token }) {
  const router = useRouter();
  const visited = useFlowSteps('token', 2);
  const [look, setLook] = useState<LookDraft>(() => lookOf(token));
  useEffect(() => {
    tokenDraft.setLook(lookToSave(look));
  }, [look]);

  const next = () => router.push('/manage/token-options');
  return (
    <Screen
      title={t('アイコンと色')}
      back
      scroll
      step={[2, 4, visited]}
      onSwipeNext={next}
      footer={<Button label={t('つぎへ')} trailingIcon="arrowRight" onPress={next} />}
    >
      <TokenLookEditor token={token} look={look} onChange={setLook} />
    </Screen>
  );
}
