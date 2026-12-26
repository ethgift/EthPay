import { View } from 'react-native';

import { Icon } from '@/components/ui';
import { ACCOUNT_COLORS, ACCOUNT_ICONS, type AccountColor, type AccountIcon } from '@/core/accounts/accounts';
import { avatarGradient } from '@/theme/gradients';

export function accountGradient(color: AccountColor): string {
  return avatarGradient(ACCOUNT_COLORS.includes(color) ? color : 'blue');
}

/** Rounded gradient square with the account's icon (Wallets list, Home top-left). */
export function AccountAvatar({ icon, color, size = 40 }: { icon: AccountIcon; color: AccountColor; size?: number }) {
  return (
    <View
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.35,
        backgroundImage: accountGradient(color),
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={ACCOUNT_ICONS.includes(icon) ? icon : 'user'} size={size * 0.5} color="#FFFFFF" />
    </View>
  );
}
