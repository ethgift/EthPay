/**
 * Audit A4-J203: at the register the ordinary QR waits for the watch to have begun (A4-L82), and one RPC that gave no
 * answer at all held it back until its time-out (8 s, and twice that for the coin), at every order, with the two answers
 * that are needed there at once. Now the others get START_GRACE_MS more once enough have answered, and close. The real
 * startWatch; only the RPCs are made up.
 */
import type { Address, Hex } from 'viem';

import { CoinNotCheckable, lookAgain, START_GRACE_MS, START_SPREAD, startWatch, TooFewAnswers, type Reader, type WatchTarget } from '../watch';

const SHOP = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const JPYC = '0x5FbDB2315678afecb367f032d93F642f64180aa3' as Address;
const TOKEN: WatchTarget = { token: JPYC, to: SHOP, amount: 450n };
const COIN: WatchTarget = { ...TOKEN, token: null };
const TIME_OUT = 8_000;

/** An RPC whose answers take `ms`; past the time-out there is none. */
const rpc = (head: bigint, ms = 200, code: Hex | null = '0x', codeMs = ms): Reader => {
  const after = <T,>(value: T, wait: number) => new Promise<T>((ok, no) => setTimeout(() => (wait < TIME_OUT ? ok(value) : no(new Error('timeout'))), Math.min(wait, TIME_OUT)));
  return { getBlockNumber: () => after(head, ms), getCode: () => after(code, codeMs) } as unknown as Reader;
};
const SILENT = 60_000;
const silent = (head = 0n) => rpc(head, SILENT);

/** When the watch began (ms), and with what. */
const begins = async (clients: Reader[], target = TOKEN) => {
  let at: number | null = null;
  const t0 = Date.now();
  const got = startWatch(clients, target).then(
    (state) => ((at = Date.now() - t0), state),
    (e: unknown) => ((at = Date.now() - t0), e),
  );
  await jest.advanceTimersByTimeAsync(2 * TIME_OUT + 1);
  return { at: at as number | null, got: await got };
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it.each([0, 1, 2])('RPC %i of three is silent: the watch begins on the two that answer, as if the third had failed', async (place) => {
  const clients = [rpc(100n), rpc(100n), rpc(100n)].map((c, i) => (i === place ? silent() : c));
  for (const target of [TOKEN, COIN]) {
    const { at, got } = await begins(clients, target);
    expect(at).toBe(200 + START_GRACE_MS);
    expect(got).toMatchObject({ start: 100n, scanned: 100n });
    expect(got).not.toHaveProperty('low');
  }
});

it('with everyone there, nobody is waited for longer than it takes', async () => {
  expect(await begins([rpc(100n), rpc(101n, 300), rpc(100n, 900)])).toMatchObject({ at: 900, got: { start: 100n } });
});

it('the third still counts when it comes in the time left: one far ahead is outvoted, and an earlier payment stays earlier', async () => {
  expect(await begins([rpc(100n), rpc(107n), rpc(100n, 1_600)])).toMatchObject({ at: 1_600, got: { start: 100n } });
  expect(await begins([rpc(98n), rpc(100n), rpc(100n, 1_600)])).toMatchObject({ at: 1_600, got: { start: 100n } });
});

it('two answers far apart: the full wait, as which of them is wrong cannot be told', async () => {
  const far = 100n + START_SPREAD + 1n;
  expect(await begins([rpc(100n), rpc(far), rpc(100n, 5_000)])).toMatchObject({ at: 5_000, got: { start: 100n } });
  expect(await begins([rpc(100n), rpc(far), silent()])).toMatchObject({ at: TIME_OUT, got: { start: far, low: 100n } });
});

it('fewer than are needed: the full wait, and no start', async () => {
  const { at, got } = await begins([rpc(100n), silent(), silent()]);
  expect(at).toBe(TIME_OUT);
  expect(got).toBeInstanceOf(TooFewAnswers);
});

it('the coin: any answer that the address has code still keeps the QR away', async () => {
  for (const clients of [
    [rpc(100n, 200, '0x6001'), rpc(100n), silent()],
    [rpc(100n), rpc(100n), rpc(100n, 200, '0x6001', 1_600)],
  ]) {
    expect((await begins(clients, COIN)).got).toBeInstanceOf(CoinNotCheckable);
  }
  const one = await begins([rpc(100n), rpc(100n, 200, '0x', SILENT), rpc(100n, 200, '0x', SILENT)], COIN);
  expect(one).toMatchObject({ at: TIME_OUT });
  expect(one.got).toBeInstanceOf(TooFewAnswers);
});

it('the one that was silent is asked again at the next look, and counts there', async () => {
  const { got } = await begins([rpc(100n), rpc(100n), silent()]);
  const back = { ...rpc(99n), getLogs: jest.fn(async () => []) } as unknown as Reader;
  const others = [rpc(103n), rpc(103n)].map((c) => ({ ...c, getLogs: jest.fn(async () => []) }) as unknown as Reader);
  const next = lookAgain([...others, back], TOKEN, got as Awaited<ReturnType<typeof startWatch>>);
  await jest.advanceTimersByTimeAsync(TIME_OUT);
  // No further than the least advanced one has: nothing yet.
  expect((await next).scanned).toBe(100n);
  expect(others[0].getLogs).not.toHaveBeenCalled();
});
