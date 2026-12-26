/**
 * A4-J54 (the check of the fixes of the security review of 2026-12-23): a service's fee of 0.25 % on a swap that pays
 * the owner was red with 「この操作で出ていくトークンやお金は、受け取り先のアドレスに届きます」, the words of a call that
 * takes everything. Since the owner's decision D22 of 2026-12-25 it stands on every sheet, and is red past 1 % alone. Here
 * the plan that Uniswap's API writes for such a site, through SwapProxy; the rest of the rule: siteFee.d22.test.tsx.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { encodeAbiParameters, encodeFunctionData, encodePacked, getAddress, parseAbi, parseAbiParameters, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { decodeTransaction, riskOf, type Decoded } from '@/core/decode/decode';
import { uniswapPayee, withPayee } from '@/core/decode/payee';
import { renderWithTheme } from '@/test/render';
import { confirmQuestion } from '@/wallet/requestFlow';

import { FEE_OVER } from '../Fees';
import { PAYEE_WARNING, RequestSheet } from '../RequestSheet';

const mockSources = { contacts: [], history: [], own: [] };
const mockNone: never[] = [];
jest.mock('@/wallet/knownRecipients', () => ({ useRecipientSources: () => mockSources, useKnownAddresses: () => mockNone }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => mockNone, subscribe: () => () => {} }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => 'large' }),
}));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => mockNone }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({ readContract: () => Promise.reject(new Error('not read')) }), getHistoryStore: () => ({ get: () => mockNone }) }));
jest.mock('@/wallet/opinions', () => ({ ...jest.requireActual('@/wallet/opinions'), publicOpinions: () => [] }));

// Public development addresses, public contracts and made-up ones, no real funds.
const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const THIEF = getAddress('0xbad0000000000000000000000000000000000bad');
const SERVICE = getAddress('0x000000000000000000000000000000000000fee5');
const OTHER_SERVICE = getAddress('0x000000000000000000000000000000000000fee6');
const PROXY = getAddress('0x02E5be68D46DAc0B524905bfF209cf47EE6dB2a9');
const V212 = getAddress('0x23617e59A5925b2A4Bf75d73ff6711cD0b29De85');
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const ROUTER_SELF = '0x0000000000000000000000000000000000000002';
const E18 = 10n ** 18n;
/** Of the router's own scale from V2.1.1 on: 1e18 is all of it. */
const PART = E18 / 400n;

const enc = (types: string, values: unknown[]) => encodeAbiParameters(parseAbiParameters(types as never) as never, values as never) as Hex;
const path = encodePacked(['address', 'uint24', 'address'], [USDC as Hex, 500, WETH as Hex]);
/** The plan the API writes for such a site (a real one is 0x2c9be0fc…, 2026-12-23): swap to the router, the fee, the rest to the owner as ETH. */
const plan = (steps: { is: string; data: Hex }[], last = ME) =>
  encodeFunctionData({
    abi: parseAbi(['function execute(address router, address token, uint256 amount, bytes commands, bytes[] inputs, uint256 deadline)']),
    functionName: 'execute',
    args: [
      V212,
      USDC,
      1_600_000n,
      `0x00${steps.map((s) => s.is).join('')}0c`,
      [enc('address, uint256, uint256, bytes, bool, uint256[]', [ROUTER_SELF, 1_600_000n, 1n, path, false, []]), ...steps.map((s) => s.data), enc('address, uint256', [last, 1n])],
      9999999999n,
    ],
  });
const FULL = '07';
const share = (to: string, part = PART) => ({ is: FULL, data: enc('address, address, uint256', [WETH, to, part]) });
const send = (to: string, amount: bigint) => ({ is: '05', data: enc('address, address, uint256', [WETH, to, amount]) });
const read = (data: Hex): Decoded => withPayee(decodeTransaction({ to: PROXY, value: 0n, data }), { to: PROXY, data }, ME);
const ask = (decoded: Decoded) => confirmQuestion({ decoded, isTransaction: true, networkId: 'ethereum', plain: 'plain', self: ME });

async function show(decoded: Decoded) {
  await renderWithTheme(
    <RequestSheet
      request={{ kind: 'sign', host: 'app.example', self: ME, decoded, isTransaction: true, fee: { gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n }, feeSymbol: 'ETH' }}
      requestKey={1}
      network={NETWORKS.ethereum}
      onApprove={() => {}}
      onReject={() => {}}
    />,
  );
  await act(async () => {});
}
/** What the site's row says, whether it is red for that, and who stands whole on the sheet. */
const says = () => ({
  fee: screen.getByTestId('site-fee').props.accessibilityLabel,
  over: !!screen.queryByText(FEE_OVER),
  whole: screen.queryAllByLabelText(/^0x[0-9a-fA-F]{40}$/).map((x) => x.props.accessibilityLabel),
});
const details = () => act(async () => void fireEvent.press(screen.getByText('くわしく見る')));

describe('A4-J54: a fee on a swap that pays the owner', () => {
  it('is not red any more: its share stands on the sheet, and who gets it in くわしく見る', async () => {
    const d = read(plan([share(SERVICE)]));
    expect(riskOf(d)).toBe('caution');
    expect(d).toMatchObject({ kind: 'contract-call', siteFee: { share: PART, to: [SERVICE] } });
    expect(d).not.toHaveProperty('redFlag');
    await show(d);
    expect(says()).toEqual({ fee: '手数料、Webサイト、0.25%', over: false, whole: [] });
    expect(screen.queryByText(PAYEE_WARNING)).toBeNull();
    expect(screen.getByLabelText('スワイプで実行する')).toBeTruthy();
    expect(ask(d)).toBe('plain');
    await details();
    expect(screen.getByText('手数料の受け取り先')).toBeTruthy();
    expect(screen.getAllByText(new RegExp(`^${SERVICE}$`, 'i'))).toHaveLength(1);
  });

  it('two services: what they take together, and both of them', async () => {
    const d = read(plan([share(SERVICE), share(OTHER_SERVICE)]));
    await show(d);
    expect(says()).toEqual({ fee: '手数料、Webサイト、0.5%', over: false, whole: [] });
    await details();
    for (const [i, to] of [SERVICE, OTHER_SERVICE].entries()) {
      expect(screen.getByText(`手数料の受け取り先 ${i + 1}`)).toBeTruthy();
      expect(screen.getAllByText(new RegExp(`^${to}$`, 'i'))).toHaveLength(1);
    }
  });

  it('a share too small to write is rounded up, never to nothing', async () => {
    await show(read(plan([share(SERVICE, 1n)])));
    expect(says().fee).toBe('手数料、Webサイト、0.01%');
  });

  it('past 1 % red, up to 5 % for the fee alone', async () => {
    const d = read(plan([share(SERVICE, E18 / 20n)]));
    expect(uniswapPayee(PROXY, plan([share(SERVICE, E18 / 20n)]), ME)).toMatchObject({ kind: 'other', payee: SERVICE, fee: E18 / 20n });
    await show(d);
    expect(says()).toEqual({ fee: '手数料、Webサイト、5%', over: true, whole: [] });
    expect(screen.queryByText(PAYEE_WARNING)).toBeNull();
    expect(screen.getByLabelText('スワイプで許可する')).toBeTruthy();
    expect(ask(d)).toBe('サイトの手数料が 5% かかる操作をします。');
  });

  it('is no mere fee any more: more than 5 % in all, a fixed amount beside it, or the rest paid to someone else', async () => {
    for (const d of [read(plan([share(SERVICE, E18 / 20n + 1n)])), read(plan([share(SERVICE, E18 / 25n), share(SERVICE, E18 / 25n)])), read(plan([share(THIEF), send(THIEF, 5n)])), read(plan([share(THIEF)], THIEF))]) {
      expect(d).toMatchObject({ redFlag: 'payee' });
      expect(d).not.toHaveProperty('fee');
      expect(ask(d)).toMatch(/^受け取り先があなたではない操作をします。/);
    }
    await show(read(plan([share(THIEF)], THIEF)));
    expect(screen.getByText(PAYEE_WARNING)).toBeTruthy();
    expect(says()).toEqual({ fee: '手数料、Webサイト、0.25%', over: false, whole: [THIEF] });
  });
});
