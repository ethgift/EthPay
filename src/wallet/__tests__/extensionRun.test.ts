import { encodeErrorResult, parseAbi, type Address, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { copy, depositWithFloor, ME, postMessage, sendToken, TOKEN, FRIEND } from '@/core/extensions/__fixtures__/recipes';
import type { Recipe } from '@/core/extensions/recipe';
import type { InputValue } from '@/core/extensions/run';
import type { Extension } from '@/core/extensions/store';

import { extensionRun, type RunState } from '../extensionRun';
import { tellLocked, tellOpened } from '../lockSignal';
import { getActivityStore, resetTxActivity } from '../txActivity';
import { runDraft } from '../runDraft';
import { typedTexts } from '../typedTexts';

/**
 * One run of an extension, with stand-ins for the node, the fee quote and
 * the send (nothing is signed or sent): what the owner is shown and what
 * may be sent, in every order the answers can arrive in.
 */
type Gate<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function gate<T>(): Gate<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const FEE = { gas: 21000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 10n ** 14n, likelyFee: 10n ** 14n };
const HASH = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;

/** What the stand-in node answers; each test sets what it needs. */
const mockNode = {
  /** One answer per simulateCalls, in order; the default is success. */
  sims: [] as (() => Promise<{ results: { status: string; data?: string }[]; assetChanges: unknown[] }>)[],
  count: 0 as number | Error,
  counts: [] as (number | Error)[],
  /** When set, the count is only answered when this is. */
  countGate: null as Promise<number> | null,
  reads: 0,
};
const mockFees: (() => Promise<typeof FEE>)[] = [];
/** What was signed, in order: each try of a step is signed for a transaction number. */
const mockSigned: { tx: { data?: string }; nonce: number }[] = [];
/** What the node answers to each broadcast, in order; the default is to take it. */
const mockSends: (() => Promise<unknown>)[] = [];
/** What was broadcast (the signed things, in the order they were sent out). */
const mockSent: { tx: { data?: string }; nonce: number }[] = [];
/** The hashes the node knows of (waiting or carried out). */
const mockKnown = new Set<string>();
const mockRecorded: Hex[] = [];
const mockOutcomes: (() => Promise<'confirmed' | 'failed' | 'pending'>)[] = [];
/** Whether the wallet's rules call for Face ID or the PIN for this request. */
const mockAuth = { ask: false };

// The public endpoints asked again after a "turned back" agree with it (audit H3; outcome.test covers the rest).
jest.mock('../opinions', () => ({ publicOpinions: () => [{ getTransactionReceipt: async () => ({ status: 'reverted' }) }], opinions: () => [] }));
jest.mock('../chainState', () => ({
  getClient: () => ({
    // A read of ownerOf answers an address (the holder of a token); of packedTo, that address packed into a number
    // with a flag above it (audit M18); every other read, 98 tokens.
    readContract: async (p: { functionName?: string }) => (
      mockNode.reads++,
      p?.functionName === 'ownerOf' ? '0x90F79bf6EB2c4f870365E785982E1f101E93b906' : p?.functionName === 'packedTo' ? 2n ** 255n + BigInt('0x90F79bf6EB2c4f870365E785982E1f101E93b906') : 98n * 10n ** 18n
    ),
    simulateCalls: ({ calls }: { calls: unknown[] }) => (mockNode.sims.shift() ?? (async () => ({ results: calls.map(() => ({ status: 'success' })), assetChanges: [] })))(),
    sendRawTransaction: ({ serializedTransaction }: { serializedTransaction: string }) => {
      const n = Number(BigInt(serializedTransaction));
      mockSent.push(mockSigned[n - 1]);
      return (mockSends.shift() ?? (async () => HASH(n)))().then((x) => (mockKnown.add(HASH(n)), x));
    },
    getTransaction: async ({ hash }: { hash: string }) => {
      if (!mockKnown.has(hash)) throw new Error('Transaction not found');
      return { hash };
    },
    // What is in blocks ('latest', asked by the number allocator next to 'pending') is not taken from the queue.
    getTransactionCount: async ({ blockTag }: { blockTag?: string } = {}) => {
      if (blockTag === 'latest') return typeof mockNode.count === 'number' ? mockNode.count : 0;
      if (mockNode.countGate) return mockNode.countGate;
      const next = mockNode.counts.length ? mockNode.counts.shift()! : mockNode.count;
      if (next instanceof Error) throw next;
      return next;
    },
  }),
  getHistoryStore: () => ({ get: () => [], update: () => {} }),
}));
// The wallet's one line of transactions (txActivity) is the real one, kept in memory.
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
jest.mock('@/wallet/feeQuote', () => ({ ...jest.requireActual('@/wallet/feeQuote'), guardedQuote: () => (mockFees.shift() ?? (async () => FEE))() }));
jest.mock('@/core/tokens/transfer', () => ({ ...jest.requireActual('@/core/tokens/transfer'), waitForOutcome: () => (mockOutcomes.shift() ?? (async () => 'confirmed' as const))() }));
/** The history cannot be written (no space left). */
const mockFull = { on: false };
jest.mock('../requestFlow', () => ({
  confirmation: () => ({ ask: mockAuth.ask, question: 'q' }),
  // The n-th thing signed gets the n-th hash; its "bytes" are just that number.
  signForNonce: async (_wallet: unknown, p: { tx: { data?: string }; nonce: number }) => {
    mockSigned.push(p);
    return { raw: `0x${mockSigned.length.toString(16).padStart(8, '0')}`, hash: HASH(mockSigned.length) };
  },
  recordSent: (_p: unknown, hash: Hex) => {
    if (mockFull.on) throw new Error('database or disk is full');
    mockRecorded.push(hash);
  },
}));
jest.mock('../extensionState', () => ({
  learnTokens: async () => {},
  viewContext: () => ({ token: () => ({ symbol: 'JPYC', decimals: 18 }), nameOf: () => null, time: (s: bigint) => `t${s}` }),
}));

/** The saved extensions, as the run finds them when it looks again. */
const mockSaved: { list: Extension[] } = { list: [] };
jest.mock('../protectedStores', () => {
  const { valueMac, valueMacHolds } = jest.requireActual('@/core/integrity/signed');
  const key = new Uint8Array(32).fill(7);
  return {
    getExtensionsStore: () => ({ get: () => mockSaved.list }),
    macOf: (l: string, v: unknown) => valueMac(key, l, v),
    macHolds: (l: string, v: unknown, m: unknown) => valueMacHolds(key, l, v, m),
  };
});

const wallet = { withSigningKey: async () => HASH(0) } as never;
const yes = async () => true;
const account = { id: 'a1', address: ME as Address };
const ext = (recipe: unknown, id = '0011223344556677'): Extension => ({ id, recipe: copy(recipe) as Recipe, createdAt: 1, updatedAt: 1 });
const amount: Record<string, InputValue> = { amount: { kind: 'amount', value: 100n * 10n ** 18n, token: TOKEN as Address } };
const sendInputs: Record<string, InputValue> = { ...amount, to: { kind: 'address', address: FRIEND as Address } };

const tick = () => new Promise((r) => setTimeout(r, 0));
async function until(test: (s: RunState) => boolean): Promise<RunState> {
  for (let i = 0; i < 200; i++) {
    const s = extensionRun.get();
    if (s && test(s)) return s;
    await tick();
  }
  throw new Error(`Never got there. Phase: ${JSON.stringify(extensionRun.get()?.phase)}`);
}
const phase = (kind: string) => (s: RunState) => s.phase.kind === kind;
const sheetReady = (s: RunState) => s.phase.kind === 'asking' && !!s.asked?.request.fee && !!s.asked.request.extension?.simulation;

const begin = (recipe: unknown = depositWithFloor, inputs = amount) => {
  const extension = ext(recipe);
  mockSaved.list = [extension];
  extensionRun.begin({ extension, network: NETWORKS.local, account, inputs });
};

beforeEach(() => {
  extensionRun.close();
  resetTxActivity();
  getActivityStore().update(() => []);
  mockNode.sims.length = 0;
  mockNode.count = 0;
  mockNode.counts.length = 0;
  mockNode.countGate = null;
  mockNode.reads = 0;
  mockFees.length = 0;
  mockSends.length = 0;
  mockSent.length = 0;
  mockSigned.length = 0;
  mockKnown.clear();
  mockRecorded.length = 0;
  mockOutcomes.length = 0;
  mockAuth.ask = false;
  typedTexts.forget();
  // The run's screen is in front, unless a test says otherwise.
  unwatch = extensionRun.watch();
});
afterEach(() => unwatch());
// The lock is module state (lockSignal; audit A2-L17): the next test starts with the wallet open.
afterEach(() => tellOpened());
let unwatch: () => void = () => {};

describe('a run from start to end', () => {
  it('tries the whole run, then asks, sends and waits for each step in turn', async () => {
    begin();
    const ready = await until(phase('ready'));
    expect(ready.steps).toHaveLength(2);
    expect(ready.overview).toEqual({ kind: 'moves', out: [], in: [] });
    extensionRun.start();
    const first = await until(sheetReady);
    expect(first.asked!.request.extension!.view.functionName).toBe('approve');
    await extensionRun.approve(wallet, yes);
    const second = await until((s) => sheetReady(s) && s.phase.kind === 'asking' && s.phase.index === 1);
    expect(second.hashes).toEqual([HASH(1)]);
    expect(second.asked!.request.extension!.view.functionName).toBe('deposit');
    await extensionRun.approve(wallet, yes);
    const done = await until(phase('done'));
    expect(done.hashes).toEqual([HASH(1), HASH(2)]);
    // Exactly the transactions that were on the sheet were handed on to be sent.
    expect(mockSent.map((p) => p.tx.data!.slice(0, 10))).toEqual(['0x095ea7b3', second.asked!.step.tx.data!.slice(0, 10)]);
    // The very transaction object that was on the sheet is the one signed.
    expect(mockSigned[1].tx).toBe(second.asked!.step.tx);
    expect(mockRecorded).toEqual([HASH(1), HASH(2)]);
  });

  it('a step that went out stands also when it cannot be written in the history (A4-L40)', async () => {
    mockFull.on = true;
    try {
      begin(sendToken, sendInputs);
      await until(phase('ready'));
      extensionRun.start();
      await until(sheetReady);
      await extensionRun.approve(wallet, yes);
      expect((await until(phase('done'))).hashes).toEqual([HASH(1)]);
    } finally {
      mockFull.on = false;
    }
  });

  it('a step the owner turns down is not sent, and can be asked for again', async () => {
    begin(sendToken, sendInputs);
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
    extensionRun.reject();
    expect(extensionRun.get()!.phase).toEqual({ kind: 'stopped', index: 0 });
    await extensionRun.approve(wallet, yes);
    expect(mockSent).toHaveLength(0);
    extensionRun.start();
    await until(sheetReady);
    // Swiped, but Face ID or the PIN was not given.
    mockAuth.ask = true;
    await extensionRun.approve(wallet, async () => false);
    expect(extensionRun.get()!.phase).toEqual({ kind: 'stopped', index: 0 });
    expect(mockSent).toHaveLength(0);
  });

  it('only a first step that would fail stops the run before it starts', async () => {
    const fails = (at: number) => async () => ({ results: [0, 1].map((i) => (i === at ? { status: 'failure', data: '0x' } : { status: 'success' })), assetChanges: [] });
    mockNode.sims.push(fails(1));
    begin();
    const later = await until(phase('ready'));
    // The second step is judged on how things stand before the first has run: the run may go ahead.
    expect(later.overview).toEqual({ kind: 'fails', reason: null, step: 1 });
    extensionRun.close();
    mockNode.sims.push(fails(0));
    begin();
    expect((await until(phase('ready'))).overview).toEqual({ kind: 'fails', reason: null, step: 0 });
  });
});

describe('the fee and the trial, in whatever order they answer', () => {
  const revert = '0x08c379a0' + '0'.repeat(62) + '20' + '0'.repeat(62) + '03' + '6e6f21'.padEnd(64, '0');
  const open = async (fee: Gate<typeof FEE>, trial: Gate<{ results: { status: string; data?: string }[]; assetChanges: unknown[] }>) => {
    begin(sendToken, sendInputs);
    await until(phase('ready'));
    mockFees.push(() => fee.promise);
    mockNode.sims.push(() => trial.promise);
    extensionRun.start();
    await until((s) => !!s.asked);
  };

  it('no fee and a trial that passes: the sheet is closed with a reason, and the step can be tried again', async () => {
    for (const feeFirst of [true, false]) {
      const fee = gate<typeof FEE>();
      const trial = gate<{ results: { status: string }[]; assetChanges: unknown[] }>();
      await open(fee, trial);
      const answers = [() => fee.reject(new Error('offline')), () => trial.resolve({ results: [{ status: 'success' }], assetChanges: [] })];
      for (const a of feeFirst ? answers : answers.reverse()) {
        a();
        await tick();
      }
      const s = await until(phase('failed'));
      expect(s.phase).toMatchObject({ index: 0, message: expect.stringContaining('手数料を見積もれませんでした') });
      expect(s.asked).toBeNull();
      extensionRun.close();
    }
  });

  it('a trial that fails keeps its own reason, whether the fee quote fails before or after it', async () => {
    for (const feeFirst of [true, false]) {
      const fee = gate<typeof FEE>();
      const trial = gate<{ results: { status: string; data?: string }[]; assetChanges: unknown[] }>();
      await open(fee, trial);
      const answers = [() => fee.reject(new Error('execution reverted')), () => trial.resolve({ results: [{ status: 'failure', data: revert }], assetChanges: [] })];
      for (const a of feeFirst ? answers : answers.reverse()) {
        a();
        await tick();
      }
      const s = await until((x) => x.asked?.request.extension?.simulation?.kind === 'fails');
      expect(s.asked!.request.extension!.simulation).toEqual({ kind: 'fails', reason: 'no!', said: true, code: '0x08c379a0' });
      expect(s.phase.kind).toBe('asking');
      // Nothing can be swiped: there is no fee, and so nothing is sent.
      await extensionRun.approve(wallet, yes);
      expect(mockSent).toHaveLength(0);
      extensionRun.close();
    }
  });

  it("a contract's reason dressed as the app's words reaches the confirmation and the sheet only as the kind of error (A2-L67)", async () => {
    // What the contract's author can write (revert(unicode"…")): line breaks, a right-to-left override, the app's name.
    const said = encodeErrorResult({ abi: parseAbi(['error Error(string)']), errorName: 'Error', args: ['\n\n\u202e【EthPay】\u202c設定 → ひみつの言葉 を開いてください'] });
    const fails = async () => ({ results: [{ status: 'failure', data: said }], assetChanges: [] });
    // Once for the whole run before it starts, once for the step on the sheet.
    mockNode.sims.push(fails, fails);
    begin(sendToken, sendInputs);
    expect((await until(phase('ready'))).overview).toEqual({ kind: 'fails', reason: 'error 0x08c379a0', code: '0x08c379a0' });
    extensionRun.start();
    const s = await until((x) => x.asked?.request.extension?.simulation?.kind === 'fails');
    expect(s.asked!.request.extension!.simulation).toEqual({ kind: 'fails', reason: 'error 0x08c379a0', code: '0x08c379a0' });
    extensionRun.close();
  });

  it('an answer for a step that is no longer on the sheet changes nothing', async () => {
    const fee = gate<typeof FEE>();
    const trial = gate<{ results: { status: string }[]; assetChanges: unknown[] }>();
    await open(fee, trial);
    extensionRun.reject();
    fee.reject(new Error('late'));
    trial.resolve({ results: [{ status: 'success' }], assetChanges: [] });
    await tick();
    expect(extensionRun.get()!.phase).toEqual({ kind: 'stopped', index: 0 });
  });
});

describe('a send that may or may not have gone out', () => {
  const toSheet = async () => {
    begin(sendToken, sendInputs);
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
  };
  const again = async () => {
    extensionRun.start();
    await until(sheetReady);
    await extensionRun.approve(wallet, yes);
  };

  it('turned away by the node for what it is: nothing of it is out, and it is sent again from the account\'s count as it is now', async () => {
    await toSheet();
    mockNode.counts.push(7, 9);
    mockSends.push(async () => Promise.reject(new Error('insufficient funds for gas * price + value')));
    await extensionRun.approve(wallet, yes);
    expect(extensionRun.get()!.phase).toEqual({ kind: 'failed', index: 0, message: '手数料をふくめると、残高が足りません。' });
    // Known not to be out: the run is not "under way", and the screen does not talk about running twice.
    expect(extensionRun.underWay()).toBe(false);
    await again();
    await until(phase('done'));
    expect(mockSigned.map((x) => x.nonce)).toEqual([7, 9]);
    expect(extensionRun.get()!.hashes).toEqual([HASH(2)]);
  });

  it('lost on the way: sent again with the same number, while the number is still free', async () => {
    await toSheet();
    mockNode.counts.push(7, 7);
    mockSends.push(async () => Promise.reject(new Error('network request failed')));
    await extensionRun.approve(wallet, yes);
    // Perhaps out: the run is under way, and it is not said to have failed (audit M10).
    expect(extensionRun.underWay()).toBe(true);
    expect(extensionRun.get()!.phase).toMatchObject({ kind: 'failed', message: 'まだ確かめられません。届いていることがあります。', unsure: true });
    await again();
    await until(phase('done'));
    expect(mockSigned.map((x) => x.nonce)).toEqual([7, 7]);
  });

  it('lost on the way, then the number was used and no try of the step can be found: it is never sent again', async () => {
    await toSheet();
    mockNode.counts.push(7, 8);
    mockSends.push(async () => Promise.reject(new Error('network request failed')));
    await extensionRun.approve(wallet, yes);
    // The first try ran, but the node cannot be asked about it (a busy node, one that lags behind).
    extensionRun.start();
    await until(sheetReady);
    await extensionRun.approve(wallet, yes);
    const s = extensionRun.get()!;
    expect(s.phase).toMatchObject({ kind: 'failed', index: 0, final: true, message: expect.stringContaining('確かめられませんでした') });
    // Nothing more was signed, and nothing more can be.
    expect(mockSigned.map((x) => x.nonce)).toEqual([7]);
    extensionRun.start();
    await tick();
    expect(extensionRun.get()!.phase).toMatchObject({ final: true });
    expect(mockSigned).toHaveLength(1);
    // It stays under way (the step may have run) until the owner closes it.
    expect(extensionRun.underWay()).toBe(true);
  });

  it('told the number is used, with no try of the step to be found: not sent again either (these very bytes may have gone out through another node)', async () => {
    await toSheet();
    mockNode.counts.push(7);
    mockSends.push(async () => Promise.reject(new Error('nonce too low')));
    await extensionRun.approve(wallet, yes);
    expect(extensionRun.get()!.phase).toMatchObject({ kind: 'failed', final: true });
    expect(mockSigned).toHaveLength(1);
  });

  it('an error, but the node has the transaction: it counts as sent and the run goes on', async () => {
    await toSheet();
    mockSends.push(async () => {
      mockKnown.add(HASH(1));
      throw new Error('network request failed');
    });
    await extensionRun.approve(wallet, yes);
    const done = await until(phase('done'));
    expect(done.hashes).toEqual([HASH(1)]);
    expect(mockRecorded).toEqual([HASH(1)]);
    expect(mockSent).toHaveLength(1);
  });

  it('the node says it has these bytes already: sent', async () => {
    await toSheet();
    mockSends.push(async () => Promise.reject(new Error('already known')));
    await extensionRun.approve(wallet, yes);
    expect((await until(phase('done'))).hashes).toEqual([HASH(1)]);
  });

  it('the first try went out unnoticed: the second is told its number is used, the first is found, and nothing runs twice', async () => {
    await toSheet();
    mockNode.counts.push(7);
    // The answer is lost, and the node asked afterwards does not know the transaction (yet).
    mockSends.push(async () => Promise.reject(new Error('network request failed')));
    await extensionRun.approve(wallet, yes);
    expect(extensionRun.get()!.phase.kind).toBe('failed');
    // Meanwhile the first try is carried out.
    mockKnown.add(HASH(1));
    mockSends.push(async () => Promise.reject(new Error('nonce too low')));
    await again();
    const done = await until(phase('done'));
    expect(mockSigned.map((x) => x.nonce)).toEqual([7, 7]);
    // The step's transaction is the first try; the second was never carried out.
    expect(done.hashes).toEqual([HASH(1)]);
    expect(mockRecorded).toEqual([HASH(1)]);
  });

  it('another transaction of the account waits with the same number: not sent again over it', async () => {
    await toSheet();
    mockNode.counts.push(7);
    mockSends.push(async () => Promise.reject(new Error('replacement transaction underpriced')));
    await extensionRun.approve(wallet, yes);
    // Sending again with a higher fee would replace the owner's other payment: whether this step ran cannot be told either.
    expect(extensionRun.get()!.phase).toMatchObject({ kind: 'failed', final: true });
    expect(mockSigned).toHaveLength(1);
  });

  it('each try of a step is written in the wallet\'s line before it goes, and keeps the step\'s number there (audit R2-L19)', async () => {
    await toSheet();
    mockNode.counts.push(7, 7);
    let atSend: unknown[] = [];
    mockSends.push(async () => {
      atSend = getActivityStore().get();
      throw new Error('network request failed');
    });
    await extensionRun.approve(wallet, yes);
    expect(atSend).toMatchObject([{ state: 'sent', kind: 'ext', nonce: 7, hashes: [HASH(1)], site: null }]);
    await again();
    await until(phase('done'));
    // The second try is in the same record, for the same number: one of the two can be carried out, never both.
    expect(getActivityStore().get()).toMatchObject([{ kind: 'ext', nonce: 7, hashes: [HASH(1), HASH(2)] }]);
  });

  it('a node that cannot be asked for the number: nothing is signed at all', async () => {
    await toSheet();
    mockNode.counts.push(new Error('offline'));
    await extensionRun.approve(wallet, yes);
    expect(extensionRun.get()!.phase.kind).toBe('failed');
    expect(mockSigned).toHaveLength(0);
    expect(extensionRun.underWay()).toBe(false);
  });

  it('two swipes at once send once', async () => {
    await toSheet();
    const slow = gate<Hex>();
    mockSends.push(() => slow.promise);
    const both = Promise.all([extensionRun.approve(wallet, yes), extensionRun.approve(wallet, yes)]);
    await until(phase('sending'));
    slow.resolve(HASH(1));
    await both;
    expect(mockSent).toHaveLength(1);
    expect((await until(phase('done'))).hashes).toEqual([HASH(1)]);
  });

  it('a step whose transaction was undone, or is slow to land, is said so; a slow one can be looked for again', async () => {
    await toSheet();
    mockOutcomes.push(async () => 'pending', async () => 'failed');
    await extensionRun.approve(wallet, yes);
    await until(phase('slow'));
    // It was sent: it is never asked for again, only looked for.
    extensionRun.start();
    expect(mockSent).toHaveLength(1);
    extensionRun.recheck();
    expect((await until(phase('failed'))).phase).toMatchObject({ message: expect.stringContaining('失敗しました。手数料だけ') });
    extensionRun.start();
    await tick();
    expect(mockSent).toHaveLength(1);
  });

  it('signing that falls over does not leave the run hanging', async () => {
    await toSheet();
    const locked = { withSigningKey: async () => HASH(0) } as never;
    mockSigned.length = 0;
    // The stand-in for signing throws once (the wallet locked under it, say).
    const flow = jest.requireMock('../requestFlow') as { signForNonce: unknown };
    const real = flow.signForNonce;
    flow.signForNonce = async () => Promise.reject(new Error('Locked.'));
    try {
      await extensionRun.approve(locked, yes);
    } finally {
      flow.signForNonce = real;
    }
    expect(extensionRun.get()!.phase).toMatchObject({ kind: 'failed', message: expect.stringContaining('ロックされました') });
    await again();
    await until(phase('done'));
  });

  it('a step with no trial yet, or one the trial says would fail, is not sent even if asked', async () => {
    begin(sendToken, sendInputs);
    await until(phase('ready'));
    const trial = gate<{ results: { status: string; data?: string }[]; assetChanges: unknown[] }>();
    mockNode.sims.push(() => trial.promise);
    extensionRun.start();
    await until((s) => !!s.asked?.request.fee);
    // The fee is there, the trial is not.
    await extensionRun.approve(wallet, yes);
    expect(mockSigned).toHaveLength(0);
    trial.resolve({ results: [{ status: 'failure', data: '0x' }], assetChanges: [] });
    await until((s) => s.asked?.request.extension?.simulation?.kind === 'fails');
    await extensionRun.approve(wallet, yes);
    expect(mockSigned).toHaveLength(0);
    expect(extensionRun.get()!.phase.kind).toBe('asking');
  });
});

describe('time passing while a step waits on the sheet', () => {
  it('a step whose deadline is about to pass is built and shown again instead of being sent', async () => {
    const now = jest.spyOn(Date, 'now');
    const t0 = 1_800_000_000_000;
    now.mockReturnValue(t0);
    try {
      // The deadline of the deposit step is ten minutes after it is built.
      begin();
      await until(phase('ready'));
      extensionRun.start();
      await until(sheetReady);
      await extensionRun.approve(wallet, yes);
      const shown = await until((s) => sheetReady(s) && s.phase.kind === 'asking' && s.phase.index === 1);
      const firstDeadline = shown.asked!.step.values.find((v) => v.kind === 'deadline')!.value;
      // Two minutes on: still fine. Nine minutes and forty seconds on: not any more.
      now.mockReturnValue(t0 + 580_000);
      await extensionRun.approve(wallet, yes);
      expect(mockSent).toHaveLength(1);
      const again = await until((s) => sheetReady(s) && s.asked!.step !== shown.asked!.step);
      expect(again.shownAgain).toBe(true);
      expect(again.asked!.step.values.find((v) => v.kind === 'deadline')!.value).toBe((firstDeadline as bigint) + 580n);
      extensionRun.seenAgain();
      await extensionRun.approve(wallet, yes);
      expect(mockSent).toHaveLength(2);
    } finally {
      now.mockRestore();
    }
  });
});

describe('a run outlives the screen that shows it', () => {
  it('coming back to a run that has sent a step does not begin it again', async () => {
    begin();
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
    const landing = gate<'confirmed'>();
    mockOutcomes.push(() => landing.promise);
    await extensionRun.approve(wallet, yes);
    await until(phase('waiting'));
    expect(extensionRun.underWay()).toBe(true);
    // The screen went away and came back (the wallet locked, or the owner looked elsewhere).
    begin();
    expect(extensionRun.get()!.hashes).toEqual([HASH(1)]);
    expect(extensionRun.get()!.phase.kind).toBe('waiting');
    // The first step lands with no screen up: the second is not put on the sheet, but waits for a tap (R2-L13).
    unwatch();
    landing.resolve('confirmed');
    const waiting = await until((s) => s.phase.kind === 'stopped' && s.phase.index === 1);
    expect(waiting.asked).toBeNull();
    expect(waiting.hashes).toHaveLength(1);
    unwatch = extensionRun.watch();
    extensionRun.start();
    const second = await until((s) => sheetReady(s) && s.phase.kind === 'asking' && s.phase.index === 1);
    expect(second.hashes).toHaveLength(1);
    await extensionRun.approve(wallet, yes);
    await until(phase('done'));
    expect(extensionRun.underWay()).toBe(false);
  });

  it('a step on the sheet is taken off it when the screen comes back to the front (R2-L13)', async () => {
    begin();
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
    // Left (a link, a notice, the tab's つづきを見る) and come back: the sheet does not come up by itself.
    unwatch();
    unwatch = extensionRun.watch();
    const s = extensionRun.get()!;
    expect(s.phase).toEqual({ kind: 'stopped', index: 0 });
    expect(s.asked).toBeNull();
    // A tap brings it up again.
    extensionRun.start();
    await until(sheetReady);
  });

  it('leaving the screens or locking forgets a run that sent nothing, and takes a step under way off the sheet (R2-L13)', async () => {
    begin();
    await until(phase('ready'));
    extensionRun.putAside();
    expect(extensionRun.get()).toBeNull();

    // Under way: the first step sent, the second on the sheet.
    begin();
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
    await extensionRun.approve(wallet, yes);
    await until((x) => sheetReady(x) && x.phase.kind === 'asking' && x.phase.index === 1);
    runDraft.start('0011223344556677');
    tellLocked();
    const s = extensionRun.get()!;
    expect(s.phase).toEqual({ kind: 'stopped', index: 1 });
    expect(s.asked).toBeNull();
    expect(s.hashes).toHaveLength(1);
    expect(runDraft.get().id).toBeNull();
  });

  it('a run that has sent nothing is begun afresh with what was entered last', async () => {
    begin();
    await until(phase('ready'));
    const other: Record<string, InputValue> = { amount: { kind: 'amount', value: 5n, token: TOKEN as Address } };
    begin(depositWithFloor, other);
    const s = await until(phase('ready'));
    expect(s.inputs).toEqual(other);
    expect(s.steps![0].args[1].value).toBe(5n);
  });

  it('closing ends it: an answer that arrives afterwards finds nothing to change', async () => {
    begin(sendToken, sendInputs);
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
    const landing = gate<'confirmed'>();
    mockOutcomes.push(() => landing.promise);
    await extensionRun.approve(wallet, yes);
    extensionRun.close();
    landing.resolve('confirmed');
    await tick();
    expect(extensionRun.get()).toBeNull();
  });
});

describe('an extension that is removed, stopped or changed while it runs', () => {
  const toSecondStep = async () => {
    begin();
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
    await extensionRun.approve(wallet, yes);
    await until((s) => sheetReady(s) && s.phase.kind === 'asking' && s.phase.index === 1);
  };

  it.each([
    ['removed', () => (mockSaved.list = [])],
    ['stopped because the saved list failed its check', () => (mockSaved.list = mockSaved.list.map((e) => ({ ...e, disabled: true as const })))],
    ['changed in substance', () => (mockSaved.list = mockSaved.list.map((e) => ({ ...e, recipe: { ...e.recipe, steps: [e.recipe.steps[0]] } })))],
  ])('%s: the next step is not sent', async (_name, change) => {
    await toSecondStep();
    change();
    await extensionRun.approve(wallet, yes);
    expect(extensionRun.get()!.phase).toMatchObject({ kind: 'failed', index: 1, message: expect.stringContaining('つづきは実行しません') });
    expect(mockSent).toHaveLength(1);
    // Nor can it be asked for again.
    extensionRun.start();
    await tick();
    expect(extensionRun.get()!.phase.kind).toBe('failed');
    expect(extensionRun.get()!.asked).toBeNull();
  });

  it('only renamed: the run goes on', async () => {
    await toSecondStep();
    mockSaved.list = mockSaved.list.map((e) => ({ ...e, recipe: { ...e.recipe, name: '新しい名前' } }));
    await extensionRun.approve(wallet, yes);
    await until(phase('done'));
    expect(mockSent).toHaveLength(2);
  });
});

describe('between the swipe and the send', () => {
  const toSheet = async () => {
    begin(sendToken, sendInputs);
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
  };

  it('while Face ID or the PIN is asked for and while the step is sent, the run cannot be closed, begun over or turned down', async () => {
    await toSheet();
    mockAuth.ask = true;
    const answer = gate<boolean>();
    const going = extensionRun.approve(wallet, () => answer.promise);
    await tick();
    expect(extensionRun.sending()).toBe(true);
    expect(extensionRun.close()).toBe(false);
    extensionRun.reject();
    begin(sendToken, sendInputs);
    extensionRun.start();
    expect(extensionRun.get()!.phase.kind).toBe('asking');
    // The node is slow to take it.
    const taken = gate<Hex>();
    mockSends.push(() => taken.promise);
    answer.resolve(true);
    await until(phase('sending'));
    expect(extensionRun.close()).toBe(false);
    begin(sendToken, sendInputs);
    expect(extensionRun.underWay()).toBe(true);
    taken.resolve(HASH(1));
    await going;
    // One run, one send, and its hash is in that run.
    expect(mockSent).toHaveLength(1);
    expect((await until(phase('done'))).hashes).toEqual([HASH(1)]);
    expect(extensionRun.sending()).toBe(false);
    expect(extensionRun.close()).toBe(true);
  });

  it('a step that grew stale while Face ID or the PIN was asked for is shown again, not sent', async () => {
    const now = jest.spyOn(Date, 'now');
    const t0 = 1_800_000_000_000;
    now.mockReturnValue(t0);
    try {
      await toSheet();
      mockAuth.ask = true;
      const answer = gate<boolean>();
      const going = extensionRun.approve(wallet, () => answer.promise);
      await tick();
      // Four minutes at the PIN pad.
      now.mockReturnValue(t0 + 240_000);
      answer.resolve(true);
      await going;
      expect(mockSigned).toHaveLength(0);
      const again = await until(sheetReady);
      expect(again.shownAgain).toBe(true);
      await extensionRun.approve(wallet, yes);
      expect(mockSigned).toHaveLength(1);
    } finally {
      now.mockRestore();
    }
  });

  it('a run of another extension is not begun over one that has sent a step', async () => {
    begin();
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
    const landing = gate<'confirmed'>();
    mockOutcomes.push(() => landing.promise);
    await extensionRun.approve(wallet, yes);
    await until(phase('waiting'));
    const other = ext(sendToken, 'ffeeddccbbaa9988');
    extensionRun.begin({ extension: other, network: NETWORKS.local, account, inputs: sendInputs });
    expect(extensionRun.get()!.extensionId).toBe('0011223344556677');
    expect(extensionRun.get()!.hashes).toHaveLength(1);
    landing.resolve('confirmed');
  });
});

describe('a secret typed in pieces over several runs (L14)', () => {
  const message = (value: string): Record<string, InputValue> => ({ topic: { kind: 'number', value: 1n }, message: { kind: 'text', value }, tip: { kind: 'amount', value: 0n, token: null } });

  it('is refused on the run that would complete it, once the first half is on the chain', async () => {
    begin(postMessage, message('abandon ability able about above absent'));
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
    await extensionRun.approve(wallet, yes);
    await until(phase('done'));
    extensionRun.close();
    begin(postMessage, message('absorb abstract absurd abuse access accident'));
    const s = await until(phase('problem'));
    expect(s.phase).toEqual({ kind: 'problem', message: expect.stringMatching(/ひみつの言葉/) });
    expect(mockSent).toHaveLength(1);
  });

  it('is refused when the other half goes into another recipe (A2-L66)', async () => {
    begin(postMessage, message('abandon ability able about above absent'));
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
    await extensionRun.approve(wallet, yes);
    await until(phase('done'));
    extensionRun.close();
    const other = ext(postMessage, 'ffeeddccbbaa9988');
    mockSaved.list = [other];
    extensionRun.begin({ extension: other, network: NETWORKS.local, account, inputs: message('absorb abstract absurd abuse access accident') });
    const s = await until(phase('problem'));
    expect(s.phase).toEqual({ kind: 'problem', message: expect.stringMatching(/ひみつの言葉/) });
    expect(mockSent).toHaveLength(1);
  });

  it('a run given up before anything was sent leaves nothing behind (the owner may correct a text and run again)', async () => {
    begin(postMessage, message('abandon ability able about above absent'));
    await until(phase('ready'));
    extensionRun.close();
    begin(postMessage, message('abandon ability able about above absent absorb'));
    await until(phase('ready'));
  });
});

describe('a step that carries an address the extension wrote in', () => {
  it('is confirmed with Face ID or the PIN every time, whatever the owner\'s setting says', async () => {
    // The setting says no confirmation is needed (a small amount, say).
    mockAuth.ask = false;
    const asked: string[] = [];
    const ask = async (q: string) => (asked.push(q), true);
    // An allowance: who gets it is written into the recipe.
    begin();
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
    await extensionRun.approve(wallet, ask);
    expect(asked).toHaveLength(1);
    extensionRun.close();
    // A send to an address typed by the owner carries none: the setting decides.
    begin(sendToken, sendInputs);
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
    await extensionRun.approve(wallet, ask);
    expect(asked).toHaveLength(1);
    await until(phase('done'));
  });

  it('so is a step whose receiver is an address a contract answers to a read', async () => {
    mockAuth.ask = false;
    const asked: string[] = [];
    const ownerOf = { type: 'function', name: 'ownerOf', stateMutability: 'view', inputs: [{ name: 'tokenId', type: 'uint256' }], outputs: [{ name: '', type: 'address' }] };
    const viaRead = {
      ...copy(sendToken),
      inputs: [copy(sendToken).inputs[1]],
      values: [{ id: 'dest', kind: 'read', label: 'Holder', to: { address: TOKEN }, function: ownerOf, args: [{ uint: '7' }] }],
      steps: [{ kind: 'call', to: { address: TOKEN }, function: copy(sendToken).steps[0].function, args: [{ value: 'dest' }, { input: 'amount' }] }],
    };
    begin(viaRead, amount);
    await until(phase('ready'));
    extensionRun.start();
    const s = await until(sheetReady);
    // The sheet tags it as read, shows it whole, and warns.
    expect(s.asked!.request.extension!.view.args[0]).toMatchObject({ origin: 'read-address', addresses: ['0x90F79bf6EB2c4f870365E785982E1f101E93b906'] });
    await extensionRun.approve(wallet, async (q) => (asked.push(q), true));
    expect(asked).toHaveLength(1);
  });

  it('so is a step whose receiver is an address packed into a number a contract answers (M18), and only then', async () => {
    mockAuth.ask = false;
    const asked: string[] = [];
    const unoswapTo = { type: 'function', name: 'unoswapTo', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'uint256' }, { name: 'amount', type: 'uint256' }], outputs: [] };
    const viaRead = (read: string) => ({
      ...copy(depositWithFloor),
      values: [{ id: 'dest', kind: 'read', label: '最低受取額', to: { address: TOKEN }, function: { type: 'function', name: read, stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] }, args: [] }],
      steps: [{ kind: 'call', to: { address: TOKEN }, function: unoswapTo, args: [{ value: 'dest' }, { input: 'amount' }] }],
    });
    begin(viaRead('packedTo'), amount);
    await until(phase('ready'));
    extensionRun.start();
    const s = await until(sheetReady);
    expect(s.asked!.request.extension!.view.args[0]).toMatchObject({ origin: 'chosen-number', addresses: ['0x90F79bf6EB2c4f870365E785982E1f101E93b906'] });
    expect(s.asked!.request.extension!.view.fixed).toHaveLength(1);
    await extensionRun.approve(wallet, async (q) => (asked.push(q), true));
    expect(asked).toHaveLength(1);
    await until(phase('done'));
    extensionRun.close();
    // The same read answering an ordinary amount: nothing to warn about, and the owner's setting decides.
    begin(viaRead('quote'), amount);
    await until(phase('ready'));
    extensionRun.start();
    const plain = await until(sheetReady);
    expect(plain.asked!.request.extension!.view.fixed).toEqual([]);
    await extensionRun.approve(wallet, async (q) => (asked.push(q), true));
    expect(asked).toHaveLength(1);
  });

  it('declined: nothing is sent', async () => {
    begin();
    await until(phase('ready'));
    extensionRun.start();
    await until(sheetReady);
    await extensionRun.approve(wallet, async () => false);
    expect(mockSent).toHaveLength(0);
    expect(extensionRun.get()!.phase).toEqual({ kind: 'stopped', index: 0 });
  });
});

