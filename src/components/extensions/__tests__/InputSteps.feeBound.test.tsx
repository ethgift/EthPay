/**
 * A2-L18, round 6: an extension's amount step in the network's own coin keeps 300,000 gas of fee back from what is held
 * (viem's estimateFeesPerGas) and sets the slider and 足りません by what is left. viem took whatever the node answered:
 * a base fee of '-' and 40,000 nines gave a fee below 0, so more than what is held could be kept as the step's amount.
 * A fee no chain can charge is now no answer, as when the read throws: the step keeps saying
 * もっている額を確かめています and asks again in a little while. Honest fees are kept back as before. viem's own client,
 * over a stand-in transport (the node's raw text).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { maxUint256, numberToHex, type Address } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import type { InputValue } from '@/core/extensions/run';
import { formatAmount } from '@/core/tokens/amount';
import { renderWithTheme } from '@/test/render';

import { AmountStep } from '../InputSteps';

const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const ETH = 10n ** 18n;
const GWEI = 10n ** 9n;

jest.mock('@/wallet/extensionState', () => ({
  useTokenFacts: () => ({ symbol: 'ETH', decimals: 18, token: null }),
  useBalanceOf: () => 10n ** 18n,
  readTokenAgain: jest.fn(),
}));
/** The latest block's base fee and the tip the node suggests, as raw text ('throws': the read fails); the blocks asked for. */
const mockNode = { base: '0x0', tip: '0x0', asked: 0 };
jest.mock('@/wallet/chainState', () => {
  const { custom } = jest.requireActual('viem');
  const { createChainClient } = jest.requireActual('@/core/chain/client');
  const { NETWORKS: networks } = jest.requireActual('@/core/chain/networks');
  const said = (v: string) => {
    if (v === 'throws') throw new Error('timeout');
    return v;
  };
  const request = async ({ method }: { method: string }) => {
    if (method === 'eth_maxPriorityFeePerGas') return said(mockNode.tip);
    if (method === 'eth_getBlockByNumber') {
      mockNode.asked += 1;
      const zero = `0x${'00'.repeat(32)}`;
      return {
        number: '0x64', hash: `0x${'11'.repeat(32)}`, parentHash: `0x${'22'.repeat(32)}`, baseFeePerGas: said(mockNode.base), gasLimit: '0x1c9c380', gasUsed: '0x0',
        timestamp: '0x6000', transactions: [], difficulty: '0x0', extraData: '0x', logsBloom: `0x${'00'.repeat(256)}`, miner: `0x${'00'.repeat(20)}`, mixHash: zero,
        nonce: '0x0000000000000000', receiptsRoot: zero, sha3Uncles: zero, size: '0x0', stateRoot: zero, totalDifficulty: '0x0', transactionsRoot: zero, uncles: [],
      };
    }
    throw new Error(`Not asked here: ${method}`);
  };
  const client = createChainClient(networks.ethereum, [], custom({ request }, { retryCount: 0 }));
  return { getClient: () => client };
});
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => [], subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ shownTokens: () => [] }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => '' }));

const def = { id: 'tip', kind: 'amount' as const, label: 'チップ', token: { native: true as const } };
const key = (label: string) => screen.getAllByLabelText(label).find((el) => el.props.accessibilityRole === 'button')!;

/** The step as a run's screen holds it: what it says of 0.9 ETH typed (1 ETH held), what it kept, and the fee reads at first and 3 s later. */
async function step(base: string, tip: string) {
  Object.assign(mockNode, { base, tip, asked: 0 });
  let kept: InputValue | null | undefined;
  function Held() {
    const [value, setValue] = useState<InputValue | undefined>();
    return (
      <AmountStep
        def={def}
        value={value}
        onChange={(v) => {
          kept = v;
          setValue(v ?? undefined);
        }}
        network={NETWORKS.ethereum}
        owner={ME}
        token={null}
      />
    );
  }
  await renderWithTheme(<Held />);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
  for (const k of ['.', '9']) {
    await act(async () => {
      fireEvent.press(key(k));
    });
  }
  const said = screen.getByText(/^(足りません|もっている額)/).props.children as string;
  const askedFirst = mockNode.asked;
  await act(async () => {
    await jest.advanceTimersByTimeAsync(3000);
  });
  const askedLater = mockNode.asked;
  await screen.unmount();
  return { said, kept: kept ?? null, asked: [askedFirst, askedLater] };
}

/** What the step shows when `fee` per gas is kept back for 300,000 gas from the 1 ETH held. */
function keptBack(fee: bigint) {
  const max = ETH > 300_000n * fee ? ETH - 300_000n * fee : 0n;
  const typed = 9n * 10n ** 17n;
  return {
    said: typed > max ? `足りません（のこり ${formatAmount(max, 18, 6)}）` : 'もっている額 1',
    kept: typed > max ? null : { kind: 'amount', value: typed, token: null },
    asked: [1, 1],
  };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("A2-L18 round 6: a fee no chain can charge is no answer to the extension's amount step", () => {
  it('when the fee read throws: nothing kept, the fee asked again in a little while', async () => {
    expect(await step('throws', numberToHex(GWEI))).toEqual({ said: 'もっている額を確かめています', kept: null, asked: [1, 2] });
  });

  it.each([
    ["a base fee of '-' and 40,000 nines", `-${'9'.repeat(40_000)}`, numberToHex(GWEI)],
    ['a base fee of -5 under a tip of 1 gwei', '-5', numberToHex(GWEI)],
    ['a tip of -5', numberToHex(GWEI), '-5'],
    ['a base fee of 100,000 hex digits', `0x${'f'.repeat(100_000)}`, numberToHex(GWEI)],
    ['a max fee of 2^256', '0x0', numberToHex(2n ** 256n)],
  ])('%s: as when the read throws', async (_label, base, tip) => {
    const failed = await step('throws', numberToHex(GWEI));
    expect(await step(base, tip)).toEqual(failed);
  });

  it.each([
    ['0', '0x0', '0x0', 0n],
    ['1 gwei and a tip of 1 gwei', numberToHex(GWEI), numberToHex(GWEI), 2_200_000_000n],
    ['a large one (all of it kept back)', numberToHex(10n ** 70n), numberToHex(GWEI), 12n * 10n ** 69n + GWEI],
    ['the most a uint256 holds (all of it tip)', '0x0', numberToHex(maxUint256), maxUint256],
  ])('%s: kept back as before, read once', async (_label, base, tip, fee) => {
    expect(await step(base, tip)).toEqual(keptBack(fee));
  });
});
