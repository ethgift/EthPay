import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, Dimensions, StyleSheet, type ViewStyle } from 'react-native';
import type { Address, Hex } from 'viem';

import ConfirmScreen from '@/app/send/confirm';
import type { TxRecord } from '@/core/activity/activity';
import type { SendRecord } from '@/core/history/history';
import { parseHistory } from '@/core/history/history';
import type { Token } from '@/core/tokens/registry';
import { createJsonStore } from '@/store/jsonStore';
import { memoryDriver } from '@/store/settings/drivers';
import { renderWithTheme } from '@/test/render';
import { swipeToConfirm } from '@/test/swipe';
import { getActivityStore } from '@/wallet/activityStore';
import { release, releaseOwn, reserve, reserveOwn } from '@/wallet/reserved';

/**
 * 2-4 送金の確認 drawn with stand-ins for the wallet, the chain and Face ID (audit M10, the owner's decisions): a send
 * to the same recipient a moment ago is called out and asks Face ID or the PIN whatever the amount; a send no RPC
 * said it has is "not known yet" and never "send again"; one every RPC turned away says why, and only that.
 */
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const TO = '0x00000000000000000000000000000000000000bB' as Address;
const HASH = `0x${'ab'.repeat(32)}` as Hex;
const ETH: Token = { id: 'ethereum:native', network: 'ethereum', symbol: 'ETH', note: '', decimals: 18, mark: 'E' } as Token;

const mockPush = jest.fn();
// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true }), usePreventRemove: () => () => {} }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { activeId: 'a1', accounts: [{ id: 'a1', name: 'アドレス 1', address: '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' }] }, withSigningKey: jest.fn() }),
}));
jest.mock('@/core/accounts/accounts', () => ({ activeAccount: (s: { accounts: { id: string }[] }) => s.accounts[0] }));
const mockAuthorize = jest.fn(async (_q: string, _a?: unknown, _o?: unknown) => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/wallet/a11yGuard', () => ({ ...jest.requireActual('@/wallet/a11yGuard'), useStrictGuard: () => false }));
jest.mock('@/wallet/rpcTrust', () => ({ useRpcDisagreed: () => false }));
jest.mock('@/components/wallet/RpcBadge', () => ({ RpcBadge: () => null }));
jest.mock('@/wallet/useCloseSend', () => ({ useCloseSend: () => jest.fn(), useEndSend: () => jest.fn() }));
jest.mock('@/wallet/sendDraft', () => ({ ...jest.requireActual('@/wallet/sendDraft'), useSendDraft: () => ({ tokenId: 'ethereum:native', to: '0x00000000000000000000000000000000000000bB', amount: 14n * 10n ** 17n }) }));
jest.mock('@/wallet/tokenState', () => ({ findAnyToken: () => ({ id: 'ethereum:native', network: 'ethereum', symbol: 'ETH', note: '', decimals: 18, mark: 'E' }) }));
jest.mock('@/wallet/feeQuote', () => ({ ...jest.requireActual('@/wallet/feeQuote'), guardedQuote: async () => ({ gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 21000n, likelyFee: 21000n }) }));
const mockStores = {
  history: null as unknown as ReturnType<typeof createJsonStore<SendRecord[]>>,
  contacts: null as unknown as ReturnType<typeof createJsonStore<never[]>>,
};
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({}),
  getHistoryStore: () => mockStores.history,
  useNetwork: () => [{ id: 'ethereum', name: 'Ethereum', chain: { id: 1 }, explorer: 'https://etherscan.io', rpcs: [] }, () => {}],
}));
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => mockStores.contacts }));
const mockNeedsAuth = { value: false };
jest.mock('@/wallet/spending', () => ({ needsAuthNow: () => mockNeedsAuth.value, sentAt: () => ({ at: Date.now() }) }));
const mockSendNow = jest.fn();
const mockActivity = { value: [] as TxRecord[] };
jest.mock('@/wallet/txActivity', () => ({ sendNow: (...a: unknown[]) => mockSendNow(...a), useActivity: () => mockActivity.value }));
const mockElsewhere = { value: false };
jest.mock('@/wallet/elsewhere', () => ({ ...jest.requireActual('@/wallet/elsewhere'), useWaitsElsewhere: () => mockElsewhere.value }));
const mockSettle = jest.fn(async (): Promise<string> => 'confirmed');
jest.mock('@/wallet/outcome', () => ({ waitAndSettle: () => mockSettle() }));

const sent = (agoMs: number, over: Partial<SendRecord> = {}): SendRecord => ({
  hash: `0x${'cd'.repeat(32)}`,
  network: 'ethereum',
  tokenId: ETH.id,
  from: ME,
  to: TO,
  amount: (14n * 10n ** 17n).toString(),
  at: Date.now() - agoMs,
  status: 'confirmed',
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockStores.history = createJsonStore(memoryDriver(), 'history.v1', parseHistory);
  mockStores.contacts = createJsonStore(memoryDriver(), 'contacts', () => [] as never[]);
  mockNeedsAuth.value = false;
  mockActivity.value = [];
  mockElsewhere.value = false;
  mockSettle.mockImplementation(async () => 'confirmed');
  mockSendNow.mockImplementation(async (p: { record: (h: Hex) => void }) => {
    p.record(HASH);
    return { id: 'x', hash: HASH, raw: '0x02', nonce: 7, outcome: 'accepted', errors: [] };
  });
});

const open = async () => {
  await renderWithTheme(<ConfirmScreen />);
  await act(async () => {});
};

it('one sent from another phone or wallet still waits: said before the swipe, which still sends (audit C295)', async () => {
  await open();
  expect(screen.queryByTestId('elsewhere-warning')).toBeNull();
  await screen.unmount();
  mockElsewhere.value = true;
  await open();
  expect(screen.getByText('このアドレスから、ほかのスマホやウォレットで送った取引が、まだ終わっていません。それが終わるまで届きません。')).toBeTruthy();
  await swipeToConfirm('スワイプで送る');
  await act(async () => {});
  expect(mockSendNow).toHaveBeenCalledTimes(1);
});

describe('a send to the same recipient a moment ago (audit M10)', () => {
  it('is called out in yellow with when and how much, the swipe says so, and Face ID or the PIN is asked whatever the amount', async () => {
    mockStores.history.update(() => [sent(3 * 60_000 + 5_000)]);
    await open();
    expect(screen.getByTestId('twin-warning')).toBeTruthy();
    expect(screen.getByText('同じ相手に先ほど送金しています。\n（3分前、1.4 ETH）\nよろしいですか？')).toBeTruthy();
    await swipeToConfirm('それでも送る');
    await act(async () => {});
    expect(mockAuthorize).toHaveBeenCalledWith('1.4 ETH を送金します。', undefined, { high: true });
    expect(mockSendNow).toHaveBeenCalledTimes(1);
  });

  it('D155 1: a 「手数料はお店」 signature to this shop it may still send: paying again could pay twice; Face ID or the PIN', async () => {
    mockStores.history.update(() => [sent(3 * 60_000 + 5_000, { kind: 'signed', status: 'confirmed', sponsored: { seq: '0', deadline: '1' } })]);
    await open();
    expect(screen.getByText('このお店に、さっき『手数料はお店』で署名しました。お店がまだ送れます（あと 7 分）。いま払い直すと、2 回払うことになるかもしれません。')).toBeTruthy();
    await swipeToConfirm('それでも送る');
    await act(async () => {});
    expect(mockAuthorize).toHaveBeenCalledWith('1.4 ETH を送金します。', undefined, { high: true });
  });

  it('A4-L72: a 「手数料はお店」 signature for another recipient, or one the shop has sent, is called out with its amount', async () => {
    const other = '0x00000000000000000000000000000000000000cC' as Address;
    const shop = { to: other, kind: 'signed' as const, sponsored: { seq: '0', deadline: '1' } };
    mockStores.history.update(() => [sent(3 * 60_000 + 5_000, shop)]);
    await open();
    expect(screen.getByText('さっき『手数料はお店』で 1.4 ETH の支払いに署名しました。お店がまだ送れます（あと 7 分）。同じ買い物なら、2回払うことになります。')).toBeTruthy();
    await act(async () => mockStores.history.update(() => [sent(3 * 60_000 + 5_000, { ...shop, status: 'replaced' })]));
    expect(screen.getByText('さっき『手数料はお店』で 1.4 ETH を払いました（3分前）。同じ買い物なら、2回払うことになります。')).toBeTruthy();
    await swipeToConfirm('それでも送る');
    await act(async () => {});
    expect(mockAuthorize).toHaveBeenCalledWith('1.4 ETH を送金します。', undefined, { high: true });
  });

  it('A4-L64: one the only endpoint turned away is called out in its own words', async () => {
    mockStores.history.update(() => [sent(60_000, { status: 'failed', oneSaid: true })]);
    await open();
    expect(screen.getByText('さっきの送金は、接続先に断られました。届いていないか確かめてください。')).toBeTruthy();
    await swipeToConfirm('それでも送る');
    await act(async () => {});
    expect(mockAuthorize).toHaveBeenCalledWith('1.4 ETH を送金します。', undefined, { high: true });
  });

  it('A4-L71: one swiped a moment ago whose number is still asked for is called out too, and said to be under way', async () => {
    reserveOwn({ id: 'w', fn: '送金', row: sent(5_000, { hash: '0x', status: 'pending' }) });
    await open();
    expect(screen.getByText(/（1分前、1.4 ETH）/)).toBeTruthy();
    expect(screen.getByText('前の取引が終わってから届きます（進行中 1 件）')).toBeTruthy();
    await act(async () => releaseOwn('w'));
    expect(screen.queryByTestId('twin-warning')).toBeNull();
    expect(screen.queryByTestId('ahead-line')).toBeNull();
  });

  it('C278, J06: a signature given to a site, and a site\'s transaction that waits its turn, count here too: Face ID or the PIN', async () => {
    const until = String(Math.floor(Date.now() / 1000) + 600);
    mockStores.history.update(() => [sent(50 * 60_000, { kind: 'signed', until })]);
    await open();
    expect(screen.getByText(/（50分前、1.4 ETH）/)).toBeTruthy();
    await act(async () => mockStores.history.update(() => []));
    expect(screen.queryByTestId('twin-warning')).toBeNull();
    await act(async () => reserve('site', [sent(5_000, { hash: '0x', status: 'pending' })]));
    expect(screen.getByText(/（1分前、1.4 ETH）/)).toBeTruthy();
    await swipeToConfirm('それでも送る');
    await act(async () => {});
    expect(mockAuthorize).toHaveBeenCalledWith('1.4 ETH を送金します。', undefined, { high: true });
    await act(async () => release('site'));
  });

  it('C326: one sent 45 minutes ago that is still in no block is called out; once it is in one, no more', async () => {
    const record = (state: TxRecord['state']): TxRecord => ({ id: 'a', network: 'ethereum', from: ME, fn: '送金', site: null, at: 1, state, nonce: 7, hashes: [HASH] });
    getActivityStore().update(() => [record('sent')]);
    mockStores.history.update(() => [sent(45 * 60_000, { hash: HASH, status: 'pending' })]);
    await open();
    expect(screen.getByText(/（45分前、1.4 ETH）/)).toBeTruthy();
    await act(async () => void getActivityStore().update(() => [record('done')]));
    expect(screen.queryByTestId('twin-warning')).toBeNull();
  });

  it('C328: a signature the shop may still send is said first, a small send after it below', async () => {
    mockStores.history.update(() => [
      sent(60_000, { hash: `0x${'ee'.repeat(32)}`, amount: (10n ** 16n).toString() }),
      sent(3 * 60_000 + 5_000, { kind: 'signed', sponsored: { seq: '0', deadline: '1' } }),
    ]);
    await open();
    expect(screen.getByText(/^このお店に、さっき『手数料はお店』で署名しました。お店がまだ送れます（あと 7 分）。.*かもしれません。\s+同じ相手に先ほど送金しています。\s+（1分前、0.01 ETH）/)).toBeTruthy();
  });

  it('says 1分前 under a minute', async () => {
    mockStores.history.update(() => [sent(10_000)]);
    await open();
    expect(screen.getByText(/（1分前、1.4 ETH）/)).toBeTruthy();
  });

  it('says nothing when the last one failed, was 30 minutes ago, or went to someone else; then the amount alone decides about Face ID or the PIN', async () => {
    mockStores.history.update(() => [sent(60_000, { status: 'failed' }), sent(31 * 60_000, { hash: `0x${'ee'.repeat(32)}` }), sent(60_000, { hash: `0x${'ff'.repeat(32)}`, to: ME })]);
    await open();
    expect(screen.queryByTestId('twin-warning')).toBeNull();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockSendNow).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when Face ID or the PIN is not given', async () => {
    mockStores.history.update(() => [sent(60_000, { status: 'pending' })]);
    mockAuthorize.mockImplementationOnce(async () => false);
    await open();
    await swipeToConfirm('それでも送る');
    await act(async () => {});
    expect(mockSendNow).not.toHaveBeenCalled();
  });
});

describe('what the screen says after the swipe (audit M10)', () => {
  it('no RPC said it has it: まだ確かめられません at once, with the way to look, and never "send again"', async () => {
    mockSendNow.mockImplementation(async (p: { record: (h: Hex) => void }) => {
      p.record(HASH);
      return { id: 'x', hash: HASH, raw: '0x02', nonce: 7, outcome: 'unknown', errors: [new Error('fetch failed')] };
    });
    mockSettle.mockImplementation(async () => 'pending');
    await open();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(screen.getByText('まだ確かめられません')).toBeTruthy();
    expect(screen.getByText('もう一度送らないでください。届いていることがあります。「くわしく見る」か、少したってからホームの送金の一覧で確かめてください。')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'くわしく見る' })).toBeTruthy();
    expect(screen.queryByText(/もう一度送って/)).toBeNull();
    // It is in the history (counted, and shown on Home) before anything else happens.
    expect(mockStores.history.get()).toMatchObject([{ hash: HASH, status: 'pending' }]);
  });

  it('...and when a block has it after all, says it was sent', async () => {
    mockSendNow.mockImplementation(async (p: { record: (h: Hex) => void }) => {
      p.record(HASH);
      return { id: 'x', hash: HASH, raw: '0x02', nonce: 7, outcome: 'unknown', errors: [] };
    });
    await open();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(screen.getByText('送りました')).toBeTruthy();
  });

  it('C302: in a block, but the phone is full and it cannot be written: 送りました all the same, with the way home', async () => {
    mockSettle.mockImplementation(async () => {
      jest.spyOn(mockStores.history, 'update').mockImplementation(() => {
        throw new Error('database or disk is full');
      });
      return 'confirmed';
    });
    await open();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(screen.getByText('送りました')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ホームへ' })).toBeTruthy();
    expect(mockStores.history.get()).toMatchObject([{ hash: HASH, status: 'pending' }]);
  });

  it('in a block, and failed there: 失敗しました (the word the history uses; 取り消し is the owner\'s own cancel only), and what it cost', async () => {
    mockSettle.mockImplementation(async () => 'failed');
    await open();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(screen.getByText('失敗しました')).toBeTruthy();
    expect(screen.getByText('お金は相手に届いていません。手数料だけかかりました。')).toBeTruthy();
    expect(screen.queryByText(/取り消し/)).toBeNull();
  });

  it('every RPC turned it away: 送れませんでした and the reason only', async () => {
    mockSendNow.mockImplementation(async (p: { record: (h: Hex) => void }) => {
      p.record(HASH);
      return { id: 'x', hash: HASH, raw: '0x02', nonce: 7, outcome: 'refused', errors: [new Error('insufficient funds for gas * price + value')] };
    });
    await open();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(screen.getByText('送れませんでした')).toBeTruthy();
    expect(screen.getByText('手数料をふくめると、残高が足りません。')).toBeTruthy();
    expect(screen.queryByText(/もう一度/)).toBeNull();
  });

  it('stopped before anything went out (no number could be had): says that nothing was sent, and no "send again"', async () => {
    mockSendNow.mockImplementation(async () => {
      throw new Error('HTTP request failed. Details: fetch failed');
    });
    await open();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(screen.getByText('送れませんでした')).toBeTruthy();
    expect(screen.getByText('つながりませんでした。何も送られていません。')).toBeTruthy();
    expect(screen.queryByText(/もう一度/)).toBeNull();
  });
});

describe('the result read aloud (audit A4, C272)', () => {
  const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});

  it('not known yet: the title and 「もう一度送らないでください」 in one', async () => {
    mockSendNow.mockImplementation(async () => ({ id: 'x', hash: HASH, raw: '0x02', nonce: 7, outcome: 'unknown', errors: [] }));
    mockSettle.mockImplementation(async () => 'pending');
    await open();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    const words = said.mock.calls.map(([x]) => x).filter((x) => x.includes('まだ確かめられません'));
    expect(words).toHaveLength(1);
    expect(words[0]).toContain('もう一度送らないでください。');
    expect(screen.getByLabelText(/まだ確かめられません[^]*もう一度送らないでください/)).toBeTruthy();
  });

  it('taking long: said once, with the title; the sentence below is only seen (J36)', async () => {
    mockSettle.mockImplementation(async () => 'pending');
    await open();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(screen.getByLabelText(/送信しました[^]*完了まで少し時間がかかっています/)).toBeTruthy();
    expect(screen.getByText(/完了まで少し時間がかかっています/, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText(/完了まで少し時間がかかっています/, { includeHiddenElements: false })).toBeNull();
  });

  it.each([
    ['confirmed', '送りました'],
    ['failed', '失敗しました'],
  ])('in a block (%s): left to the notice of its end, not said twice', async (outcome, title) => {
    mockSettle.mockImplementation(async () => outcome);
    await open();
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(screen.getByText(title)).toBeTruthy();
    expect(said.mock.calls.some(([x]) => x.includes(title))).toBe(false);
  });
});

it('C324 (audit 4): the card of the amount grows with its text, the currency is never pushed out of it', async () => {
  await open();
  const card = StyleSheet.flatten(screen.getByText('1.4').parent!.props.style as ViewStyle)!;
  expect(card.height).toBeUndefined();
  expect(card.minHeight).toBe(196);
  // Nor is the sender's address held to one line, which cut its end with large text (J34).
  expect(screen.getByText('アドレス 1　0x7E5F ・・ 5Bdf').props.numberOfLines).toBeUndefined();
});

it.each([
  ['unknown', 'まだ確かめられません'],
  ['accepted', '送信しました'],
])('J35: the result (%s) scrolls where large text needs more than there is; its buttons stand below it', async (outcome, title) => {
  mockSendNow.mockImplementation(async () => ({ id: 'x', hash: HASH, raw: '0x02', nonce: 7, outcome, errors: [] }));
  mockSettle.mockImplementation(async () => 'pending');
  await open();
  await swipeToConfirm('スワイプで送る');
  await act(async () => {});
  const page = screen.getByTestId('send-result');
  expect(StyleSheet.flatten(page.props.contentContainerStyle as ViewStyle)).toMatchObject({ flexGrow: 1, justifyContent: 'center' });
  expect(within(page).getByText(title)).toBeTruthy();
  expect(within(page).queryByText('ホームへ')).toBeNull();
});

it.each([
  [320, 568, 1, false],
  [360, 640, 1, true],
  [390, 844, 1, true],
  [390, 844, 2.143, false],
])('J35: on %d × %d with text at %d the mark over 「まだ確かめられません」 stands only where the words have room below it: %s', async (width, height, fontScale, mark) => {
  const was = Dimensions.get('window');
  Dimensions.set({ window: { width, height, scale: 3, fontScale }, screen: { width, height, scale: 3, fontScale } });
  mockSendNow.mockImplementation(async () => ({ id: 'x', hash: HASH, raw: '0x02', nonce: 7, outcome: 'unknown', errors: [] }));
  mockSettle.mockImplementation(async () => 'pending');
  await open();
  await swipeToConfirm('スワイプで送る');
  await act(async () => {});
  expect(screen.getByText('まだ確かめられません')).toBeTruthy();
  expect(!!screen.queryByTestId('result-mark')).toBe(mark);
  await screen.unmount();
  Dimensions.set({ window: was, screen: was });
});

describe('something of this account already out on this network', () => {
  const rec = (p: Partial<TxRecord> & { id: string }): TxRecord => ({ network: 'ethereum', from: ME, fn: '送金', site: null, at: 1, state: 'sent', nonce: 7, hashes: [HASH], ...p });

  it('says, before the swipe, that this one goes after them, with the way to 2-5 履歴', async () => {
    mockActivity.value = [
      rec({ id: 'a', kind: 'send' }),
      rec({ id: 'b', nonce: 8, kind: 'site', site: 'example.org', delivery: 'unknown' }),
      // Not out: waiting its turn in the app, finished, on another network, of another account.
      rec({ id: 'w', state: 'waiting', nonce: undefined, hashes: [] }),
      rec({ id: 'd', state: 'done' }),
      rec({ id: 'p', network: 'polygon' }),
      rec({ id: 'o', from: TO }),
    ];
    await open();
    expect(screen.getByText('前の取引が終わってから届きます（進行中 2 件）')).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: '見る' }));
    expect(mockPush).toHaveBeenCalledWith('/history');
    // It does not hold this send back: the swipe is there as ever.
    await swipeToConfirm('スワイプで送る');
    await act(async () => {});
    expect(mockSendNow).toHaveBeenCalledTimes(1);
  });

  it('says nothing when nothing is out', async () => {
    mockActivity.value = [rec({ id: 'w', state: 'waiting', nonce: undefined, hashes: [] })];
    await open();
    expect(screen.queryByTestId('ahead-line')).toBeNull();
  });

  it('comes with the warning about the same recipient, not in its place', async () => {
    mockActivity.value = [rec({ id: 'a' })];
    mockStores.history.update(() => [sent(2 * 60_000, { status: 'pending' })]);
    await open();
    expect(screen.getByTestId('twin-warning')).toBeTruthy();
    expect(screen.getByText('前の取引が終わってから届きます（進行中 1 件）')).toBeTruthy();
  });
});
