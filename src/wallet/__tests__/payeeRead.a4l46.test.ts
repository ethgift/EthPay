/** Audit A4-L46: whether a contract is a vault, asked of every RPC of the network side by side. */
import { getAddress, HttpRequestError, RpcRequestError } from 'viem';

import { NETWORKS } from '@/core/chain/networks';

import { paidPayee } from '../payeeRead';

// Made-up addresses.
const VAULT = getAddress('0x3333333333333333333333333333333333333333');
const PAYEE = getAddress('0xbad0000000000000000000000000000000000bad');
const TOKEN = getAddress('0x4444444444444444444444444444444444444444');

const mockRpcs: { answers: ((asked?: string) => Promise<unknown>)[]; asked: unknown[] } = { answers: [], asked: [] };
jest.mock('@/wallet/opinions', () => ({
  opinions: () =>
    mockRpcs.answers.map((answer) => ({
      readContract: ({ address, functionName }: { address: string; functionName: string }) => {
        mockRpcs.asked.push([address, functionName]);
        return answer(functionName);
      },
    })),
}));
const net = NETWORKS.ethereum;
const checks = [{ payee: PAYEE, is: 'asset' as const }];
const yes = async () => TOKEN;
const no = async () => {
  throw new Error('execution reverted');
};
const never = () => new Promise<never>(() => {});

beforeEach(() => {
  mockRpcs.answers = [];
  mockRpcs.asked = [];
});

it('one RPC that says so is enough, whatever the others say or do not say', async () => {
  for (const answers of [[yes, yes, yes], [no, yes, never], [never, never, yes]]) {
    mockRpcs.answers = answers;
    await expect(paidPayee(net, VAULT, checks)).resolves.toBe(checks[0]);
  }
  expect(mockRpcs.asked[0]).toEqual([VAULT, 'asset']);
});

it('no RPC says so, the zero address, or no address at all: none', async () => {
  for (const answers of [[no, no, no], [async () => '0x0000000000000000000000000000000000000000'], [async () => 'x']]) {
    mockRpcs.answers = answers;
    await expect(paidPayee(net, VAULT, checks)).resolves.toBeNull();
  }
});

it('A4-J174: nobody said anything of it, too late or refused: that is no "no", and the call is red', async () => {
  const down = async () => {
    throw new HttpRequestError({ url: 'https://rpc.example' });
  };
  const limited = async () => {
    throw new RpcRequestError({ body: {}, error: { code: -32005, message: 'rate limit' }, url: 'https://rpc.example' });
  };
  for (const answers of [[down, limited, down], [never, never], [limited, never], []]) {
    mockRpcs.answers = answers;
    await expect(paidPayee(net, VAULT, checks, 20)).resolves.toBe('unknown');
  }
  // One that did answer is enough, and so is a yes; of two questions, each needs its own answer.
  mockRpcs.answers = [down, no, never];
  await expect(paidPayee(net, VAULT, checks, 20)).resolves.toBeNull();
  mockRpcs.answers = [down, yes];
  await expect(paidPayee(net, VAULT, checks, 20)).resolves.toBe(checks[0]);
  mockRpcs.answers = [(asked?: string) => (asked === 'asset' ? no() : down())];
  await expect(paidPayee(net, VAULT, [...checks, { payee: PAYEE, is: 'token' }], 20)).resolves.toBe('unknown');
});

it('A4-J174: an answer that takes two seconds is waited for', async () => {
  jest.useFakeTimers();
  try {
    mockRpcs.answers = [() => new Promise((resolve) => setTimeout(() => resolve(TOKEN), 2000))];
    const said = paidPayee(net, VAULT, checks);
    await jest.advanceTimersByTimeAsync(2000);
    await expect(said).resolves.toBe(checks[0]);
  } finally {
    jest.useRealTimers();
  }
});

it('never waits longer than the time given', async () => {
  mockRpcs.answers = [never, no];
  await expect(paidPayee(net, VAULT, checks, 20)).resolves.toBeNull();
});

describe('a call whose contract may be of several kinds (audit A4-M19)', () => {
  const OTHER = getAddress('0xbad0000000000000000000000000000000000002');
  const only = (...names: string[]) => async (asked?: string) => (names.includes(asked!) ? TOKEN : no());

  it('one receiver by all of them: the first yes is enough, at once', async () => {
    const same = (['token', 'underlying', 'nonfungiblePositionManager'] as const).map((is) => ({ payee: PAYEE, is }));
    for (const is of ['token', 'underlying', 'nonfungiblePositionManager'] as const) {
      mockRpcs.answers = [never, only(is), never];
      await expect(paidPayee(net, VAULT, same)).resolves.toMatchObject({ payee: PAYEE });
    }
    mockRpcs.answers = [only('SUSHI'), only()];
    await expect(paidPayee(net, VAULT, same)).resolves.toBeNull();
  });

  it('others by another kind (a multicall): everyone its contract pays is named, and nobody it does not', async () => {
    const two = [
      { payee: PAYEE, is: 'asset' as const },
      { payee: OTHER, is: 'token' as const },
    ];
    mockRpcs.answers = [only('asset', 'token'), no];
    await expect(paidPayee(net, VAULT, two)).resolves.toEqual({ payee: PAYEE, is: 'asset', more: [OTHER] });
    mockRpcs.answers = [only('token'), no];
    await expect(paidPayee(net, VAULT, two)).resolves.toBe(two[1]);
    // One RPC never answers: what the others said, when the time is over.
    mockRpcs.answers = [only('asset'), never];
    await expect(paidPayee(net, VAULT, two, 20)).resolves.toBe(two[0]);
  });

  it('one is known, and of the other nobody said anything: that it may be paid too is not left out (audit A4-J233)', async () => {
    const two = [
      { payee: PAYEE, is: 'asset' as const },
      { payee: OTHER, is: 'token' as const },
    ];
    const down = async () => {
      throw new HttpRequestError({ url: 'https://rpc.example', status: 429 });
    };
    const part = (second: () => Promise<unknown>) => (asked?: string) => (asked === 'asset' ? yes() : second());
    for (const second of [down, never]) {
      mockRpcs.answers = [part(second), never];
      await expect(paidPayee(net, VAULT, two, 20)).resolves.toEqual({ ...two[0], open: true });
    }
    // The same receiver by both: there is nobody else.
    mockRpcs.answers = [part(down)];
    await expect(paidPayee(net, VAULT, [two[0], { ...two[1], payee: PAYEE }], 20)).resolves.toMatchObject({ payee: PAYEE });
    await expect(paidPayee(net, VAULT, [two[0], { ...two[1], payee: PAYEE }], 20)).resolves.not.toHaveProperty('open');
  });
});
