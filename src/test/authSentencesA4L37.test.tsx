/**
 * What the owner confirms says what will be true after it (audit A4-L37): whom 「認証なしOK」 is for, how much goes out
 * without asking, what a site's request asks for, whose name turns into what. Somebody who holds the open phone for a
 * minute can prepare such a change and hand the phone back with the question up; the sentence was all the owner saw of
 * it, and it said only 「アドレス帳の内容を変更します。」. The name and the address are the ones saved now: the new name
 * is typed in the same sheet, by whoever prepared it.
 *
 * Real screens, sheets, stores in memory and sentences; stand-ins for Face ID/PIN, the router, the toast, the wallet.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import type { Address } from 'viem';

import SettingsScreen from '@/app/(tabs)/settings';
import ContactsScreen from '@/app/manage/contacts';
import LimitsScreen from '@/app/manage/limits';
import TokenAmountScreen from '@/app/manage/token-amount';
import type { Contact } from '@/core/contacts/contacts';
import type { Limits } from '@/core/limits/limits';
import type { SiteAuth } from '@/core/provider/authPolicy';
import { customToken, findToken } from '@/core/tokens/registry';
import { catalogOf, LANGUAGES, setLanguage } from '@/i18n';
import { createJsonStore } from '@/store/jsonStore';
import { memoryDriver } from '@/store/settings/drivers';
import { renderWithTheme } from '@/test/render';
import { authPrompts } from '@/wallet/authPrompts';
import { tokenDraft } from '@/wallet/tokenDraft';

// Public development addresses (Hardhat/Foundry), no real funds.
const KEN = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as Address;
const KEN_ENDS = '0x90F79bf6…1E93b906';

const mockAuthorize = jest.fn(async (_prompt: string, _action?: unknown, _opts?: unknown) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize, useAskPin: () => jest.fn() }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => 'パスワード認証' }));
jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => ({}),
  useFocusEffect: () => {},
  usePathname: () => '/settings',
  Link: 'Link',
  Redirect: () => null,
}));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => '') }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/aiKeys', () => ({ useMaskedAiKeys: () => ({}) }));
jest.mock('@/wallet/lockSettings', () => ({ isLongerAutoLock: () => false, setAutoLockSeconds: jest.fn(), takeAutoLockNotice: () => null, useAutoLockSeconds: () => 60 }));
jest.mock('@/wallet/rpcTrust', () => ({ takeDroppedRpc: () => false }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver: memory } = jest.requireActual('@/store/settings/drivers');
  const driver = memory();
  return { driverPersists: () => false, appDriver: () => driver };
});
jest.mock('@/wallet/WalletProvider', () => {
  const accounts = { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' };
  const wallet = { accounts, biometricSupport: async () => 'none', biometricLabel: async () => null };
  return { useWallet: () => wallet, getAccountsStore: () => ({ get: () => accounts, subscribe: () => () => {} }) };
});
const mockNone: never[] = [];
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  const { findToken: find } = jest.requireActual('@/core/tokens/registry');
  const tokens = [find('ethereum:JPYC')];
  return { useNetwork: () => [NETWORKS.ethereum, () => {}], useTokens: () => tokens, getHistoryStore: () => ({ get: () => mockNone, subscribe: () => () => {} }) };
});
const mockStores = {
  contacts: null as unknown as ReturnType<typeof createJsonStore<Contact[]>>,
  limits: null as unknown as ReturnType<typeof createJsonStore<Limits>>,
  site: null as unknown as ReturnType<typeof createJsonStore<SiteAuth>>,
};
jest.mock('@/wallet/protectedStores', () => {
  const kept = (of: () => { get(): unknown; update(fn: never): void; subscribe(l: () => void): () => void }) => ({
    get: () => of().get(),
    update: (fn: never) => of().update(fn),
    subscribe: (l: () => void) => of().subscribe(l),
    held: () => mockNone,
    tampered: () => false,
  });
  return {
    getContactsStore: () => kept(() => mockStores.contacts),
    getLimitsStore: () => kept(() => mockStores.limits),
    getSiteAuthStore: () => kept(() => mockStores.site),
  };
});

const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => {
    fireEvent.press(el);
  });
};
const asked = () => mockAuthorize.mock.calls.map((c) => c[0]);

beforeEach(() => {
  jest.clearAllMocks();
  const ken: Contact = { id: 'ken', address: KEN, name: 'けん', icon: 'user', color: 'blue', trusted: false, createdAt: 0 };
  mockStores.contacts = createJsonStore(memoryDriver(), 'contacts', () => [] as Contact[]);
  mockStores.contacts.update(() => [ken]);
  mockStores.limits = createJsonStore(memoryDriver(), 'limits', () => ({}) as Limits);
  mockStores.site = createJsonStore(memoryDriver(), 'site', () => 'large' as SiteAuth);
});

describe('アドレス帳', () => {
  const open = async () => {
    await renderWithTheme(<ContactsScreen />);
    await press(screen.getByText('けん'));
  };
  const trust = (on: boolean) => act(async () => void fireEvent(screen.getByLabelText('認証なしOK'), 'valueChange', on));
  const rename = (name: string) => act(async () => void fireEvent.changeText(screen.getByLabelText('相手の名前'), name));
  const save = () => press(screen.getByText(/で保存$/));

  it('「認証なしOK」: said first, and for whom, any amount', async () => {
    await open();
    await trust(true);
    await save();
    expect(asked()).toEqual([`認証なしOKにします。「けん」（${KEN_ENDS}）へ、いくらでも確かめずに送れます。`]);
    expect(mockStores.contacts.get()[0].trusted).toBe(true);
  });

  it('with a new name typed in the same sheet: the saved name says whom it is for, and the new one is said too', async () => {
    await open();
    await rename('母');
    await trust(true);
    await save();
    expect(asked()).toEqual([`認証なしOKにします。「けん」（${KEN_ENDS}）へ、いくらでも確かめずに送れます。名前も「母」に変えます。`]);
  });

  it('a new name alone: into what, and whose', async () => {
    await open();
    await rename('母');
    await save();
    expect(asked()).toEqual([`名前を「母」に変えます。いまの名前は「けん」（${KEN_ENDS}）です。`]);
    expect(mockStores.contacts.get()[0].name).toBe('母');
  });

  it('「認証なしOK」 taken off, alone and with a new name', async () => {
    mockStores.contacts.update((l) => l.map((c) => ({ ...c, trusted: true })));
    await open();
    await trust(false);
    await save();
    expect(asked()).toEqual([`「けん」（${KEN_ENDS}）の「認証なしOK」を外します。`]);
    expect(authPrompts.contactEdit({ name: 'けん', address: KEN, trusted: true }, { name: '母', trusted: false })).toBe(
      `名前を「母」に変えます。いまの名前は「けん」（${KEN_ENDS}）です。「認証なしOK」も外します。`,
    );
  });

  it('the icon or the colour alone: whose', async () => {
    await open();
    await press(screen.getByLabelText('星'));
    await save();
    expect(asked()).toEqual([`「けん」（${KEN_ENDS}）のアイコンや色を変えます。`]);
  });

  it('taken out of the book: who', async () => {
    await open();
    await press(screen.getByText('アドレス帳から消す'));
    expect(asked()).toEqual([`アドレス帳から「けん」（${KEN_ENDS}）を消します。`]);
    expect(mockStores.contacts.get()).toEqual([]);
  });

  it('a new name cannot turn the sentence round, or break it', () => {
    const says = authPrompts.contactEdit({ name: 'け\u202eん', address: KEN, trusted: false }, { name: '母\n\u202e\u200b', trusted: false });
    expect(says).toBe(`名前を「母」に変えます。いまの名前は「けん」（${KEN_ENDS}）です。`);
  });
});

describe('送金認証の設定', () => {
  it('says the amount first, and that it is the total of 24 hours', async () => {
    await renderWithTheme(<LimitsScreen />);
    await press(screen.getByLabelText(/^JPYC の/));
    for (const d of '99999999') await press(screen.getByRole('button', { name: d }));
    await press(screen.getByText(/で保存$/));
    expect(asked()).toEqual(['99,999,999 JPYC まで、認証なしで送れるようにします（24時間の合計）。']);
    expect(mockStores.limits.get()).toEqual({ 'ethereum:JPYC': (99_999_999n * 10n ** 18n).toString() });
  });

  it.each([
    [10n ** 13n, '0.00001'],
    [123_456_789n * 10n ** 10n, '1.23456789'],
    [5000n * 10n ** 18n, '5,000'],
  ])('the list shows the amount as it was set, to the last digit (A4-I191): %s', async (cap, text) => {
    mockStores.limits.update(() => ({ 'ethereum:JPYC': cap.toString() }));
    await renderWithTheme(<LimitsScreen />);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByLabelText(new RegExp(`^JPYC の.* ${text.replace('.', '\\.')} を変える$`))).toBeTruthy();
  });

  it('back to 0: every time', async () => {
    mockStores.limits.update(() => ({ 'ethereum:JPYC': (5n * 10n ** 18n).toString() }));
    await renderWithTheme(<LimitsScreen />);
    await press(screen.getByLabelText(/^JPYC の/));
    await press(screen.getByLabelText('1文字消す'));
    await press(screen.getByText(/で保存$/));
    expect(asked()).toEqual(['JPYC を送る時は、毎回たしかめるようにします。']);
    expect(mockStores.limits.get()).toEqual({});
  });

  it('a token kept off Home (COINU here) is listed under the others while an amount is set for it, and can be put back to 0 (audit A4-L142)', async () => {
    mockStores.limits.update(() => ({ 'ethereum:COINU': (5n * 10n ** 18n).toString() }));
    await renderWithTheme(<LimitsScreen />);
    // Every other row as before; a hidden one with no amount (ETH here) is not listed.
    expect(screen.getAllByLabelText(/ を変える$/).map((x) => x.props.accessibilityLabel.split(' ')[0])).toEqual(['JPYC', 'COINU']);
    await press(screen.getByLabelText(/^COINU の.* 5 を変える$/));
    await press(screen.getByLabelText('1文字消す'));
    await press(screen.getByText(/で保存$/));
    expect(asked()).toEqual(['COINU を送る時は、毎回たしかめるようにします。']);
    expect(mockStores.limits.get()).toEqual({});
    expect(screen.queryByLabelText(/^COINU の/)).toBeNull();
  });

  it('a token added with an amount: the amount too', async () => {
    tokenDraft.set(customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'TUSD', 18));
    await renderWithTheme(<TokenAmountScreen />);
    for (const d of '5000') await press(screen.getByRole('button', { name: d }));
    mockAuthorize.mockResolvedValueOnce(false);
    await press(screen.getByRole('button', { name: '追加する' }));
    expect(asked()).toEqual(['一覧にないトークン「TUSD」（0x5FbDB231…64180aa3）を追加します。\n5,000 TUSD まで、認証なしで送れるようにします（24時間の合計）。']);
    await act(async () => tokenDraft.clear());
  });
});

it('サイトの承認: the choice is said', async () => {
  await renderWithTheme(<SettingsScreen />);
  await press(screen.getByText('サイトの承認'));
  await press(screen.getByText('たしかめない'));
  expect(asked()).toEqual(['サイトの承認を「たしかめない」にします。']);
  expect(mockStores.site.get()).toBe('never');
});

it('a token’s URL and note: where the URL goes', () => {
  const jpyc = findToken('ethereum:JPYC')!;
  const url = 'https://jpyc.co.jp.evil.example/login';
  expect(authPrompts.tokenNote(jpyc, { url })).toBe('JPYC の URL を evil.example にします。');
  expect(authPrompts.tokenNote(jpyc, { url, memo: '円' })).toBe('JPYC の URL を evil.example にします。メモも変えます。');
  expect(authPrompts.tokenNote(jpyc, { memo: '円' })).toBe('JPYC のメモを変えます。');
  expect(authPrompts.tokenNote({ ...jpyc, url }, {})).toBe('JPYC の URL を消します。');
  expect(authPrompts.tokenNote({ ...jpyc, url }, { memo: '円' })).toBe('JPYC の URL を消します。メモも変えます。');
});

describe('added: whatever its maker called it (C290)', () => {
  const at = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as const;
  it('a token that is not on the list: its address and where its URL leads', () => {
    expect(authPrompts.tokenAdd(customToken('ethereum', at, 'USDC', 6, { url: 'https://usdc.com.evil.example/login' }), null)).toBe(
      '一覧にないトークン「USDC」（0x5FbDB231…64180aa3）を追加します。\nURL は evil.example です。',
    );
  });
  it('one that is on the list by its address: short, as before', () => {
    expect(authPrompts.tokenAdd(customToken('ethereum', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'USDC', 6), null)).toBe('USDC を追加します。');
  });
  it('a name cannot end its quotation or the sentence', () => {
    expect(authPrompts.tokenAdd(customToken('ethereum', at, 'A」を消す。「B', 6), null)).toBe('一覧にないトークン「Aを消すB」（0x5FbDB231…64180aa3）を追加します。');
    expect(authPrompts.networkAdd({ name: 'Arb」を消します。「', chainId: 7, rpc: 'https://arbitrum.io.evil.example/x' })).toBe(
      'チェーンID 7、接続先 evil.example のネットワーク「Arbを消します」を追加します。',
    );
  });
});

describe('the other languages', () => {
  afterEach(() => setLanguage('ja'));
  it.each(LANGUAGES.filter((l) => l !== 'ja'))('%s: the new content comes before the name, and a sentence put after another is set apart', (lang) => {
    setLanguage(lang);
    const ken = { name: 'Ken', address: KEN, trusted: false };
    const renamed = authPrompts.contactEdit(ken, { name: 'Mum', trusted: false });
    expect(renamed.indexOf('Mum')).toBeLessThan(renamed.indexOf('Ken'));
    expect(renamed).toContain(KEN_ENDS);
    const both = authPrompts.contactEdit(ken, { name: 'Mum', trusted: true });
    const trusted = authPrompts.contactEdit(ken, { name: 'Ken', trusted: true });
    expect(both.startsWith(trusted)).toBe(true);
    expect(both.slice(trusted.length)).toMatch(lang.startsWith('zh') ? /^\S.*Mum/ : /^ \S.*Mum/);
    expect(authPrompts.limitSet('JPYC', '5,000')).toMatch(/5,000 JPYC/);
    expect(Object.keys(catalogOf(lang as Exclude<typeof lang, 'ja'>)).length).toBeGreaterThan(1000);
  });
});
