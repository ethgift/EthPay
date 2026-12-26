// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { useToast } from '@/components/motion/Toast';
import { Button, Icon, Screen, Switch } from '@/components/ui';
import { AI_PROVIDER_IDS, AI_PROVIDERS, modelFor, type AiProviderId } from '@/core/ai/providers';
import { DEV_RECIPES } from '@/core/extensions/devFixture';
import { addExtension } from '@/core/extensions/store';
import { bytesToHex } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';
import { useTheme } from '@/theme';
import { providerUsable } from '@/wallet/aiClient';
import { useMaskedAiKeys } from '@/wallet/aiKeys';
import { chat } from '@/wallet/chatSession';
import { getAiStore, removeAiKey, SIG_CHECK_CONSENT, useAiSettings } from '@/wallet/aiState';
import { devLoopback, useDevLoopback } from '@/wallet/devLoopback';
import { getExtensionsStore } from '@/wallet/protectedStores';

/**
 * 設定 → AI拡張: the owner's own AI. With a key set for Claude or OpenAI,
 * the 「AI拡張」 tab appears; taking the key away takes the tab away again
 * (extensions already made are kept). The app talks to the AI company
 * straight from the phone with this key: the operator supplies no AI and
 * takes no fee.
 */
export default function AiSettingsScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const settings = useAiSettings();
  const loopback = useDevLoopback();
  const keys = useMaskedAiKeys();
  const [modelSheet, setModelSheet] = useState<AiProviderId | null>(null);
  const [removing, setRemoving] = useState<AiProviderId | null>(null);
  const [sigAsk, setSigAsk] = useState(false);
  const withKey = AI_PROVIDER_IDS.filter((p) => keys[p] && providerUsable(p));
  const active = keys[settings.provider] ? settings.provider : withKey[0];
  // On while the owner agreed to the sheet as it reads now, for a company that still has a key here.
  const sigOn = settings.sigCheck === SIG_CHECK_CONSENT && !!settings.sigCheckFor && !!keys[settings.sigCheckFor];
  // The company the check goes to (while on), or would go to (the one the sheet names): the button on a request
  // carries its name, 「Claude に確かめてもらう」, and the note and the sheet call the button by that name.
  const sigName = AI_PROVIDERS[sigOn && settings.sigCheckFor ? settings.sigCheckFor : (active ?? 'claude')].name;

  return (
    <Screen title="AI拡張" back scroll>
      <Text style={[styles.lead, { color: t.colors.ink }]}>
        自分の AI の APIキーを設定すると、コントラクトを直接呼ぶレシピを、AI と相談して作れます。
      </Text>

      {AI_PROVIDER_IDS.map((id) => {
        const p = AI_PROVIDERS[id];
        const usable = providerUsable(id);
        const key = usable ? keys[id] : undefined;
        const model = p.models.find((m) => m.id === modelFor(id, settings.models[id]));
        return (
          <View key={id} style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
            <View style={styles.head}>
              <View style={[styles.mark, { backgroundColor: key ? t.colors.action : t.colors.raise }]}>
                <Text style={[styles.markText, { color: key ? t.colors.onAction : t.colors.sub }]}>{p.name.slice(0, 1)}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.name, { color: t.colors.ink }]}>{p.name}</Text>
                <Text style={[t.type.num, styles.keyText, { color: key ? t.colors.ok : t.colors.sub }]}>{!usable ? 'まだ使えません' : (key ?? 'キーは未設定')}</Text>
              </View>
              {key && withKey.length > 1 ? (
                <Pressable
                  role="radio"
                  aria-checked={active === id}
                  accessibilityLabel={`${p.name}を使う`}
                  onPress={() => getAiStore().update((s) => ({ ...s, provider: id }))}
                  style={[styles.use, { backgroundColor: active === id ? t.colors.accentSoft : t.colors.bg }]}
                >
                  <Text style={[styles.useText, { color: active === id ? t.colors.accent : t.colors.sub }]}>{active === id ? '使用中' : '使う'}</Text>
                </Pressable>
              ) : null}
            </View>
            {usable && !p.available ? <Text style={[styles.note, { color: t.colors.sub }]}>開発用のビルドだけで選べます。実際のキーでは、まだ確かめていません。</Text> : null}
            {!usable ? (
              <>
                <Text style={[styles.note, { color: t.colors.sub }]}>この版では、まだ {p.name} とは話せません。</Text>
                {/* A key saved by another build of the app is not used here, and can still be taken away. */}
                {keys[id] ? (
                  <Pressable accessibilityRole="button" onPress={() => setRemoving(id)} style={styles.remove}>
                    <Text style={[styles.removeText, { color: t.colors.danger }]}>保存してあるキーを消す</Text>
                  </Pressable>
                ) : null}
              </>
            ) : key ? (
              <>
                {p.models.length > 1 ? (
                  <Pressable accessibilityRole="button" onPress={() => setModelSheet(id)} style={[styles.row, { backgroundColor: t.colors.bg }]}>
                    <Text style={[styles.rowLabel, { color: t.colors.sub }]}>モデル</Text>
                    <Text style={[styles.rowValue, { color: t.colors.ink }]} numberOfLines={1}>
                      {model?.name}
                    </Text>
                    <Icon name="chevronRight" size={20} color={t.colors.sub} />
                  </Pressable>
                ) : null}
                <View style={styles.buttons}>
                  <View style={{ flex: 1 }}>
                    <Button label="キーを替える" variant="secondary" fill={t.colors.bg} onPress={() => router.push({ pathname: '/settings/ai-key', params: { provider: id } })} />
                  </View>
                  <Pressable accessibilityRole="button" onPress={() => setRemoving(id)} style={styles.remove}>
                    <Text style={[styles.removeText, { color: t.colors.danger }]}>キーを消す</Text>
                  </Pressable>
                </View>
              </>
            ) : (
              <>
                <Button label="キーの取り方を見る" variant="secondary" fill={t.colors.bg} onPress={() => router.push({ pathname: '/settings/ai-guide', params: { provider: id } })} />
                <Button label="もう持っている（貼り付ける）" variant="secondary" fill={t.colors.bg} icon="paste" onPress={() => router.push({ pathname: '/settings/ai-key', params: { provider: id } })} />
              </>
            )}
          </View>
        );
      })}

      <View style={[styles.info, { backgroundColor: t.colors.accentSoft }]}>
        <Icon name="shield" size={22} color={t.colors.accent} />
        <Text style={[styles.infoText, { color: t.colors.accent }]}>
          AI の利用料は、AI の会社からあなたに請求されます。EthPay は AI を提供せず、料金も受け取りません。月額のチャットのプラン（Claude Pro や ChatGPT Plus）とは別に、API の登録と支払いが要ります。
        </Text>
      </View>
      <Text style={[styles.note, { color: t.colors.sub }]}>
        キーは、この端末の中にだけ保存します。EthPay の運営には送られず、あなたが選んだ AI の会社にだけ送ります。キーを設定すると、下のメニューに「AI拡張」が現れます。AI はレシピを作るだけで、ひみつの言葉や秘密鍵には届きません。取引は、いつもあなたが確認してから送ります。
      </Text>

      {withKey.length ? (
        <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <View style={styles.devRow}>
            <Text style={[styles.devLabel, { color: t.colors.ink }]}>サイトの依頼を AI に確かめてもらう</Text>
            <Switch
              value={sigOn}
              onValueChange={(v) => (v ? setSigAsk(true) : getAiStore().update((s) => ({ ...s, sigCheck: 0, sigCheckFor: null })))}
              accessibilityLabel="サイトの依頼を AI に確かめてもらう"
            />
          </View>
          <Text style={[styles.note, { color: t.colors.sub }]}>
            ブラウザで署名や取引を頼まれたとき、依頼の画面に「{sigName} に確かめてもらう」が出ます。押したときだけ、{sigName} に送ります。AI の答えは参考で、アプリの警告の代わりにはなりません。
          </Text>
        </View>
      ) : null}

      {__DEV__ ? (
        <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <Text style={[styles.note, { color: t.colors.sub }]}>開発用</Text>
          <View style={styles.devRow}>
            <Text style={[styles.devLabel, { color: t.colors.ink }]}>キーなしでタブを出す</Text>
            <Switch value={settings.devTab} onValueChange={(v) => getAiStore().update((s) => ({ ...s, devTab: v }))} accessibilityLabel="キーなしでタブを出す" />
          </View>
          <View style={styles.devRow}>
            <Text style={[styles.devLabel, { color: t.colors.ink }]}>AI の代わりに、この Mac のスタブと話す（この起動の間だけ）</Text>
            {/* Not kept: off at every launch, and the band says so while on (audit L36). */}
            <Switch value={loopback.stub} onValueChange={(v) => devLoopback.set('stub', v)} accessibilityLabel="AI の代わりに、この Mac のスタブと話す" />
          </View>
          <Button
            label="見本のレシピを入れる"
            variant="secondary"
            fill={t.colors.bg}
            onPress={() => {
              // Hand-written recipes for the local development chain (scripts/dev-chain.sh).
              getExtensionsStore().update((l) =>
                [...DEV_RECIPES].reverse().reduce((list, recipe) => (list.some((e) => e.recipe.name === recipe.name) ? list : addExtension(list, { id: bytesToHex(randomBytes(8)), recipe, now: Date.now() })), l),
              );
              toast.show('見本を入れました');
            }}
          />
        </View>
      ) : null}

      <BottomSheet visible={!!modelSheet} onClose={() => setModelSheet(null)} accessibilityLabel="モデル">
        {modelSheet ? (
          <View style={{ gap: 10 }}>
            <Text style={[t.type.title, { color: t.colors.ink }]}>{AI_PROVIDERS[modelSheet].name} のモデル</Text>
            {AI_PROVIDERS[modelSheet].models.map((m) => {
              const on = m.id === modelFor(modelSheet, settings.models[modelSheet]);
              return (
                <Pressable
                  key={m.id}
                  role="radio"
                  aria-checked={on}
                  onPress={() => {
                    getAiStore().update((s) => ({ ...s, models: { ...s.models, [modelSheet]: m.id } }));
                    setModelSheet(null);
                  }}
                  style={[styles.choice, { backgroundColor: on ? t.colors.accentSoft : t.colors.bg }]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.rowValue, { color: on ? t.colors.accent : t.colors.ink }]}>{m.name}</Text>
                    {m.note ? <Text style={[styles.note, { color: on ? t.colors.accent : t.colors.sub }]}>{m.note}</Text> : null}
                  </View>
                  {on ? <Icon name="check" color={t.colors.accent} /> : null}
                </Pressable>
              );
            })}
            <Text style={[styles.note, { color: t.colors.sub }]}>かしこいモデルほど、利用料は高くなります。料金は AI の会社のサイトで確かめられます。</Text>
          </View>
        ) : null}
      </BottomSheet>

      <BottomSheet visible={sigAsk} onClose={() => setSigAsk(false)} accessibilityLabel="AI に確かめてもらう">
        <View style={{ gap: 14 }}>
          <Text style={[t.type.title, { color: t.colors.ink }]}>サイトの依頼を AI に確かめてもらいますか？</Text>
          <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
            依頼の画面で「{AI_PROVIDERS[active ?? 'claude'].name} に確かめてもらう」を押すと、次のものを、あなたが使っている AI の会社（{AI_PROVIDERS[active ?? 'claude'].name}）に送ります。
          </Text>
          <Text style={[styles.sheetSub, { color: t.colors.ink }]}>
            ・依頼の中身（取引の送り先・金額・データ、署名する文や型付きデータ）{'\n'}・サイトの名前（ドメイン）{'\n'}・アプリがその依頼をどう読んだか、出した警告
          </Text>
          <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
            あなたのアドレス（このウォレットのどのアカウントも）は消してから送ります。残高や履歴は送りません。AI は、契約のソースを Sourcify（公開のソース置き場）で調べます。これはこの端末からで、Sourcify にはこの端末の IP アドレスが伝わります（1 回に 8 件まで）。{(active ?? 'claude') === 'claude' ? 'Claude の会社は、ウェブ検索（3 回まで）と、Etherscan などのエクスプローラーのページ（3 回まで）も見ます。こちらはその会社のサーバーからで、あなたの端末からではありません。検索には、ふつうの利用料とは別の料金がかかります。' : ''}
          </Text>
          <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
            AI の答えは参考です。まちがえることも、サイトの文にだまされることもあります。依頼を許可するかどうかは、いつもアプリの画面で、あなたが決めます。利用料は AI の会社からあなたに請求されます。
          </Text>
          <Button
            label="オンにする"
            onPress={() => {
              // The consent is to the company the sheet named: checks go to it only.
              getAiStore().update((s) => ({ ...s, sigCheck: SIG_CHECK_CONSENT, sigCheckFor: active ?? 'claude' }));
              setSigAsk(false);
            }}
          />
          <Button label="キャンセル" variant="secondary" onPress={() => setSigAsk(false)} />
        </View>
      </BottomSheet>

      <BottomSheet visible={!!removing} onClose={() => setRemoving(null)} accessibilityLabel="キーを消す">
        {removing ? (
          <View style={{ gap: 14 }}>
            <Text style={[t.type.title, { color: t.colors.ink }]}>{AI_PROVIDERS[removing].name} のキーを消しますか？</Text>
            <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
              {withKey.length > 1 ? 'この端末から、このキーを消します。' : 'この端末からキーを消すと、下のメニューの「AI拡張」も消えます。作ったレシピは残り、キーをもう一度設定すると、また使えます。'}
            </Text>
            <Button
              label="キーを消す"
              variant="danger"
              onPress={async () => {
                // A conversation that was using this key ends with it.
                if (chat.get()?.provider === removing) chat.end();
                await removeAiKey(removing);
                setRemoving(null);
                toast.show('キーを消しました');
              }}
            />
            <Button label="キャンセル" variant="secondary" onPress={() => setRemoving(null)} />
          </View>
        ) : null}
      </BottomSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  lead: { fontSize: 17, fontWeight: '700', lineHeight: 27 },
  card: { borderRadius: 28, padding: 18, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  mark: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  markText: { fontSize: 20, fontWeight: '800' },
  name: { fontSize: 19, fontWeight: '800' },
  keyText: { fontSize: 14 },
  use: { height: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: 'center' },
  useText: { fontSize: 14, fontWeight: '800' },
  row: { height: 52, borderRadius: 18, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowLabel: { fontSize: 14, fontWeight: '800' },
  rowValue: { flex: 1, fontSize: 16, fontWeight: '800', textAlign: 'right' },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  remove: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  removeText: { fontSize: 15, fontWeight: '800' },
  note: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  info: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  infoText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  devRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  devLabel: { flex: 1, fontSize: 16, fontWeight: '800', lineHeight: 22 },
  choice: { minHeight: 60, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  sheetSub: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
});
