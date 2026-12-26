/**
 * Audit A4-I166 (D20 of 2026-12-25): the box with the wallets there were, on the sheet before 「消してやり直す」. Each wallet
 * once, its tags once for all of its addresses and over them; only to be looked at, and no address whole.
 */
import { screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { FormerWallets } from '@/components/wallet/FormerWallets';
import type { FormerWallet } from '@/core/accounts/former';
import { catalogOf, LANGUAGES, setLanguage, t } from '@/i18n';
import { renderWithTheme } from '@/test/render';
import { palettes } from '@/theme';

// Public development addresses (Hardhat/Foundry), no real funds.
const A = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const B = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const C = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

const former = (wallet: Partial<FormerWallet['wallet']>, ...addresses: FormerWallet['addresses']): FormerWallet => ({ wallet: { kind: 'mnemonic', origin: 'created', backup: 'none', ...wallet }, addresses });
const words = (el: ReturnType<typeof screen.getByTestId>) =>
  within(el)
    .getAllByText(/./)
    .map((x) => x.props.children);

afterEach(() => setLanguage('ja'));

it('each wallet once, with its addresses in short, and its tags once for all of them', async () => {
  await renderWithTheme(<FormerWallets wallets={[former({}, { name: '家のお金', address: A }), former({ backup: 'icloud', paper: true }, { name: '貯金', address: B }, { name: 'おこづかい', address: C })]} />);
  expect(screen.getByRole('header', { name: '前にあったウォレット' })).toBeTruthy();
  expect(screen.getByText('この一覧は、消すともう見られません。')).toBeTruthy();
  const rows = screen.getAllByTestId('former-wallet');
  expect(rows.map(words)).toEqual([
    ['家のお金', '0xf39F ・・ 2266', 'バックアップ未完了'],
    // Over them: beside or under the last one they looked like that address's own.
    ['iCloudに保存済', '紙のメモで保管済', '貯金', '0x7099 ・・ 79C8', 'おこづかい', '0x3C44 ・・ 93BC'],
  ]);
  expect(StyleSheet.flatten(rows[1].props.style).flexDirection).toBeUndefined();
  // Read out as one: whose the tags are is heard.
  for (const row of rows) expect(row.props.accessible).toBe(true);
});

it.each<[Partial<FormerWallet['wallet']>, string[]]>([
  [{ backup: 'none' }, ['バックアップ未完了']],
  [{ backup: 'paper' }, ['紙のメモで保管済']],
  [{ backup: 'google' }, ['Googleに保存済']],
  // What it was brought in by is what brings it back.
  [{ backup: 'imported', origin: 'words' }, ['言葉から読み込み']],
  [{ backup: 'imported', kind: 'privateKey', origin: 'key' }, ['鍵から読み込み']],
  // Saved before the origin was kept.
  [{ backup: 'imported', origin: undefined }, ['言葉から読み込み']],
  [{ backup: 'imported', kind: 'privateKey', origin: undefined }, ['鍵から読み込み']],
  // Not one the app knows: nothing is said of it.
  [{ backup: null }, []],
])('%j is told by %j', async (wallet, tags) => {
  await renderWithTheme(<FormerWallets wallets={[former(wallet, { name: null, address: A })]} />);
  expect(words(screen.getByTestId('former-wallet'))).toEqual(['0xf39F ・・ 2266', ...tags]);
});

it('what it was brought in by warns of nothing here: its tag is grey, as on an address, not orange', async () => {
  await renderWithTheme(<FormerWallets wallets={[former({ backup: 'imported', origin: 'words' }, { name: null, address: A }), former({ backup: 'imported', kind: 'privateKey', origin: 'key' }, { name: null, address: B })]} />);
  for (const label of ['言葉から読み込み', '鍵から読み込み']) expect(StyleSheet.flatten(screen.getByText(label).props.style).color).toBe(palettes.light.sub);
});

it('only to be looked at: nothing to press or to mark, and no address is whole, on the screen or read out', async () => {
  await renderWithTheme(<FormerWallets wallets={[former({}, { name: '家のお金', address: A }), former({ backup: 'google' }, { name: '貯金', address: B })]} />);
  const box = screen.getByTestId('former-wallets');
  expect(within(box).queryAllByRole('button')).toEqual([]);
  const all = JSON.stringify(screen.toJSON());
  expect(all).not.toMatch(/"(onClick|onPress|selectable|onResponderGrant)"/);
  for (const a of [A, B]) expect(all.toLowerCase()).not.toContain(a.slice(2, 12).toLowerCase());
});

it('with a large text size nothing is cut off, and the tags go under the addresses where they have no room', async () => {
  await renderWithTheme(<FormerWallets wallets={[former({ backup: 'google', paper: true }, { name: 'あいうえおかきくけこさしすせそたちつてとなにぬね', address: A })]} />);
  const row = screen.getByTestId('former-wallet');
  expect(StyleSheet.flatten(row.props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
  expect(StyleSheet.flatten(row.props.style).height).toBeUndefined();
  for (const text of within(row).getAllByText(/./)) {
    expect(text.props.numberOfLines).toBeUndefined();
    expect(StyleSheet.flatten(text.props.style).height).toBeUndefined();
  }
  expect(StyleSheet.flatten(within(row).getByTestId('badges').props.style)).toMatchObject({ flexWrap: 'wrap', maxWidth: '100%' });
});

it('without a wallet to name there is no box', async () => {
  await renderWithTheme(<FormerWallets wallets={[]} />);
  expect(screen.queryByTestId('former-wallets')).toBeNull();
  expect(screen.queryByText('前にあったウォレット')).toBeNull();
});

it.each(LANGUAGES.filter((l) => l !== 'ja'))('%s: every word of it is in that language', async (lang) => {
  setLanguage(lang);
  await renderWithTheme(
    <FormerWallets
      wallets={[former({}, { name: 'A', address: A }), former({ backup: 'paper' }, { name: 'B', address: B }), former({ backup: 'imported', kind: 'privateKey', origin: 'key' }, { name: 'C', address: C })]}
    />,
  );
  for (const ja of ['前にあったウォレット', 'この一覧は、消すともう見られません。', 'バックアップ未完了', '紙のメモで保管済', '鍵から読み込み']) {
    const own = catalogOf(lang as Exclude<typeof lang, 'ja'>)[ja];
    expect(typeof own).toBe('string');
    expect(screen.getByText(own as string)).toBeTruthy();
  }
  expect(screen.getByText(t('{head} ・・ {tail}', { head: '0xf39F', tail: '2266' }))).toBeTruthy();
  // Kana are in none of them.
  expect(JSON.stringify(screen.toJSON())).not.toMatch(/[\u3041-\u30ff]/);
});
