import { entropyToMnemonic } from '@scure/bip39';
import { wordlist as english } from '@scure/bip39/wordlists/english.js';
import { wordlist as japanese } from '@scure/bip39/wordlists/japanese.js';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useState, type ReactElement } from 'react';
import type { Address } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import type { InputValue } from '@/core/extensions/run';
import { renderWithTheme } from '@/test/render';

import { AmountStep, NumberStep, TextStep } from '../InputSteps';

/**
 * The input screens of a run, with stand-ins for what they read (the
 * token, the holding, the fee level): what is kept for a step is only ever
 * something that can be vouched for at that moment.
 */
const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;

type Facts = { symbol: string; decimals: number; token: null } | null | undefined;
const mockKnown: { facts: Facts; balance: bigint | null; fee: bigint | null; listeners: Set<() => void>; set(p: Partial<{ facts: Facts; balance: bigint | null }>): void } = {
  facts: { symbol: 'JPYC', decimals: 18, token: null },
  balance: null,
  fee: null,
  listeners: new Set(),
  set(p) {
    Object.assign(mockKnown, p);
    mockKnown.listeners.forEach((l) => l());
  },
};
const mockReadAgain = jest.fn();
jest.mock('@/wallet/extensionState', () => {
  const { useSyncExternalStore } = jest.requireActual('react');
  const subscribe = (l: () => void) => {
    mockKnown.listeners.add(l);
    return () => mockKnown.listeners.delete(l);
  };
  return {
    useTokenFacts: () => useSyncExternalStore(subscribe, () => mockKnown.facts),
    useBalanceOf: () => useSyncExternalStore(subscribe, () => mockKnown.balance),
    readTokenAgain: (...a: unknown[]) => mockReadAgain(...a),
  };
});
// As viem gives it: the max fee per gas and the tip in it (one no chain can charge is InputSteps.feeBound.test's).
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ estimateFeesPerGas: async () => (mockKnown.fee === null ? Promise.reject(new Error('offline')) : { maxFeePerGas: mockKnown.fee, maxPriorityFeePerGas: 0n }) }),
}));
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => [], subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ shownTokens: () => [] }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockClipboard = { text: '' };
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => mockClipboard.text }));

const keys = async (digits: string) => {
  for (const d of digits) {
    await act(async () => {
      fireEvent.press(screen.getByLabelText(d));
    });
  }
};
/** The value a step reported last; `undefined` when it never reported. */
const last = (onChange: jest.Mock): InputValue | null | undefined => onChange.mock.calls.at(-1)?.[0];

beforeEach(() => {
  jest.clearAllMocks();
  mockKnown.facts = { symbol: 'JPYC', decimals: 18, token: null };
  mockKnown.balance = null;
  mockKnown.fee = null;
  mockKnown.listeners.clear();
  mockClipboard.text = '';
});

describe('a number', () => {
  const def = { id: 'n', kind: 'number' as const, label: '提案の番号' };

  it('without decimals can be as long as a contract takes: typed', async () => {
    const onChange = jest.fn();
    await renderWithTheme(<NumberStep def={def} value={undefined} onChange={onChange} />);
    await keys('12345678901234567890');
    expect(last(onChange)).toEqual({ kind: 'number', value: 12345678901234567890n });
    // Shown whole.
    expect(screen.getByText('12345678901234567890')).toBeTruthy();
  });

  it('or pasted, with the spaces and commas of wherever it was copied from', async () => {
    const onChange = jest.fn();
    const id = (2n ** 255n + 12345n).toString();
    mockClipboard.text = ` ${id.slice(0, 20)} ${id.slice(20, 40)},${id.slice(40)}\n`;
    await renderWithTheme(<NumberStep def={def} value={undefined} onChange={onChange} />);
    await act(async () => {
      fireEvent.press(screen.getByText('貼り付ける'));
    });
    expect(last(onChange)).toEqual({ kind: 'number', value: 2n ** 255n + 12345n });
  });

  it('ignores a paste that is not a whole number, or one too large for a contract', async () => {
    const onChange = jest.fn();
    await renderWithTheme(<NumberStep def={def} value={undefined} onChange={onChange} />);
    for (const text of ['0x1234', '12.5', 'abc', '-5', '9'.repeat(79), '']) {
      mockClipboard.text = text;
      await act(async () => {
        fireEvent.press(screen.getByText('貼り付ける'));
      });
    }
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('貼り付けられるのは、数字だけです。')).toBeTruthy();
    // Seventy-eight digits can still be more than fits: such a number is not kept, and that is said.
    mockClipboard.text = '9'.repeat(78);
    await act(async () => {
      fireEvent.press(screen.getByText('貼り付ける'));
    });
    expect(last(onChange)).toBeNull();
    expect(screen.getByText(/大きすぎる数です/)).toBeTruthy();
    expect(screen.queryByText('貼り付けられるのは、数字だけです。')).toBeNull();
  });

  it('with decimals is typed like an amount, and has no paste', async () => {
    const onChange = jest.fn();
    await renderWithTheme(<NumberStep def={{ ...def, decimals: 2 }} value={undefined} onChange={onChange} />);
    await keys('1.5');
    expect(last(onChange)).toEqual({ kind: 'number', value: 150n });
    expect(screen.queryByText('貼り付ける')).toBeNull();
  });
});

/** The screen around a step: it keeps what the step reports and hands it back, as the run's screen does. */
function Kept({ start, onChange, children }: { start?: InputValue; onChange: jest.Mock; children: (value: InputValue | undefined, set: (v: InputValue | null) => void) => ReactElement }) {
  const [value, setValue] = useState<InputValue | undefined>(start);
  return children(value, (v) => {
    onChange(v);
    setValue(v ?? undefined);
  });
}

describe('an amount of a token I hold', () => {
  const def = { id: 'amount', kind: 'amount' as const, label: '預ける額', token: { address: TOKEN } };
  const show = (onChange: jest.Mock, value?: InputValue) =>
    renderWithTheme(
      <Kept start={value} onChange={onChange}>
        {(v, set) => <AmountStep def={def} value={v} onChange={set} network={NETWORKS.local} owner={ME} token={TOKEN} />}
      </Kept>,
    );

  it('is not kept before the holding is known, however fast it is typed', async () => {
    const onChange = jest.fn();
    await show(onChange);
    await keys('100');
    expect(screen.getByText('もっている額を確かめています')).toBeTruthy();
    expect(onChange.mock.calls.every(([v]) => v === null)).toBe(true);
    // The holding arrives, and covers it: now it is kept.
    await act(async () => mockKnown.set({ balance: 200n * 10n ** 18n }));
    expect(last(onChange)).toEqual({ kind: 'amount', value: 100n * 10n ** 18n, token: TOKEN });
  });

  it('is not kept when the holding turns out smaller than what was typed', async () => {
    const onChange = jest.fn();
    await show(onChange);
    await keys('100');
    await act(async () => mockKnown.set({ balance: 50n * 10n ** 18n }));
    expect(onChange.mock.calls.every(([v]) => v === null)).toBe(true);
    expect(screen.getByText('足りません（のこり 50）')).toBeTruthy();
  });

  it('drops an amount kept from before while the holding is read again, and takes it back once it is known to be covered', async () => {
    const onChange = jest.fn();
    await show(onChange, { kind: 'amount', value: 100n * 10n ** 18n, token: TOKEN });
    expect(last(onChange)).toBeNull();
    await act(async () => mockKnown.set({ balance: 100n * 10n ** 18n }));
    expect(last(onChange)).toEqual({ kind: 'amount', value: 100n * 10n ** 18n, token: TOKEN });
  });

  it('says so, and offers to read again, when the token could not be read', async () => {
    mockKnown.facts = null;
    await show(jest.fn());
    expect(screen.getByText(/このトークンを読めませんでした/)).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('もう一度読む'));
    });
    expect(mockReadAgain).toHaveBeenCalledWith(NETWORKS.local, TOKEN);
  });

  it('refuses more decimals than the token has', async () => {
    mockKnown.facts = { symbol: 'USDC', decimals: 2, token: null };
    mockKnown.balance = 10n ** 6n;
    const onChange = jest.fn();
    await show(onChange);
    await keys('1.5');
    expect(last(onChange)).toEqual({ kind: 'amount', value: 150n, token: TOKEN });
  });
});

describe('an amount of the network\'s own coin', () => {
  const def = { id: 'tip', kind: 'amount' as const, label: 'チップ', token: { native: true as const } };

  it('is not kept until it is known how much must stay for the fee', async () => {
    mockKnown.balance = 10n ** 18n;
    const onChange = jest.fn();
    await renderWithTheme(
      <Kept onChange={onChange}>{(v, set) => <AmountStep def={def} value={v} onChange={set} network={NETWORKS.local} owner={ME} token={null} />}</Kept>,
    );
    await keys('1');
    // The whole holding, typed while the fee level is not known: not kept.
    expect(onChange.mock.calls.every(([v]) => v === null)).toBe(true);
    expect(screen.getByText('もっている額を確かめています')).toBeTruthy();
  });

  it('keeps an amount that leaves room for the fee', async () => {
    mockKnown.balance = 10n ** 18n;
    mockKnown.fee = 10n ** 9n;
    const onChange = jest.fn();
    await renderWithTheme(
      <Kept onChange={onChange}>{(v, set) => <AmountStep def={def} value={v} onChange={set} network={NETWORKS.local} owner={ME} token={null} />}</Kept>,
    );
    await act(async () => {});
    // (The amount shown reads "0" until something is typed, so the zero key is not the only thing called 0.)
    await keys('.5');
    expect(last(onChange)).toEqual({ kind: 'amount', value: 5n * 10n ** 17n, token: null });
  });
});

describe('text', () => {
  const def = { id: 'message', kind: 'text' as const, label: 'メッセージ', maxLength: 20 };

  it('keeps what is typed, up to its length', async () => {
    const onChange = jest.fn();
    await renderWithTheme(<TextStep def={def} value={undefined} onChange={onChange} />);
    await act(async () => {
      fireEvent.changeText(screen.getByLabelText('メッセージ'), 'こんにちは');
    });
    expect(last(onChange)).toEqual({ kind: 'text', value: 'こんにちは' });
    await act(async () => {
      fireEvent.changeText(screen.getByLabelText('メッセージ'), 'あ'.repeat(30));
    });
    expect(last(onChange)).toEqual({ kind: 'text', value: 'あ'.repeat(20) });
  });

  it('drops a secret at once, in whatever shape it comes', async () => {
    const onChange = jest.fn();
    await renderWithTheme(<TextStep def={{ ...def, maxLength: 400 }} value={undefined} onChange={onChange} />);
    // Public test vectors: the first words of the list; a key made of a repeated pattern, in groups of four.
    for (const secret of ['abandon ability able about above absent absorb abstract absurd abuse access accident', '0123 4567 89ab cdef '.repeat(4)]) {
      await act(async () => {
        fireEvent.changeText(screen.getByLabelText('メッセージ'), secret);
      });
      expect(last(onChange)).toBeNull();
      expect(screen.getByText(/秘密鍵かひみつの言葉のようです/)).toBeTruthy();
    }
  });

  it("drops a phrase written by its words' first four letters, or in katakana run together (A2-L66)", async () => {
    const onChange = jest.fn();
    await renderWithTheme(<TextStep def={{ ...def, maxLength: 400 }} value={undefined} onChange={onChange} />);
    // The phrase of a published test vector of the standard (public test material), in English and in Japanese.
    const entropy = Uint8Array.from('9e885d952ad362caeb4efe34a8e91bd2'.match(/../g)!.map((b) => parseInt(b, 16)));
    const fours = entropyToMnemonic(entropy, english).split(' ').map((w) => w.slice(0, 4)).join(' ');
    const katakana = entropyToMnemonic(entropy, japanese).normalize('NFKC').replace(/\s+/g, '').replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
    for (const secret of [fours, katakana]) {
      await act(async () => {
        fireEvent.changeText(screen.getByLabelText('メッセージ'), 'こんにちは');
      });
      expect(last(onChange)).toEqual({ kind: 'text', value: 'こんにちは' });
      await act(async () => {
        fireEvent.changeText(screen.getByLabelText('メッセージ'), secret);
      });
      expect(last(onChange)).toBeNull();
      expect(screen.getByText(/秘密鍵かひみつの言葉のようです/)).toBeTruthy();
    }
  });

  it('drops the second half of a phrase typed on another screen or an earlier run (L14)', async () => {
    const onChange = jest.fn();
    // The first six words of the list were typed before; six more here make twelve.
    await renderWithTheme(<TextStep def={{ ...def, maxLength: 400 }} value={undefined} onChange={onChange} others={['abandon ability able about above absent']} />);
    await act(async () => {
      fireEvent.changeText(screen.getByLabelText('メッセージ'), 'absorb abstract absurd abuse access accident');
    });
    expect(last(onChange)).toBeNull();
    expect(screen.getByText(/秘密鍵かひみつの言葉のようです/)).toBeTruthy();
    // An ordinary message beside it is kept.
    await act(async () => {
      fireEvent.changeText(screen.getByLabelText('メッセージ'), 'こんにちは');
    });
    expect(last(onChange)).toEqual({ kind: 'text', value: 'こんにちは' });
  });

  it('goes on saying why the text vanished while the owner types on', async () => {
    const onChange = jest.fn();
    await renderWithTheme(<TextStep def={{ ...def, maxLength: 400 }} value={undefined} onChange={onChange} />);
    // Typed word by word, a phrase is dropped before its last word: the next keystroke lands in an empty field.
    await act(async () => {
      fireEvent.changeText(screen.getByLabelText('メッセージ'), 'abandon ability able about above absent absorb abstract absurd abuse access');
    });
    expect(last(onChange)).toBeNull();
    await act(async () => {
      fireEvent.changeText(screen.getByLabelText('メッセージ'), 'accident');
    });
    expect(last(onChange)).toEqual({ kind: 'text', value: 'accident' });
    expect(screen.getByText(/秘密鍵かひみつの言葉のようです。ここには入れません（消しました）。/)).toBeTruthy();
  });
});
