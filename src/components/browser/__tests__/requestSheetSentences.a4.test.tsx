/**
 * The sheet's warning when it is made of several sentences (audit A4-M1): a multicall with a call the app does not read
 * says so, as that call alone does, and the sentences are set apart as each language does (a space in English, none in
 * Japanese and Chinese).
 */
import { act, screen } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, type Decoded } from '@/core/decode/decode';
import { setLanguage, type Language } from '@/i18n';
import { renderWithTheme } from '@/test/render';

import { RequestSheet, type SheetRequest } from '../RequestSheet';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [{ id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 }] }));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => [] }),
}));

const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const SPENDER = getAddress('0x4444444444444444444444444444444444444444');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const E18 = 10n ** 18n;
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi(['function approve(address,uint256)', 'function multicall(bytes[] data)']);
const approve = encodeFunctionData({ abi, functionName: 'approve', args: [SPENDER, 5n * E18] });
const multicall = (calls: Hex[]) => encodeFunctionData({ abi, functionName: 'multicall', args: [calls] });
const NOT_READ = '0x12345678' as Hex;

async function show(decoded: Decoded, language: Language = 'ja') {
  await act(async () => setLanguage(language));
  const r: SheetRequest = { kind: 'sign', host: 'app.example', self: ME, decoded, isTransaction: true, fee, feeSymbol: 'ETH' };
  await renderWithTheme(<RequestSheet request={r} requestKey={1} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />);
  await act(async () => {});
}
afterEach(() => act(async () => setLanguage('ja')));

describe('A4-M1: a multicall with a call the app does not read', () => {
  it.each<[string, number, Hex]>([
    ['one of its calls', 2, multicall([approve, NOT_READ])],
    // Counted all the way in (audit A4-L52).
    ['one deeper in', 3, multicall([approve, multicall([approve, NOT_READ])])],
  ])('%s: the sentence of a call not read, and how many in the title alone', async (_name, n, data) => {
    await show(decodeTransaction({ to: JPYC, data }));
    expect(screen.getAllByText(new RegExp(`${n} 件の操作`))).toHaveLength(1);
    expect(screen.getByText(`それぞれの中身は「くわしく見る」にあります。中身をすべては読み解けない操作です。よく知っているサイトのときだけ実行してください。`)).toBeTruthy();
  });

  it('every call read: only where each is told', async () => {
    await show(decodeTransaction({ to: JPYC, data: multicall([approve, approve]) }));
    expect(screen.getByText('それぞれの中身は「くわしく見る」にあります。')).toBeTruthy();
  });

  it.each<[Language, string]>([
    ['en', 'Runs 2 actions at once (all listed under “See details”). This action can’t be fully read. Only run it on sites you know well.'],
    ['zh-Hant', '將一併執行 2 項操作（全部列在「查看詳情」）。這是無法完全解讀內容的操作。請只在你熟悉的網站執行。'],
  ])('in %s, with coin going out: that is in the title, and not said again (D3, D8 of 2026-12-24)', async (language, text) => {
    await show(decodeTransaction({ to: JPYC, value: E18, data: multicall([approve, NOT_READ]) }), language);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getAllByText(/(^|[^\d.])1 ETH/)).toHaveLength(1);
  });
});
