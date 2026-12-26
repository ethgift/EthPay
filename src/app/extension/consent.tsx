// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Button, Icon, Screen, type IconName } from '@/components/ui';
import { AI_PROVIDERS } from '@/core/ai/providers';
import { useTheme } from '@/theme';
import { CONSENT_VERSION, getAiStore, GUIDE_CONSENT_VERSION, PAGE_CONSENT_VERSION, useActiveAi } from '@/wallet/aiState';

/** What goes to the AI company during a conversation, and what never does. Keep in step with core/extensions/aiTools.ts. */
const SENT = [
  'あなたが相談に書いた文章',
  'あなたが伝えたコントラクトのアドレスと、その公開されているソースコード',
  'チェーンから読み取った値と、ためしの実行の結果（ぜんぶ成功しそうかどうか、だけ。失敗の理由、出入りするトークン、額は送りません）',
  '直したい時は、そのレシピの中身',
];
const NOT_SENT = ['ひみつの言葉、秘密鍵、パスコード', 'あなたのアドレス、残高、アドレス帳、送金の記録'];

/** The same for a conversation about an information page (core/extensions/pageTools.ts): Claude's web tools, nothing of the wallet. */
const PAGE_SENT = ['あなたが相談に書いた文章', 'AI がウェブで探して読んだページの中身（探すのも読むのも、AI の会社のサーバーがします）'];
const PAGE_NOT_SENT = ['ひみつの言葉、秘密鍵、パスコード', 'あなたのアドレス、残高、アドレス帳、送金の記録、レシピ'];

/** The same for questions about using the app (core/guide/tools.ts): the guide that comes with the app, nothing of the wallet. */
const GUIDE_SENT = ['あなたが質問に書いた文章', 'AI が読んだ、アプリの使い方の資料（アプリに入っているもの）と、アプリの言葉の設定'];
const GUIDE_NOT_SENT = ['ひみつの言葉、秘密鍵、パスコード', 'あなたのアドレス、残高、アドレス帳、送金の記録、レシピ、情報の画面'];

/**
 * Before the first message goes to an AI company: what is sent, what is
 * not, and to whom. Asked once per provider (and again if what is sent
 * ever changes); without a yes, no conversation starts.
 */
export default function ConsentScreen() {
  const t = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ edit?: string; mode?: string }>();
  const ai = useActiveAi();
  const page = params.mode === 'page';
  const guide = params.mode === 'guide';

  if (!ai) {
    return (
      <Screen title="AIのキーがありません" back="close">
        <Text style={[t.type.body, { color: t.colors.sub }]}>設定の「AI拡張」で、APIキーを設定してください。</Text>
      </Screen>
    );
  }
  const p = AI_PROVIDERS[ai.provider];
  if (page) return <PageConsent company={p.company} host={p.host} />;
  if (guide) return <GuideConsent provider={ai.provider} company={p.company} host={p.host} />;

  return (
    <Screen
      title={'AIの会社に\n送られるもの'}
      back="close"
      scroll
      footer={
        <>
          <Button
            label="同意して相談をはじめる"
            onPress={() => {
              getAiStore().update((s) => ({ ...s, consent: { ...s.consent, [ai.provider]: CONSENT_VERSION } }));
              router.replace({ pathname: '/extension/chat', params: params.edit ? { edit: params.edit } : {} });
            }}
          />
          <Button label="やめる" variant="secondary" onPress={() => router.back()} />
        </>
      }
    >
      <Text style={[styles.lead, { color: t.colors.ink }]}>
        相談の内容は、この端末から {p.company}（{p.host}）に、あなたの APIキーで直接送られます。EthPay の運営は受け取りません。
      </Text>

      <List title="送るもの" icon="arrowUp" color={t.colors.accent} soft={t.colors.accentSoft} items={SENT} />
      <List title="送らないもの" icon="lock" color={t.colors.ok} soft={t.colors.okSoft} items={NOT_SENT} />

      <Text style={[styles.note, { color: t.colors.sub }]}>
        コントラクトの公開されているソースは、AI の会社とは別に、公開の置き場所（Sourcify）から取ります。その時、調べるコントラクトのアドレスと、この端末の IP アドレスが Sourcify に伝わります。
      </Text>

      <Text style={[styles.note, { color: t.colors.sub }]}>
        あなたのアドレスや残高そのものは送りません。ただ、ためしの実行はあなたのアドレスで行い、レシピのコントラクトはあなたとして動きます。AI に伝えるのは「ぜんぶ成功しそうか」だけですが、額を変えて何度もためすと、成功と失敗の分かれ目から、AI がおおよその残高を推し量れることがあります（ためしは、1つの相談で12回まで）。また、読み取った値の中にあなたのアドレスがあった時は伏せて送りますが、「このコントラクトの持ち主はあなた」のように、伏せた場所からあなたがだれか分かることがあります。
      </Text>

      <Text style={[styles.note, { color: t.colors.sub }]}>
        相談の欄に自分で書いたものは、そのまま送られます。ひみつの言葉や秘密鍵は、ぜったいに書かないでください。送った内容の扱いは、{p.company} の決まりに従います。AI の答えはまちがうことがあります。取引は、実行の前にいつも確認の画面が出ます。
      </Text>
    </Screen>
  );
}

/** Before the first conversation about an information page (Claude only: the web tools are Claude's). */
function PageConsent({ company, host }: { company: string; host: string }) {
  const t = useTheme();
  const router = useRouter();
  return (
    <Screen
      title={'AIの会社に\n送られるもの'}
      back="close"
      scroll
      footer={
        <>
          <Button
            label="同意して相談をはじめる"
            onPress={() => {
              getAiStore().update((s) => ({ ...s, pageConsent: PAGE_CONSENT_VERSION }));
              router.replace({ pathname: '/extension/chat', params: { mode: 'page' } });
            }}
          />
          <Button label="やめる" variant="secondary" onPress={() => router.back()} />
        </>
      }
    >
      <Text style={[styles.lead, { color: t.colors.ink }]}>
        情報の画面の相談は、この端末から {company}（{host}）に、あなたの APIキーで直接送られます。EthPay の運営は受け取りません。
      </Text>
      <List title="送るもの" icon="arrowUp" color={t.colors.accent} soft={t.colors.accentSoft} items={PAGE_SENT} />
      <List title="送らないもの" icon="lock" color={t.colors.ok} soft={t.colors.okSoft} items={PAGE_NOT_SENT} />
      <Text style={[styles.note, { color: t.colors.sub }]}>
        あなたが 1 回送るごとに、AI はウェブ検索を 5 回まで、ページの読み取りを 5 回まで使えます（AI とのやりとりも 4 回まで）。検索には、{company} の決まった料金が、ふつうの利用料とは別にかかります。読んだページは、そのあとのやりとりでも毎回 AI に送られ、そのぶん利用料がかかります。
      </Text>
      <Text style={[styles.note, { color: t.colors.sub }]}>
        値動きのグラフは、アプリが Chainlink の価格をブロックチェーンから読んで描きます（いつもの RPC から。AI は値を出しません）。画像は、保存する時にあなたが押した時だけ、この端末がそのサイトから一度だけ取ってきます。その時、この端末の IP アドレスがそのサイトに伝わります。
      </Text>
      <Text style={[styles.note, { color: t.colors.sub }]}>
        情報の画面は、お金を動かしません。ウェブの文はまちがっていることも、だまそうとしていることもあります。投資の助言ではありません。
      </Text>
    </Screen>
  );
}

/** Before the first question about using the app to this AI company. */
function GuideConsent({ provider, company, host }: { provider: keyof typeof AI_PROVIDERS; company: string; host: string }) {
  const t = useTheme();
  const router = useRouter();
  return (
    <Screen
      title={'AIの会社に\n送られるもの'}
      back="close"
      scroll
      footer={
        <>
          <Button
            label="同意して質問をはじめる"
            onPress={() => {
              getAiStore().update((s) => ({ ...s, guideConsent: { ...s.guideConsent, [provider]: GUIDE_CONSENT_VERSION } }));
              router.replace({ pathname: '/extension/chat', params: { mode: 'guide' } });
            }}
          />
          <Button label="やめる" variant="secondary" onPress={() => router.back()} />
        </>
      }
    >
      <Text style={[styles.lead, { color: t.colors.ink }]}>
        使い方の質問は、この端末から {company}（{host}）に、あなたの APIキーで直接送られます。EthPay の運営は受け取りません。
      </Text>
      <List title="送るもの" icon="arrowUp" color={t.colors.accent} soft={t.colors.accentSoft} items={GUIDE_SENT} />
      <List title="送らないもの" icon="lock" color={t.colors.ok} soft={t.colors.okSoft} items={GUIDE_NOT_SENT} />
      <Text style={[styles.note, { color: t.colors.sub }]}>
        AI は、アプリに入っている使い方の資料を、要るところだけ読んで答えます。読んだ資料は、そのあとのやりとりでも毎回 AI に送られ、そのぶん利用料がかかります。AI は、あなたのウォレットの中を見ることも、操作することもできません。
      </Text>
      <Text style={[styles.note, { color: t.colors.sub }]}>
        質問の欄に自分で書いたものは、そのまま送られます。ひみつの言葉や秘密鍵は、ぜったいに書かないでください。送った内容の扱いは、{company} の決まりに従います。AI の答えはまちがうことがあります。
      </Text>
    </Screen>
  );
}

function List({ title, icon, color, soft, items }: { title: string; icon: IconName; color: string; soft: string; items: string[] }) {
  const t = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
      <View style={styles.head}>
        <View style={[styles.badge, { backgroundColor: soft }]}>
          <Icon name={icon} size={20} color={color} strokeWidth={2.6} />
        </View>
        <Text style={[styles.title, { color: t.colors.ink }]}>{title}</Text>
      </View>
      {items.map((x) => (
        <View key={x} style={styles.item}>
          <View style={[styles.dot, { backgroundColor: color }]} />
          <Text style={[styles.itemText, { color: t.colors.ink }]}>{x}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  lead: { fontSize: 17, fontWeight: '700', lineHeight: 27 },
  card: { borderRadius: 28, padding: 20, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  badge: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontWeight: '800' },
  item: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 9 },
  itemText: { flex: 1, fontSize: 16, fontWeight: '700', lineHeight: 25 },
  note: { fontSize: 14, fontWeight: '700', lineHeight: 22 },
});
