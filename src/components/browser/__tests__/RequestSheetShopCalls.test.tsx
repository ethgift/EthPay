/**
 * Audit L17: what the sheet says for a site's call that changes where a shop's money goes, hands a contract to
 * someone else, or does anything to a shop of this wallet's: red, ことわる first, and named for what it does.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { asSelfCall, decodeTransaction, setOwnShopCheck, type Decoded } from '@/core/decode/decode';
import { setLanguage } from '@/i18n';
import { renderWithTheme } from '@/test/render';

import { RequestSheet, type SheetRequest } from '../RequestSheet';

// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockNone: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => mockNone }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: () => Promise.reject(new Error('revert')) }) }));

const SHOP = getAddress('0x1111111111111111111111111111111111111111');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi(['function setPayout(address)', 'function transferOwnership(address)', 'function setTill(uint32,address)']);

async function show(decoded: Decoded) {
  const r: Extract<SheetRequest, { kind: 'sign' }> = { kind: 'sign', host: 'evil.example', decoded, isTransaction: true, fee, feeSymbol: 'ETH' };
  await renderWithTheme(<RequestSheet request={r} network={NETWORKS.ethereum} onApprove={jest.fn()} onReject={() => {}} />);
}
const refuseFirst = () => expect(screen.getAllByText(/ことわる|スワイプで/)[0].props.children).toBe('ことわる');

afterEach(() => setOwnShopCheck(null));

it('setPayout says it changes where the money goes', async () => {
  await show(decodeTransaction({ to: SHOP, data: encodeFunctionData({ abi, functionName: 'setPayout', args: [ATTACKER] }) }));
  expect(screen.getByText('お金の届け先')).toBeTruthy();
  expect(screen.getByText(/これから入るお金が、ほかのアドレスに行くようになります/)).toBeTruthy();
  refuseFirst();
});

it('transferOwnership says it changes the owner', async () => {
  await show(decodeTransaction({ to: SHOP, data: encodeFunctionData({ abi, functionName: 'transferOwnership', args: [ATTACKER] }) }));
  expect(screen.getByText('持ち主')).toBeTruthy();
  expect(screen.getByText(/中のお金も、新しい持ち主が動かせるようになります/)).toBeTruthy();
  refuseFirst();
});

it('any other call to a shop of this wallet says it is your shop', async () => {
  setOwnShopCheck((to) => to === SHOP);
  await show(decodeTransaction({ to: SHOP, data: encodeFunctionData({ abi, functionName: 'setTill', args: [2, ATTACKER] }) }));
  expect(screen.getByText('あなたのお店')).toBeTruthy();
  expect(screen.getByText(/お店の設定は、お店の画面から変えます/)).toBeTruthy();
  refuseFirst();
});

/**
 * A4-M2 (2026-12-23): the coin that goes with such a call. The site picks the function, so it could take the one line
 * that says how much leaves off the sheet: 5 ETH sent with transferOwnership read letter for letter as with none.
 */
describe('A4-M2: the coin going out with these calls', () => {
  const E18 = 10n ** 18n;
  const more = parseAbi(['function acceptOwnership()', 'function renounceOwnership()', 'function acceptPayout()']);
  const CALLS: [string, () => Decoded][] = [
    ['setPayout', () => decodeTransaction({ to: SHOP, value: 5n * E18, data: encodeFunctionData({ abi, functionName: 'setPayout', args: [ATTACKER] }) })],
    ['acceptPayout', () => decodeTransaction({ to: SHOP, value: 5n * E18, data: encodeFunctionData({ abi: more, functionName: 'acceptPayout' }) })],
    ['transferOwnership', () => decodeTransaction({ to: SHOP, value: 5n * E18, data: encodeFunctionData({ abi, functionName: 'transferOwnership', args: [ATTACKER] }) })],
    ['acceptOwnership', () => decodeTransaction({ to: SHOP, value: 5n * E18, data: encodeFunctionData({ abi: more, functionName: 'acceptOwnership' }) })],
    ['renounceOwnership', () => decodeTransaction({ to: SHOP, value: 5n * E18, data: encodeFunctionData({ abi: more, functionName: 'renounceOwnership' }) })],
    [
      'a call to a shop of this wallet',
      () => {
        setOwnShopCheck((to) => to === SHOP);
        return decodeTransaction({ to: SHOP, value: 5n * E18, data: encodeFunctionData({ abi, functionName: 'setTill', args: [2, ATTACKER] }) });
      },
    ],
    ['a call to the signing account', () => asSelfCall(decodeTransaction({ to: SHOP, value: 5n * E18, data: '0x12345678' }), false)],
  ];
  const openDetails = () => act(async () => void fireEvent.press(screen.getByText(/^くわしく見る/)));

  it.each(CALLS)('%s: how much leaves is the first thing the warning says, and is there once (D3, D8 of 2026-12-24)', async (_name, build) => {
    const decoded = build();
    expect(decoded).toMatchObject({ kind: 'contract-call', value: 5n * E18, redFlag: expect.any(String) });
    await show(decoded);
    expect(screen.getByText(/^5 ETH も出ていきます。\S/)).toBeTruthy();
    refuseFirst();
    await openDetails();
    expect(screen.getAllByText(/5 ETH/)).toHaveLength(1);
    expect(screen.queryByText('送る額')).toBeNull();
  });

  it.each(CALLS)('%s with no coin: as before, no such sentence or row', async (_name, build) => {
    const decoded = { ...build(), value: 0n } as Decoded;
    await show(decoded);
    expect(screen.queryByText(/も出ていきます/)).toBeNull();
    await openDetails();
    expect(screen.queryByText('送る額')).toBeNull();
  });

  it('a row holds the exact amount where the sheet had to cut it, whatever the call', async () => {
    await show(decodeTransaction({ to: SHOP, value: 1_234_567_890_123_456_789n, data: '0x12345678' }));
    await openDetails();
    expect(screen.getByText('1.234567890123456789 ETH')).toBeTruthy();
  });

  it('in English the sentences are set apart', async () => {
    await act(async () => setLanguage('en'));
    await show(CALLS[2][1]());
    expect(screen.getByText(/^Also goes out: 5 ETH\. \S/)).toBeTruthy();
    await act(async () => setLanguage('ja'));
  });
});
