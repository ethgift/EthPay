/**
 * Audit A4-L9: React Native 0.88 does not tell Android's keyboard properly that a shown field is a password (0x80090:
 * no class, so an ordinary text field by Android's rule), and cannot ask it to learn nothing. modules/ethpay-guard now
 * puts both right for the fields inside `<Sensitive secretInputs>`; the native view runs only on a phone, so the Kotlin
 * is checked by its lines (its prop: keepClearD142.test.tsx). The field is two inputs, one hidden and one shown: turning
 * `secureTextEntry` off on one input could leave no password kind at all (src/test/passwordField.ts). Since D9 the words
 * and a private key are typed on EthPay's own keys and no keyboard is told anything of them
 * (ImportScreen.ownKeys.d9.test.tsx): the cloud password is what is left.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { PrivateKeyField } from '@/components/wallet/SecretField';
import { wholeKey } from '@/test/ownKeys';
import { renderWithTheme } from '@/test/render';

const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
const read = (p: string) => readFileSync(p, 'utf8');

jest.mock('expo-router', () => ({ useRouter: () => ({}) }));

it('asked where a secret is typed on the phone’s keyboard: the cloud password, on both screens', () => {
  for (const p of ['src/wallet/screens/CloudRestoreScreen.tsx', 'src/app/(onboarding)/cloud-backup.tsx']) {
    const s = read(p);
    expect(s).toContain('<Sensitive secretInputs');
    const inside = s.slice(s.indexOf('<Sensitive secretInputs'), s.indexOf('</Sensitive>'));
    expect(inside).toMatch(/BackupPasswordField|\{field\}/);
  }
});

it('native: the class of a text field, and nothing to be learned', () => {
  const dir = 'modules/ethpay-guard/android/src/main/java/expo/modules/ethpayguard/';
  const mend = read(`${dir}SecretInput.kt`);
  expect(mend).toContain('InputType.TYPE_MASK_CLASS == 0');
  expect(mend).toContain('before or InputType.TYPE_CLASS_TEXT');
  expect(mend).toContain('EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING');
  // Looked at again before each drawing: React Native puts its own back when a prop of the keyboard changes.
  expect(read(`${dir}SensitiveView.kt`)).toContain('addOnPreDrawListener(mendInputs)');
  expect(read(`${dir}EthpayGuardModule.kt`)).toContain('Prop("secretInputs")');
});

it('Android: a private key is an input only as dots, and one that is not typed into; shown, it is none', async () => {
  const os = jest.replaceProperty(Platform, 'OS', 'android');
  const toggle = jest.fn();
  await renderWithTheme(<PrivateKeyField value="abc" shown={false} onToggleShown={toggle} />);
  const inputs = () => screen.container.queryAll((n) => n.type === 'TextInput');
  expect(inputs().map((n) => n.props)).toEqual([expect.objectContaining({ secureTextEntry: true, editable: false, showSoftInputOnFocus: false, value: 'abc' })]);
  expect(inputs()[0].props).toMatchObject({ autoComplete: 'off', importantForAutofill: 'no', textContentType: 'none', spellCheck: false, autoCorrect: false });
  await act(async () => void fireEvent.press(screen.getByLabelText('秘密鍵を表示する')));
  expect(toggle).toHaveBeenCalledTimes(1);
  await screen.unmount();
  await renderWithTheme(<PrivateKeyField value="abc" shown onToggleShown={toggle} />);
  expect(inputs()).toHaveLength(0);
  expect(wholeKey().read).toBe('abc');
  expect(screen.getByLabelText('秘密鍵をかくす')).toBeTruthy();
  os.restore();
});
