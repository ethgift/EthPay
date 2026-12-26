/**
 * Audit R2-L5: the sign sheet did not say which account signs, and the browser signs with the account the site is
 * connected to, which may not be the one in use elsewhere in the app.
 */
import { screen } from '@testing-library/react-native';

import { NETWORKS } from '@/core/chain/networks';
import { decodeMessage, decodeTransaction } from '@/core/decode/decode';
import { renderWithTheme } from '@/test/render';

import { RequestSheet, type SheetRequest } from '../RequestSheet';

// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
  getLimitsStore: () => ({ get: () => ({}) }),
}));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }) }));

const SAVINGS = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const signer = (inUse?: string) => ({ name: '貯金', address: SAVINGS as `0x${string}`, icon: 'star' as const, color: 'green' as const, inUse });
const message = (inUse?: string): SheetRequest => ({
  kind: 'sign',
  host: 'app.example',
  decoded: decodeMessage('0x68656c6c6f', 'https://app.example'),
  isTransaction: false,
  fee: null,
  feeSymbol: '',
  signer: signer(inUse),
});
const send = (inUse?: string): SheetRequest => ({
  kind: 'sign',
  host: 'app.example',
  decoded: decodeTransaction({ to: '0x000000000000000000000000000000000000dEaD', value: 1n }),
  isTransaction: true,
  fee,
  feeSymbol: 'ETH',
  signer: signer(inUse),
});
const show = (r: SheetRequest) => renderWithTheme(<RequestSheet request={r} requestKey={1} network={NETWORKS.local} onApprove={() => {}} onReject={() => {}} />);

describe('R2-L5: the sheet says which account signs', () => {
  it("names the account, with its mark and short address; nothing more when it is the one in use", async () => {
    await show(message());
    expect(screen.getByText('貯金')).toBeTruthy();
    expect(screen.getByText('0x3C44 ・・ 93BC')).toBeTruthy();
    expect(screen.getByLabelText('署名するアドレス、貯金、0x3C44…93BC')).toBeTruthy();
    expect(screen.queryByText(/使用中の/)).toBeNull();
  });

  it('says plainly when a signature is not made with the account in use', async () => {
    await show(message('メイン'));
    expect(screen.getByText('この署名は「貯金」でします。使用中の「メイン」ではありません。')).toBeTruthy();
  });

  it('says plainly when a transaction is paid from another account than the one in use', async () => {
    await show(send('メイン'));
    expect(screen.getByLabelText('払うアドレス、貯金、0x3C44…93BC')).toBeTruthy();
    expect(screen.getByText('この依頼は「貯金」から払います。使用中の「メイン」ではありません。')).toBeTruthy();
  });
});
