import { fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';

import { renderWithTheme } from '@/test/render';

import { SettingsRow } from '../SettingsRow';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

const layout = (y: number, height: number) => ({ nativeEvent: { layout: { x: 0, y, width: 100, height } } });
const flat = (el: { props: Record<string, unknown> }) => StyleSheet.flatten(el.props.style as StyleProp<TextStyle>);

/**
 * Question 1 of the 2026-12-14 emulator check: in German and French the values of the settings were cut
 * (「1 Mi…」, 「Selon…」) and a long name ran out to the right. The name now wraps, and a value that does not fit beside
 * it goes to a line of its own under it, where it may take two lines.
 */
describe('SettingsRow', () => {
  it('lets a long name wrap: no limit of lines, and it may shrink', async () => {
    await renderWithTheme(<SettingsRow icon="shield" label="Seuil de confirmation (Vérification d'identité)" onPress={() => {}} />);
    const label = screen.getByText("Seuil de confirmation (Vérification d'identité)");
    expect(label.props.numberOfLines).toBeUndefined();
    expect(flat(label)?.flexShrink).toBe(1);
  });

  it('keeps the value beside the name, at the right, while both fit on one line', async () => {
    await renderWithTheme(<SettingsRow icon="bell" label="自動ロック" value="1分" onPress={() => {}} />);
    await fireEvent(screen.getByText('自動ロック'), 'layout', layout(0, 24));
    await fireEvent(screen.getByText('1分'), 'layout', layout(1, 22));
    const value = screen.getByText('1分');
    expect(value.props.numberOfLines).toBe(1);
    expect(flat(value)).toMatchObject({ marginLeft: 'auto', textAlign: 'right' });
  });

  it('puts a value that does not fit under the name, on up to two lines, and not cut to one', async () => {
    await renderWithTheme(<SettingsRow icon="bell" label="Automatisch sperren" value="1 Minute" onPress={() => {}} />);
    await fireEvent(screen.getByText('Automatisch sperren'), 'layout', layout(0, 24));
    await fireEvent(screen.getByText('1 Minute'), 'layout', layout(26, 22));
    const value = screen.getByText('1 Minute');
    expect(value.props.numberOfLines).toBe(2);
    expect(flat(value)).toMatchObject({ marginLeft: 0, textAlign: 'left' });
  });

  it('goes back beside the name when the line is wide enough again (the phone turned, a shorter language)', async () => {
    await renderWithTheme(<SettingsRow icon="globe" label="Sprache · Language" value="Wie das Telefon (Deutsch)" onPress={() => {}} />);
    const value = () => screen.getByText('Wie das Telefon (Deutsch)');
    await fireEvent(screen.getByText('Sprache · Language'), 'layout', layout(0, 24));
    await fireEvent(value(), 'layout', layout(26, 22));
    expect(value().props.numberOfLines).toBe(2);
    await fireEvent(value(), 'layout', layout(1, 22));
    expect(value().props.numberOfLines).toBe(1);
  });
});
