/**
 * A Permit2 signature for several tokens on the sheet: one without a limit among them is said (audit A4-L47), and a
 * first token that cannot be read does not take the place of the others (audit A4-L55). A site orders the list as it
 * likes.
 */
import { act, screen } from '@testing-library/react-native';
import { getAddress, type Address } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTypedData } from '@/core/decode/decode';
import { renderWithTheme } from '@/test/render';
import { typesOf } from '@/test/signatures';

import { RequestSheet } from '../RequestSheet';

jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:USDC', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', decimals: 6 },
  ],
}));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => [] }),
}));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [], opinions: () => [] }));

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const SPENDER = getAddress('0x4444444444444444444444444444444444444444');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const USDC = getAddress('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
const NOTHING = getAddress('0x0000000000000000000000000000000000c0ffee');
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
const ALL = 2n ** 160n - 1n;

type Row = [Address, bigint];
const batch = (rows: Row[]) => ({
  types: typesOf('PermitBatch'),
  domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
  primaryType: 'PermitBatch',
  message: { details: rows.map(([token, amount]) => ({ token, amount: amount.toString(), expiration: '1999999999', nonce: '0' })), spender: SPENDER, sigDeadline: '1999999999' },
});
const once = (rows: Row[]) => ({
  types: typesOf('PermitBatchTransferFrom'),
  domain: { name: 'Permit2', chainId: 1, verifyingContract: PERMIT2 },
  primaryType: 'PermitBatchTransferFrom',
  message: { permitted: rows.map(([token, amount]) => ({ token, amount: amount.toString() })), spender: SPENDER, nonce: '0', deadline: '1999999999' },
});
/** A Permit for nothing (EIP-2612), which takes back what was allowed. */
const takeBack = (token: Address) => ({
  domain: { name: 'Token', version: '1', chainId: 1, verifyingContract: token },
  types: typesOf('Permit'),
  primaryType: 'Permit',
  message: { owner: ME, spender: SPENDER, value: '0', nonce: '0', deadline: '1999999999' },
});

async function show(typed: object) {
  await renderWithTheme(
    <RequestSheet
      request={{ kind: 'sign', host: 'app.example', self: ME, decoded: decodeTypedData(typed), isTransaction: false, fee: null, feeSymbol: 'ETH' }}
      requestKey={1}
      network={NETWORKS.ethereum}
      onApprove={() => {}}
      onReject={() => {}}
    />,
  );
  await act(async () => {});
}

// (How many of them, and that a take-back is one, the title says: the box no more, by the owner's rule D3 of 2026-12-23.)
const SEVERAL = '相手は、この署名を使ってそれぞれを引き出すことができるようになります（「くわしく見る」に全部あります）。よく知らないサイトなら、ことわってください。';
// Which of them has no limit, with what there is of it now (D8 of 2026-12-24: 「中に、無制限のものがあります。」 said no more).
const noLimit = (later = 'これから') => `全部を引き出せるようになる：JPYC（残高は分かりません）。${later}入る分も同じです。`;
const NOT_READ = '中に、名前や量を読めないトークンがあります。';
const isRed = () => expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();

describe('A4-L47: a token without a limit among several', () => {
  it.each<[string, object, string]>([
    ['an allowance (PermitBatch)', batch([[USDC, 5_000_000n], [JPYC, ALL]]), 'これから'],
    ['a transfer taken once (PermitBatchTransferFrom)', once([[USDC, 5_000_000n], [JPYC, ALL]]), 'その時までに'],
  ])('%s: the red sheet says so', async (_name, typed, later) => {
    await show(typed);
    expect(screen.getByText('2 種類のトークン')).toBeTruthy();
    expect(screen.getByText(SEVERAL)).toBeTruthy();
    expect(screen.getByText(noLimit(later))).toBeTruthy();
    expect(screen.getByText('引き出せるようになる量：5 USDC')).toBeTruthy();
    isRed();
  });

  it('every one with an amount: as it was', async () => {
    await show(batch([[USDC, 5_000_000n], [JPYC, 10n ** 18n]]));
    expect(screen.getByText(SEVERAL)).toBeTruthy();
    expect(screen.queryByText(/無制限|全部を動かせる/)).toBeNull();
  });
});

describe('A4-L55: a first token that cannot be read', () => {
  it('the title and the warning are those of the whole batch, and it stays red', async () => {
    await show(batch([[NOTHING, 1n], [JPYC, ALL]]));
    expect(screen.getByText('2 種類のトークン')).toBeTruthy();
    expect(screen.queryByText('読めないトークン')).toBeNull();
    expect(screen.getByText(SEVERAL)).toBeTruthy();
    expect(screen.getByText(noLimit())).toBeTruthy();
    // That one of them cannot be read is said once, below what is known of the others (it was above them too).
    expect(screen.getAllByText(/名前や(?:桁|量)を読めない/).map((x) => x.props.children)).toEqual([NOT_READ]);
    isRed();
  });

  it('alone, it is spoken of as before', async () => {
    await show(batch([[NOTHING, 1n]]));
    expect(screen.getByText('読めないトークン')).toBeTruthy();
    expect(screen.getByText(/トークンの名前や桁が読めないので、いくらかは分かりません/)).toBeTruthy();
    isRed();
  });

  it('a take-back of its allowance is called one, with why the sheet is red', async () => {
    await show(takeBack(NOTHING));
    expect(screen.getByText('読めないトークン の許可を取り消す')).toBeTruthy();
    expect(screen.queryByText('読めないトークン')).toBeNull();
    expect(screen.getByText(/^このコントラクトからは、トークンの名前や桁が読めません。/)).toBeTruthy();
    isRed();
  });
});
