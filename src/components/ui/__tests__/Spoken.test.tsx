/** What comes up by itself is heard once: the iPhone is told it, Android has a live region, never both (audit A4, C272). */
import { act, screen } from '@testing-library/react-native';
import { useReducer, useState } from 'react';
import { AccessibilityInfo, Platform, Text } from 'react-native';

import { renderWithTheme } from '@/test/render';

import { Spoken } from '../Spoken';

const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
const os = Platform.OS;
beforeEach(() => said.mockClear());
afterEach(() => void (Platform.OS = os));

const words = (text: string, quiet = false) => (
  <Spoken text={text} quiet={quiet}>
    <Text>{text}</Text>
  </Spoken>
);

it('iPhone: says it once, and again only when it changes', async () => {
  Platform.OS = 'ios';
  let say: (text: string) => void = () => {};
  function Changing() {
    const [text, setText] = useState('まだ確かめられません');
    const [, again] = useReducer((n: number) => n + 1, 0);
    say = (next) => {
      setText(next);
      again();
    };
    return words(text);
  }
  await renderWithTheme(<Changing />);
  await act(async () => say('まだ確かめられません'));
  expect(said.mock.calls).toEqual([['まだ確かめられません']]);
  await act(async () => say('送信しました'));
  expect(said).toHaveBeenCalledTimes(2);
});

it('Android: one live region, nothing announced', async () => {
  Platform.OS = 'android';
  await renderWithTheme(words('まだ確かめられません'));
  expect(said).not.toHaveBeenCalled();
  expect(screen.getByLabelText('まだ確かめられません').props.accessibilityLiveRegion).toBe('polite');
});

it('quiet: said elsewhere, so by neither', async () => {
  Platform.OS = 'ios';
  await renderWithTheme(words('送りました', true));
  expect(said).not.toHaveBeenCalled();
  expect(screen.getByLabelText('送りました').props.accessibilityLiveRegion).toBe('none');
});
