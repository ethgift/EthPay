import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

/** The field of a cloud backup's password, as the phone's keyboard gets it: a password keyboard, nothing learned. */
export function expectPasswordField(label: string, shown: boolean) {
  const { props } = screen.getByLabelText(label);
  const android = Platform.OS === 'android';
  expect(screen.getByLabelText(shown ? 'パスワードをかくす' : 'パスワードを表示する')).toBeTruthy();
  // Android: a shown field that is given `secureTextEntry={false}` can lose its password keyboard (SecretField).
  expect(props.secureTextEntry).toBe(shown ? (android ? undefined : false) : true);
  expect(props.keyboardType).toBe(android ? (shown ? 'visible-password' : 'default') : 'ascii-capable');
  expect(props).toMatchObject({ autoCapitalize: 'none', autoCorrect: false, autoComplete: 'off', importantForAutofill: 'no', textContentType: 'none', spellCheck: false });
}

/** 「表示」 or 「かくす」, whichever is there. */
export async function toggleShown() {
  await act(async () => {
    fireEvent.press(screen.queryByLabelText('パスワードを表示する') ?? screen.getByLabelText('パスワードをかくす'));
  });
}
