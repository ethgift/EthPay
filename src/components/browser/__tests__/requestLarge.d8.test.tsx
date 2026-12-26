/**
 * In every text size of the phone the sheet shows whose request it is, which account signs, which network it goes out on
 * and the fee (audits M4, A4-L45; the review of the owner's decision D8 of 2026-12-24): they were cut to one line, and in
 * the larger texts nothing was left of them. Nothing is laid out in a test: what is asked here is that none of them is
 * cut, and that those that stand in a row beside something else may go to a line of their own.
 */
import { screen } from '@testing-library/react-native';
import { StyleSheet, type TextStyle, type ViewStyle } from 'react-native';

import { NETWORKS } from '@/core/chain/networks';
import { f, read, requestOf, seen, SERVICE, sheet } from '@/test/drawRequest';
import { renderWithTheme } from '@/test/render';
import { has, nobodySays } from '@/test/requestMocks';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/requestMocks').knownRecipients);
jest.mock('expo-router', () => jest.requireActual('@/test/requestMocks').router);
jest.mock('@/wallet/protectedStores', () => jest.requireActual('@/test/requestMocks').protectedStores);
jest.mock('@/wallet/tokenState', () => jest.requireActual('@/test/requestMocks').tokenState);
jest.mock('@/wallet/chainState', () => jest.requireActual('@/test/requestMocks').chainState);
jest.mock('@/wallet/holdings', () => jest.requireActual('@/test/requestMocks').holdings);
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));
beforeEach(() => void Object.assign(has, nobodySays()));

type Part = { props: { style?: object; numberOfLines?: number }; parent: Part | null };
const styleOf = (n: Part | null) => (StyleSheet.flatten(n?.props.style) ?? {}) as TextStyle & ViewStyle;
/** The row that a text stands in. */
const rowOf = (n: Part | null): Part | null => (n && styleOf(n).flexDirection !== 'row' ? rowOf(n.parent) : n);

const claim = read(SERVICE, f('claim'));
const shown = async (host = 'app.example') => void (await renderWithTheme(sheet(requestOf(claim, true, seen(), { host }))));
const text = (what: string | RegExp) => screen.getByText(what) as unknown as Part;

describe('not cut, and below its label where there is no room beside it', () => {
  it.each([
    ['the network', 'Ethereum'],
    ['the account that signs', 'Main'],
  ])('%s', async (_name, said) => {
    await shown();
    expect(text(said).props.numberOfLines).toBeUndefined();
    expect(styleOf(rowOf(text(said).parent)).flexWrap).toBe('wrap');
    // (With `flex: 1` it would have no width of its own, and never go to a line of its own.)
    expect(styleOf(text(said)).flex).toBeUndefined();
  });

  it('the fee, with what it comes to and the sign that it can be pressed', async () => {
    await shown();
    const fee = text(/^約 /);
    expect(fee.props.numberOfLines).toBeUndefined();
    // The fee stands with that sign in a part of its own, which goes below the label as one.
    const together = rowOf(fee.parent);
    expect(styleOf(together)).toMatchObject({ flexShrink: 1 });
    expect(styleOf(together).flex).toBeUndefined();
    expect(styleOf(rowOf(together?.parent ?? null)).flexWrap).toBe('wrap');
  });
});

describe('the site', () => {
  const J = '\u2060';
  it('whole, on as many lines as it needs', async () => {
    await shown('app.uniswap.org');
    expect(text('app.uniswap.org からの依頼').props.numberOfLines).toBeUndefined();
  });
  it('no line ends at a hyphen, where the rest would read as another site', async () => {
    await shown('uniswap-org.evil-site.example');
    expect(text(`uniswap-${J}org.evil-${J}site.example からの依頼`)).toBeTruthy();
  });
  it('of a very long name the end, which says whose site it is', async () => {
    await shown(`app.uniswap.org.${'a'.repeat(200)}.example`);
    expect(text(`…${'a'.repeat(92)}.example からの依頼`)).toBeTruthy();
  });
  it('the sheet that asks to switch the network has it so too', async () => {
    await renderWithTheme(sheet({ kind: 'switch-chain', host: 'app.uni-swap.org', to: NETWORKS.base }));
    expect(text(`app.uni-${J}swap.org からの依頼です`).props.numberOfLines).toBeUndefined();
  });
});
