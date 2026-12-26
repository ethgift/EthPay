/**
 * Audit A4-L26: on Android 12 and below the phone's keyboard is not kept out of a recording or a shared screen. The
 * words and private keys have EthPay's own keys there; the cloud password is typed on the phone's, so it is said.
 */
import { screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { BackupPasswordField } from '@/components/wallet/SecretField';
import { renderWithTheme } from '@/test/render';

jest.mock('expo-router', () => ({ useRouter: () => ({}) }));

const LINE = '画面を共有・録画している間は、打たないでください。打つキーが相手に見えることがあります。';
const Field = () => <BackupPasswordField label="パスワード" value="" onChangeText={() => {}} shown={false} onToggleShown={() => {}} />;

it.each([
  ['android', 31, 1],
  ['android', 32, 1],
  ['android', 33, 0],
  ['ios', 26, 0],
] as const)('%s %s: said %s time(s)', async (os, version, times) => {
  const a = jest.replaceProperty(Platform, 'OS', os);
  const b = jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version as never);
  try {
    await renderWithTheme(<Field />);
    expect(screen.getByLabelText('パスワード')).toBeTruthy();
    expect(screen.queryAllByText(LINE)).toHaveLength(times);
  } finally {
    a.restore();
    b.mockRestore();
  }
});
