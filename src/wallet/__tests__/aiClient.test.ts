import { aiClient, sourceFetcher, STUB_KEY } from '../aiClient';

/**
 * How AI拡張 reaches the outside, with a stand-in for `expo/fetch`: where
 * the owner's key goes, and where it never goes.
 */
type Call = { url: string; init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; redirect?: string } };
const mockCalls: Call[] = [];
const mockAnswer: { make: (call: Call) => Promise<unknown> } = { make: async () => ({ status: 200, headers: { get: () => null }, text: async () => '{}', json: async () => ({}), body: null }) };
jest.mock('expo/fetch', () => ({
  fetch: (url: string, init: Call['init']) => {
    const call = { url, init };
    mockCalls.push(call);
    return mockAnswer.make(call);
  },
}));
const mockSettings = { devStub: false };
jest.mock('../devLoopback', () => ({ devLoopback: { stub: () => mockSettings.devStub } }));

// A made-up string in the shape of a key. It opens nothing.
const REAL = `sk-ant-api03-${'r'.repeat(40)}`;
const everything = () => JSON.stringify(mockCalls.map((c) => [c.url, c.init.headers, c.init.body]));

beforeEach(() => {
  mockCalls.length = 0;
  mockSettings.devStub = false;
  mockAnswer.make = async () => ({ status: 200, headers: { get: () => null }, text: async () => '{}', json: async () => ({}), body: null });
});

describe('talking to the AI company', () => {
  it('sends the key to the company\'s own host only, and follows no redirect with it', async () => {
    await aiClient('claude')!.checkKey(REAL, 'claude-opus-5-5');
    expect(mockCalls).toHaveLength(1);
    expect(new URL(mockCalls[0].url).host).toBe('api.anthropic.com');
    expect(mockCalls[0].init.headers!['x-api-key']).toBe(REAL);
    expect(mockCalls[0].init.redirect).toBe('error');
    // Never in the address of the request.
    expect(mockCalls[0].url).not.toContain(REAL);
  });

  it('with the development stand-in switched on, the stand-in gets its own made-up key and never the owner\'s', async () => {
    mockSettings.devStub = true;
    const client = aiClient('claude')!;
    await client.checkKey(REAL, 'claude-opus-5-5');
    await client.send(REAL, { model: 'claude-opus-5-5', system: 's', tools: [], turns: [{ role: 'user', text: 'x' }] }, () => {}).catch(() => {});
    expect(mockCalls).toHaveLength(2);
    for (const call of mockCalls) {
      expect(new URL(call.url).host).toBe('127.0.0.1:8098');
      expect(call.init.headers!['x-api-key']).toBe(STUB_KEY);
    }
    expect(everything()).not.toContain(REAL);
  });
});

describe('one client for the app\'s life', () => {
  it('per provider and per stand-in: what it learns about a key is not learnt again on every message', () => {
    expect(aiClient('claude')).toBe(aiClient('claude'));
    mockSettings.devStub = true;
    // Switching the stand-in on gives the stand-in's own client, never the company's.
    expect(aiClient('claude')).not.toBe((mockSettings.devStub = false, aiClient('claude')));
  });
});

describe('asking the source repository', () => {
  it('gives up on a request that hangs', async () => {
    jest.useFakeTimers();
    try {
      mockAnswer.make = (call) => new Promise((_resolve, reject) => call.init.signal!.addEventListener('abort', () => reject(new Error('aborted'))));
      const asked = sourceFetcher('https://example.org/x', { headers: { accept: 'application/json' } });
      const outcome = asked.then(
        () => 'answered',
        () => 'given up',
      );
      await jest.advanceTimersByTimeAsync(21_000);
      expect(await outcome).toBe('given up');
      expect(mockCalls[0].init.signal!.aborted).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('carries no key at all', async () => {
    await sourceFetcher('https://example.org/x', { headers: { accept: 'application/json' } });
    expect(Object.keys(mockCalls[0].init.headers!)).toEqual(['accept']);
  });
});
