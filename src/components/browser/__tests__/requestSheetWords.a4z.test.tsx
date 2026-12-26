/**
 * What a warning means is on the sheet: how much an allowance past the owner's amount lets go where the title does not
 * say it (audit A4-C330), and who a contract or a shop's money is handed to (audit A4-C331).
 */
import { act, cleanup, fireEvent, screen } from '@testing-library/react-native';
import { encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, type Decoded } from '@/core/decode/decode';
import { renderWithTheme } from '@/test/render';

import { RequestSheet } from '../RequestSheet';

const mockSources = { contacts: [], history: [], own: [] };
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => [] }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
const mockLimits: Record<string, string> = {};
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockSources.contacts, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => mockLimits }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
const mockVault = '0xbeef01735c132ada46aa9aa4c54623caa92a64cb';
const mockCoinu = '0x1111111111111111111111111111111111111111';
/** More of the wallet's own tokens, with no decimals: TK2 to TK5. */
const mockMore = [2, 3, 4, 5].map((n) => ({ id: `ethereum:TK${n}`, address: `0x${String(n).repeat(40)}`, symbol: `TK${n}`, decimals: 0 }));
jest.mock('@/wallet/tokenState', () => ({
  removedTokens: () => [],
  allTokens: () => [
    { id: 'ethereum:steakUSDC', address: mockVault, symbol: 'steakUSDC', decimals: 18 },
    { id: 'ethereum:COINU', address: mockCoinu, symbol: 'COINU', decimals: 6 },
    ...mockMore,
  ],
}));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }),
  getHistoryStore: () => ({ get: () => [] }),
}));
// The phone's clock is trusted, so the owner's amounts are the ones set.
jest.mock('@/wallet/unlockClock', () => ({ ...jest.requireActual('@/wallet/unlockClock'), trustedNow: () => ({ wall: Date.now(), boot: 'test', ms: 1 }) }));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

// Public development addresses, a public contract and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const SHOP = getAddress('0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const VAULT = getAddress(mockVault);
const COINU = getAddress(mockCoinu);
const E18 = 10n ** 18n;
const fee = { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const abi = parseAbi(['function transfer(address,uint256)', 'function approve(address,uint256)', 'function multicall(bytes[] data)', 'function transferOwnership(address)', 'function setPayout(address)', 'function renounceOwnership()', 'function approve(address,address,uint160,uint48)']);
const f = (functionName: string, ...args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args } as never);
const tx = (to: Hex, data: Hex) => decodeTransaction({ to, data });

async function show(decoded: Decoded, isTransaction = true) {
  // One sheet at a time: on an iPhone a second one waits until the first has gone (audit A4-C262).
  await cleanup();
  await renderWithTheme(
    <RequestSheet request={{ kind: 'sign', host: 'app.example', self: ME, decoded, isTransaction, fee: isTransaction ? fee : null, feeSymbol: 'ETH' }} requestKey={1} network={NETWORKS.ethereum} onApprove={() => {}} onReject={() => {}} />,
  );
  await act(async () => {});
}

describe('A4-C330: how much an allowance past the amount lets go', () => {
  const FOREVER = (amounts: string) => `設定した額より多い許可です。取り消すまで、後から入れたお金も含めて、${amounts} まで動かせます。`;

  it('in a multicall, all that it allows', async () => {
    await show(tx(VAULT, f('multicall', [f('approve', THIEF, 900_000n * E18), f('approve', SHOP, 1n * E18)])));
    expect(screen.getByText(FOREVER('900,001 steakUSDC'))).toBeTruthy();
  });

  it('of a call someone else carries out: in the line on that call', async () => {
    await show({ kind: 'meta-tx', primaryType: 'MetaTransaction', target: VAULT, inner: tx(VAULT, f('approve', THIEF, 1000n * E18)), chainId: 1 }, false);
    expect(screen.getByText('署名すると、ほかの人があなたの名前で、次の操作を実行できます：1,000 steakUSDC まで、0xBAd0 ・・ 0Bad が使えるようにする')).toBeTruthy();
    expect(screen.getByText('設定した額より多い許可です。取り消すまで、後から入れたお金も含めて、この量まで動かせます。')).toBeTruthy();
  });

  it('of several tokens in one signature: each past its amount, and only those', async () => {
    const batch = [
      { token: VAULT, amount: 1000n * E18 },
      { token: COINU, amount: 5_000_000n },
    ];
    const d: Decoded = { kind: 'permit', token: VAULT, spender: THIEF, amount: batch[0].amount, unlimited: false, permit2: true, batch, expiration: BigInt(Math.floor(Date.now() / 1000) + 86_400), chainId: 1 };
    const line = (amounts: string) => `設定した額より多い許可です。許可が終わる日まで、後から入れたお金も含めて、${amounts} まで動かせます。`;
    await show(d, false);
    expect(screen.getByText(line('1,000 steakUSDC、5 COINU'))).toBeTruthy();
    mockLimits['ethereum:COINU'] = '5000000';
    try {
      await show(d, false);
      expect(screen.getByText(line('1,000 steakUSDC'))).toBeTruthy();
    } finally {
      delete mockLimits['ethereum:COINU'];
    }
  });

  it('A4-J246: of five tokens and more, all of them: a site puts the one that matters last', async () => {
    const small = mockMore.map((x) => ({ token: getAddress(x.address), amount: 1n }));
    const batch = [...small, { token: COINU, amount: 5_000_000_000n }];
    const expiration = BigInt(Math.floor(Date.now() / 1000) + 86_400);
    const d: Decoded = { kind: 'permit', token: batch[0].token, spender: THIEF, amount: 1n, unlimited: false, permit2: true, batch, expiration, chainId: 1 };
    await show(d, false);
    expect(screen.getByText('設定した額より多い許可です。許可が終わる日まで、後から入れたお金も含めて、1 TK2、1 TK3、1 TK4、1 TK5、5,000 COINU まで動かせます。')).toBeTruthy();
    // Below the owner's amount they are in the line on what can be used.
    for (const id of ['TK2', 'TK3', 'TK4', 'TK5', 'COINU']) mockLimits[`ethereum:${id}`] = '900000000000';
    try {
      await show(d, false);
      expect(screen.getByText(/引き出せるようになる量：1 TK2、1 TK3、1 TK4、1 TK5、5,000 COINU/)).toBeTruthy();
    } finally {
      for (const id of Object.keys(mockLimits)) delete mockLimits[id];
    }
  });

  it('A4-J246: allowances by Permit2’s form in a multicall: each line names its token', async () => {
    const byPermit2 = (token: Hex, amount: bigint) => encodeFunctionData({ abi, functionName: 'approve', args: [token, THIEF, amount, 1_999_999_999] });
    const unlisted = getAddress('0x00000000000000000000000000000000000c0de5');
    await show(tx(VAULT, f('multicall', [byPermit2(COINU, 5_000_000_000n), byPermit2(unlisted, 7n), byPermit2(COINU, 2n ** 160n - 1n), byPermit2(unlisted, 2n ** 160n - 1n)])));
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText(`approve（Permit2） ${THIEF} 5,000 COINU`)).toBeTruthy();
    expect(screen.getByText(`approve（Permit2） ${THIEF} ${unlisted} 7`)).toBeTruthy();
    expect(screen.getByText(`approve（Permit2） ${THIEF} COINU を全部`)).toBeTruthy();
    expect(screen.getByText(`approve（Permit2） ${THIEF} ${unlisted} 無制限`)).toBeTruthy();
  });

  it('A4-J248: all of a token the wallet does not list, by someone else’s hand: said once', async () => {
    const other = getAddress('0x00000000000000000000000000000000000c0de5');
    const inner = (amount: bigint): Decoded => ({ kind: 'meta-tx', primaryType: 'MetaTransaction', target: other, inner: tx(other, f('approve', THIEF, amount)), chainId: 1 });
    await show(inner(2n ** 256n - 1n), false);
    expect(screen.getByText(/が全部使えるようにする/)).toBeTruthy();
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.queryByText('量')).toBeNull();
    await show(inner(7n), false);
    await fireEvent.press(screen.getByText('くわしく見る'));
    expect(screen.getByText('量')).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();
  });

  it('in the title already: the sentence of today', async () => {
    await show(tx(VAULT, f('approve', THIEF, 1000n * E18)));
    expect(screen.getByText('設定した額より多い許可です。取り消すまで、後から入れたお金も含めて、この量まで動かせます。')).toBeTruthy();
  });
});

describe('A4-C331: who a contract, or a shop’s money, is handed to', () => {
  it.each<[string, string, Hex, string]>([
    ['a contract', '新しい持ち主', f('transferOwnership', THIEF), 'コントラクトの'],
    ["a shop's money", '新しい届け先', f('setPayout', THIEF), 'お金の届け先'],
    ['a contract, in a multicall', '新しい持ち主', f('multicall', [f('transfer', SHOP, 1n), f('transferOwnership', THIEF)]), 'コントラクトの'],
  ])('%s: whole', async (_name, label, data) => {
    await show(tx(COINU, data));
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getAllByLabelText(THIEF)).toHaveLength(1);
  });

  it('cut short: said not to be read; and no row for a call that names no one', async () => {
    await show(tx(COINU, f('transferOwnership', THIEF).slice(0, 60) as Hex));
    expect(screen.getByText('新しい持ち主')).toBeTruthy();
    expect(screen.getByText('読めません')).toBeTruthy();
    await show(tx(COINU, f('renounceOwnership')));
    expect(screen.queryByText('新しい持ち主')).toBeNull();
  });
});
