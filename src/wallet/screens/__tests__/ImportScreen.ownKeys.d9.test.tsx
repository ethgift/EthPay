/**
 * The owner's decision D9 of 2026-12-24 (audit A4-L35; it changes D140): the secret words and a private key are typed on
 * EthPay's own keys on every phone, as the keyboard of another company can send what is typed on it to that company. The
 * fields only show what was typed. Neither the phone's keyboard nor its paste menu reaches them, so what those gave has
 * to be here: 「貼り付ける」 at all times, a letter taken back (or a run of them), the word before, the reason why a word
 * is not taken, and the keys in sight on a small phone. A private key typed by hand can be compared with the paper to the
 * last digit: a wrong one makes another key, as good as the right one.
 */
import { act, fireEvent, screen, userEvent, within } from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, ScrollView, StyleSheet } from 'react-native';

import { PrivateKeyField } from '@/components/wallet/SecretField';
import { clearLayout, layOut } from '@/test/layout';
import { pressButton, shownField, typeOnKeys, wholeKey } from '@/test/ownKeys';
import { renderWithTheme } from '@/test/render';
import { importDraft } from '@/wallet/importDraft';

import ImportScreen from '../ImportScreen';

// Whole phrases and keys are typed here key by key: more than jest's 5 seconds on a Mac busy with other work.
jest.setTimeout(20_000);

const mockRouter = { canGoBack: () => true, back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useIsFocused: () => true, usePreventRemove: () => {}, Stack: { Screen: () => null } }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
const mockWallet = { status: 'new' as const, startImport: jest.fn(), addWallet: jest.fn(async () => {}) };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockClip = { text: '' };
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => mockClip.text, setStringAsync: async (t: string) => void (mockClip.text = t) }));
jest.mock('expo-camera', () => ({ CameraView: () => null, useCameraPermissions: () => [{ granted: true }, jest.fn()] }));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockGuard = { strict: false };
jest.mock('@/wallet/a11yGuard', () => ({
  useA11yGuard: () => ({ screenReader: false, assistOn: false, untrusted: [] }),
  useStrictGuard: () => mockGuard.strict,
  serviceNames: () => '',
  openAccessibilitySettings: async () => {},
}));

// Public test phrases and a key made up for the tests (the number one): no real funds.
const TWELVE = 'test test test test test test test test test test test junk';
const TWENTY_FOUR = `${'abandon '.repeat(23)}art`;
const KEY = `${'0'.repeat(63)}1`;
const ADDRESS = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';
/** Another made up one, with no group of four twice; and as it is shown. */
const LINES = [
  ['0123', '4567', '89ab', 'cdef'],
  ['fedc', 'ba98', '7654', '3210'],
  ['1357', '9bdf', '0246', '8ace'],
  ['eca8', '6420', 'fdb9', '7531'],
];
const LONG = LINES.flat().join('');
const NO_WORD = 'この言葉は使えません';
const TOGETHER = '12語か24語をまとめて貼り付けてください';

const PHONES = [
  ['Android 12', 'android', 32],
  ['Android 14', 'android', 34],
  ['iPhone', 'ios', '26.1'],
] as const;

/** The screen, and a way to have it drawn again, as when something it asks of the phone has changed. */
let drawAgain = async () => {};
function Drawn() {
  const [, set] = useState(0);
  useEffect(() => {
    drawAgain = () => act(async () => set((n) => n + 1));
  }, []);
  return <ImportScreen />;
}
const open = () => renderWithTheme(<Drawn />);
const toKey = () => act(async () => void fireEvent.press(screen.getByText('秘密鍵')));

const word = () => shownField(/番目の言葉$/).props;
const key = () => shownField('秘密鍵').props;
const list = () => screen.queryAllByRole('button', { name: /番目の言葉を入れ直す$/ }).map((b) => b.queryAll((n) => n.type === 'Text')[1].props.children);
const next = () => screen.getByRole('button', { name: 'つぎへ' });

const inputs = () => screen.container.queryAll((n) => n.type === 'TextInput');

/** These keys and the one that takes a letter back, and one field, which nothing but they can write into. */
function expectOnlyOwnKeys(letters: string) {
  const keys = within(screen.getByTestId('secret-keys')).getAllByRole('button');
  expect(keys.map((k) => k.props.accessibilityLabel)).toEqual([...letters, '1文字消す']);
  expect(inputs()).toHaveLength(1);
  const [{ props }] = inputs();
  expect(props).toMatchObject({ editable: false, showSoftInputOnFocus: false });
  expect(props.onChangeText).toBeUndefined();
  expect(props.autoFocus).toBeFalsy();
}

const says = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  importDraft.clear();
  mockClip.text = '';
  mockGuard.strict = false;
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(says);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  clearLayout();
});

describe.each(PHONES)('%s', (_phone, os, version) => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', os);
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version as never);
  });

  it('the words and a private key have EthPay’s own keys, and no field that the phone’s keyboard comes up for', async () => {
    await open();
    expectOnlyOwnKeys('qwertyuiopasdfghjklzxcvbnm');
    await typeOnKeys('test ');
    await pressButton('1番目の言葉を入れ直す');
    expectOnlyOwnKeys('qwertyuiopasdfghjklzxcvbnm');
    await toKey();
    expectOnlyOwnKeys('1234567890abcdef');
    // Shown, a private key is in no field at all.
    await pressButton('秘密鍵を表示する');
    expect(inputs()).toHaveLength(0);
  });

  it('a word: typed, taken back, put in by a suggestion or by 「つぎへ」, brought back, and typed anew', async () => {
    await open();
    await typeOnKeys('aban');
    expect(word().value).toBe('aban');
    await pressButton('1文字消す');
    expect(word().value).toBe('aba');
    await typeOnKeys('n');
    await pressButton('1番目の候補');
    expect(word().value).toBe('');
    await typeOnKeys('ability ');
    expect(list()).toEqual(['abandon', 'ability']);
    // At the start of the third word the second comes back.
    await pressButton('1文字消す');
    expect(word().value).toBe('ability');
    expect(list()).toEqual(['abandon']);
    await pressButton('つぎへ');
    // One in the list, typed anew. At its own start there is no word before to bring back.
    await pressButton('1番目の言葉を入れ直す');
    expect(word().value).toBe('abandon');
    for (let i = 0; i <= 'abandon'.length; i++) await pressButton('1文字消す');
    expect(word().value).toBe('');
    expect(list()).toEqual(['abandon', 'ability']);
    await typeOnKeys('zoo ');
    expect(list()).toEqual(['zoo', 'ability']);
    expect(shownField('3番目の言葉').props.value).toBe('');
  });

  it('two keys that reach a busy app together are both typed', async () => {
    const both = (...names: string[]) => act(async () => names.forEach((name) => screen.getByRole('button', { name }).props.onClick({})));
    await open();
    await both('z', 'o');
    expect(word().value).toBe('zo');
    await toKey();
    await both('0', 'a');
    expect(key().value).toBe('0a');
  });

  it('12 words typed to the end, and 24: checked, and on to the addresses', async () => {
    await open();
    await typeOnKeys(`${TWELVE} `);
    expect(importDraft.get()).toBe(TWELVE);
    expect(mockRouter.push).toHaveBeenLastCalledWith('/pick-address');
    await pressButton('24語に切り替える');
    await typeOnKeys(`${TWENTY_FOUR} `);
    expect(importDraft.get()).toBe(TWENTY_FOUR);
    expect(mockRouter.push).toHaveBeenCalledTimes(2);
  });

  it('a private key: one line of dots until 「表示」, with all that was typed, and read', async () => {
    await open();
    await toKey();
    await typeOnKeys(`${KEY}f`);
    // More dots than the line holds: its end is seen, where the typing is (Android does so by itself).
    expect(key()).toMatchObject({ value: `${KEY}f`, secureTextEntry: true, lineBreakModeIOS: 'head' });
    expect(key().multiline).toBeFalsy();
    await pressButton('秘密鍵を表示する');
    // One digit too many: it is on a line of its own.
    expect(wholeKey().read).toBe(`${KEY}f`);
    expect(wholeKey().lines).toHaveLength(5);
    expect(wholeKey().lines[4]).toEqual(['f']);
    await pressButton('1文字消す');
    expect(wholeKey().read).toBe(KEY);
    await pressButton('秘密鍵をかくす');
    expect(key()).toMatchObject({ value: KEY, secureTextEntry: true });
    await pressButton('読み込む');
    expect(mockWallet.startImport).toHaveBeenCalledWith({ kind: 'privateKey', hex: KEY, address: ADDRESS });
    expect(mockRouter.push).toHaveBeenCalledWith('/pin-setup');
  });

  it('「表示」: every digit of a private key, by fours over four lines, each once on the screen', async () => {
    await open();
    await toKey();
    await typeOnKeys(LONG);
    await pressButton('秘密鍵を表示する');
    expect(wholeKey().lines).toEqual(LINES);
    const drawn = screen.container.queryAll((n) => n.type === 'Text' || n.type === 'TextInput').map((n) => String(n.props.value ?? n.props.children));
    for (const four of LINES.flat()) expect(drawn.filter((text) => text.includes(four))).toEqual([four]);
  });

  it('the shown key takes as much room from the first digit on as all 64: the keys do not move under the finger', async () => {
    await open();
    await toKey();
    await pressButton('秘密鍵を表示する');
    // Four digits of the widest kind for each group, seen by nobody.
    const { room } = wholeKey();
    expect(room).toEqual(LINES.map((line) => line.map(() => '0000')));
    expect(wholeKey()).toMatchObject({ read: '', lines: [] });
    await typeOnKeys(LONG.slice(0, 22));
    expect(wholeKey()).toMatchObject({ read: LONG.slice(0, 22), lines: [LINES[0], ['fedc', 'ba']], room });
    await typeOnKeys(LONG.slice(22));
    expect(wholeKey()).toMatchObject({ read: LONG, lines: LINES, room });
  });

  it('narrow phones and large text: four groups on a line, or two; none is broken', async () => {
    await open();
    await toKey();
    await typeOnKeys(LONG);
    await pressButton('秘密鍵を表示する');
    const { box } = wholeKey();
    const [label, ...lines] = box.children.map((n) => (typeof n === 'string' ? null! : n));
    const style = (n: { props: Record<string, unknown> }) => StyleSheet.flatten(n.props.style as object) as Record<string, number | string>;
    // Nothing gives way, so a group is as wide as its digits; only between the pairs can a line break.
    for (const line of lines) {
      expect(style(line)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
      const pairs = line.children.map((n) => (typeof n === 'string' ? null! : n));
      expect(pairs).toHaveLength(2);
      for (const pair of pairs) {
        expect(pair.children).toHaveLength(2);
        expect(style(pair).flexDirection).toBe('row');
        expect(style(pair).flexWrap).toBeUndefined();
      }
    }
    const texts = lines.flatMap((line) => line.queryAll((n) => n.type === 'Text'));
    expect(texts).toHaveLength(2 * 16);
    const [{ props }] = texts;
    for (const text of texts) {
      expect(text.props).toMatchObject({ numberOfLines: 1, maxFontSizeMultiplier: props.maxFontSizeMultiplier });
      expect(style(text)).toMatchObject({ fontFamily: 'Outfit_600SemiBold', fontSize: style(texts[0]).fontSize });
    }
    // The widest digit of that font, 0, is 0.66 of the text's size wide.
    const { fontSize, letterSpacing } = style(texts[0]) as Record<string, number>;
    const four = 4 * (0.66 * fontSize + letterSpacing);
    const between = style(lines[0]).columnGap as number;
    const wide = (groups: number, larger: number) => groups * four * larger + (groups - 1) * between;
    /** What a phone this wide leaves inside the box. */
    const within = (phone: number) => phone - 2 * 14 - 2 * (style(box).paddingHorizontal as number);
    expect(wide(4, props.maxFontSizeMultiplier as number)).toBeLessThan(within(360) - 4);
    expect(wide(4, 1)).toBeLessThan(within(320) - 4);
    expect(wide(2, props.maxFontSizeMultiplier as number)).toBeLessThan(within(280) - 4);
    // Below the button beside the label, whatever the text size.
    expect(style(label).minHeight).toBeGreaterThanOrEqual(52);
  });

  it('「かくす」 is the button that was 「表示」, in the same corner; the key is read as a field is, and not the pieces', async () => {
    await open();
    await toKey();
    await typeOnKeys(LONG);
    const button = screen.getByRole('button', { name: '秘密鍵を表示する' });
    await pressButton('秘密鍵を表示する');
    expect(screen.getByRole('button', { name: '秘密鍵をかくす' })).toBe(button);
    expect(StyleSheet.flatten(button.parent!.props.style)).toMatchObject({ position: 'absolute', top: 0, right: 10, height: 72 });
    const { box } = wholeKey();
    expect(box.props).toMatchObject({ accessible: true, accessibilityLabel: '秘密鍵', accessibilityValue: { text: LONG } });
    for (const p of [box, ...screen.getAllByRole('button')]) {
      for (let up = p.parent; up; up = up.parent) expect(up.props.accessible).toBeFalsy();
    }
  });

  it('an 0x in front of a key is shown as such', async () => {
    await renderWithTheme(<PrivateKeyField value={`0x${LONG}`} shown onToggleShown={() => {}} />);
    expect(wholeKey().read).toBe(`0x${LONG}`);
    expect(wholeKey().lines.flat()).toEqual(['0x', ...LINES.flat()]);
  });

  it('the key that takes a letter back goes on while it is held down, and does not run into the word before', async () => {
    jest.useFakeTimers();
    await open();
    await typeOnKeys('test ability');
    // (How a finger comes to a key: secretKeysTouches.d9.test.tsx.)
    layOut((part) => ({ y: part.props.accessibilityLabel === '1文字消す' ? 0 : 1000, h: 48 }));
    const nativeEvent = { touches: [], changedTouches: [{ identifier: 0, timestamp: 0, pageX: 20, pageY: 20 }] };
    const finger = (what: 'responderStart' | 'touchEnd') => act(async () => void fireEvent(screen.getByRole('button', { name: '1文字消す' }), what, { nativeEvent }));
    /** Little by little: what a letter taken back changes is drawn before the next one goes. */
    const goesBy = async (ms: number) => {
      for (let gone = 0; gone < ms; gone += 40) await act(async () => jest.advanceTimersByTime(40));
    };
    await finger('responderStart');
    await goesBy(720);
    const left = word().value;
    expect(left.length).toBeGreaterThan(2);
    expect(left.length).toBeLessThan('ability'.length);
    await goesBy(2_000);
    expect(word().value).toBe('');
    expect(list()).toEqual(['test']);
    await finger('touchEnd');
    await typeOnKeys('zoo');
    await goesBy(2_000);
    expect(word().value).toBe('zoo');
  });

  it('「言葉を貼り付ける」 is there whatever is typed or being retyped, and the clipboard is emptied after it', async () => {
    const PASTE = '言葉を貼り付ける';
    await open();
    expect(screen.getByRole('button', { name: PASTE })).toBeEnabled();
    await typeOnKeys('test zo');
    expect(screen.getByRole('button', { name: PASTE })).toBeEnabled();
    await pressButton('1番目の言葉を入れ直す');
    // One word goes into the field, in place of what is there.
    mockClip.text = ' Junk\n';
    await pressButton(PASTE);
    expect(word().value).toBe('junk');
    expect(mockClip.text).toBe('');
    // 12 words that do not fit together: no field is left, but the button is.
    mockClip.text = TWELVE.replace('junk', 'test');
    await pressButton(PASTE);
    expect(screen.container.queryAll((n) => n.type === 'TextInput')).toHaveLength(0);
    mockClip.text = TWENTY_FOUR;
    await pressButton(PASTE);
    expect(importDraft.get()).toBe(TWENTY_FOUR);
    expect(mockClip.text).toBe('');
  });

  it('「貼り付ける」 for a private key is there before one is typed and after, and the clipboard is emptied after it', async () => {
    await open();
    await toKey();
    expect(screen.getByRole('button', { name: '貼り付ける' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'QRを読む' })).toBeEnabled();
    await typeOnKeys('ab');
    mockClip.text = `0x${KEY}`;
    await pressButton('貼り付ける');
    expect(mockWallet.startImport).toHaveBeenCalledWith({ kind: 'privateKey', hex: KEY, address: ADDRESS });
    expect(mockClip.text).toBe('');
    expect(key().value).toBe('');
  });

  it('letters that no word begins with: said at once over the keys, and gone when they are taken back', async () => {
    await open();
    await typeOnKeys('zoo');
    expect(screen.queryByText(NO_WORD)).toBeNull();
    expect(next()).toBeEnabled();
    await typeOnKeys('q');
    expect(within(screen.getByTestId('secret-keys').parent!).getByText(NO_WORD)).toBeTruthy();
    expect(next()).toBeDisabled();
    // Android reads it by itself (its live region); the iPhone is told, once for the whole of it.
    expect(screen.getByText(NO_WORD).props.accessibilityLiveRegion).toBe('polite');
    await typeOnKeys('q');
    expect(says.mock.calls).toEqual(os === 'ios' ? [[NO_WORD]] : []);
    await pressButton('1文字消す');
    await pressButton('1文字消す');
    expect(screen.queryByText(NO_WORD)).toBeNull();
    expect(screen.getByRole('button', { name: '1番目の候補' })).toBeTruthy();
  });

  it('the keys stay where they are as the suggestions come and go: their line is always there, and as high', async () => {
    await open();
    const over = () => {
      const parts = screen.getByTestId('secret-keys').parent!.children;
      const line = screen.container.queryAll((n) => n.type === 'RCTScrollView' && !!n.props.horizontal);
      expect(line).toHaveLength(1);
      return [parts.length, StyleSheet.flatten(line[0].props.contentContainerStyle).minHeight];
    };
    const empty = over();
    expect(empty[1]).toBeGreaterThanOrEqual(48);
    for (const ch of ['a', 'b', 'q']) {
      await typeOnKeys(ch);
      expect(over()).toEqual(empty);
    }
  });

  it('a tap on the field, a word taken up again and something said bring the field and its keys into sight', async () => {
    // A small phone: the field is near the foot of what is seen (480 high), and the keys are under the footer.
    const scrollTo = (ScrollView as unknown as { prototype: { scrollTo: jest.Mock } }).prototype.scrollTo;
    layOut((p) => (p.scrollTo ? { y: 0, h: 480 } : p.props.pointerEvents === 'none' ? { y: 0, h: 0 } : { y: 400, h: 330 }));
    const seen = () => scrollTo.mock.calls.splice(0).map(([to]) => to.y);
    /** The iPhone hands the tap to the field; Android to what is around it, as the field is not enabled. */
    const tap = (label: string) => (os === 'ios' ? act(async () => shownField(label).props.onPress()) : userEvent.press(shownField(label)));
    await open();
    seen();
    await tap('1番目の言葉');
    expect(seen()).toEqual([400 + 330 - 480]);
    await typeOnKeys('test ');
    expect(seen()).toEqual([]);
    await pressButton('1番目の言葉を入れ直す');
    expect(seen()).toEqual([250]);
    // Which one it is, is told too: the number is far from what was pressed.
    expect(says.mock.calls.splice(0)).toEqual(os === 'ios' ? [['1番目の言葉']] : []);
    mockClip.text = 'test test';
    await pressButton('言葉を貼り付ける');
    expect(screen.getByText(TOGETHER)).toBeTruthy();
    expect(seen()).toEqual([250]);
    expect(says.mock.calls).toEqual(os === 'ios' ? [[TOGETHER]] : []);
    await toKey();
    await tap('秘密鍵');
    expect(seen()).toEqual([250]);
    // Shown, the key takes more lines and pushes the keys down.
    await pressButton('秘密鍵を表示する');
    expect(seen()).toEqual([250]);
    await userEvent.press(wholeKey().box);
    expect(seen()).toEqual([250]);
  });

  it('a screen reader comes to every button and to the field: none is inside a part that is read as one', async () => {
    await open();
    await typeOnKeys('test ab');
    const parts = [...screen.getAllByRole('button'), shownField('2番目の言葉')];
    expect(parts.length).toBeGreaterThan(30);
    for (const p of parts) {
      for (let up = p.parent; up; up = up.parent) expect(up.props.accessible).toBeFalsy();
    }
  });

  it('a service the app does not know comes on: the keys go, and what was typed on them', async () => {
    await open();
    await typeOnKeys('test zo');
    mockGuard.strict = true;
    await drawAgain();
    expect(screen.getByText('いまは読み込めません')).toBeTruthy();
    expect(screen.queryByTestId('secret-keys')).toBeNull();
    mockGuard.strict = false;
    await drawAgain();
    expect(list()).toEqual([]);
    expect(shownField('1番目の言葉').props.value).toBe('');
  });
});
