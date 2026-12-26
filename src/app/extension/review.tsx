// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useRouter } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { RecipeFacts } from '@/components/extensions/RecipeFacts';
import { SimulationBox } from '@/components/extensions/SimulationBox';
import { useToast } from '@/components/motion/Toast';
import { Button, Icon, Screen } from '@/components/ui';
import { bytesToHex } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';
import { describeSimulation } from '@/core/extensions/describe';
import type { Recipe } from '@/core/extensions/recipe';
import { diffRecipes, type DiffLine, type RecipeDiff } from '@/core/extensions/recipeDiff';
import { addExtension, ExtensionsError, replaceRecipe } from '@/core/extensions/store';
import { useTheme } from '@/theme';
import { useAuthorize } from '@/wallet/AuthProvider';
import { chat, useChat } from '@/wallet/chatSession';
import { viewContext } from '@/wallet/extensionState';
import { getExtensionsStore } from '@/wallet/protectedStores';

/**
 * 登録の前の確認: what the draft will call (which function of which
 * contract), whether each contract's source is published, the addresses
 * written into it, and what a trial run showed. The AI's words are not
 * shown here: everything on this screen is read from the checked recipe.
 * Registering asks for Face ID or the PIN.
 */
export default function ReviewScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const authorize = useAuthorize();
  const session = useChat();
  // The draft that was on the screen when it opened. The AI may hand in another while the owner reads (it is still
  // working underneath): what is registered is the one that was read, never one swapped in under the reader.
  const [recipe, setRecipe] = useState(() => session?.draft ?? null);
  const registering = useRef(false);
  const [closing, setClosing] = useState(false);
  // What the AI tried was the draft it handed in last. Worked out once for each trial, not each time the screen is drawn
  // again while the AI is still writing underneath: a long reason (with ™ or signs such as ㎉) can take some milliseconds
  // to look at.
  const tried = session && recipe && session.draft === recipe ? session.trial : null;
  const network = session?.network ?? null;
  const steps = recipe?.steps.length ?? 0;
  const trial = useMemo(() => (tried && network ? describeSimulation(tried, viewContext(network), steps) : null), [tried, network, steps]);
  // 「AIと直す」: what changes from the recipe it replaces, read from the two recipes (audit A2-L68, decision D150).
  const before = session?.editing?.recipe ?? null;
  const diff = useMemo(() => (before && recipe ? diffRecipes(before, recipe) : null), [before, recipe]);
  // The draft whose changed addresses the owner ticked as looked at: another draft is to be ticked again.
  const [ticked, setTicked] = useState<Recipe | null>(null);
  const addressesOk = !diff?.addresses || ticked === recipe;

  if (closing) return <View style={{ flex: 1, backgroundColor: t.colors.bg }} />;

  if (!session || !recipe) {
    return (
      <Screen title="登録する案がありません" back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>AIとの相談にもどって、案を作ってください。</Text>
      </Screen>
    );
  }

  const editing = session.editing;
  // A newer draft has come in since this one was read.
  const replaced = session.draft !== recipe;

  const register = async () => {
    // One press, one registration (also while Face ID or the PIN is being asked for).
    if (registering.current || replaced || !addressesOk) return;
    registering.current = true;
    try {
      // The question says what is being agreed to in the app's own words (the name is the AI's): how many steps, on which contracts.
      const what = `（手順 ${recipe.steps.length} つ、コントラクト ${recipe.contracts.length} つ）`;
      // The question is the app's own sentence: no name in it (a name is the AI's words), only what the app counted.
      // A changed address is said in it too (D150).
      const moved = diff?.addresses ? `アドレスが ${diff.addresses} つ変わります。` : '';
      if (!(await authorize(editing ? `レシピを、AI と直した内容に書きかえます${what}。${moved}` : `AI と作ったレシピを登録します${what}。`, undefined, { high: true }))) return;
      // The AI may have handed in another draft while Face ID or the PIN was asked for: then this one is not registered unseen-superseded.
      if (chat.get()?.draft !== recipe) return toast.show('AI が案を出し直しました。新しい案を見てください');
      try {
        getExtensionsStore().update((l) => (editing ? replaceRecipe(l, editing.id, recipe, Date.now()) : addExtension(l, { id: bytesToHex(randomBytes(8)), recipe, now: Date.now() })));
      } catch (e) {
        return toast.show(e instanceof ExtensionsError && e.code === 'full' ? 'これ以上は登録できません。使わないものを消してください' : '登録できませんでした');
      }
      // The screen goes away first: ending the conversation would draw "no draft" for a moment on the way out.
      setClosing(true);
      chat.end();
      toast.show(editing ? '書きかえました' : '登録しました');
      router.dismissTo('/extensions');
    } finally {
      registering.current = false;
    }
  };

  return (
    <Screen
      title={editing ? 'この内容で\n書きかえますか？' : 'この内容で\n登録しますか？'}
      back
      scroll
      footer={
        <>
          {replaced ? (
            session.draft ? <Button label="新しい案を見る" onPress={() => setRecipe(session.draft)} /> : null
          ) : (
            <Button label={editing ? '書きかえる' : '登録する'} disabled={!addressesOk} onPress={() => void register()} />
          )}
          <Button label="相談にもどる" variant="secondary" onPress={() => router.back()} />
        </>
      }
    >
      {replaced ? (
        <View style={[styles.notice, { backgroundColor: t.colors.accentSoft }]} accessibilityLiveRegion="polite">
          <Icon name="warning" size={22} color={t.colors.accent} />
          <Text style={[styles.noticeText, { color: t.colors.accent }]}>
            {session.draft ? 'AI が、新しい案を出し直しました。下は、前の案です。登録する前に、新しい案を見てください。' : 'この案は、もう登録できません。相談にもどってください。'}
          </Text>
        </View>
      ) : null}

      {diff && !replaced ? (
        <Changes diff={diff} ticked={ticked === recipe} onTick={() => setTicked(ticked === recipe ? null : recipe)} />
      ) : null}

      {/* When changing an extension the owner named, the name shown is the one that will be kept. */}
      <RecipeFacts recipe={editing?.named ? { ...recipe, name: editing.recipe.name } : recipe} networkName={session.network.name} values />

      {editing?.named && editing.recipe.name !== recipe.name ? (
        <Text style={[styles.small, { color: t.colors.sub }]}>名前は、あなたが付けた「{editing.recipe.name}」のままにします。</Text>
      ) : null}

      {replaced ? null : trial ? (
        // What the contract said is not shown before registering, only the kind of error (decision D149).
        <SimulationBox simulation={trial} heading="AI がためした結果（見本の値で）" on="screen" contractWords={false} />
      ) : (
        <View style={[styles.notice, { backgroundColor: t.colors.accentSoft }]}>
          <Icon name="warning" size={22} color={t.colors.accent} />
          <Text style={[styles.noticeText, { color: t.colors.accent }]}>この案は、まだためしていません。登録したあと、実行の前には、あなたの入力でためした結果が必ず出ます。</Text>
        </View>
      )}

      <Text style={[styles.small, { color: t.colors.sub }]}>
        登録しても、お金は動きません。実行のたびに、何を呼ぶか・何が出入りするかを確認の画面で見てから、あなたが決めます。
      </Text>
    </Screen>
  );
}

/**
 * 前のレシピから変わるところ (decision D150): the contracts, the steps, and every address and value written in, before
 * and after, in full. When an address changes, 「書きかえる」 waits for the owner to tick that they looked at it.
 */
function Changes({ diff, ticked, onTick }: { diff: RecipeDiff; ticked: boolean; onTick: () => void }) {
  const t = useTheme();
  const line = (l: DiffLine, i: number) => {
    if (l.kind === 'contract') {
      return (
        <View key={i} style={{ gap: 2 }}>
          <Text style={[styles.changeText, { color: t.colors.danger }]}>
            {l.change === 'added' ? 'コントラクトを足します' : 'コントラクトを外します'}：{l.name || 'コントラクト'}
          </Text>
          <Text style={[t.type.num, styles.full, { color: t.colors.ink }]} selectable>
            {l.address}
          </Text>
        </View>
      );
    }
    if (l.kind === 'step') {
      return (
        <Text key={i} style={[styles.changeText, { color: t.colors.ink }]}>
          {l.change === 'added' ? `手順 ${l.step}（${l.label}）を足します` : `手順 ${l.step}（${l.label}）を消します`}
        </Text>
      );
    }
    if (l.kind === 'order') {
      return (
        <Text key={i} style={[styles.changeText, { color: t.colors.ink }]}>
          手順の順番が変わります
        </Text>
      );
    }
    const ink = l.address ? t.colors.danger : t.colors.ink;
    return (
      <View key={i} style={{ gap: 2 }}>
        <Text style={[styles.small, { color: l.address ? t.colors.danger : t.colors.sub }]}>{l.where}</Text>
        <Text style={[t.type.num, styles.full, { color: ink }]} selectable>
          前：{l.before ?? 'なし'}
        </Text>
        <Text style={[t.type.num, styles.full, { color: ink }]} selectable>
          後：{l.after ?? 'なし'}
        </Text>
      </View>
    );
  };
  return (
    <View style={[styles.card, { backgroundColor: diff.addresses ? t.colors.dangerSoft : t.colors.surface, boxShadow: t.shadows.soft }]}>
      <Text style={[styles.head, { color: diff.addresses ? t.colors.danger : t.colors.sub }]}>前のレシピから変わるところ</Text>
      {diff.lines.length ? diff.lines.map(line) : <Text style={[styles.changeText, { color: t.colors.ink }]}>手順・アドレス・値は前と同じです</Text>}
      {diff.addresses ? (
        <Pressable role="checkbox" aria-checked={ticked} accessibilityLabel="アドレスが変わることを確かめました" onPress={onTick} style={[styles.tick, { backgroundColor: t.colors.surface }]}>
          <View style={[styles.box, { backgroundColor: ticked ? t.colors.danger : t.colors.raise }]}>{ticked ? <Icon name="check" size={20} color={t.colors.onAccent} /> : null}</View>
          <Text style={[styles.changeText, { flex: 1, color: t.colors.ink }]}>アドレスが変わることを確かめました</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 28, padding: 20, gap: 12 },
  head: { fontSize: 13, fontWeight: '800' },
  changeText: { fontSize: 15, fontWeight: '800', lineHeight: 22 },
  // Small enough to keep an address on one line: one broken before its last character can be misread as ending earlier.
  full: { fontSize: 12, lineHeight: 18 },
  tick: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 18, padding: 14 },
  box: { width: 28, height: 28, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  small: { fontSize: 13, fontWeight: '700', lineHeight: 20 },
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
});
