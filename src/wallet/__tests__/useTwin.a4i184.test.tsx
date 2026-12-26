/**
 * Audit A4-I184: a send whose cancel is in a block never ran, and still 「同じ相手に先ほど送金しています」 stood before the
 * next one to the same recipient, asking for Face ID or the PIN. On a network the owner added, that a cancel is in is
 * one endpoint's word: it is said there as before. And A4-I182: the hook draws again while a signature is counted down.
 */
import { act, renderHook } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import type { TxRecord } from '@/core/activity/activity';
import { setClockSource } from '@/core/guard/clock';
import type { SendRecord } from '@/core/history/history';

import { getActivityStore } from '../activityStore';
import { useTwin } from '../useTwin';

jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});

// Public development addresses (Hardhat/Foundry), no real funds.
const ME = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const TO = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as Address;
const h = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;
const START = 1_900_000_000_000;
const clock = { ms: 0 };

const send = (over: Partial<SendRecord> = {}): SendRecord => ({ hash: h(1), network: 'ethereum', tokenId: 'ethereum:JPYC', from: ME, to: TO, amount: '400', at: START - 60_000, status: 'pending', ...over });
const record = (over: Partial<TxRecord> = {}): TxRecord => ({ id: 'x1', network: 'ethereum', from: ME, fn: 'transfer', site: null, at: START - 60_000, state: 'cancelled', nonce: 1, hashes: [h(1), h(2), h(3)], cancelHash: h(3), mined: h(3), kind: 'send', ...over });

beforeEach(() => {
  clock.ms = 0;
  setClockSource({ wall: () => START + clock.ms, mono: () => ({ boot: 'test', ms: clock.ms }) });
  getActivityStore().update(() => []);
});
afterEach(() => setClockSource(null));

const said = async (history: SendRecord[], network: SendRecord['network'] = 'ethereum') => (await renderHook(() => useTwin(history))).result.current(TO, network);

it('a send that is out is said; once its cancel is in a block, not', async () => {
  getActivityStore().update(() => [record({ state: 'sent', mined: undefined })]);
  expect((await said([send()]))?.minutes).toBe(1);
  getActivityStore().update(() => [record()]);
  expect(await said([send()])).toBeNull();
  // Sent again faster before it was cancelled: listed under any of its hashes.
  expect(await said([send({ hash: h(2) })])).toBeNull();
});

it('another send to them is said all the same, and so is one that got in though a cancel was sent', async () => {
  getActivityStore().update(() => [record()]);
  expect((await said([send(), send({ hash: h(9), at: START - 5 * 60_000 })]))?.send.hash).toBe(h(9));
  getActivityStore().update(() => [record({ state: 'done', mined: h(1) })]);
  expect((await said([send({ status: 'confirmed' })]))?.minutes).toBe(1);
});

it('one that something else took the place of (送れず) is still said', async () => {
  getActivityStore().update(() => [record({ state: 'lost', cancelHash: undefined, mined: undefined, hashes: [h(1)] })]);
  expect((await said([send()]))?.minutes).toBe(1);
});

it('on a network the owner added, a cancel is one endpoint’s word: said as before', async () => {
  const network = 'custom:43114' as SendRecord['network'];
  getActivityStore().update(() => [record({ network })]);
  expect((await said([send({ network, tokenId: 'custom:43114:AVAX' })], network))?.minutes).toBe(1);
});

it('so is a cancel no public RPC showed, on any network (audit A4 C368)', async () => {
  getActivityStore().update(() => [record({ oneSaid: true })]);
  expect((await said([send()]))?.minutes).toBe(1);
});

it('A4-I182: a signature is counted down on a screen nobody touches, and no timer runs without one', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
  try {
    const signed = send({ kind: 'signed', status: 'failed', at: START, sponsored: { seq: '0', deadline: String(START / 1000 + 600) } });
    const list: SendRecord[] = [signed];
    let drawn = 0;
    const { result, unmount } = await renderHook(() => {
      drawn++;
      return useTwin(list)(TO, 'ethereum');
    });
    expect(result.current?.left).toBe(10);
    const pass = (ms: number) =>
      act(async () => {
        clock.ms += ms;
        jest.advanceTimersByTime(ms);
      });
    await pass(8 * 60_000);
    expect(result.current?.left).toBe(2);
    await pass(4 * 60_000);
    expect(result.current).toBeNull();
    const before = drawn;
    await pass(10 * 60_000);
    expect(drawn).toBe(before);
    // Left out where the screen has said it ran out unused.
    clock.ms = 0;
    expect((await renderHook(() => useTwin(list)(TO, 'ethereum', h(1)))).result.current).toBeNull();
    expect((await renderHook(() => useTwin(list)(TO, 'ethereum', h(7)))).result.current?.left).toBe(10);
    await unmount();
  } finally {
    jest.useRealTimers();
  }
});
