/**
 * The major tokens' balances on Home's last page and in the picker (docs/TOKEN_LIST.md): read when asked, not again
 * within a few minutes (a swipe to the page and back asks nothing), again at once when the owner pulls; one read at a
 * time; a failed read keeps the last numbers.
 */
import { act, renderHook } from '@testing-library/react-native';
import type { Address } from 'viem';

import { majorTokens } from '@/core/tokens/majorList';

import { loadMajorBalances, MAJOR_FRESH_MS, resetMajorBalances, useMajorBalances } from '../majorState';

const mockRead = jest.fn();
jest.mock('@/core/tokens/majorBalances', () => ({ readMajorBalances: (...a: unknown[]) => mockRead(...a) }));
jest.mock('../chainState', () => ({ getClient: () => ({}) }));

// A public development address (Hardhat/Foundry).
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const USDC = majorTokens('ethereum').find((t) => t.symbol === 'USDC')!;

beforeEach(() => {
  resetMajorBalances();
  mockRead.mockReset().mockResolvedValue({ [USDC.key]: 1n });
});

it('reads the whole list of the network once, then not again while fresh; force reads at once', async () => {
  await loadMajorBalances('ethereum', ME, false, 1_000);
  expect(mockRead).toHaveBeenCalledTimes(1);
  expect(mockRead.mock.calls[0][2]).toBe(majorTokens('ethereum'));
  await loadMajorBalances('ethereum', ME, false, Date.now() + MAJOR_FRESH_MS - 1_000);
  expect(mockRead).toHaveBeenCalledTimes(1);
  await loadMajorBalances('ethereum', ME, false, Date.now() + MAJOR_FRESH_MS + 1_000);
  expect(mockRead).toHaveBeenCalledTimes(2);
  await loadMajorBalances('ethereum', ME, true);
  expect(mockRead).toHaveBeenCalledTimes(3);
});

it('asks once while a read is on its way', async () => {
  let done: (v: unknown) => void = () => {};
  mockRead.mockReturnValueOnce(new Promise((r) => (done = r)));
  const a = loadMajorBalances('ethereum', ME);
  const b = loadMajorBalances('ethereum', ME, true);
  done({});
  await Promise.all([a, b]);
  expect(mockRead).toHaveBeenCalledTimes(1);
});

it('asks nothing on a network with no list', async () => {
  await loadMajorBalances('custom:999', ME);
  expect(mockRead).not.toHaveBeenCalled();
});

describe('useMajorBalances', () => {
  it('reads only once open, and keeps the last numbers when a read fails', async () => {
    const view = await renderHook(({ open }: { open: boolean }) => useMajorBalances(ME, 'ethereum', open), { initialProps: { open: false } });
    expect(mockRead).not.toHaveBeenCalled();
    expect(view.result.current.status).toBe('idle');
    await act(async () => view.rerender({ open: true }));
    expect(mockRead).toHaveBeenCalledTimes(1);
    expect(view.result.current).toMatchObject({ status: 'ok', balances: { [USDC.key]: 1n } });

    mockRead.mockRejectedValueOnce(new Error('down'));
    await act(async () => view.result.current.refresh());
    expect(view.result.current).toMatchObject({ status: 'error', balances: { [USDC.key]: 1n } });
  });
});
