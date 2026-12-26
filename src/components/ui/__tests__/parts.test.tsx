import { fireEvent, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { StyleSheet, type ViewStyle } from 'react-native';

import { renderWithTheme } from '@/test/render';

import { Button } from '../Button';
import { NumberPad } from '../NumberPad';
import { Segmented } from '../Segmented';
import { StepBar } from '../StepBar';
import { Switch } from '../Switch';
import { TabBarView } from '../TabBar';
import { TextField } from '../TextField';

// Text at the ordinary size, unless a test sets another.
let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ width: 360, height: 780, scale: 3, fontScale: mockFontScale }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));

describe('TextField', () => {
  const field = () => screen.getByLabelText('1番目の言葉');
  it('has its label drawn inside it, and says it to a screen reader', async () => {
    await renderWithTheme(<TextField label="1番目の言葉" value="abandon" />);
    expect(screen.getAllByText('1番目の言葉')).toHaveLength(1);
    expect(field().props.value).toBe('abandon');
    expect(StyleSheet.flatten(field().props.style).paddingTop).toBe(18);
  });

  it('where the screen has the same words above it, only says it: they are not there twice (D25 of 2026-12-25)', async () => {
    await renderWithTheme(<TextField label="1番目の言葉" labelAbove value="abandon" />);
    expect(screen.queryByText('1番目の言葉')).toBeNull();
    expect(field().props.value).toBe('abandon');
    // What is typed stands in the middle, with no room kept for a label over it.
    expect(StyleSheet.flatten(field().props.style).paddingTop).toBe(0);
  });
});

describe('Button', () => {
  it('calls onPress and exposes its label', async () => {
    const onPress = jest.fn();
    await renderWithTheme(<Button label="つぎへ" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', { name: 'つぎへ' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('does not fire when disabled', async () => {
    const onPress = jest.fn();
    await renderWithTheme(<Button label="つぎへ" onPress={onPress} disabled />);
    await fireEvent.press(screen.getByRole('button', { name: 'つぎへ' }));
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe('Button with a label of more lines than fit (audit A4, C320)', () => {
  const style = (name: string) => StyleSheet.flatten(screen.getByRole('button', { name }).props.style as ViewStyle)!;

  it.each([
    ['primary', 62],
    ['secondary', 58],
  ] as const)('%s: as high as ever, and higher where the label needs it', async (variant, height) => {
    await renderWithTheme(<Button label="オンチェーンキャンセル" variant={variant} trailingIcon="arrowRight" />);
    expect(style('オンチェーンキャンセル').height).toBeUndefined();
    expect(style('オンチェーンキャンセル').minHeight).toBe(height);
    // Two lines of the ordinary text size (26 px each with Noto Sans CJK) still make no higher pill.
    expect(2 * 26 + 2 * Number(style('オンチェーンキャンセル').paddingVertical)).toBeLessThanOrEqual(58);
    mockFontScale = 2;
    await renderWithTheme(<Button label="手数料を上げて速くする" variant={variant} />);
    expect(style('手数料を上げて速くする').paddingVertical).toBe(10);
    mockFontScale = 1;
  });
});

describe('Switch', () => {
  function Harness() {
    const [on, setOn] = useState(false);
    return <Switch value={on} onValueChange={setOn} accessibilityLabel="顔認証" />;
  }

  it('toggles and reports its state to screen readers', async () => {
    await renderWithTheme(<Harness />);
    await fireEvent.press(screen.getByRole('switch', { name: '顔認証', checked: false }));
    expect(screen.getByRole('switch', { name: '顔認証', checked: true })).toBeTruthy();
  });
});

describe('NumberPad', () => {
  it('sends digits, the decimal point and delete', async () => {
    const onDigit = jest.fn();
    const onDelete = jest.fn();
    await renderWithTheme(<NumberPad onDigit={onDigit} onDelete={onDelete} extraKey="decimal" />);
    await fireEvent.press(screen.getByRole('button', { name: '7' }));
    await fireEvent.press(screen.getByRole('button', { name: '0' }));
    await fireEvent.press(screen.getByRole('button', { name: '.' }));
    await fireEvent.press(screen.getByRole('button', { name: '1文字消す' }));
    expect(onDigit.mock.calls.map((c) => c[0])).toEqual(['7', '0', '.']);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('keys are at least 44px tall', async () => {
    await renderWithTheme(<NumberPad onDigit={() => {}} onDelete={() => {}} />);
    const key = screen.getByRole('button', { name: '5' });
    const style = [key.props.style].flat(Infinity).reduce((a, b) => ({ ...a, ...b }), {});
    expect(style.height).toBeGreaterThanOrEqual(44);
  });
});

describe('Segmented', () => {
  it('selects an option', async () => {
    const onChange = jest.fn();
    await renderWithTheme(
      <Segmented
        accessibilityLabel="テーマ"
        value="light"
        onChange={onChange}
        options={[
          { value: 'light', label: 'ライト' },
          { value: 'dark', label: 'ダーク' },
        ]}
      />,
    );
    expect(screen.getByRole('radio', { name: 'ライト', checked: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('radio', { name: 'ダーク' }));
    expect(onChange).toHaveBeenCalledWith('dark');
  });
});

describe('TabBarView', () => {
  it('shows the three tabs and selects one', async () => {
    const onSelect = jest.fn();
    await renderWithTheme(
      <TabBarView
        activeIndex={0}
        onSelect={onSelect}
        items={[
          { key: 'home', label: 'ウォレット', icon: 'wallet' },
          { key: 'browser', label: 'ブラウザ', icon: 'globe' },
          { key: 'settings', label: '設定', icon: 'gear' },
        ]}
      />,
    );
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    expect(screen.getByRole('tab', { name: 'ウォレット', selected: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('tab', { name: '設定' }));
    expect(onSelect).toHaveBeenCalledWith(2);
  });
});

describe('StepBar', () => {
  it('says where you are in the flow, with one bar for each step', async () => {
    await renderWithTheme(<StepBar step={[2, 3]} />);
    const bar = screen.getByLabelText('3ステップのうち2番目');
    expect(bar.props.accessibilityRole).toBe('progressbar');
    expect(bar.children).toHaveLength(3);
  });
});
