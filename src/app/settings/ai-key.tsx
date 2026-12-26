// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useToast } from '@/components/motion/Toast';
import { Button, Icon, Screen, TextField } from '@/components/ui';
import { AI_PROVIDERS, checkKeyShape, isAiProviderId, modelFor, type KeyCheck } from '@/core/ai/providers';
import type { KeyStatus } from '@/core/ai/types';
import { looksLikeSecret } from '@/core/extensions/secretLike';
import { useTheme } from '@/theme';
import { aiClient } from '@/wallet/aiClient';
import { setAiKey } from '@/wallet/aiKeys';
import { getAiStore } from '@/wallet/aiState';
import { clearClipboard } from '@/wallet/clearClipboard';

type Check = { for: string; state: 'checking' | KeyStatus };

const SHAPE: Partial<Record<KeyCheck, string>> = {
  format: 'APIキーの形になっていません（sk- で始まる長い文字です）',
  'other-provider': 'ほかの会社のキーのようです',
  admin: 'これは管理用のキーです。ふつうの APIキーを入れてください',
};

/**
 * AI の APIキーの貼り付け (like 7-6): one field. A pasted key is checked
 * with its own provider (a request that costs nothing); only then 登録する
 * appears. Saved in the Keychain / Keystore; shown masked from then on.
 */
export default function AiKeyScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const params = useLocalSearchParams<{ provider?: string }>();
  const id = isAiProviderId(params.provider) ? params.provider : 'claude';
  const provider = AI_PROVIDERS[id];
  const [text, setTextRaw] = useState('');
  const [check, setCheck] = useState<Check | null>(null);
  const [secretWarning, setSecretWarning] = useState(false);
  // A private key or a secret phrase pasted here by mistake is dropped at once, from the clipboard too (audit A4-L32).
  const setText = (v: string) => {
    if (looksLikeSecret(v)) {
      void clearClipboard();
      setTextRaw('');
      setSecretWarning(true);
      return;
    }
    setSecretWarning(false);
    setTextRaw(v);
  };
  const key = text.trim();
  const shape = checkKeyShape(id, key);

  useEffect(() => {
    if (shape !== 'ok') return;
    const client = aiClient(id);
    if (!client) return;
    let live = true;
    const stop = new AbortController();
    Promise.resolve().then(() => live && setCheck({ for: key, state: 'checking' }));
    void client.checkKey(key, modelFor(id, getAiStore().get().models[id]), stop.signal).then((state) => live && setCheck({ for: key, state }));
    return () => {
      live = false;
      stop.abort();
    };
  }, [key, shape, id]);

  const state = shape === 'ok' && check?.for === key ? check.state : null;
  // 'model': the key itself is accepted; the model can be changed in the settings.
  const usable = state === 'ok' || state === 'model';

  return (
    <Screen
      scroll
      stagger={false}
      title={`${provider.name} の APIキーを\n貼り付けてください`}
      back
      footer={
        usable ? (
          <Button
            label="登録する"
            onPress={async () => {
              await setAiKey(id, key);
              getAiStore().update((s) => ({ ...s, provider: id }));
              setTextRaw('');
              toast.show('登録しました');
              router.dismissTo('/settings/ai');
            }}
          />
        ) : (
          <Button label="貼り付ける" icon="paste" onPress={async () => setText((await Clipboard.getStringAsync()).trim())} />
        )
      }
    >
      <TextField label="APIキー" value={text} onChangeText={setText} multiline autoCapitalize="none" autoCorrect={false} autoComplete="off" spellCheck={false} keyboardType="visible-password" />
      {secretWarning ? <Text style={[styles.msg, { color: t.colors.danger }]}>秘密鍵かひみつの言葉のようです。ここには入れません（消しました）。</Text> : null}
      {key && shape !== 'ok' && SHAPE[shape] ? <Text style={[styles.msg, { color: t.colors.danger }]}>{SHAPE[shape]}</Text> : null}
      {state === 'checking' ? <Text style={[styles.msg, { color: t.colors.ink }]}>たしかめています…</Text> : null}
      {usable ? (
        <View style={styles.okRow}>
          <View style={[styles.okIcon, { backgroundColor: t.colors.okSoft }]}>
            <Icon name="check" size={20} color={t.colors.ok} />
          </View>
          <Text style={[styles.msg, { color: t.colors.ok, flex: 1 }]}>{state === 'ok' ? `${provider.name} で使えるキーです` : 'キーは使えます（選んだモデルは、このキーでは使えないようです）'}</Text>
        </View>
      ) : null}
      {state === 'invalid' ? <Text style={[styles.msg, { color: t.colors.danger }]}>このキーは使えませんでした。もう一度確かめてください</Text> : null}
      {state === 'failed' ? <Text style={[styles.msg, { color: t.colors.danger }]}>たしかめられませんでした。電波のよいところで、もう一度ためしてください</Text> : null}
      <Text style={[styles.note, { color: t.colors.sub }]}>
        これは AI の会社につなぐための鍵です。ウォレットの秘密鍵やひみつの言葉とはちがいます。たしかめる時は、このキーを {provider.host}（{provider.company}）にだけ送ります。
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  msg: { fontSize: 17, fontWeight: '800', lineHeight: 25 },
  okRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  okIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  note: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
});
