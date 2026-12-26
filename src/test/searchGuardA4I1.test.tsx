/**
 * A4-I1 (docs/security/AUDIT_2026-12-23.md): what is typed in the browser's 「検索 / URL入力」 fields and is no address
 * goes to Google as it is. A secret phrase or a private key pasted there by mistake went too, with nothing said. Now a
 * phrase is never sent (the field is emptied, a red line says why), and a key's shape, which is a transaction's number
 * too, is asked about once: the field keeps it, and only 「検索する」 goes on. On the home and in the address sheet.
 */
import { fireEvent, screen } from '@testing-library/react-native';
import { wordlist as japanese } from '@scure/bip39/wordlists/japanese.js';
import type { ReactNode } from 'react';

import { AddressSheet } from '@/components/browser/AddressSheet';
import { toUrl, wordsSent } from '@/core/browser/bookmarks';
import { secretKind } from '@/core/extensions/secretLike';
import { setLanguage } from '@/i18n';
import { renderWithTheme } from '@/test/render';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, back: jest.fn(), canGoBack: () => true, replace: jest.fn() }), useFocusEffect: () => {} }));
jest.mock('@/wallet/siteMetaState', () => ({ useSiteMeta: () => null, useSiteMetaReader: () => () => null, refreshSiteIcon: async () => {} }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));

// eslint-disable-next-line import/first
import BrowserHomeScreen from '@/app/(tabs)/browser';
// eslint-disable-next-line import/first
import { agreeToBrowserNotice } from '@/wallet/browserNotice';

/** Words and a key every developer knows (anvil's), not anyone's. */
const PHRASE = 'test test test test test test test test test test test junk';
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
/** The first words of the standard's lists. */
const TWELVE = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
const JA_WORDS = japanese.slice(0, 12);
const PHRASE_NOTE = 'ひみつの言葉のようなので、検索せずに欄から消しました。ひみつの言葉や秘密鍵は、ここに入れないでください。';
const KEY_NOTE = '秘密鍵と同じ形の文字です。検索すると、そのまま Google に送られます。秘密鍵なら、検索しないでください。';

const PIECE_NOTE = 'ひみつの言葉に使われる単語が並んでいます。検索すると、そのまま Google に送られます。ひみつの言葉なら、検索しないでください。';

const HOME = '検索 / URL入力';
const SHEET = 'アドレス';
const mockGo = jest.fn();

async function home() {
  agreeToBrowserNotice();
  await renderWithTheme(<BrowserHomeScreen /> as ReactNode as never);
}
const sheet = () => renderWithTheme(<AddressSheet visible onClose={() => {}} url="https://example.com/" warnings={[]} onGo={mockGo} connected={false} />);

/** The addresses opened so far, from either place. */
const opened = () => [...mockPush.mock.calls.map((c) => (c[0] as { params: { url: string } }).params.url), ...mockGo.mock.calls.map((c) => c[0] as string)];
const type = async (label: string, text: string) => {
  // The address sheet draws the page's address until it is touched, and is a field from then on (audit A4-M6).
  if (!screen.getByLabelText(label).props.onChangeText) await fireEvent.press(screen.getByLabelText(label));
  await fireEvent.changeText(screen.getByLabelText(label), text);
  await fireEvent(screen.getByLabelText(label), 'submitEditing');
};

beforeEach(() => {
  mockPush.mockClear();
  mockGo.mockClear();
  setLanguage('ja');
});

describe.each([
  ['the home', HOME, home],
  ['the address sheet', SHEET, sheet],
])('A4-I1: %s', (_where, label, show) => {
  it('never searches for a secret phrase: the field is emptied and a red line says why', async () => {
    await show();
    await type(label, PHRASE);
    expect(opened()).toEqual([]);
    expect(screen.getByLabelText(label).props.value).toBe('');
    expect(screen.getByText(PHRASE_NOTE)).toBeTruthy();
    expect(screen.queryByText('検索する')).toBeNull();
    // Typing something else takes the line away, and an ordinary search opens.
    await type(label, 'jpyc 使い方');
    expect(screen.queryByTestId('search-guard')).toBeNull();
    expect(opened()).toEqual([`https://www.google.com/search?q=${encodeURIComponent('jpyc 使い方')}`]);
  });

  it('asks once about a private key’s shape: the field keeps it, and only 「検索する」 goes on', async () => {
    await show();
    await type(label, KEY);
    expect(opened()).toEqual([]);
    expect(screen.getByLabelText(label).props.value).toBe(KEY);
    expect(screen.getByText(KEY_NOTE)).toBeTruthy();
    // The keyboard's key again is no answer.
    await fireEvent(screen.getByLabelText(label), 'submitEditing');
    expect(opened()).toEqual([]);
    await fireEvent.press(screen.getByText('検索する'));
    expect(opened()).toEqual([`https://www.google.com/search?q=${KEY}`]);
  });

  it('asks about eight such words among an ordinary search too, and keeps them (J01)', async () => {
    const soup = 'best chicken soup recipe garlic onion lemon butter';
    await show();
    await type(label, soup);
    expect(opened()).toEqual([]);
    expect(screen.getByLabelText(label).props.value).toBe(soup);
    expect(screen.getByText(PIECE_NOTE)).toBeTruthy();
    await fireEvent(screen.getByLabelText(label), 'submitEditing');
    expect(opened()).toEqual([]);
    await fireEvent.press(screen.getByText('検索する'));
    expect(opened()).toEqual([`https://www.google.com/search?q=${encodeURIComponent(soup)}`]);
  });

  it('opens an address and an ordinary search as before', async () => {
    await show();
    await type(label, 'jpyc.co.jp');
    expect(opened()).toEqual(['https://jpyc.co.jp']);
    expect(screen.queryByTestId('search-guard')).toBeNull();
  });
});

it.each([KEY, 'cheap family hotel near ocean beach summer trip'])('the sheet’s 「開く」 cannot be pressed while the question is up: %s', async (text) => {
  await sheet();
  await type(SHEET, text);
  expect(screen.getByRole('button', { name: '開く' }).props['aria-disabled'] ?? screen.getByRole('button', { name: '開く' }).props.accessibilityState?.disabled).toBe(true);
  await fireEvent.press(screen.getByText('開く'));
  expect(opened()).toEqual([]);
});

describe('A4-I1: what is looked at', () => {
  it.each([
    ['twelve words', PHRASE, 'phrase'],
    ['twelve words over lines, numbered', PHRASE.split(' ').map((w, i) => `${i + 1}. ${w}`).join('\n'), 'phrase'],
    ['twelve words with dots, which would be looked up as a name', PHRASE.replace(/ /g, '.'), 'phrase'],
    // Twelve of the list's words in a row, though their check does not agree; also with others around them.
    ['twelve words in a row', TWELVE, 'phrase'],
    ['twelve words in a row, among others', `my wallet is ${TWELVE} ok`, 'phrase'],
    ['twelve words with one mistyped', TWELVE.replace('absurd', 'absrud'), 'phrase'],
    ['a phrase with one other word in it', PHRASE.replace('test test', 'test xyz test'), 'phrase'],
    ['a piece of eight', TWELVE.split(' ').slice(4).join(' '), 'piece'],
    ['a search of many nouns', 'wine cheese olive bread fruit salad lunch menu ideas', 'piece'],
    ['a piece in Japanese', JA_WORDS.slice(0, 8).join('　'), 'piece'],
    ['twelve words in Japanese', JA_WORDS.join('　'), 'phrase'],
    ['a piece and a key: the key', `${TWELVE.split(' ').slice(4).join(' ')} ${KEY}`, 'key'],
    ['a key', KEY, 'key'],
    ['a key without 0x, in capitals', KEY.slice(2).toUpperCase(), 'key'],
    ['a transaction’s number: the same shape', '0x5c504ed432cb51138bcf09aa5e8a410dd4a1e204ef84bfed1be16dfba1b22060', 'key'],
  ])('%s', (_what, typed, kind) => {
    expect(secretKind(wordsSent(typed))).toBe(kind);
  });

  it.each([
    'how do i add a new network to my wallet and send a small amount of money to another person',
    'best way to buy coin with yen',
    '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    'jpyc 償還 やり方',
    // An address typed whole or bare: only its host leaves the phone as words. A transaction's page opens.
    `https://etherscan.io/tx/${KEY}`,
    `etherscan.io/tx/${KEY}`,
    'example.com:8080/swap',
  ])('leaves %s alone', (typed) => {
    expect(secretKind(wordsSent(typed))).toBeNull();
    expect(toUrl(typed)).toBeTruthy();
  });
});
