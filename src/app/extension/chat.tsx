// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { InfoPageView } from '@/components/extensions/InfoPageView';
import { RecipeOutline } from '@/components/extensions/RecipeOutline';
import { BackButton, Button, Icon } from '@/components/ui';
import { useKeyboardTop } from '@/components/ui/useKeyboardTop';
import { activeAccount } from '@/core/accounts/accounts';
import { AI_PROVIDERS } from '@/core/ai/providers';
import { maskPageReply } from '@/core/extensions/page';
import { flowGlow, flowGradient, space, useTheme } from '@/theme';
import { hasConsent, hasGuideConsent, PAGE_CONSENT_VERSION, useActiveAi, useAiSettings } from '@/wallet/aiState';
import { useNetwork } from '@/wallet/chainState';
import { chat, useChat, type ChatItem } from '@/wallet/chatSession';
import { networkOfChain, useExtensions } from '@/wallet/extensionState';
import { useWallet } from '@/wallet/WalletProvider';

const TOOL: Record<string, string> = {
  get_contract: 'コントラクトを調べる',
  read_source: 'ソースコードを読む',
  read_contract: 'チェーンから読み取る',
  submit_recipe: 'レシピを検査する',
  try_recipe: 'ためしに実行する',
  get_current_recipe: '今のレシピを見る',
  submit_page: '画面の案を検査する',
  read_guide: '使い方の資料を読む',
  search_guide: '使い方の資料をさがす',
};

/** The AI company's own tools, run on its servers (a conversation about a page). */
const WEB: Record<string, string> = { web_search: 'ウェブを検索する', web_fetch: 'ウェブのページを読む' };

/** A tool's name is whatever the AI wrote: only the app's own tools are named on the screen. */
const toolName = (name: string) => (Object.prototype.hasOwnProperty.call(TOOL, name) ? TOOL[name] : '道具を使う');

type Note = Extract<ChatItem, { kind: 'note' }>;

function noteText(n: Note): string {
  switch (n.code) {
    case 'secret':
      return '秘密鍵・ひみつの言葉・APIキーのような文字が入っているので、送りませんでした（64けたの英数字は、取引の番号でも送れません）。書き直して、もう一度送ってください。';
    case 'auth':
      return 'APIキーが使えませんでした。設定の「AI拡張」で、キーを確かめてください。';
    case 'billing':
      return 'AI の会社の側で、支払いの設定かクレジットが足りないようです。AI の会社のサイトで確かめてください。';
    case 'permission':
    case 'model':
      return 'このキーでは、選んだモデルを使えませんでした。設定の「AI拡張」で、別のモデルを選んでください。';
    case 'rate':
      return '回数か利用額の上限に当たりました。少し待ってから、もう一度送ってください。';
    case 'overloaded':
    case 'server':
      return 'AI の会社の側が混み合っています。少し待ってから、もう一度送ってください。';
    case 'too-large':
      return '相談が長くなりすぎました。新しい相談をはじめてください。';
    case 'network':
      return 'つながりませんでした。電波のよいところで、もう一度送ってください。';
    case 'max_tokens':
      return '答えが長くなりすぎて、途中で止まりました。つづきを頼むか、短く聞き直してください。';
    case 'refusal':
      return 'AI が、この相談には答えられないと返しました。言い方を変えて、もう一度ためしてください。';
    case 'too-many-rounds':
      return '調べる回数が多くなったので、いったん止めました。つづける時は、もう一度送ってください。';
    case 'stopped':
      return '止めました。';
    case 'cut-off':
      return '答えが途中で止まりました。もう一度送ってください。';
    case 'waiting':
      return `AI の会社の側が混み合っています。${n.detail ?? '少し'} 秒待って、もう一度ためします…`;
    default:
      return 'AI の会社が、この依頼を受け付けませんでした。';
  }
}

/**
 * AI拡張 相談の画面: the owner talks with their own AI about a contract
 * they chose, and the AI puts a recipe together. What the AI looks up is
 * shown as it happens. A recipe that passed the app's checks appears as a
 * draft with its input screens and steps; registering it is the owner's
 * step, on the next screen. Nothing typed here can move money.
 */
export default function ChatScreen() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const wallet = useWallet();
  const params = useLocalSearchParams<{ edit?: string; mode?: string }>();
  // A conversation about an information page (web search, no chain) rather than a recipe.
  const pageMode = params.mode === 'page' && !params.edit;
  // Questions about how to use the app (the usage guide the app carries; nothing of the wallet).
  const guideMode = params.mode === 'guide' && !params.edit;
  const mode = pageMode ? 'page' : guideMode ? 'guide' : 'recipe';
  const ai = useActiveAi();
  const settings = useAiSettings();
  const [current] = useNetwork();
  const editing = useExtensions().find((e) => e.id === params.edit && !e.disabled) ?? null;
  const account = activeAccount(wallet.accounts);
  const session = useChat();
  const [text, setText] = useState('');
  const scroll = useRef<ScrollViewInstance>(null);
  const keyboardTop = useKeyboardTop();
  const [height, setHeight] = useState(0);
  const covered = keyboardTop !== null && height ? Math.max(0, height - keyboardTop) : 0;

  const network = editing ? networkOfChain(editing.recipe.chainId) : current;
  // A page needs Claude: the web tools are Claude's. It has a consent screen of its own.
  const ready = !!ai && !!account && !!network && (pageMode ? ai.provider === 'claude' && settings.pageConsent === PAGE_CONSENT_VERSION : guideMode ? hasGuideConsent(settings, ai.provider) : hasConsent(settings, ai.provider));
  const provider = ai?.provider;
  const model = ai?.model;
  const owner = account?.address;
  const networkId = network?.id;
  const editId = editing?.id ?? null;
  const wantsEdit = !!params.edit;

  // A conversation is begun when there is none, or when the one in memory is about something else.
  useEffect(() => {
    if (!ready || !provider || !model || !owner || !network || (wantsEdit && !editing)) return;
    const s = chat.get();
    // Also when the owner has switched to another account: trial runs are made as the account, and its address is kept from the AI.
    const same = s && s.mode === mode && s.provider === provider && s.model === model && s.network.id === network.id && s.owner === owner && (s.editing?.id ?? null) === editId;
    if (!same) chat.start({ provider, model, network, owner, editing, mode });
    // `network` and `editing` are stood for by their ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, provider, model, owner, networkId, editId, mode]);

  // Closing the screen stops an answer that is still being written: the owner's key is not used with nobody watching.
  // (Going on to the review screen leaves this one open underneath, and the AI working.)
  useEffect(() => () => chat.stop(), []);

  const count = (session?.items.length ?? 0) + (session?.streaming ? 1 : 0);
  useEffect(() => {
    const id = setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 60);
    return () => clearTimeout(id);
  }, [count, session?.streaming, covered]);

  // Asked to change an extension that is not there (removed since, or stopped).
  if (params.edit && !editing) {
    return (
      <View style={[styles.root, { backgroundColor: t.colors.bg, paddingTop: insets.top + 16, paddingHorizontal: space.screen, gap: 18 }]}>
        <BackButton icon="close" />
        <Text style={[t.type.body, { color: t.colors.sub }]}>直そうとしたレシピが、見つかりません。</Text>
      </View>
    );
  }

  if (!ready || !ai || !network) {
    return (
      <View style={[styles.root, { backgroundColor: t.colors.bg, paddingTop: insets.top + 16, paddingHorizontal: space.screen, gap: 18 }]}>
        <BackButton icon="close" />
        <Text style={[t.type.body, { color: t.colors.sub }]}>
          {!ai
            ? '設定の「AI拡張」で、APIキーを設定してください。'
            : pageMode && ai.provider !== 'claude'
              ? '情報の画面は、いまは Claude でだけ作れます（ウェブの検索が Claude の機能のため）。設定の「AI拡張」で Claude を選んでください。'
              : !network
                ? 'このレシピのネットワークが、ウォレットにありません。'
                : '相談をはじめる前に、送られるものの確認が要ります。'}
        </Text>
        {ai && network && !(pageMode && ai.provider !== 'claude') ? (
          <Button label="確認する" onPress={() => router.replace({ pathname: '/extension/consent', params: pageMode ? { mode: 'page' } : guideMode ? { mode: 'guide' } : params.edit ? { edit: params.edit } : {} })} />
        ) : null}
      </View>
    );
  }

  const busy = !!session?.busy;
  const send = () => {
    const message = text.trim();
    if (!message || busy) return;
    // A message that is not sent (it looks like a secret, the key is gone) stays in the box: the owner can see what
    // it was and change it. The note under the conversation says why.
    if (chat.send(message)) setText('');
  };
  const modelName = AI_PROVIDERS[ai.provider].models.find((m) => m.id === ai.model)?.name ?? ai.model;
  const items = session?.items ?? [];

  return (
    <View style={[styles.root, { backgroundColor: t.colors.bg, backgroundImage: t.gradients.screen }]} onLayout={(e) => setHeight(e.nativeEvent.layout.height)}>
      <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
        <BackButton icon="close" />
        <View style={{ flex: 1 }}>
          <Text style={[t.type.title, { color: t.colors.ink }]} numberOfLines={1} accessibilityRole="header">
            {pageMode ? 'AIと情報の画面' : guideMode ? 'AIに使い方を聞く' : editing ? 'AIと直す' : 'AIと相談'}
          </Text>
          <Text style={[styles.sub, { color: t.colors.sub }]} numberOfLines={1}>
            {modelName}　{pageMode ? 'ウェブ' : guideMode ? '使い方の資料' : network.name}
          </Text>
        </View>
        {items.length && !busy ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => account && chat.start({ provider: ai.provider, model: ai.model, network, owner: account.address, editing, mode })}
            style={[styles.fresh, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
          >
            <Text style={[styles.freshText, { color: t.colors.accent }]}>新しい相談</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView ref={scroll} style={styles.root} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {items.length === 0 ? (
          <View style={[styles.intro, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
            <View style={[styles.introIcon, { backgroundImage: flowGradient(t.flow.brand, 135), boxShadow: flowGlow(t.flow.brand, t.scheme) }]}>
              <Icon name="spark" size={26} color={t.colors.onAction} strokeWidth={2.4} />
            </View>
            <Text style={[styles.introTitle, { color: t.colors.ink }]}>
              {pageMode ? 'どんな情報を、画面にしますか？' : guideMode ? 'アプリの使い方で、知りたいことは？' : editing ? `「${editing.recipe.name}」を、どう直しますか？` : 'どのコントラクトを呼んで、何をしますか？'}
            </Text>
            <Text style={[styles.introText, { color: t.colors.sub }]}>
              {pageMode
                ? '「ETH の 30 日の値動き」「次のアップグレードのまとめ」のように伝えてください。AI がウェブで調べて、値動きのグラフ・画像・文のどれかの形の画面にします。グラフの数字はアプリがブロックチェーンから読みます。お金を動かす画面にはなりません。'
                : guideMode
                ? '「バックアップはどこから？」「手数料はどう決まる？」のように聞いてください。AI が、アプリに入っている使い方の資料の要るところを読んで答えます。AI はウォレットの中を見ることも、操作することもできません。'
                : editing
                ? '変えたいところを伝えてください。AI がコントラクトを調べ直して、直した案を出します。'
                : 'コントラクトのアドレスと、やりたいことを伝えてください。AI が公開されているソースを読んで説明し、コントラクトを呼ぶレシピの案を出します。どのコントラクトを使うかは、あなたが決めます。'}
            </Text>
          </View>
        ) : null}

        {items.map((item, i) => {
          switch (item.kind) {
            case 'user':
              return (
                <View key={i} style={[styles.bubble, styles.mine, { backgroundColor: t.colors.accentSoft }]}>
                  <Text style={[styles.message, { color: t.colors.ink }]} selectable>
                    {item.text}
                  </Text>
                </View>
              );
            case 'assistant':
              return (
                <View key={i} style={[styles.bubble, styles.theirs, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
                  {/* A page conversation's reply was written after reading the web: shown with addresses, links and site
                      names taken out, and not to be copied from (audit A4-PI-10). */}
                  <Text style={[styles.message, { color: t.colors.ink }]} selectable={!pageMode}>
                    {pageMode ? maskPageReply(item.text) : item.text}
                  </Text>
                </View>
              );
            case 'tool':
              return (
                <View key={i} style={styles.tool} accessibilityLiveRegion="polite">
                  <Icon name={item.state === 'ok' ? 'check' : item.state === 'error' ? 'close' : 'reload'} size={16} color={item.state === 'ok' ? t.colors.ok : item.state === 'error' ? t.colors.danger : t.colors.sub} strokeWidth={2.8} />
                  <Text style={[styles.toolText, { color: t.colors.sub }]}>
                    {toolName(item.name)}
                    {item.state === 'running' ? '…' : item.state === 'error' ? '（うまくいきませんでした）' : ''}
                  </Text>
                </View>
              );
            case 'draft': {
              // Only the newest draft can be registered; an older one stays as a record of the conversation.
              const newest = session?.draft === item.recipe;
              return (
                <View key={i} style={[styles.draft, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft, opacity: newest ? 1 : 0.6 }]}>
                  <View style={[styles.draftTag, { backgroundColor: t.colors.okSoft }]}>
                    <Text style={[styles.draftTagText, { color: t.colors.ok }]}>{newest ? '検査に通った案' : '前の案'}</Text>
                  </View>
                  <Text style={[styles.draftName, { color: t.colors.ink }]}>{item.recipe.name}</Text>
                  {item.recipe.description ? <Text style={[styles.introText, { color: t.colors.sub, textAlign: 'left' }]}>{item.recipe.description}</Text> : null}
                  {/* The tag says the recipe passed the app's checks; the words above it are the AI's. */}
                  <Text style={[styles.aiWords, { color: t.colors.sub }]}>名前と説明は、AI が付けた言葉です。</Text>
                  <RecipeOutline recipe={item.recipe} on="card" />
                  {newest ? <Button label="内容を確かめて登録する" trailingIcon="arrowRight" onPress={() => router.push('/extension/review')} /> : null}
                </View>
              );
            }
            case 'web':
              return (
                <View key={i} style={styles.tool} accessibilityLiveRegion="polite">
                  <Icon name="globe" size={16} color={t.colors.sub} strokeWidth={2.4} />
                  <Text style={[styles.toolText, { color: t.colors.sub }]}>{WEB[item.name] ?? 'ウェブを使う'}（AI の会社のサーバーで）</Text>
                </View>
              );
            case 'page': {
              const newest = session?.page === item.page;
              return (
                <View key={i} style={[styles.draft, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft, opacity: newest ? 1 : 0.6 }]}>
                  <View style={[styles.draftTag, { backgroundColor: t.colors.okSoft }]}>
                    <Text style={[styles.draftTagText, { color: t.colors.ok }]}>{newest ? '検査に通った案' : '前の案'}</Text>
                  </View>
                  <InfoPageView page={item.page} imageUri={null} plate={t.colors.bg} compact />
                  {newest ? <Button label="内容を確かめて保存する" trailingIcon="arrowRight" onPress={() => router.push('/extension/review-page')} /> : null}
                </View>
              );
            }
            case 'note':
              return (
                <View key={i} style={[styles.note, { backgroundColor: item.tone === 'error' ? t.colors.dangerSoft : t.colors.accentSoft }]} accessibilityLiveRegion="polite">
                  <Text style={[styles.noteText, { color: item.tone === 'error' ? t.colors.danger : t.colors.accent }]}>{noteText(item)}</Text>
                  {item.detail ? <Text style={[styles.noteDetail, { color: item.tone === 'error' ? t.colors.danger : t.colors.accent }]}>{item.detail}</Text> : null}
                </View>
              );
          }
        })}

        {session?.streaming ? (
          <View style={[styles.bubble, styles.theirs, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
            <Text style={[styles.message, { color: t.colors.ink }]}>{pageMode ? maskPageReply(session.streaming) : session.streaming}</Text>
          </View>
        ) : busy && items[items.length - 1]?.kind !== 'tool' ? (
          <Text style={[styles.toolText, styles.thinking, { color: t.colors.sub }]} accessibilityLiveRegion="polite">
            考えています…
          </Text>
        ) : null}

        {/* What the conversation has used so far: the AI company bills the owner by this. */}
        {session && session.usage.input + session.usage.output > 0 && !busy ? (
          <Text style={[styles.used, { color: t.colors.sub }]}>
            ここまでに使った量：入力 {session.usage.input.toLocaleString('en-US')}・出力 {session.usage.output.toLocaleString('en-US')} トークン{session.usage.searches ? `・ウェブ検索 ${session.usage.searches} 回` : ''}
          </Text>
        ) : null}
      </ScrollView>

      <View style={[styles.bar, { paddingBottom: covered ? covered + 10 : Math.max(insets.bottom, 12) + 10 }]}>
        <View style={[styles.field, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={pageMode ? '画面にしたい情報' : guideMode ? '知りたいこと' : editing ? '変えたいところ' : 'コントラクトのアドレスと、やりたいこと'}
            placeholderTextColor={t.colors.sub}
            accessibilityLabel="AIに送るメッセージ"
            multiline
            maxLength={4000}
            selectionColor={t.colors.accent}
            style={[styles.input, { color: t.colors.ink }]}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={busy ? '止める' : '送る'}
          disabled={!busy && !text.trim()}
          onPress={busy ? () => chat.stop() : send}
          style={[
            styles.send,
            busy || text.trim()
              ? { backgroundImage: flowGradient(busy ? t.flow.danger : t.flow.brand, 135), boxShadow: flowGlow(busy ? t.flow.danger : t.flow.brand, t.scheme) }
              : { backgroundColor: t.colors.raise },
          ]}
        >
          <Icon name={busy ? 'close' : 'arrowUp'} size={26} color={busy || text.trim() ? t.colors.onAction : t.colors.mute} strokeWidth={2.8} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  aiWords: { fontSize: 12, fontWeight: '700', lineHeight: 18 },
  root: { flex: 1 },
  header: { paddingHorizontal: space.screen, paddingBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 14 },
  sub: { fontSize: 13, fontWeight: '700' },
  fresh: { height: 40, paddingHorizontal: 14, borderRadius: 20, justifyContent: 'center' },
  freshText: { fontSize: 14, fontWeight: '800' },
  list: { paddingHorizontal: space.screen, paddingTop: 8, paddingBottom: 16, gap: 12 },
  intro: { borderRadius: 28, padding: 22, gap: 12, alignItems: 'center' },
  introIcon: { width: 56, height: 56, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  introTitle: { fontSize: 20, fontWeight: '800', lineHeight: 28, textAlign: 'center' },
  introText: { fontSize: 15, fontWeight: '700', lineHeight: 23, textAlign: 'center' },
  bubble: { maxWidth: '88%', borderRadius: 22, paddingHorizontal: 16, paddingVertical: 12 },
  mine: { alignSelf: 'flex-end', borderBottomRightRadius: 8 },
  theirs: { alignSelf: 'flex-start', borderBottomLeftRadius: 8 },
  message: { fontSize: 16, fontWeight: '600', lineHeight: 25 },
  tool: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6 },
  toolText: { fontSize: 14, fontWeight: '700' },
  thinking: { paddingHorizontal: 6 },
  used: { fontSize: 12, fontWeight: '700', textAlign: 'center', marginTop: 4 },
  draft: { borderRadius: 28, padding: 20, gap: 12 },
  draftTag: { alignSelf: 'flex-start', height: 26, paddingHorizontal: 10, borderRadius: 13, justifyContent: 'center' },
  draftTagText: { fontSize: 12, fontWeight: '800' },
  draftName: { fontSize: 22, fontWeight: '800' },
  note: { borderRadius: 20, padding: 14, gap: 4 },
  noteText: { fontSize: 15, fontWeight: '800', lineHeight: 23 },
  noteDetail: { fontSize: 12, fontWeight: '700', lineHeight: 18, opacity: 0.8 },
  bar: { paddingHorizontal: space.screen, paddingTop: 8, flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  field: { flex: 1, minHeight: 56, maxHeight: 140, borderRadius: 28, paddingHorizontal: 20, justifyContent: 'center' },
  input: { fontSize: 16, fontWeight: '600', lineHeight: 23, paddingVertical: 14, outlineStyle: 'none' } as object,
  send: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
});
