/** An iPhone's keyboard over a screen with a field (the owner, 2026-12-24: 「パスワード入力欄がキーボードに隠れて見えなくなりました」). */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Keyboard, Platform, StyleSheet, Text } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { renderWithTheme } from '@/test/render';

import { Button } from '../Button';
import { Screen } from '../Screen';
import { TextField } from '../TextField';
import { fieldRoom, scrollForField } from '../useFieldInView';

jest.mock('expo-router', () => ({ useRouter: () => ({ canGoBack: () => true, back: jest.fn(), replace: jest.fn() }) }));

type Told = (e: { endCoordinates: { screenY: number } }) => void;
let heard: Record<string, Set<Told>>;
beforeEach(() => {
  heard = {};
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, cb: Told) => {
    (heard[name] ??= new Set()).add(cb);
    return { remove: () => heard[name].delete(cb) };
  }) as never);
});
afterEach(() => jest.restoreAllMocks());

const say = (name: string, screenY: number) => act(async () => heard[name]?.forEach((cb) => cb({ endCoordinates: { screenY } })));
const laidOut = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } });
const style = (id: string, prop: 'style' | 'contentContainerStyle' = 'style') => StyleSheet.flatten(screen.getByTestId(id).props[prop] as object) as Record<string, number>;

const FOOTER = 98;
async function open(height: number, { children, ...props }: Partial<Parameters<typeof Screen>[0]> = {}) {
  await renderWithTheme(
    <Screen scroll stagger={false} footer={<Button label="つぎへ" onPress={() => {}} />} {...props}>
      {children ?? <TextField label="パスワード" value="" onChangeText={() => {}} />}
    </Screen>,
  );
  // The screen's own box: the scroll view's parent's parent, whichever takes the focus of all its fields.
  let box = screen.getByTestId('screen-scroll') as unknown as { props: Record<string, unknown>; parent: typeof box };
  while (!box.props.onFocus) box = box.parent;
  await fireEvent(box as never, 'layout', laidOut(height));
  await fireEvent(screen.getByTestId('screen-footer'), 'layout', laidOut(FOOTER));
}
/** The focus as the phone tells it: up from the input through every view round it, until one keeps it to itself. */
const focus = () =>
  act(async () => {
    type Node = { props: { onFocus?: (e: object) => void }; parent: Node | null };
    let stopped = false;
    const event = { nativeEvent: {}, stopPropagation: () => (stopped = true) };
    for (let at = screen.getByLabelText('パスワード') as unknown as Node | null; at && !stopped; at = at.parent) at.props.onFocus?.(event);
  });

describe('a screen with a field, under an iPhone’s keyboard', () => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', 'ios'));

  it('gets as much more room at its end as is covered, and none before or after', async () => {
    await open(844);
    const rest = style('screen-scroll', 'contentContainerStyle').paddingBottom;
    await focus();
    await say('keyboardWillShow', 844 - 336);
    // The button stands on the keyboard: 24 of the footer is under it at rest, 12 now.
    expect(style('screen-scroll', 'contentContainerStyle').paddingBottom).toBe(rest + 336 - 24 + 12);
    await say('keyboardWillHide', 844);
    expect(style('screen-scroll', 'contentContainerStyle').paddingBottom).toBe(rest);
  });

  it('leaves the button down where it would take the room of the field', async () => {
    await open(480);
    const rest = style('screen-scroll', 'contentContainerStyle').paddingBottom;
    await focus();
    await say('keyboardWillShow', 480 - 260);
    expect(style('screen-scroll', 'contentContainerStyle').paddingBottom).toBe(rest + 260 - FOOTER);
  });

  it('keeps clear of a bar that the screen draws over the keyboard itself', async () => {
    await open(844, { overKeyboard: 70 });
    const rest = style('screen-scroll', 'contentContainerStyle').paddingBottom;
    await focus();
    await say('keyboardWillShow', 844 - 336);
    expect(style('screen-scroll', 'contentContainerStyle').paddingBottom).toBe(rest + 336 + 70 - FOOTER);
  });

  it('does nothing for a keyboard that is not its own, nor for one with no place (iOS, cross-fade)', async () => {
    await open(844);
    const rest = style('screen-scroll', 'contentContainerStyle').paddingBottom;
    await say('keyboardWillShow', 844 - 336);
    expect(style('screen-scroll', 'contentContainerStyle').paddingBottom).toBe(rest);
    await focus();
    await say('keyboardWillShow', 0);
    expect(style('screen-scroll', 'contentContainerStyle').paddingBottom).toBe(rest);
  });

  it('does nothing for a field in a sheet over it', async () => {
    await open(844, {
      children: (
        <BottomSheet visible onClose={() => {}}>
          <TextField label="パスワード" value="" onChangeText={() => {}} />
          <Text>中身</Text>
        </BottomSheet>
      ),
    });
    const rest = style('screen-scroll', 'contentContainerStyle').paddingBottom;
    await focus();
    await say('keyboardWillShow', 844 - 336);
    expect(style('screen-scroll', 'contentContainerStyle').paddingBottom).toBe(rest);
  });
});

it('on Android nothing of a screen moves for the keyboard', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  await open(844);
  const rest = style('screen-scroll', 'contentContainerStyle').paddingBottom;
  await focus();
  await say('keyboardDidShow', 844 - 336);
  await say('keyboardWillShow', 844 - 336);
  expect(style('screen-scroll', 'contentContainerStyle').paddingBottom).toBe(rest);
});

describe('where the scroll goes for the field', () => {
  // A field of 72 whose input is 44 high, 14 inside it; a view of 400 with a bar of 90 over its top.
  const field = (top: number, more: object = {}) => ({ top: top + 14, bottom: top + 58, from: 90, to: 400, max: 1000, at: 0, fontScale: 1, ...more });

  it('nowhere when the field and three lines under it can be seen', () => {
    expect(scrollForField(field(200))).toBeNull();
  });
  it('up by what is missing under it', () => {
    // Its box ends at 372 + 12 of air, then 72 of lines: 56 under the edge.
    expect(scrollForField(field(300))).toBe(56);
  });
  it('no further than leaves the field under the bar, however large the text', () => {
    expect(scrollForField(field(300, { fontScale: 3.1 }))).toBe(300 - 12 - 90);
  });
  it('back down to a field above the bar', () => {
    expect(scrollForField(field(200, { at: 300, from: 390, to: 700 }))).toBe(200 - 12 - 90);
  });
  it('never past the ends of the content', () => {
    expect(scrollForField(field(300, { max: 20 }))).toBe(20);
    expect(scrollForField(field(0, { at: 50, from: 140, to: 450 }))).toBe(0);
  });
  it('asks for more room with larger text', () => {
    expect(fieldRoom(2)).toBeGreaterThan(fieldRoom(1));
  });
});
