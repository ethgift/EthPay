/**
 * What is compared letter by letter has the sheet's whole width: a site's name on the connect and notify sheets (audit
 * A4-C270), the address of who receives (audit A4-C271). And くわしく見る does not say again who, or which site, stands
 * on the sheet already (audit A4-J22).
 */
import { fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { encodeFunctionData, erc20Abi, getAddress } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeMessage, decodeTransaction, type Decoded } from '@/core/decode/decode';
import { renderWithTheme } from '@/test/render';

import { RequestSheet, type SheetRequest } from '../RequestSheet';
import { SiteName } from '../SiteName';

const mockSources = { contacts: [], history: [], own: [] };
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => [] }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockSources.contacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
const mockListed = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [{ id: 'ethereum:JPYC', address: mockListed, symbol: 'JPYC', decimals: 18 }] }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }), getHistoryStore: () => ({ get: () => [] }) }));

// Public development addresses and a made-up one, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const JPYC = getAddress(mockListed);
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const show = (request: SheetRequest) => renderWithTheme(<RequestSheet request={request} requestKey={1} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />);
const sign = (decoded: Decoded, isTransaction = true): SheetRequest => ({ kind: 'sign', host: 'app.example', self: ME, decoded, isTransaction, fee: isTransaction ? fee : null, feeSymbol: 'ETH' });
/** The parents of a text, up to the sheet's own box, that lay their children side by side. */
const besides = (n: { parent: unknown } | null) => {
  let count = 0;
  for (let p = (n?.parent ?? null) as { props: { style?: unknown; testID?: string }; parent: never } | null; p && p.props.testID !== 'request-box'; p = p.parent) {
    if ((StyleSheet.flatten(p.props.style as never) as { flexDirection?: string } | undefined)?.flexDirection === 'row') count++;
  }
  return count;
};
const LONG = 'app-pancakeswap.finance';

describe('A4-C270: the name of the site on the connect and notify sheets', () => {
  it.each<[string, SheetRequest]>([
    ['connect', { kind: 'connect', host: LONG, accountName: 'メイン' } as SheetRequest],
    ['notify', { kind: 'notify', host: LONG } as SheetRequest],
  ])('%s: beside nothing, never cut, and no line ends at its hyphen', async (_name, request) => {
    await show(request);
    const name = screen.getByTestId('site-registrable');
    expect(besides(name as never)).toBe(0);
    expect(name.props.numberOfLines).toBeUndefined();
    expect(name).toHaveTextContent('app-\u2060pancakeswap.finance');
    expect(screen.getByLabelText(LONG)).toBeTruthy();
  });

  it('elsewhere: one line, as before', async () => {
    await renderWithTheme(<SiteName site={LONG} />);
    const name = screen.getByTestId('site-registrable');
    expect(name.props.numberOfLines).toBe(1);
    expect(name).toHaveTextContent(LONG);
  });
});

describe('A4-C271: the address of who receives stands below its label', () => {
  it.each<[string, Decoded, string]>([
    ['a send to someone new', decodeTransaction({ to: THIEF, value: 10n ** 18n }), '送り先'],
    ['a payout to someone else', { kind: 'contract-call', to: JPYC, value: 0n, selector: '0x12345678', redFlag: 'payee', payee: THIEF }, '受け取り先'],
  ])('%s', async (_name, decoded, label) => {
    await show(sign(decoded));
    expect(besides(screen.getByText(label) as never)).toBe(0);
    expect(besides(screen.getByLabelText(THIEF) as never)).toBe(0);
  });
});

describe('A4-J22: くわしく見る does not say again what stands on the sheet', () => {
  it('a token sent to someone new: the token, not who, who is whole above', async () => {
    await show(sign(decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [THIEF, 10n ** 18n] }) })));
    await fireEvent.press(await screen.findByText('くわしく見る'));
    expect(screen.getByText(JPYC)).toBeTruthy();
    expect(screen.queryByText('相手')).toBeNull();
    expect(screen.queryByText(THIEF)).toBeNull();
    expect(screen.getAllByLabelText(THIEF)).toHaveLength(1);
  });

  it('coin sent to someone new: nothing is left to open', async () => {
    await show(sign(decodeTransaction({ to: THIEF, value: 10n ** 18n })));
    expect(screen.getByLabelText(THIEF)).toBeTruthy();
    expect(screen.queryByText('くわしく見る')).toBeNull();
  });

  it('a call: the contract called is nowhere else, and stays', async () => {
    await show(sign(decodeTransaction({ to: THIEF, data: '0x12345678' })));
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText(THIEF)).toBeTruthy();
  });

  it('a sign-in to this site: as before', async () => {
    const text = `app.example wants you to sign in with your Ethereum account:\n${ME}\n\nSign in.\n\nURI: https://app.example\nVersion: 1\nChain ID: 1\nNonce: abcdEFGH1234\nIssued At: 2026-12-12T00:00:00Z`;
    await show(sign(decodeMessage(text, 'https://app.example', ME), false));
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText('ログイン先')).toBeTruthy();
  });
});
