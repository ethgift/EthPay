/**
 * Audit A4-L134 (C362): the switch stands at 「12語」. 24 words put into the field from the phone's paste menu lost
 * their second half in silence, and one time in sixteen the first 12 pass alone: another, empty wallet. Somebody who
 * types 24 is told of the switch when the first 12 do not pass. Since D9 the words are typed on EthPay's own keys on
 * every phone and that menu does not reach the field: 「言葉を貼り付ける」 is the one way to paste them, 24 words in two
 * halves too, once the switch is at 「24語」.
 */
import { act, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { checkMnemonic, WORDLIST } from '@/core/wallet/mnemonic';
import { pressButton as press, shownField, typeOnKeys } from '@/test/ownKeys';
import { renderWithTheme } from '@/test/render';
import { importDraft } from '@/wallet/importDraft';

import ImportScreen from '../ImportScreen';

const mockRouter = { canGoBack: () => true, back: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useIsFocused: () => true, usePreventRemove: () => {}, Stack: { Screen: () => null } }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ status: 'new' }) }));
const mockClip = { text: '' };
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => mockClip.text, setStringAsync: async (t: string) => void (mockClip.text = t) }));
jest.mock('expo-camera', () => ({ CameraView: () => null, useCameraPermissions: () => [{ granted: true }, jest.fn()] }));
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

// Public test phrases, no real funds. The first 12 words of HALF pass on their own; those of ZERO do not.
const TWELVE = 'test test test test test test test test test test test junk';
const HALF = `${TWELVE} abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon `;
const ZERO = `${'abandon '.repeat(23)}art`;
const WRONG = 'どこかの言葉がちがいます。下の一覧をタップして直せます';
const SWITCH = `${WRONG}\n24語の時は、「12語」を押して切り替えてください。`;
const TOGETHER = '12語か24語をまとめて貼り付けてください';

const open = () => renderWithTheme(<ImportScreen />);
let whole = '';
beforeAll(() => {
  whole = HALF + WORDLIST.find((w) => checkMnemonic(HALF + w).ok);
  expect(checkMnemonic(whole).ok && checkMnemonic(TWELVE).ok).toBe(true);
});
beforeEach(async () => {
  jest.clearAllMocks();
  importDraft.clear();
  mockClip.text = '';
  await open();
});

const field = () => shownField(/番目の言葉$/);
/** Copied somewhere, and put in by the button. */
const paste = async (text: string) => {
  mockClip.text = text;
  await press('言葉を貼り付ける');
};
const taken = () => screen.queryAllByRole('button', { name: /番目の言葉を入れ直す$/ }).length;

it('24 words pasted: all 24 are taken and checked, never the first 12 alone', async () => {
  await paste(whole);
  expect(importDraft.get()).toBe(whole);
  expect(mockRouter.push).toHaveBeenCalledWith('/pick-address');
});

it('12 words likewise, and a wrong one of them says where', async () => {
  await paste(TWELVE);
  expect(importDraft.get()).toBe(TWELVE);
  await paste(TWELVE.replace('junk', 'junkk'));
  expect(screen.getByText('12番目の言葉がちがいます')).toBeTruthy();
});

it.each([13, 23])('%s words: nothing is taken, and it is said', async (n) => {
  await paste(ZERO.split(' ').slice(0, n).join(' '));
  expect(screen.getByText(TOGETHER)).toBeTruthy();
  expect(taken()).toBe(0);
  expect(mockRouter.push).not.toHaveBeenCalled();
});

it('13 words after one was typed: nothing of them is taken, and the typing goes on from there', async () => {
  await typeOnKeys('test ');
  await paste(ZERO.split(' ').slice(0, 13).join(' '));
  expect(screen.getByText(TOGETHER)).toBeTruthy();
  expect(taken()).toBe(1);
  await typeOnKeys(`${TWELVE.slice('test '.length)} `);
  expect(importDraft.get()).toBe(TWELVE);
});

it.each([
  ['24', () => whole],
  ['12', () => TWELVE],
])('J63: a whole phrase of %s words after one was typed: all of it is taken, and the clipboard is emptied', async (_n, phrase) => {
  await typeOnKeys('abandon ');
  await paste(phrase());
  expect(importDraft.get()).toBe(phrase());
  expect(mockClip.text).toBe('');
});

it.each([13, 23])('J63: %s words are not taken: they stay on the clipboard, and the button answers again', async (n) => {
  const some = ZERO.split(' ').slice(0, n).join(' ');
  await typeOnKeys('test ');
  await paste(some);
  expect(screen.getByText(TOGETHER)).toBeTruthy();
  expect(mockClip.text).toBe(some);
  await press('言葉を貼り付ける');
  expect(screen.getByText(TOGETHER)).toBeTruthy();
  expect(mockClip.text).toBe(some);
  expect(taken()).toBe(1);
});

it('J63: several words over one that is retyped are not taken either, and stay on the clipboard; a whole phrase is', async () => {
  await typeOnKeys('test junk ');
  await press('2番目の言葉を入れ直す');
  await paste('test test test');
  expect(screen.getByText(TOGETHER)).toBeTruthy();
  expect(field().props.value).toBe('junk');
  expect(mockClip.text).toBe('test test test');
  await paste(whole);
  expect(importDraft.get()).toBe(whole);
  expect(mockClip.text).toBe('');
});

it('J77: words that were not taken are emptied too, once the phrase is taken another way, or the screen goes', async () => {
  const some = ZERO.split(' ').slice(0, 13).join(' ');
  await paste(whole.split(' ').map((w, i) => (i === 2 ? 'junkk' : w)).join(' '));
  expect(field().props.value).toBe('junkk');
  await paste(some);
  expect(mockClip.text).toBe(some);
  expect(importDraft.get()).toBeNull();
  // The one wrong word is put right by hand.
  for (let i = 0; i < 'junkk'.length; i++) await press('1文字消す');
  await typeOnKeys(`${whole.split(' ')[2]} `);
  expect(importDraft.get()).toBe(whole);
  expect(mockClip.text).toBe('');
  // Given up: the screen goes. What was never put in here stays.
  await screen.unmount();
  mockClip.text = 'something else';
  await open();
  await screen.unmount();
  expect(mockClip.text).toBe('something else');
  await open();
  await paste(some);
  expect(mockClip.text).toBe(some);
  await screen.unmount();
  expect(mockClip.text).toBe('');
});

it('J92: refused words go when the app is left; what is copied in another app after that is left alone', async () => {
  const some = ZERO.split(' ').slice(0, 13).join(' ');
  const goes = async () => act(async () => (AppState.addEventListener as jest.Mock).mock.calls.forEach(([, on]) => on('background')));
  mockClip.text = some;
  await press('言葉を貼り付ける');
  expect(mockClip.text).toBe(some);
  await goes();
  expect(mockClip.text).toBe('');
  // The right ones, copied anew; then the lock takes the screen away.
  mockClip.text = whole;
  await screen.unmount();
  expect(mockClip.text).toBe(whole);
  await open();
  await press('言葉を貼り付ける');
  expect(importDraft.get()).toBe(whole);
  // Refused, then words that the button took (one of them wrong) and emptied: nothing of this screen is left there.
  await screen.unmount();
  importDraft.clear();
  await open();
  mockClip.text = some;
  await press('言葉を貼り付ける');
  mockClip.text = whole.replace('junk', 'junkk');
  await press('言葉を貼り付ける');
  expect(mockClip.text).toBe('');
  mockClip.text = 'something else';
  await goes();
  await screen.unmount();
  expect(mockClip.text).toBe('something else');
});

it('24 words typed with the switch at 12: told of it; the switch clears the red line and the words stay', async () => {
  await typeOnKeys('abandon '.repeat(12));
  expect(screen.getByText(SWITCH)).toBeTruthy();
  await press('24語に切り替える');
  expect(screen.queryByText(SWITCH)).toBeNull();
  expect(taken()).toBe(12);
  await typeOnKeys(`${'abandon '.repeat(11)}art `);
  expect(importDraft.get()).toBe(ZERO);
});

it('with the switch at 24, the first 12 typed are not taken for a phrase, and the line about the switch is not said', async () => {
  await press('24語に切り替える');
  await typeOnKeys(`${TWELVE} `);
  expect(mockRouter.push).not.toHaveBeenCalled();
  expect(taken()).toBe(12);
  await typeOnKeys(`${TWELVE} `);
  expect(screen.getByText(WRONG)).toBeTruthy();
});

describe('24 words pasted in two halves, with the switch at 24 (D9)', () => {
  /** The first or the second half of `whole`, whose first half passes alone for a phrase of 12. */
  const half = (n: 0 | 1) => whole.split(' ').slice(12 * n, 12 * n + 12).join(' ');
  const words = () => screen.queryAllByRole('button', { name: /番目の言葉を入れ直す$/ }).map((b) => b.queryAll((n) => n.type === 'Text')[1].props.children).join(' ');
  /** These twelve are in, the 13th is asked for, nothing was checked as a phrase, and the clipboard is empty. */
  const expectFirstHalf = (text: string) => {
    expect(words()).toBe(text);
    expect(shownField('13番目の言葉').props.value).toBe('');
    expect(screen.queryByText(/ちがいます/)).toBeNull();
    expect(importDraft.get()).toBeNull();
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(mockClip.text).toBe('');
  };
  const expectWhole = () => {
    expect(importDraft.get()).toBe(whole);
    expect(mockRouter.push.mock.calls).toEqual([['/pick-address']]);
    expect(mockClip.text).toBe('');
  };
  beforeEach(() => press('24語に切り替える'));

  it('the first is not taken for a phrase, though it would pass for one; after the second all 24 are checked', async () => {
    await paste(half(0));
    expectFirstHalf(half(0));
    await paste(half(1));
    expectWhole();
  });

  it.each([
    ['some words and part of one', 'abandon ability zo'],
    ['thirteen words', `${'abandon '.repeat(13)}`],
  ])('the first takes the place of what was typed before it: %s', async (_what, typed) => {
    await typeOnKeys(typed);
    await paste(half(0));
    expectFirstHalf(half(0));
  });

  it('twelve words typed, and part of the next: the twelve that are pasted are the second half', async () => {
    await typeOnKeys(`${half(0)} aba`);
    await paste(half(1));
    expectWhole();
  });

  it('a wrong word in the first is told at once and taken up again; put right, the 13th is next', async () => {
    await paste(half(0).replace('test test test test test', 'test test test test tset'));
    expect(screen.getByText('5番目の言葉がちがいます')).toBeTruthy();
    expect(shownField('5番目の言葉').props.value).toBe('tset');
    expect(taken()).toBe(12);
    expect(mockClip.text).toBe('');
    for (let i = 0; i < 'set'.length; i++) await press('1文字消す');
    await typeOnKeys('est ');
    expectFirstHalf(half(0));
    await paste(half(1));
    expectWhole();
  });

  it('a wrong word in either, put right where it was copied from and pasted once more: back in its own place', async () => {
    await paste(half(0).replace('junk', 'junkk'));
    expect(screen.getByText('12番目の言葉がちがいます')).toBeTruthy();
    await paste(half(0));
    expectFirstHalf(half(0));
    await paste(half(1).replace('abandon', 'abandn'));
    expect(screen.getByText('13番目の言葉がちがいます')).toBeTruthy();
    expect(taken()).toBe(24);
    await paste(half(1));
    expectWhole();
  });

  it('the second pasted over a wrong word of the first: all 24 are in, and that word is told again', async () => {
    await paste(half(0).replace('junk', 'junkk'));
    await paste(half(1));
    expect(screen.getByText('12番目の言葉がちがいます')).toBeTruthy();
    expect(shownField('12番目の言葉').props.value).toBe('junkk');
    expect(taken()).toBe(24);
    await press('1文字消す');
    await press('つぎへ');
    expectWhole();
  });

  it('the halves the wrong way round: told, and then the first one begins anew', async () => {
    await paste(half(1));
    await paste(half(0));
    // Not the line about the switch: it stands where it should.
    expect(screen.getByText(WRONG)).toBeTruthy();
    expect(taken()).toBe(24);
    await paste(half(0));
    expectFirstHalf(half(0));
    await paste(half(1));
    expectWhole();
  });

  it('the first half put in twice: it is not its own second one (which passes one time in 256), and the 13th word is next', async () => {
    await paste(half(0));
    await paste(half(0));
    expectFirstHalf(half(0));
    await paste(half(1));
    expectWhole();
  });

  // A phrase as an owner has one, of 24 different words, and halves copied or typed from it with mistakes: 'tset' is no
  // word at all; 'zoo' and 'able' are, but not the owner's (which the app cannot tell).
  describe('a half put right where it was copied from goes back to its own place, and the other half stays', () => {
    const some = Array.from({ length: 23 }, (_, i) => WORDLIST[7 + 89 * i]);
    let owned: string[] = [];
    beforeAll(() => {
      owned = [...some, WORDLIST.find((w) => checkMnemonic([...some, w].join(' ')).ok)!];
      expect(new Set(owned).size).toBe(24);
    });
    const first = () => owned.slice(0, 12);
    const second = () => owned.slice(12);
    const wrong = (words: string[], mistakes: Record<number, string>) => words.map((w, i) => mistakes[i] ?? w);
    const put = (words: string[]) => paste(words.join(' '));

    it('the first, with a word that is none and another wrong one: the 13th word is next', async () => {
      await put(wrong(first(), { 4: 'tset', 8: 'zoo' }));
      expect(screen.getByText('5番目の言葉がちがいます')).toBeTruthy();
      await put(first());
      expectFirstHalf(first().join(' '));
      await put(second());
      expect(importDraft.get()).toBe(owned.join(' '));
    });

    it.each([
      ['first', () => [...wrong(first(), { 0: 'zoo', 3: 'able' }), ...second()], first],
      ['second', () => [...first(), ...wrong(second(), { 2: 'zoo', 11: 'able' })], second],
    ])('the %s, after the 24 did not fit together', async (_which, all, right) => {
      await put(all().slice(0, 12));
      await put(all().slice(12));
      expect(screen.getByText(WRONG)).toBeTruthy();
      expect(words()).toBe(all().join(' '));
      await put(right());
      expect(importDraft.get()).toBe(owned.join(' '));
    });

    it.each([
      ['its first words', () => second().slice(0, 3)],
      ['them with one left out', () => second().slice(1, 4)],
      ['them with a wrong one', () => [second()[0], 'zoo', second()[2]]],
    ])('the second, with %s typed already', async (_what, typed) => {
      await put(first());
      await typeOnKeys(`${typed().join(' ')} zo`);
      await put(second());
      expect(importDraft.get()).toBe(owned.join(' '));
    });

    it('both, typed with one word left out', async () => {
      await typeOnKeys(`${owned.filter((_w, i) => i !== 2).join(' ')} zoo `);
      expect(screen.getByText(WRONG)).toBeTruthy();
      await put(first());
      expect(screen.getByText(WRONG)).toBeTruthy();
      expect(words().startsWith(first().join(' '))).toBe(true);
      await put(second());
      expect(importDraft.get()).toBe(owned.join(' '));
    });

    it('the first, with some of the second typed already: what was typed stays', async () => {
      await put(wrong(first(), { 8: 'zoo' }));
      await typeOnKeys(`${second().slice(0, 3).join(' ')} `);
      await put(first());
      expect(words()).toBe(owned.slice(0, 15).join(' '));
      expect(shownField('16番目の言葉').props.value).toBe('');
      await typeOnKeys(`${second().slice(3).join(' ')} `);
      expect(importDraft.get()).toBe(owned.join(' '));
    });

    it('twelve words of another phrase after the 24 did not fit together: a first half again', async () => {
      await put(wrong(first(), { 0: 'zoo' }));
      await put(second());
      expect(screen.getByText(WRONG)).toBeTruthy();
      await paste(half(0));
      expectFirstHalf(half(0));
    });
  });

  it('a phrase of 12, with the switch at 24 by mistake: the switch makes it one, and the button checks it', async () => {
    await paste(TWELVE);
    expectFirstHalf(TWELVE);
    await press('12語に切り替える');
    expect(words()).toBe(TWELVE);
    await press('読み込む');
    expect(importDraft.get()).toBe(TWELVE);
    expect(mockRouter.push).toHaveBeenCalledWith('/pick-address');
  });

  it('with the switch at 12 they are a phrase, as before; told of the switch, the second half goes after them', async () => {
    await press('12語に切り替える');
    const zero = ZERO.split(' ');
    await paste(zero.slice(0, 12).join(' '));
    expect(screen.getByText(SWITCH)).toBeTruthy();
    await press('24語に切り替える');
    await paste(zero.slice(12).join(' '));
    expect(importDraft.get()).toBe(ZERO);
  });
});
