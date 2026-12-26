/**
 * The request sheet's rows and words changed by the owner's decisions of 2026-12-13 (signing lane):
 * - D96 (A2-M3): くわしく見る had a 量 row for every Permit; since D24 (2026-12-25) only where the sheet cannot say how much.
 * - D112 ② ③ (A2-L47): くわしく見る names the network of a Permit and of a send by signature (「どのネットワークでも使える
 *   署名です」 when it names none), and a meta-transaction's send of a listed token says how much.
 * - D114 (A2-L22): a meta-transaction's send gets the recipient row and the look-alike comparison of a send.
 */
import { fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, erc20Abi, getAddress, numberToHex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import type { Contact } from '@/core/contacts/contacts';
import { decodeTypedData, type Decoded } from '@/core/decode/decode';
import { renderWithTheme } from '@/test/render';

import { LOOKALIKE_LINE } from '@/components/wallet/RecipientNote';
import { recipientRisk } from '@/wallet/requestFlow';

import { RequestSheet, type SheetRequest } from '../RequestSheet';

// What the owner knows (audit M16): set by a case; the same objects on every render, as a store gives them.
const mockSources = { contacts: [] as Contact[], history: [], own: [] as { address: `0x${string}`; name?: string }[] };
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => [] }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockSources.contacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [{ id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 }],
}));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: () => new Promise(() => {}) }), getHistoryStore: () => ({ get: () => [] }) }));
jest.mock('@/wallet/opinions', () => ({ publicOpinions: () => [] }));

// Public development addresses (Hardhat/Foundry) and made-up ones, no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const SPENDER = getAddress('0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };

const PERMIT_FIELDS = [
  { name: 'owner', type: 'address' },
  { name: 'spender', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint256' },
];
const permit = (value: bigint, domain: Record<string, unknown> = { name: 'JPY Coin', chainId: 1, verifyingContract: JPYC }) =>
  decodeTypedData({ types: { Permit: PERMIT_FIELDS }, primaryType: 'Permit', domain, message: { owner: ME, spender: SPENDER, value: value.toString(), nonce: '0', deadline: '9999999999' } });

const sign = (decoded: Decoded, isTransaction = false): SheetRequest => ({ kind: 'sign', host: 'evil.example', decoded, isTransaction, fee: isTransaction ? fee : null, feeSymbol: 'ETH', self: ME });
const show = async (r: SheetRequest) => await renderWithTheme(<RequestSheet request={r} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} connected />);
const details = () => fireEvent.press(screen.getByText(/^くわしく見る/));

beforeEach(() => {
  mockSources.contacts = [];
  mockSources.own = [];
});

describe('D24: くわしく見る has a 量 row for a Permit only where the sheet cannot say how much', () => {
  it.each([
    ['everything', 2n ** 256n - 1n, 'JPYC 全部'],
    ['an amount', 1500n * 10n ** 18n, '1,500 JPYC'],
  ])('%s: in the title, and not there', async (_name, value, said) => {
    await show(sign(permit(value)));
    await screen.findByText(said);
    details();
    expect(await screen.findByText('署名を使える期限')).toBeTruthy();
    expect(screen.queryByText('量')).toBeNull();
    expect(screen.queryByText(/無制限|1500000000000000000000/)).toBeNull();
  });

  // (Nothing answers what this contract is.)
  it('a token that is not read: as sent', async () => {
    await show(sign(permit(1500n * 10n ** 18n, { name: 'X', chainId: 1, verifyingContract: SPENDER })));
    details();
    expect(await screen.findByText('量')).toBeTruthy();
    expect(screen.getByText('1500000000000000000000')).toBeTruthy();
  });
});

const EIP3009 = ['from', 'to', 'value', 'validAfter', 'validBefore'].map((name) => ({ name, type: name === 'from' || name === 'to' ? 'address' : 'uint256' }));
const signedSend = (domain: Record<string, unknown>) =>
  decodeTypedData(
    {
      types: { TransferWithAuthorization: [...EIP3009, { name: 'nonce', type: 'bytes32' }] },
      primaryType: 'TransferWithAuthorization',
      domain: { name: 'JPY Coin', verifyingContract: JPYC, ...domain },
      message: { from: ME, to: SPENDER, value: (5n * 10n ** 18n).toString(), validAfter: '0', validBefore: '9999999999', nonce: `0x${'00'.repeat(32)}` },
    },
    { self: ME },
  );
const META = [
  { name: 'nonce', type: 'uint256' },
  { name: 'from', type: 'address' },
  { name: 'functionSignature', type: 'bytes' },
];
const metaTx = (token: string, domain: Record<string, unknown>) =>
  decodeTypedData({
    types: { MetaTransaction: META },
    primaryType: 'MetaTransaction',
    domain: { name: 'T', version: '1', verifyingContract: token, ...domain },
    message: { nonce: '0', from: ME, functionSignature: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [SPENDER, 1000n * 10n ** 18n] }) },
  });

describe('D112 ②: くわしく見る names the network', () => {
  it('a Permit for this network: its name', async () => {
    await show(sign(permit(1n)));
    await screen.findByText('< 0.000001 JPYC');
    details();
    expect(await screen.findByText('ネットワーク')).toBeTruthy();
    expect(screen.getByText('Ethereum')).toBeTruthy();
  });

  it('a Permit that names no network: one that can be used on any', async () => {
    await show(sign(permit(1n, { name: 'JPY Coin', verifyingContract: JPYC })));
    await screen.findByText('< 0.000001 JPYC');
    details();
    expect(await screen.findByText('どのネットワークでも使える署名です')).toBeTruthy();
  });

  it('a send by signature: named, or said to be usable anywhere', async () => {
    await show(sign(signedSend({ chainId: 1 })));
    await screen.findByText('5 JPYC');
    details();
    expect(await screen.findByText('Ethereum')).toBeTruthy();
  });

  it('a send by signature that names none', async () => {
    await show(sign(signedSend({})));
    await screen.findByText('5 JPYC');
    details();
    expect(await screen.findByText('どのネットワークでも使える署名です')).toBeTruthy();
  });

  it('a meta-transaction whose salt names this network: its name', async () => {
    await show(sign(metaTx(JPYC, { salt: numberToHex(1n, { size: 32 }) })));
    await screen.findByText('あなたの代わりの操作');
    details();
    expect(await screen.findByText('Ethereum')).toBeTruthy();
  });
});

describe("D112 ③: a meta-transaction's send of a listed token says how much", () => {
  // (Whom it goes to is whole above: the same address is not on the sheet twice, the owner's decision D3 of 2026-12-24.)
  it('JPYC: the amount', async () => {
    await show(sign(metaTx(JPYC, { chainId: 1 })));
    expect(await screen.findByText('署名すると、ほかの人があなたの名前で、次の操作を実行できます：1,000 JPYC を 上の送り先 に送る')).toBeTruthy();
  });

  it('a token the wallet does not list: as before', async () => {
    const other = getAddress('0x00000000000000000000000000000000000a11ce');
    await show(sign(metaTx(other, { chainId: 1 })));
    expect(await screen.findByText('署名すると、ほかの人があなたの名前で、次の操作を実行できます：トークン（0x0000 ・・ 11cE）を 上の送り先 に送る')).toBeTruthy();
  });
});

const contact = (address: string, name: string): Contact => ({ id: name, address: getAddress(address), name, icon: 'user', color: 'blue', trusted: false, createdAt: 0 });

describe("D114: a meta-transaction's send is weighed as a send", () => {
  it('to someone not known: the whole address and the first-time line', async () => {
    await show(sign(metaTx(JPYC, { chainId: 1 })));
    await screen.findByText('あなたの代わりの操作');
    expect(screen.getByText('0x3C44 CdDd B6a9 00fa 2b58')).toBeTruthy();
    expect(screen.getByText('5dd2 99e0 3d12 FA42 93BC')).toBeTruthy();
    expect(screen.getByText('はじめて送る相手です。アドレス全体を、相手が見せているものと一文字ずつ比べてください。')).toBeTruthy();
  });

  it('to an address that looks like a contact: the look-alike warning', async () => {
    mockSources.contacts = [contact(`0x3C44${'0'.repeat(32)}93BC`, 'ともだち')];
    await show(sign(metaTx(JPYC, { chainId: 1 })));
    await screen.findByText('あなたの代わりの操作');
    // The look-alike warning as the money lane words it since D126 (it takes neither side).
    expect(screen.getByText(LOOKALIKE_LINE)).toBeTruthy();
    expect(screen.getByText('アドレス帳の「ともだち」')).toBeTruthy();
  });

  it('the request flow weighs it the same', () => {
    const d = metaTx(JPYC, { chainId: 1 });
    expect(recipientRisk(d, { contacts: [], history: [], own: [] })).toBe('first');
    expect(recipientRisk(d, { contacts: [contact(`0x3C44${'0'.repeat(32)}93BC`, 'x')], history: [], own: [] })).toBe('lookalike');
    expect(recipientRisk(d, { contacts: [contact(SPENDER, 'x')], history: [], own: [] })).toBe('known');
  });

  it('to a contact: as before, no row', async () => {
    mockSources.contacts = [contact(SPENDER, 'ともだち')];
    await show(sign(metaTx(JPYC, { chainId: 1 })));
    await screen.findByText('あなたの代わりの操作');
    expect(screen.queryByText('0x3C44 CdDd B6a9 00fa 2b58')).toBeNull();
    expect(screen.queryByText(/はじめて送る相手です/)).toBeNull();
    expect(screen.queryByText(LOOKALIKE_LINE)).toBeNull();
  });
});

describe('D100, D101: a payout to someone else', () => {
  const VAULT = getAddress('0x83F20F44975D03b1b09e64809B757c47f942BEeA');
  const payout: Decoded = { kind: 'contract-call', to: VAULT, value: 0n, selector: '0xba087652', redFlag: 'payee', payee: SPENDER, shares: 1n };

  it('red, 「受け取り先があなたではありません」, its recipient shown whole', async () => {
    await show(sign(payout, true));
    expect(await screen.findByText('受け取り先があなたではありません。この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます。')).toBeTruthy();
    expect(screen.getByText('受け取り先')).toBeTruthy();
    expect(screen.getByText('0x3C44 CdDd B6a9 00fa 2b58')).toBeTruthy();
    expect(screen.getByText('5dd2 99e0 3d12 FA42 93BC')).toBeTruthy();
  });

  it('a call to Uniswap that is not read: red, said so', async () => {
    await show(sign({ kind: 'contract-call', to: VAULT, value: 0n, selector: '0x3593564c', redFlag: 'router' }, true));
    expect(await screen.findByText('Uniswap への、読み解けない形の操作です。受け取り先を確かめられません。よく知らないサイトなら、ことわってください。')).toBeTruthy();
    expect(screen.queryByText('受け取り先')).toBeNull();
  });
});
