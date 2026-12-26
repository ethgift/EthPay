/**
 * What the import screen does with what was typed on EthPay's own keys (the owner's decision D9 of 2026-12-24, audit
 * A4-L35): when it is kept and when it goes, what is asked before it goes, what is said of it and where, and that the
 * keys stay where they are.
 */
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';

import { pressButton, shownField, typeOnKeys } from '@/test/ownKeys';
import { renderWithTheme } from '@/test/render';
import { light } from '@/theme/colors';
import { importDraft } from '@/wallet/importDraft';

import ImportScreen from '../ImportScreen';

const mockRouter = { canGoBack: () => true, back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
/** The guard against going back: what `usePreventRemove` was last given; whether this screen is the one in view; its options. */
const mockGuard = { on: false, held: () => {}, focused: true, options: {} as Record<string, unknown> };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useIsFocused: () => mockGuard.focused,
  usePreventRemove: (on: boolean, held: () => void) => void Object.assign(mockGuard, { on, held }),
  Stack: { Screen: ({ options }: { options: Record<string, unknown> }) => void Object.assign(mockGuard, { options }) },
}));
const mockAuthorize = jest.fn(async (..._a: unknown[]) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockWallet = { status: 'new' as string, setupRound: 0, startImport: jest.fn(), addWallet: jest.fn(async () => {}) };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
const mockClip = { text: '' };
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => mockClip.text, setStringAsync: async (t: string) => void (mockClip.text = t) }));
// The camera as a plain view: a test hands it a code the way the camera reports one.
jest.mock('expo-camera', () => {
  const { View } = jest.requireActual('react-native');
  return { CameraView: (props: object) => <View testID="camera" {...props} />, useCameraPermissions: () => [{ granted: true }, jest.fn()] };
});
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
jest.mock('@/wallet/a11yGuard', () => ({
  useA11yGuard: () => ({ screenReader: false, assistOn: false, untrusted: [] }),
  useStrictGuard: () => false,
  serviceNames: () => '',
  openAccessibilitySettings: async () => {},
}));

// A key made up for the tests (the number one) and its address, and public test words: no real funds.
const KEY = `${'0'.repeat(63)}1`;
const TAKEN = { kind: 'privateKey', hex: KEY, address: '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' };
const NO_KEY = '秘密鍵の形がちがいます';
const NO_WORD = 'この言葉は使えません';
const TOGETHER = '12語か24語をまとめて貼り付けてください';
const ASKS = '入力をやめますか？';

/** The screen, and a way to have it drawn again, as when what it asks of the app around it has changed. */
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
const paste = async (text: string, button = '言葉を貼り付ける') => {
  mockClip.text = text;
  await pressButton(button);
};
const key = () => shownField('秘密鍵').props.value;
const list = () => screen.queryAllByRole('button', { name: /番目の言葉を入れ直す$/ }).map((b) => b.queryAll((n) => n.type === 'Text')[1].props.children);
const drawn = () => screen.container.queryAll((n) => n.type === 'Text' || n.type === 'TextInput').map((n) => String(n.props.value ?? n.props.children));
type Node = ReturnType<typeof screen.getByTestId>;
const under = (n: Node) => n.children.map((c) => c as Node);

const says = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  importDraft.clear();
  mockClip.text = '';
  mockAuthorize.mockImplementation(async () => true);
  mockWallet.addWallet.mockImplementation(async () => {});
  Object.assign(mockWallet, { status: 'new', setupRound: 0 });
  Object.assign(mockGuard, { on: false, focused: true, options: {} });
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(says);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('going back', () => {
  const goBack = () => act(async () => mockGuard.held());

  it('nothing is asked before something is in, nor once it was taken in', async () => {
    await open();
    expect(mockGuard.on).toBe(false);
    // Letters of a word that is not in yet are no loss.
    await typeOnKeys('aban');
    expect(mockGuard.on).toBe(false);
    await typeOnKeys('don ');
    expect(mockGuard.on).toBe(true);
    await paste('test test test test test test test test test test test junk');
    expect(mockRouter.push).toHaveBeenCalledWith('/pick-address');
    expect(mockGuard.on).toBe(false);
    await toKey();
    await typeOnKeys(KEY);
    expect(mockGuard.on).toBe(true);
    await pressButton('読み込む');
    expect(mockRouter.push).toHaveBeenCalledWith('/pin-setup');
    expect(mockGuard.on).toBe(false);
  });

  it.each([
    ['words', async () => typeOnKeys('zoo able '), () => expect(list()).toEqual(['zoo', 'able'])],
    [
      'a private key',
      async () => {
        await toKey();
        await typeOnKeys('12ab');
      },
      () => expect(key()).toBe('12ab'),
    ],
  ])('%s typed: it is asked once; going on keeps them, and the screen goes only after a yes', async (_what, type, still) => {
    jest.useFakeTimers();
    await open();
    await type();
    await goBack();
    expect(screen.getByText(ASKS)).toBeTruthy();
    await pressButton('入力を続ける');
    await act(async () => jest.advanceTimersByTime(1_000));
    expect(screen.queryByText(ASKS)).toBeNull();
    expect(mockRouter.back).not.toHaveBeenCalled();
    expect(mockGuard.on).toBe(true);
    still();
    await goBack();
    await pressButton('消して戻る');
    expect(mockGuard.on).toBe(false);
    await act(async () => jest.advanceTimersByTime(1_000));
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('what the app itself takes away is not held: another screen over this one, the first run starting over', async () => {
    await open();
    await typeOnKeys('zoo able ');
    expect(mockGuard.on).toBe(true);
    // One over this one goes back past it (the wallets, the first screen).
    mockGuard.focused = false;
    await drawAgain();
    expect(mockGuard.on).toBe(false);
    expect(list()).toEqual(['zoo', 'able']);
    mockGuard.focused = true;
    await drawAgain();
    expect(mockGuard.on).toBe(true);
    await goBack();
    // Away for too long, before there is a PIN: what was typed goes, and so does the question (D107).
    mockWallet.setupRound = 1;
    await drawAgain();
    expect(mockGuard.on).toBe(false);
    expect(list()).toEqual([]);
  });

  it('a swipe over the keys does not take the screen away: only one from the edge (iOS 26 goes back from anywhere)', async () => {
    await open();
    expect(mockGuard.options).toEqual({ gestureEnabled: true, fullScreenGestureEnabled: false });
    await toKey();
    await pressButton('QRを読む');
    expect(mockGuard.options).toEqual({ gestureEnabled: false, fullScreenGestureEnabled: false });
  });
});

describe('a private key stays in the field until it is taken in', () => {
  beforeEach(() => {
    mockWallet.status = 'unlocked';
  });

  it.each([
    ['typed', () => typeOnKeys(KEY).then(() => pressButton('読み込む'))],
    ['pasted', () => paste(`0x${KEY}`, '貼り付ける')],
  ])('%s, and the PIN not given: the 64 digits are still there, and the button takes them', async (_how, put) => {
    mockAuthorize.mockImplementationOnce(async () => false);
    await open();
    await toKey();
    await put();
    expect(mockWallet.addWallet).not.toHaveBeenCalled();
    expect(key()).toBe(KEY);
    // As dots, and nowhere else.
    expect(shownField('秘密鍵').props.secureTextEntry).toBe(true);
    expect(drawn().filter((text) => text.includes(KEY))).toHaveLength(1);
    expect(mockClip.text).toBe('');
    await pressButton('読み込む');
    expect(mockWallet.addWallet).toHaveBeenCalledWith(TAKEN);
    expect(key()).toBe('');
    expect(mockGuard.on).toBe(false);
    expect(mockRouter.dismissTo.mock.calls).toEqual([['/manage/wallets']]);
  });

  it('read by the camera, and the PIN not given: it is kept nowhere, and can be read again', async () => {
    mockAuthorize.mockImplementationOnce(async () => false);
    await open();
    await toKey();
    await typeOnKeys('12');
    const read = async () => {
      await pressButton('QRを読む');
      await act(async () => void fireEvent(screen.getByTestId('camera'), 'barcodeScanned', { data: KEY }));
    };
    await read();
    expect(mockWallet.addWallet).not.toHaveBeenCalled();
    expect(key()).toBe('12');
    expect(drawn().join()).not.toContain(KEY);
    await read();
    expect(mockWallet.addWallet).toHaveBeenCalledWith(TAKEN);
    expect(key()).toBe('');
  });

  it('not saved: it is still there, with the reason', async () => {
    mockWallet.addWallet.mockImplementationOnce(async () => {
      throw new Error('full');
    });
    await open();
    await toKey();
    await typeOnKeys(KEY);
    await pressButton('読み込む');
    expect(screen.getByText('追加できませんでした')).toBeTruthy();
    expect(key()).toBe(KEY);
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });

  it('while the PIN is asked for, a second press does not ask again', async () => {
    let answer: (yes: boolean) => void = () => {};
    mockAuthorize.mockImplementationOnce(() => new Promise((yes) => void (answer = yes)));
    await open();
    await toKey();
    await typeOnKeys(KEY);
    await pressButton('読み込む');
    expect(screen.getByRole('button', { name: '読み込む' })).toBeDisabled();
    await pressButton('読み込む');
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    await act(async () => answer(true));
    expect(mockWallet.addWallet).toHaveBeenCalledTimes(1);
  });
});

describe('a private key that is all in (D25)', () => {
  const NOTE = '1文字違っても別のアドレスになります。';

  it('says in small red letters that one wrong character is another address: not before, and not when one goes again', async () => {
    await open();
    await toKey();
    await typeOnKeys(KEY.slice(0, 63));
    expect(screen.queryByText(NOTE)).toBeNull();
    await typeOnKeys(KEY[63]);
    expect(StyleSheet.flatten(screen.getByText(NOTE).props.style)).toMatchObject({ color: light.danger, fontSize: 13 });
    await pressButton('1文字消す');
    expect(screen.queryByText(NOTE)).toBeNull();
    // Another character in its place is a key as well: that is what it says.
    await typeOnKeys('2');
    expect(screen.getAllByText(NOTE)).toHaveLength(1);
    await pressButton('読み込む');
    const [[taken]] = mockWallet.startImport.mock.calls as [[typeof TAKEN]];
    expect(taken.hex).toBe(`${KEY.slice(0, 63)}2`);
    expect(taken.address).not.toBe(TAKEN.address);
  });

  it('where the key is none, only the reason stands there', async () => {
    await open();
    await toKey();
    await typeOnKeys('0'.repeat(64));
    expect(screen.getByText(NOTE)).toBeTruthy();
    await pressButton('読み込む');
    expect(screen.getByText(NO_KEY)).toBeTruthy();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it('is for a key alone, not for the secret words', async () => {
    await open();
    await toKey();
    await typeOnKeys(KEY);
    await act(async () => void fireEvent.press(screen.getByText('ひみつの言葉')));
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});

describe('the clipboard', () => {
  it('words that were not taken are emptied once a private key is', async () => {
    await open();
    await paste(Array(11).fill('zoo').join(' '));
    expect(screen.getByText(TOGETHER)).toBeTruthy();
    await toKey();
    await typeOnKeys(KEY);
    expect(mockClip.text).not.toBe('');
    await pressButton('読み込む');
    expect(mockWallet.startImport).toHaveBeenCalledWith(TAKEN);
    expect(mockClip.text).toBe('');
  });

  it('a private key pasted among the words is shown nowhere, and is still there to be pasted in its place', async () => {
    await open();
    await paste(`0x${KEY}`);
    expect(screen.getByText(NO_WORD)).toBeTruthy();
    expect(shownField('1番目の言葉').props.value).toBe('');
    expect(drawn().join()).not.toContain(KEY);
    expect(mockClip.text).toBe(`0x${KEY}`);
    await toKey();
    await pressButton('貼り付ける');
    expect(mockWallet.startImport).toHaveBeenCalledWith(TAKEN);
    expect(mockClip.text).toBe('');
  });

  it('one word pasted with no field for it: it is not taken, and comes up at no other word later', async () => {
    await open();
    await paste(Array(12).fill('zoo').join(' '));
    expect(screen.getByText(/どこかの言葉がちがいます/)).toBeTruthy();
    await paste('able');
    expect(screen.getByText(TOGETHER)).toBeTruthy();
    expect(mockClip.text).toBe('able');
    await pressButton('24語に切り替える');
    expect(shownField('13番目の言葉').props.value).toBe('');
    // With a field it goes there, one half written too.
    await paste('abl');
    expect(shownField('13番目の言葉').props.value).toBe('abl');
    expect(mockClip.text).toBe('');
  });
});

describe('the switch between 12 and 24 words', () => {
  it('a word taken up again stays in the list, and is not in the field of the next one', async () => {
    await open();
    await typeOnKeys('zoo able ');
    await pressButton('1番目の言葉を入れ直す');
    await pressButton('24語に切り替える');
    expect(list()).toEqual(['zoo', 'able']);
    expect(shownField('3番目の言葉').props.value).toBe('');
  });

  it('letters of the next word stay with it; where no field is left, they do not come back later', async () => {
    await open();
    await typeOnKeys('zoo ab');
    await pressButton('24語に切り替える');
    expect(shownField('2番目の言葉').props.value).toBe('ab');
    await pressButton('1文字消す');
    await pressButton('1文字消す');
    await typeOnKeys(`${'zoo '.repeat(12)}ab`);
    expect(shownField('14番目の言葉').props.value).toBe('ab');
    await pressButton('12語に切り替える');
    expect(list()).toHaveLength(12);
    await pressButton('24語に切り替える');
    expect(shownField('13番目の言葉').props.value).toBe('');
  });
});

it('which word it is, is told as one is taken up again, by a press or by the key that takes a letter back', async () => {
  await open();
  await typeOnKeys('zoo able ');
  // Android says the number by itself, as it changes.
  expect(screen.getAllByLabelText('3番目の言葉').some((n) => n.props.accessible && n.props.accessibilityLiveRegion === 'polite')).toBe(true);
  jest.replaceProperty(Platform, 'OS', 'ios');
  says.mockClear();
  await pressButton('1番目の言葉を入れ直す');
  expect(says.mock.calls.splice(0)).toEqual([['1番目の言葉']]);
  const taken = (n: number) => screen.getByRole('button', { name: `${n}番目の言葉を入れ直す` }).props.accessibilityState;
  expect([taken(1), taken(2)]).toEqual([{ selected: true }, { selected: false }]);
  await pressButton('つぎへ');
  await pressButton('1文字消す');
  expect(says.mock.calls.splice(0)).toEqual([['2番目の言葉']]);
  expect(shownField('2番目の言葉').props.value).toBe('able');
});

describe('what is wrong is said over the keys, where it is in sight, and moves nothing', () => {
  /** What is above the keys, part by part, and what is below them there. */
  const parts = () => {
    const keys = screen.getByTestId('secret-keys');
    const all = under(keys.parent!);
    return { over: all.slice(0, all.indexOf(keys)), below: all.slice(all.indexOf(keys) + 1) };
  };

  it('of a private key: in a line between the field and the keys, there from the start', async () => {
    await open();
    await toKey();
    const before = parts();
    expect(before.over).toHaveLength(2);
    expect(before.over[1].children).toHaveLength(0);
    expect(StyleSheet.flatten(before.over[1].props.style).minHeight).toBeGreaterThanOrEqual(36);
    await typeOnKeys('12');
    await pressButton('読み込む');
    const { over, below } = parts();
    expect(over).toHaveLength(2);
    expect(below).toHaveLength(0);
    const line = within(over[1]).getByText(NO_KEY);
    expect(line.props.accessibilityLiveRegion).toBe('polite');
    // One line of it, at the largest it gets, has room in what was there.
    expect(1.25 * StyleSheet.flatten(line.props.style).fontSize! * line.props.maxFontSizeMultiplier).toBeLessThan(36);
    await typeOnKeys('3');
    expect(screen.queryByText(NO_KEY)).toBeNull();
    expect(parts().over).toHaveLength(2);
  });

  it('of the words: in the line of the suggestions, which come back with the next letter', async () => {
    await open();
    await typeOnKeys('aban');
    expect(screen.getByRole('button', { name: '1番目の候補' })).toBeTruthy();
    await paste('one two');
    const { over, below } = parts();
    expect(over).toHaveLength(2);
    expect(below).toHaveLength(0);
    const line = within(over[1]).getByText(TOGETHER);
    // As wide as the screen, not on and on, and two lines of it at the largest it gets have room in what was there.
    const row = StyleSheet.flatten(over[1].props.contentContainerStyle);
    expect(row.width).toBe('100%');
    expect(2 * 1.25 * StyleSheet.flatten(line.props.style).fontSize! * line.props.maxFontSizeMultiplier).toBeLessThan(row.minHeight);
    expect(screen.queryByRole('button', { name: '1番目の候補' })).toBeNull();
    await typeOnKeys('d');
    expect(screen.queryByText(TOGETHER)).toBeNull();
    expect(screen.getByRole('button', { name: '1番目の候補' })).toBeTruthy();
  });
});

it('which word it is stands once, large, above the field; the field has it for a screen reader alone (D25)', async () => {
  await open();
  const said = () => screen.getAllByText(/番目の言葉/, { includeHiddenElements: false }).map((n) => n.children.join(''));
  const field = () => StyleSheet.flatten(shownField(/番目の言葉$/).props.style);
  expect(said()).toEqual(['番目の言葉']);
  // The word stands in the middle of its field, with no room kept for a label over it.
  expect(field().paddingTop).toBe(0);
  await typeOnKeys('aban');
  expect(said()).toEqual(['番目の言葉']);
  expect(shownField('1番目の言葉').props.value).toBe('aban');
});

it('the keys do not move from word to word: the row of the number is as high as the widest one needs', async () => {
  // Outfit_700Bold (hmtx): how wide each digit is, in parts of the font's size. A 10 is wider than an 11 or a 12, and on a
  // phone 320 wide it alone has no room beside it for the words.
  const DIGIT = [0.666, 0.378, 0.564, 0.559, 0.609, 0.56, 0.573, 0.527, 0.562, 0.573];
  const wide = (n: number) => [...String(n)].reduce((w, d) => w + DIGIT[Number(d)], 0);
  await open();
  for (const count of [12, 24]) {
    if (count === 24) await pressButton('24語に切り替える');
    for (let n = list().length + 1; n <= count; n++) {
      const [row] = screen.getAllByLabelText(`${n}番目の言葉`).filter((v) => v.type === 'View');
      const [room, seen] = under(row);
      const [size, words] = under(room);
      // What makes the height is there for nobody to see, and the same at each word; the number itself lies over it.
      expect(StyleSheet.flatten(room.props.style)).toMatchObject({ opacity: 0, flexWrap: 'wrap' });
      expect(room.props['aria-hidden']).toBe(true);
      expect(wide(Number(size.children[0]))).toBeGreaterThanOrEqual(wide(n));
      expect(size.children).toEqual([count === 12 ? '10' : '20']);
      expect(words.children).toEqual(['番目の言葉']);
      expect(StyleSheet.flatten(seen.props.style)).toMatchObject({ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, flexWrap: 'wrap' });
      expect(under(seen).map((t) => t.children)).toEqual([[String(n)], ['番目の言葉']]);
      if (n < count) await typeOnKeys('zoo ');
    }
  }
});
