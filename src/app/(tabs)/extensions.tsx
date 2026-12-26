// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { Button, EmptyState, Icon, Screen, TextField } from '@/components/ui';
import { GemBackdrop } from '@/components/ui/GemBackdrop';
import { LIMITS } from '@/core/extensions/recipe';
import { removeExtension, renameExtension, type Extension } from '@/core/extensions/store';
import { useTheme } from '@/theme';
import { hasConsent, hasGuideConsent, PAGE_CONSENT_VERSION, useActiveAi, useAiSettings } from '@/wallet/aiState';
import { extensionRun, useExtensionRun } from '@/wallet/extensionRun';
import { networkOfChain, useExtensions } from '@/wallet/extensionState';
import { pageStore, usePages } from '@/wallet/pageStore';
import { getExtensionsStore } from '@/wallet/protectedStores';
import { runDraft } from '@/wallet/runDraft';

/** The tiles wear the glass of the app icon, running from sky through blue to violet down the list (as in Settings). */
const FACET = 'linear-gradient(135deg, rgba(255,255,255,0.26) 0%, rgba(255,255,255,0.10) 50%, rgba(255,255,255,0) 50%)';
const PANES = [
  `${FACET}, linear-gradient(135deg, #3AA8FF 0%, #1F62FF 100%)`,
  `${FACET}, linear-gradient(135deg, #2F78FF 0%, #5B5BFF 100%)`,
  `${FACET}, linear-gradient(135deg, #6660FF 0%, #A47CFF 100%)`,
];

/**
 * AI拡張: the owner's extensions, each a function that runs a contract,
 * built by talking with the owner's own AI. Tap one to run it; the wallet's
 * own confirmation sheet still stands before every transaction. The tab
 * only exists once an AI key is set (Settings → AI拡張).
 */
export default function ExtensionsScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const list = useExtensions();
  const ai = useActiveAi();
  const settings = useAiSettings();
  const [menu, setMenu] = useState<Extension | null>(null);
  const [mode, setMode] = useState<'menu' | 'rename' | 'remove'>('menu');
  const [name, setName] = useState('');
  const stopped = list.some((e) => e.disabled);
  const pages = usePages();
  // Read with the list: it changes when the list does.
  const unshown = pageStore.dropped();
  const [making, setMaking] = useState(false);
  const [droppingHeld, setDroppingHeld] = useState(false);

  const going = useExtensionRun();
  const underWay = going && extensionRun.underWay() ? going : null;
  // Back on the list with nothing sent and nothing that may have been sent: what was typed for a run that was
  // given up is forgotten, so it cannot be opened again later from outside (a link) with its old values.
  useFocusEffect(
    useCallback(() => {
      if (extensionRun.underWay()) return;
      extensionRun.close();
      runDraft.reset();
    }, []),
  );

  const run = (e: Extension) => {
    if (e.disabled) return;
    // A run that has sent a step is gone back to or given up first: it is not lost by starting another.
    if (underWay) return toast.show('先に、途中の実行をつづけるか、やめてください');
    extensionRun.close();
    runDraft.reset();
    runDraft.start(e.id);
    if (e.recipe.inputs.length) router.push({ pathname: '/extension/run', params: { id: e.id, step: '0' } });
    else router.push({ pathname: '/extension/confirm', params: { id: e.id } });
  };

  // Talking with the AI needs a key, and the owner's yes to what is sent to the AI company.
  const talk = (editId?: string) => {
    if (!ai) return router.push('/settings/ai');
    const params = editId ? { edit: editId } : {};
    if (!hasConsent(settings, ai.provider)) return router.push({ pathname: '/extension/consent', params });
    router.push({ pathname: '/extension/chat', params });
  };

  // An information page: Claude only (its web tools), with a consent screen of its own. The chat screen says so
  // when another AI is in use.
  const talkPage = () => {
    if (!ai) return router.push('/settings/ai');
    if (ai.provider === 'claude' && settings.pageConsent !== PAGE_CONSENT_VERSION) return router.push({ pathname: '/extension/consent', params: { mode: 'page' } });
    router.push({ pathname: '/extension/chat', params: { mode: 'page' } });
  };

  // Questions about how to use the app: the usage guide the app carries, any AI company, a consent screen of its own.
  const askGuide = () => {
    if (!ai) return router.push('/settings/ai');
    if (!hasGuideConsent(settings, ai.provider)) return router.push({ pathname: '/extension/consent', params: { mode: 'guide' } });
    router.push({ pathname: '/extension/chat', params: { mode: 'guide' } });
  };

  const open = (e: Extension) => {
    setMode('menu');
    setName(e.recipe.name);
    setMenu(e);
  };
  const close = () => setMenu(null);
  const trimmed = name.trim();
  const canSave = !!menu && !!trimmed && trimmed !== menu.recipe.name && Array.from(trimmed).length <= LIMITS.name;

  return (
    <Screen title="AI拡張" withTabBar scroll backdrop={<GemBackdrop />} footer={<Button label="AIと相談する" icon="chat" onPress={() => setMaking(true)} />}>
      {stopped ? (
        <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.noticeText, { color: t.colors.danger }]}>
            保存してあるレシピが、アプリの外で書き換えられたようです。安全のため、すべて止めました。消してから、作り直してください。
          </Text>
        </View>
      ) : null}

      {underWay ? (
        <View style={[styles.under, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]} accessibilityLiveRegion="polite">
          <Text style={[styles.name, { color: t.colors.ink }]} numberOfLines={2}>
            「{underWay.recipe.name}」の実行が途中です
          </Text>
          <Text style={[styles.desc, { color: t.colors.sub }]}>
            {underWay.hashes.length === 0
              ? '手順 1 を送ろうとしました。送れたかどうかは、「つづきを見る」で確かめてください。'
              : `${underWay.recipe.steps.length} つの手順のうち、${underWay.hashes.length} つを送りました。${
                  underWay.hashes.length < underWay.recipe.steps.length
                    ? 'のこりは、まだ実行していません。'
                    : underWay.phase.kind === 'failed'
                      ? '最後の手順は、うまくいきませんでした。'
                      : '完了を待っています。'
                }`}
          </Text>
          <Button label="つづきを見る" onPress={() => router.push({ pathname: '/extension/confirm', params: { id: underWay.extensionId } })} />
          <Button
            label="ここでやめる"
            variant="secondary"
            onPress={() => {
              // Not while a step is being sent: it is waited for first.
              if (!extensionRun.close()) return toast.show('送っている途中です。少し待ってから、もう一度押してください');
              runDraft.reset();
              toast.show('やめました。送った手順は、そのまま残ります');
            }}
          />
        </View>
      ) : null}

      {list.length === 0 && pages.length === 0 ? (
        <EmptyState icon="spark" text={'まだレシピはありません。\nAIと相談して、コントラクトを呼ぶレシピや、見るだけの情報の画面を作りましょう'} />
      ) : (
        <View style={{ gap: 12 }}>
          {pages.length && list.length ? <Text style={[styles.section, { color: t.colors.sub }]}>レシピ</Text> : null}
          {list.map((e, i) => {
            const network = networkOfChain(e.recipe.chainId);
            return (
              <PressableScale
                key={e.id}
                accessibilityRole="button"
                accessibilityLabel={`${e.recipe.name}を実行する`}
                disabled={!!e.disabled}
                onPress={() => run(e)}
                style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft, opacity: e.disabled ? 0.55 : 1 }]}
              >
                <View style={[styles.tile, { backgroundImage: PANES[i % PANES.length] }]}>
                  <Icon name="spark" size={24} color="#FFFFFF" strokeWidth={2.4} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.name, { color: t.colors.ink }]} numberOfLines={1}>
                    {e.recipe.name}
                  </Text>
                  {e.recipe.description ? (
                    <Text style={[styles.desc, { color: t.colors.sub }]} numberOfLines={2}>
                      {e.recipe.description}
                    </Text>
                  ) : null}
                  <Text style={[styles.where, { color: e.disabled || !network ? t.colors.danger : t.colors.accent }]} numberOfLines={1}>
                    {e.disabled ? '止めています' : (network?.name ?? 'ウォレットにないネットワーク')}
                  </Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel={`${e.recipe.name}のメニュー`} hitSlop={10} onPress={() => open(e)} style={styles.more}>
                  <Icon name="more" size={24} color={t.colors.sub} strokeWidth={2.6} />
                </Pressable>
              </PressableScale>
            );
          })}
        </View>
      )}

      {pages.length ? (
        <View style={{ gap: 12 }}>
          <Text style={[styles.section, { color: t.colors.sub }]}>情報の画面（見るだけ・お金は動きません）</Text>
          {pages.map((p) => (
            <PressableScale
              key={p.id}
              accessibilityRole="button"
              accessibilityLabel={`${p.page.title}を見る`}
              onPress={() => router.push({ pathname: '/extension/page', params: { id: p.id } })}
              style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
            >
              <View style={[styles.tile, { backgroundColor: t.colors.raise }]}>
                <Icon name={p.page.template === 'chart' ? 'swap' : p.page.template === 'image' ? 'globe' : 'book'} size={24} color={t.colors.sub} strokeWidth={2.4} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.name, { color: t.colors.ink }]} numberOfLines={1}>
                  {p.page.title}
                </Text>
                <Text style={[styles.desc, { color: t.colors.sub }]} numberOfLines={2}>
                  {p.page.summary}
                </Text>
              </View>
            </PressableScale>
          ))}
        </View>
      ) : null}
      {/* Saved pages that can no longer be shown (changed outside the app, or written under looser rules): kept, not
          erased behind the owner's back, and removable here (audit A4-WD-4). */}
      {unshown ? (
        <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <Text style={[styles.desc, { color: t.colors.sub, flex: 1 }]}>表示できない情報の画面が {unshown} つあります（保存の後で変わったか、いまの決まりに合いません）。</Text>
          <Pressable accessibilityRole="button" onPress={() => setDroppingHeld(true)} hitSlop={8}>
            <Text style={[styles.name, { color: t.colors.danger }]}>消す</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Removing them is asked first (review of the fixes, C5-6): it cannot be undone. */}
      <BottomSheet visible={droppingHeld} onClose={() => setDroppingHeld(false)} accessibilityLabel="表示できない情報の画面を消す">
        <View style={{ gap: 14 }}>
          <Text style={[t.type.title, { color: t.colors.ink }]}>表示できない情報の画面を {unshown} つ消しますか？</Text>
          <Text style={[styles.sheetSub, { color: t.colors.sub }]}>
            アプリの外で変えられたか、アプリが新しくなって、いまの決まり（画像のアドレスの決まりなど）に合わなくなった画面です。消すと、保存した画像といっしょに、元にもどせません。
          </Text>
          <Button
            label="消す"
            variant="danger"
            onPress={() => {
              pageStore.dropHeld();
              toast.show('消しました');
              setDroppingHeld(false);
            }}
          />
          <Button label="キャンセル" variant="secondary" onPress={() => setDroppingHeld(false)} />
        </View>
      </BottomSheet>

      <BottomSheet visible={making} onClose={() => setMaking(false)} accessibilityLabel="AIと作る">
        <View style={{ gap: 12 }}>
          <Text style={[t.type.title, { color: t.colors.ink }]}>AI と、なにをしますか？</Text>
          <Button label="レシピ（コントラクトを呼ぶ）" variant="secondary" icon="spark" onPress={() => (setMaking(false), talk())} />
          <Button label="情報の画面（ウェブで調べる）" variant="secondary" icon="globe" onPress={() => (setMaking(false), talkPage())} />
          <Text style={[styles.sheetSub, { color: t.colors.sub }]}>情報の画面は、値動きのグラフ・画像・文のどれかの形で、見るだけの画面です。いまは Claude でだけ作れます。</Text>
          <Button label="アプリの使い方を聞く" variant="secondary" icon="book" onPress={() => (setMaking(false), askGuide())} />
        </View>
      </BottomSheet>

      <BottomSheet visible={!!menu} onClose={close} accessibilityLabel="レシピ">
        {menu && mode === 'menu' ? (
          <View style={{ gap: 12 }}>
            <Text style={[t.type.title, { color: t.colors.ink }]} numberOfLines={2}>
              {menu.recipe.name}
            </Text>
            {menu.recipe.description ? <Text style={[styles.sheetSub, { color: t.colors.sub }]}>{menu.recipe.description}</Text> : null}
            <Button label="中身を見る" variant="secondary" icon="book" onPress={() => (close(), router.push({ pathname: '/extension/details', params: { id: menu.id } }))} />
            {menu.disabled ? null : (
              <>
                <Button label="名前を変える" variant="secondary" icon="pen" onPress={() => setMode('rename')} />
                <Button label="AIと直す" variant="secondary" icon="chat" onPress={() => (close(), talk(menu.id))} />
              </>
            )}
            <Button label="消す" variant="danger" icon="trash" onPress={() => setMode('remove')} />
          </View>
        ) : null}
        {menu && mode === 'rename' ? (
          <View style={{ gap: 14 }}>
            <Text style={[t.type.title, { color: t.colors.ink }]}>名前を変える</Text>
            <TextField label="レシピの名前" value={name} onChangeText={setName} maxLength={LIMITS.name} autoFocus />
            {canSave ? (
              <Button
                label="保存する"
                onPress={() => {
                  try {
                    getExtensionsStore().update((l) => renameExtension(l, menu.id, trimmed, Date.now()));
                  } catch {
                    // The same check a recipe's name gets: some characters (joined emoji among them) cannot be kept.
                    return toast.show('この名前は使えません。絵文字や記号をへらしてみてください');
                  }
                  toast.show('保存しました');
                  close();
                }}
              />
            ) : null}
            <Button label="キャンセル" variant="secondary" onPress={close} />
          </View>
        ) : null}
        {menu && mode === 'remove' ? (
          <View style={{ gap: 14 }}>
            <Text style={[t.type.title, { color: t.colors.ink }]}>「{menu.recipe.name}」を消しますか？</Text>
            <Text style={[styles.sheetSub, { color: t.colors.sub }]}>消すと元にもどせません。もう一度使うには、AIと作り直します。</Text>
            <Button
              label="消す"
              variant="danger"
              onPress={() => {
                getExtensionsStore().update((l) => removeExtension(l, menu.id));
                toast.show('消しました');
                close();
              }}
            />
            <Button label="キャンセル" variant="secondary" onPress={close} />
          </View>
        ) : null}
      </BottomSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  under: { borderRadius: 28, padding: 20, gap: 12 },
  noticeText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  card: { minHeight: 88, borderRadius: 28, paddingLeft: 18, paddingRight: 8, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 14 },
  tile: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 19, fontWeight: '800' },
  desc: { fontSize: 14, fontWeight: '700', lineHeight: 20 },
  where: { fontSize: 13, fontWeight: '800', marginTop: 2 },
  more: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  sheetSub: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
  section: { fontSize: 14, fontWeight: '800', marginTop: 6 },
});
