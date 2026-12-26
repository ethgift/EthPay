/** Whether the phone reaches the internet: any answer of the network's own endpoints, not what the phone says of its Wi-Fi. */
import { NETWORKS } from '@/core/chain/networks';

import { phoneOnline } from '../phoneOnline';

let mockOwn: string | null = null;
jest.mock('../rpcKeys', () => ({ rpcUrlFor: () => mockOwn }));
jest.mock('@/store/settings', () => ({ getSettingsStore: () => ({ get: () => 'ethereum' }) }));

const real = globalThis.fetch;
const ask = jest.fn<Promise<unknown>, [string, RequestInit]>();
beforeEach(() => {
  mockOwn = null;
  ask.mockReset();
  globalThis.fetch = ask as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = real;
});

describe('phoneOnline', () => {
  it('yes as soon as one endpoint answers, an error among them (429)', async () => {
    ask.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ status: 429 }).mockReturnValue(new Promise(() => {}));
    await expect(phoneOnline()).resolves.toBe(true);
  });

  it('no when none of them does', async () => {
    ask.mockRejectedValue(new Error('A server with the specified hostname could not be found.'));
    await expect(phoneOnline()).resolves.toBe(false);
  });

  it('no when none has answered in 6 s: every read is let go', async () => {
    jest.useFakeTimers();
    try {
      ask.mockImplementation((_url, init) => new Promise((_ok, no) => init.signal!.addEventListener('abort', () => no(new Error('aborted')))));
      const said = phoneOnline();
      await jest.advanceTimersByTimeAsync(6_000);
      await expect(said).resolves.toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks the endpoints the wallet asks anyway, the own one first, for the number of the chain only, with no cookies', async () => {
    mockOwn = 'https://own.example.com/key';
    ask.mockResolvedValue({ status: 200 });
    await phoneOnline();
    expect(ask.mock.calls.map(([u]) => u)).toEqual([mockOwn, ...NETWORKS.ethereum.rpcs].slice(0, 3));
    for (const [, init] of ask.mock.calls) {
      expect(JSON.parse(init.body as string)).toMatchObject({ method: 'eth_chainId', params: [] });
      expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' });
    }
  });
});
