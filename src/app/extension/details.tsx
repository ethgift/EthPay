// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, Text } from 'react-native';

import { RecipeFacts } from '@/components/extensions/RecipeFacts';
import { Button, Screen } from '@/components/ui';
import { useTheme } from '@/theme';
import { networkOfChain, useExtensions } from '@/wallet/extensionState';

const day = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
};

/**
 * 中身を見る: what a registered extension is made of, read from the saved
 * recipe: the contracts and how their source was checked, the input
 * screens, what it reads and works out, the steps, and any address written
 * into it. The same facts as the screen before registering, so the owner
 * can look again later (and after 「AIと直す」 changed it). Nothing can be
 * changed here.
 */
export default function DetailsScreen() {
  const t = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const extension = useExtensions().find((e) => e.id === params.id);

  if (!extension) {
    return (
      <Screen title="見つかりません" back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>このレシピは、もうありません。</Text>
      </Screen>
    );
  }

  const { recipe } = extension;
  const network = networkOfChain(recipe.chainId);
  const checked = recipe.contracts.reduce((at, c) => Math.max(at, c.checkedAt), 0);
  return (
    <Screen title="レシピの中身" back scroll footer={<Button label="もどる" variant="secondary" onPress={() => router.back()} />}>
      {extension.disabled ? (
        <Text style={[styles.small, { color: t.colors.danger }]}>保存してあるものが、アプリの外で書き換えられたようです。下の中身は、信用しないでください。このレシピは実行できません。</Text>
      ) : null}
      <RecipeFacts recipe={recipe} networkName={network?.name ?? `ウォレットにないネットワーク（番号 ${recipe.chainId}）`} values wording="kept" />
      <Text style={[styles.small, { color: t.colors.sub }]}>
        {extension.createdAt ? `登録した日：${day(extension.createdAt)}` : ''}
        {extension.updatedAt > extension.createdAt ? `\n最後に変えた日：${day(extension.updatedAt)}` : ''}
        {checked ? `\nコントラクトの公開ソースを確かめた日：${day(checked * 1000)}` : ''}
      </Text>
      <Text style={[styles.small, { color: t.colors.sub }]}>
        ここに出ているのは、保存してあるレシピそのものから読んだものです。実行のたびに、何を呼ぶか・何が出入りするかを確認の画面で見てから、あなたが決めます。
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  small: { fontSize: 13, fontWeight: '700', lineHeight: 20 },
});
