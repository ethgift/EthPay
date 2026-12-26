/**
 * D142 (audit A2-L59): on Android 12 and later other apps' windows are hidden over a confirmation, but not their
 * picture-in-picture windows (nor makers' floating windows). On Android 13 and later the key rows of a confirmation
 * now ask floating windows to keep clear of them (View.setPreferKeepClear): every site request sheet, the PIN sheet,
 * the swipe that confirms, and on the send confirmation the recipient, the amount and the warnings.
 *
 * The native view runs only on a phone: here modules/ethpay-guard is given a stand-in so that the props the native
 * view would get can be read, and the Kotlin is checked by its lines.
 */
import { screen } from '@testing-library/react-native';
import { Platform, Text, View } from 'react-native';

import { renderWithTheme } from '@/test/render';

const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };

jest.mock('../../../../modules/ethpay-guard', () => ({ __esModule: true, default: { getA11yState: () => ({ checked: true, services: [] }) } }));
jest.mock('expo', () => {
  const { View: RNView } = jest.requireActual('react-native');
  // The native SensitiveView stands as a View that shows what it was given.
  const Native = ({ sensitive, keepClear, secretInputs, ...rest }: { sensitive?: boolean; keepClear?: boolean; secretInputs?: boolean }) => (
    <RNView {...rest} accessibilityValue={{ text: `${typeof secretInputs} ${secretInputs}` }} accessibilityHint={`sensitive=${!!sensitive} keepClear=${!!keepClear}`} accessibilityLabel={`keepClear is ${typeof keepClear}`} />
  );
  return { ...jest.requireActual('expo'), requireNativeView: () => Native };
});

type Parts = typeof import('../Sensitive');
let KeepClear: Parts['KeepClear'];
let Sensitive: Parts['Sensitive'];
beforeAll(() => {
  // Sensitive.tsx picks the native view when it loads: on Android, with the stand-in module.
  const os = jest.replaceProperty(Platform, 'OS', 'android');
  ({ KeepClear, Sensitive } = jest.requireActual<Parts>('../Sensitive'));
  os.restore();
});

describe('D142: the native view is asked to keep clear', () => {
  it('KeepClear asks only that; Sensitive keepClear asks both; Sensitive alone does not', async () => {
    await renderWithTheme(
      <View>
        <KeepClear testID="a">
          <Text>a</Text>
        </KeepClear>
        <Sensitive testID="b" keepClear>
          <Text>b</Text>
        </Sensitive>
        <Sensitive testID="c">
          <Text>c</Text>
        </Sensitive>
      </View>,
    );
    expect(screen.getByTestId('a').props.accessibilityHint).toBe('sensitive=false keepClear=true');
    expect(screen.getByTestId('b').props.accessibilityHint).toBe('sensitive=true keepClear=true');
    expect(screen.getByTestId('c').props.accessibilityHint).toBe('sensitive=true keepClear=false');
  });
});

describe('D142: the native prop is never left undefined (device check 2026-12-13)', () => {
  it('a Sensitive that does not ask still gives the native view a boolean (the Kotlin prop cannot take null)', async () => {
    await renderWithTheme(
      <View>
        <Sensitive testID="c">
          <Text>c</Text>
        </Sensitive>
        <Sensitive testID="d" keepClear={undefined}>
          <Text>d</Text>
        </Sensitive>
      </View>,
    );
    expect(screen.getByTestId('c').props.accessibilityLabel).toBe('keepClear is boolean');
    expect(screen.getByTestId('d').props.accessibilityLabel).toBe('keepClear is boolean');
  });
});

describe('A4-L9: the fields inside are for something secret', () => {
  it('the native view is told, and always with a boolean', async () => {
    await renderWithTheme(
      <View>
        <Sensitive testID="e" secretInputs>
          <Text>e</Text>
        </Sensitive>
        <Sensitive testID="f">
          <Text>f</Text>
        </Sensitive>
      </View>,
    );
    expect(screen.getByTestId('e').props.accessibilityValue).toEqual({ text: 'boolean true' });
    expect(screen.getByTestId('f').props.accessibilityValue).toEqual({ text: 'boolean false' });
  });
});

describe('D142: where it is asked (by the lines)', () => {
  const read = (p: string) => readFileSync(p, 'utf8');

  it('the swipe that confirms', () => {
    expect(read('src/components/motion/SwipeToConfirm.tsx')).toContain('<Sensitive keepClear>');
  });

  it('the PIN sheet (not the full-screen pads)', () => {
    expect(read('src/components/wallet/PinPad.tsx')).toContain('<Sensitive keepClear={sheet} ');
  });

  it('every site request sheet, through BottomSheet', () => {
    const sheet = read('src/components/browser/RequestSheet.tsx');
    const opened = sheet.match(/<BottomSheet [^>]*visible[ >][^>]*>/g) ?? [];
    // (The seventh: the AI's whole answer on a site's request, AiCheck.tsx, 2026-12-16.)
    expect(opened.length).toBe(7);
    for (const tag of opened) expect(tag).toContain(' keepClear ');
    const bottom = read('src/components/motion/BottomSheet.tsx');
    expect(bottom.match(/<Sensitive keepClear=\{keepClear\}/g)).toHaveLength(2);
  });

  it('the send confirmation: the recipient and amount, and each warning', () => {
    const confirm = read('src/app/send/confirm.tsx');
    const block = confirm.slice(confirm.indexOf('<KeepClear>'), confirm.indexOf('</KeepClear>'));
    expect(block).toContain('styles.toCard');
    expect(block).toContain('{amountText}');
    for (const id of ['lookalike-warning', 'twin-warning']) expect(confirm).toContain(`<KeepClear testID="${id}"`);
    expect(confirm).toMatch(/<KeepClear style=\{\[styles\.info, \{ backgroundColor: t\.colors\.accentSoft \}\]\}>\s*<Icon name="warning"[^>]*\/>\s*<Text[^>]*>\{paidJustNow \? tl\('アドレス全体を[^']*'\) : tl\('はじめて送る相手です。/);
  });

  it('the Kotlin: setPreferKeepClear from API 33, and the prop on SensitiveView', () => {
    const view = read('modules/ethpay-guard/android/src/main/java/expo/modules/ethpayguard/SensitiveView.kt');
    expect(view).toMatch(/fun setKeepClear\(on: Boolean\) \{\s*if \(Build\.VERSION\.SDK_INT >= 33\) \{\s*setPreferKeepClear\(on\)/);
    expect(view).toContain('clipChildren = false');
    const module = read('modules/ethpay-guard/android/src/main/java/expo/modules/ethpayguard/EthpayGuardModule.kt');
    expect(module).toContain('Prop("keepClear") { view: SensitiveView, on: Boolean -> view.setKeepClear(on) }');
  });
});
