import { StyleSheet, Text, View } from 'react-native';

import { useToast } from '@/components/motion/Toast';
import { Button, Icon } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { addWalletErrorText } from '@/wallet/addWalletError';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * On Home: the vault keeps phrases or keys that the list does not name (audit A4, C307), as after an older copy of
 * the app's data was put back. They are the owner's money: said until they are back in the list.
 */
export function UnlistedNotice() {
  const t = useTheme();
  const wallet = useWallet();
  const toast = useToast();
  const authorize = useAuthorize();
  const listAgain = async () => {
    if (!(await authorize(authPrompts.walletListAgain, 'wallet.add'))) return;
    try {
      await wallet.listAgain();
      toast.show(tl('一覧に戻しました'));
    } catch (e) {
      toast.show(addWalletErrorText(e));
    }
  };
  return (
    <View testID="unlisted" style={[styles.box, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
      <View style={styles.row}>
        <Icon name="warning" color={t.colors.danger} />
        <Text style={[styles.text, { color: t.colors.danger }]}>{tl('一覧にないひみつの言葉や鍵が、このスマホに残っています。アプリを消すと、なくなります。')}</Text>
      </View>
      <Button label={tl('一覧に戻す')} variant="secondary" onPress={() => void listAgain()} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { paddingHorizontal: 16, paddingVertical: 12, borderRadius: 18, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  text: { flex: 1, fontSize: 14, fontWeight: '700', lineHeight: 21 },
});
