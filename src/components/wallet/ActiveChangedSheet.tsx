import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button } from '@/components/ui';
import { activeAccount } from '@/core/accounts/accounts';
import { midAddress } from '@/core/accounts/addressText';
import { t as tl } from '@/i18n';
import { gemFlow, useTheme } from '@/theme';
import { changeLine, useActiveNotice, activeNotice } from '@/wallet/activeNotice';
import { useWallet } from '@/wallet/WalletProvider';
import { useWeakPinNotice } from '@/wallet/weakPinNotice';

import { useA11yFresh } from './A11yNotice';
import { useBioChangedDue } from './BioChangedSheet';

/**
 * Once after an unlock, when the address in use changed since the last one, a wallet was added or an address taken
 * out of use (audit R2-M3 and R2-L8, auth-gates-rpc.md §8): what changed, which one is in use now, and where to
 * look if the owner did not do it.
 */
export function ActiveChangedSheet() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const due = useActiveNotice();
  // After the other one-time sheets, never on top of them.
  const weakPinDue = useWeakPinNotice();
  const bioChanged = useBioChangedDue();
  const a11yFresh = useA11yFresh();
  const account = activeAccount(wallet.accounts);
  if (!account) return null;
  // Read when shown: the record is kept until answered.
  const changes = due ? activeNotice.changes() : [];
  // Before the record was kept, only that the address in use changed was.
  const activeChanged = !changes.length || changes.some((c) => c.kind === 'active');
  const title = activeChanged ? tl('使用中のアドレスが\n変わりました') : tl('ウォレットが\n変わりました');
  return (
    <BottomSheet
      outline={gemFlow}
      visible={due && !weakPinDue && !bioChanged && !a11yFresh}
      onClose={() => activeNotice.answered()}
      accessibilityLabel={title.replace('\n', '')}
    >
      <View style={{ gap: 18 }}>
        <Text style={[t.type.h1, { color: t.colors.ink, fontSize: 26, textAlign: 'center' }]} accessibilityRole="header">
          {title}
        </Text>
        {changes.length ? (
          <View style={{ gap: 6 }}>
            {changes.map((c, i) => (
              <Text key={i} style={[t.type.body, { color: t.colors.ink, fontSize: 15 }]}>
                {changeLine(c)}
              </Text>
            ))}
          </View>
        ) : null}
        <Text style={[t.type.body, { color: t.colors.sub }]}>
          {tl('いまは『{name}』{address}を使っています。覚えがなければ、ウォレットの画面で確かめてください。', { name: account.name, address: midAddress(account.address) })}
        </Text>
        <Button
          label={tl('ウォレットの画面へ')}
          onPress={() => {
            activeNotice.answered();
            router.push({ pathname: '/manage/wallets', params: { from: 'home' } });
          }}
        />
        <Button label={tl('わかった')} variant="secondary" onPress={() => activeNotice.answered()} />
      </View>
    </BottomSheet>
  );
}
