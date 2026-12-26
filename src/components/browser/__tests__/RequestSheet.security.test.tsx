/**
 * Regression tests for the signing items of the 2026-12-09 audit (H1, L8), made from its PoC
 * (docs/security/poc/tests/ts/signing/sheet.poc.test.tsx on docs/design-plan): what the real sheet
 * shows, and what it hands on when it is swiped: whether it could tell what is asked (D27 of 2026-12-25; until then its
 * colour).
 */
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, decodeTypedData, type Decoded } from '@/core/decode/decode';
import { renderWithTheme } from '@/test/render';
import { layOutSwipe, swipeToConfirm } from '@/test/swipe';

import { ARM_MS, RequestSheet, type SheetRequest } from '../RequestSheet';

// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));
// An ERC-721 collection: says it is ERC-721, answers symbol(), reverts decimals().
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({
    readContract: (x: { functionName: string }) =>
      x.functionName === 'supportsInterface' ? Promise.resolve(true) : x.functionName === 'symbol' ? Promise.resolve('BAYC') : Promise.reject(new Error('revert')),
  }),
}));
// No public RPC is asked alongside (audit A2-L33): nothing here reaches the network.
jest.mock('@/wallet/opinions', () => ({ publicOpinions: () => [] }));

const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const BAYC = '0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D';
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi(['function approve(address,uint256)']);

async function show(decoded: Decoded, isTransaction: boolean, self?: `0x${string}`) {
  const onApprove = jest.fn();
  const r: Extract<SheetRequest, { kind: 'sign' }> = { kind: 'sign', host: 'evil.example', decoded, isTransaction, fee: isTransaction ? fee : null, feeSymbol: 'ETH', ...(self ? { self } : null) };
  await renderWithTheme(<RequestSheet request={r} network={NETWORKS.ethereum} onApprove={onApprove} onReject={() => {}} />);
  return onApprove;
}

/** The swipe, with a finger. */
// The swipe takes a finger only a moment after it is on screen (audit M17).
const swipe = (label: string) => swipeToConfirm(label, { armMs: ARM_MS });

describe('H1 sheet', () => {
  it('a typed-data signature of a type the app does not know is red: ことわる first, the red swipe', async () => {
    const onApprove = await show(decodeTypedData({ domain: { name: 'X' }, primaryType: 'Mail', message: {} }), false);
    const labels = screen.getAllByText(/ことわる|スワイプで/).map((n) => n.props.children);
    expect(labels[0]).toBe('ことわる');
    await swipe('スワイプで許可する');
    // (That it is not read, the decoder says already: alwaysAsked.)
    expect(onApprove).toHaveBeenCalledWith({ saw: { told: true, alike: false, red: true }, proof: { via: 'swipe' } });
  });
});

describe('H1 sheet: a send by signature (EIP-3009)', () => {
  const ME = '0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A';
  const transferWithAuthorization = (token: string) => ({
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'TransferWithAuthorization',
    domain: { name: 'JPY Coin', version: '1', chainId: 1, verifyingContract: token },
    message: { from: ME, to: ATTACKER, value: (1000n * 10n ** 18n).toString(), validAfter: '0', validBefore: '99999999999', nonce: `0x${'00'.repeat(31)}01` },
  });

  it('shows the amount and who may withdraw it, yellow, and the swipe hands on that it could tell', async () => {
    const onApprove = await show(decodeTypedData(transferWithAuthorization(JPYC), { self: ME }), false);
    await screen.findByText('1,000 JPYC');
    expect(screen.getByText(/の\s引き出し権限を与える\s署名をしますか？$/)).toBeTruthy();
    expect(screen.getByText('引き出せるようになる相手')).toBeTruthy();
    // Someone the owner has not sent to: the whole address, to be compared (audit M16).
    expect(screen.getByLabelText(ATTACKER)).toBeTruthy();
    expect(screen.getByText(/^相手は、この署名を使ってあなたの .* を引き出すことができるようになります。$/)).toBeTruthy();
    await layOutSwipe(/スワイプで署名する/, ARM_MS);
    await waitFor(() => expect(screen.getByLabelText(/スワイプで署名する/).props['aria-disabled']).toBe(false));
    await swipe('スワイプで署名する');
    expect(onApprove).toHaveBeenCalledWith({ saw: { told: true, alike: false, red: false }, proof: { via: 'swipe' } });
  });

  it('a token that cannot be read is red, and says no amount', async () => {
    const onApprove = await show(decodeTypedData(transferWithAuthorization(BAYC), { self: ME }), false);
    await screen.findByText('読めないトークン');
    expect(screen.queryByText(/1,000/)).toBeNull();
    await layOutSwipe(/スワイプで許可する/, ARM_MS);
    await waitFor(() => expect(screen.getByLabelText(/スワイプで許可する/).props['aria-disabled']).toBe(false));
    await swipe('スワイプで許可する');
    // (With what the sheet has read of the contract, so that the question after the swipe calls it the same: D8 of 2026-12-24.)
    expect(onApprove).toHaveBeenCalledWith({ saw: { told: false, alike: false, red: true }, proof: { via: 'swipe' }, said: { read: [{ address: BAYC, unread: 'nft' }] } });
  });

  it('an unknown type says so in its heading, and the network is in the details', async () => {
    await show(decodeTypedData({ domain: { name: 'X', chainId: 1 }, primaryType: 'Mail', message: {} }), false);
    expect(screen.getByText('中身の分からない署名')).toBeTruthy();
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText('ネットワーク')).toBeTruthy();
    expect(screen.getByText(NETWORKS.ethereum.name)).toBeTruthy();
  });
});

describe('H1 sheet: someone else acting in the signer\'s name', () => {
  it('ForwardRequest names the inner call, red', async () => {
    const data = encodeFunctionData({ abi, functionName: 'approve', args: [ATTACKER, 2n ** 256n - 1n] });
    const d = decodeTypedData({
      types: {
        ForwardRequest: [
          { name: 'from', type: 'address' },
          { name: 'to', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'gas', type: 'uint256' },
          { name: 'nonce', type: 'uint256' },
          { name: 'data', type: 'bytes' },
        ],
      },
      primaryType: 'ForwardRequest',
      domain: { name: 'MinimalForwarder', version: '0.0.1', chainId: 1, verifyingContract: '0x1111111111111111111111111111111111111111' },
      message: { from: ATTACKER, to: JPYC, value: '0', gas: '1', nonce: '0', data },
    });
    await show(d, false);
    expect(screen.getByText('あなたの代わりの操作')).toBeTruthy();
    expect(screen.getByText(/ほかの人があなたの名前で、次の操作を実行できます：JPYC を全部（今の残高は分かりません）、0xBAd0 ・・ 0Bad が使えるようにする/)).toBeTruthy();
    expect(screen.getAllByText(/ことわる|スワイプで/)[0].props.children).toBe('ことわる');
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText('ForwardRequest（ERC-2771）')).toBeTruthy();
  });
});

describe('H1 sheet: orders and take-backs', () => {
  it('an order of tokens is not called an NFT sale; "Order" is a trade of anything', async () => {
    await show(decodeTypedData({ primaryType: 'LimitOrder', message: {} }), false);
    expect(screen.getByText('トークンの交換の注文')).toBeTruthy();
  });

  it('"Order" alone says a trade of something, not an NFT sale', async () => {
    await show(decodeTypedData({ primaryType: 'Order', message: {} }), false);
    expect(screen.getByText('売り買いの注文')).toBeTruthy();
    expect(screen.queryByText(/NFT/)).toBeNull();
  });

  it('a Permit for 0 of a listed token is a yellow take-back', async () => {
    const onApprove = await show(
      decodeTypedData({
        types: {
          Permit: [
            { name: 'owner', type: 'address' },
            { name: 'spender', type: 'address' },
            { name: 'value', type: 'uint256' },
            { name: 'nonce', type: 'uint256' },
            { name: 'deadline', type: 'uint256' },
          ],
        },
        domain: { verifyingContract: JPYC },
        primaryType: 'Permit',
        message: { owner: ATTACKER, spender: ATTACKER, value: '0', nonce: '0', deadline: '1' },
      }),
      false,
    );
    // (The title says it all: a box had said it once more, the owner's rule D3 of 2026-12-23.)
    await screen.findByText('JPYC の許可を取り消す');
    expect(screen.queryByText(/前に出した許可/)).toBeNull();
    await layOutSwipe(/スワイプで署名する/, ARM_MS);
    await waitFor(() => expect(screen.getByLabelText(/スワイプで署名する/).props['aria-disabled']).toBe(false));
    await swipe('スワイプで署名する');
    expect(onApprove).toHaveBeenCalledWith({ saw: { told: true, alike: false, red: false }, proof: { via: 'swipe' } });
  });
});

describe('H2 sheet', () => {
  const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
  const moves = parseAbi(['function transferFrom(address,address,uint256)', 'function safeTransferFrom(address,address,uint256)', 'function multicall(bytes[])']);

  it("JPYC transferFrom(self, attacker, 1000e18) says 1,000 JPYC and the attacker's address, red", async () => {
    const onApprove = await show(decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: moves, functionName: 'transferFrom', args: [ME, ATTACKER, 1000n * 10n ** 18n] }) }), true, ME);
    await screen.findByText('1,000 JPYC');
    expect(screen.getByText(/を送りますか？/)).toBeTruthy();
    expect(screen.getByLabelText(ATTACKER)).toBeTruthy();
    expect(screen.getByText(/あなたのトークンを直接送ろうとしています/)).toBeTruthy();
    await layOutSwipe(/スワイプで許可する/, ARM_MS);
    await waitFor(() => expect(screen.getByLabelText(/スワイプで許可する/).props['aria-disabled']).toBe(false));
    await swipe('スワイプで許可する');
    expect(onApprove).toHaveBeenCalledWith({ saw: { told: true, alike: false, red: true }, proof: { via: 'swipe' } });
  });

  it('ERC-721 safeTransferFrom says NFT（1234 番）', async () => {
    await show(decodeTransaction({ to: BAYC, data: encodeFunctionData({ abi: moves, functionName: 'safeTransferFrom', args: [ME, ATTACKER, 1234n] }) }), true, ME);
    await screen.findByText('NFT（1234 番）');
  });

  it("someone else's tokens moved with an allowance given to the owner are said to be theirs", async () => {
    await show(decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: moves, functionName: 'transferFrom', args: [ATTACKER, ME, 5n * 10n ** 18n] }) }), true, ME);
    await screen.findByText('5 JPYC');
    expect(screen.getByText(/0xBAd0 ・・ 0Bad の/)).toBeTruthy();
    expect(screen.getByText(/ほかのアドレスのトークンを、あなたに出された許可で動かします/)).toBeTruthy();
  });

  it('multicall with an unlimited approve inside is red and says so', async () => {
    const approveMax = encodeFunctionData({ abi, functionName: 'approve', args: [ATTACKER, 2n ** 256n - 1n] });
    await show(decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: moves, functionName: 'multicall', args: [[approveMax, '0x12345678']] }) }), true, ME);
    await screen.findByText('JPYC 全部');
    expect(screen.getByText(/いつでも全部を動かせるようになります。.*ほかに 1 件の操作もいっしょに実行します/)).toBeTruthy();
    expect(screen.getAllByText(/ことわる|スワイプで/)[0].props.children).toBe('ことわる');
    await fireEvent.press(screen.getByText('くわしく見る'));
    // Whole: the list of calls is the one place that has it (audit A4-I26).
    expect(screen.getByText(`approve ${ATTACKER} 無制限`)).toBeTruthy();
  });

  it('a Permit2 allowance is red, cannot be lowered here, and names Permit2', async () => {
    const p2 = parseAbi(['function approve(address,address,uint160,uint48)']);
    await show(decodeTransaction({ to: '0x000000000022D473030F116dDEE9F6B43aC78BA3', data: encodeFunctionData({ abi: p2, functionName: 'approve', args: [JPYC, ATTACKER, 10n ** 18n, 1] }) }), true, ME);
    await screen.findByText(/Permit2 に前に出した許可を使って/);
    expect(screen.getAllByText(/ことわる|スワイプで/)[0].props.children).toBe('ことわる');
    expect(screen.queryByText('くわしく見る・上限を決める')).toBeNull();
  });
});

describe('L8 sheet', () => {
  it('swiping the red NFT approve (unlisted collection) hands on that it is one NFT, by its number', async () => {
    const onApprove = await show(decodeTransaction({ to: BAYC, data: encodeFunctionData({ abi, functionName: 'approve', args: [ATTACKER, 1234n] }) }), true);
    await screen.findByText(/NFT（1234 番）/);
    await layOutSwipe(/スワイプで許可する/, ARM_MS);
    await waitFor(() => expect(screen.getByLabelText(/スワイプで許可する/).props['aria-disabled']).toBe(false));
    await swipe('スワイプで許可する');
    expect(onApprove).toHaveBeenCalledWith({ saw: { told: true, alike: false, red: true }, proof: { via: 'swipe' }, said: { read: [{ address: BAYC, unread: 'nft' }] } });
  });

  it('swiping a yellow bounded approve of a listed token hands on that it could tell', async () => {
    const onApprove = await show(decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi, functionName: 'approve', args: [ATTACKER, 1000n * 10n ** 18n] }) }), true);
    await layOutSwipe(/スワイプで実行する/, ARM_MS);
    await waitFor(() => expect(screen.getByLabelText(/スワイプで実行する/).props['aria-disabled']).toBe(false));
    await swipe('スワイプで実行する');
    expect(onApprove).toHaveBeenCalledWith({ saw: { told: true, alike: false, red: false }, proof: { via: 'swipe' } });
  });
});
