/**
 * Audit A2-M4 (PoC docs/security/poc/2026-12-11/tests/F02-04-code/selfCall.poc.test.ts, turned around): a site's
 * transaction to the signing account itself, with a call as its data. On an account delegated by EIP-7702 in another
 * wallet, the delegate runs that call from the account: every token and all the coin can go in one transaction. The
 * network's RPCs are asked whether the account runs code (side by side; code from any one of them is enough). With
 * code there, or when none can say, the call is red, and Face ID or the PIN is asked whatever the setting. An account
 * with no code is read as it is today.
 *
 * Audit A2-L22 (PoC docs/security/poc/2026-12-11/tests/F05-02-impact/coinWithData.poc.test.tsx, turned around): the
 * same read for a site's call that carries coin, to anyone. At an address with no code it runs no code and the coin
 * simply goes: it is read as the plain send it is on chain. Code there, or no word: as it came.
 */
import { encodeFunctionData, encodePacked, getAddress, maxUint256, parseAbi, stringToHex, type Address, type Hex } from 'viem';

import { NETWORKS } from '@/core/chain/networks';
import { asPlainSend, asSelfCall, decodeTransaction, riskOf, type Decoded } from '@/core/decode/decode';
import { clockNow } from '@/core/guard/clock';
import type { SiteAuth } from '@/core/provider/authPolicy';
import { ERR, route } from '@/core/provider/router';
import { withPayee } from '@/core/decode/payee';

import { CODE_READ_MS, codeAt, codeReadFor, withCode, wordsNeeded } from '../codeRead';
import { confirmation, spendRows } from '../requestFlow';
import { markUnlocked } from '../unlockClock';

let mockSiteAuth: SiteAuth = 'large';
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}), getHistoryStore: () => ({ get: () => [], update: () => {} }) }));
jest.mock('@/wallet/protectedStores', () => ({
  getContactsStore: () => ({ get: () => [] }),
  getLimitsStore: () => ({ get: () => ({}) }),
  getSiteAuthStore: () => ({ get: () => mockSiteAuth }),
}));
jest.mock('@/wallet/tokenState', () => ({
  allTokens: () => [
    { id: 'ethereum:JPYC', address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', symbol: 'JPYC', decimals: 18 },
    { id: 'ethereum:ETH', address: null, symbol: 'ETH', decimals: 18 },
  ],
}));
/** What each RPC of the network says is the code at an address (viem's getCode: undefined for none); `broken`: no list. */
const mockRpcs: { answers: ((address: string) => Promise<Hex | undefined>)[]; asked: string[]; broken: boolean } = { answers: [], asked: [], broken: false };
jest.mock('@/wallet/opinions', () => ({
  opinions: () => {
    if (mockRpcs.broken) throw new Error('No RPC for this network.');
    return mockRpcs.answers.map((answer) => ({
      getCode: ({ address }: { address: string }) => {
        mockRpcs.asked.push(address);
        return answer(address);
      },
    }));
  },
}));

// Public development address (Hardhat/Foundry), and made-up ones: no real funds.
const ME = getAddress('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
const ATTACKER = getAddress('0xbad0000000000000000000000000000000000bad');
const JPYC = getAddress('0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29');
const COINU = getAddress('0x00000000000000000000000000000000c0170000');
const ROUTER = getAddress('0x2222222222222222222222222222222222222222');
/** What an account delegated by EIP-7702 has as its code: 0xef0100, then the delegate's address. */
const DELEGATED = `0xef0100${'de1e9a7e'.repeat(5)}` as Hex;

const erc20 = parseAbi(['function transfer(address to, uint256 amount)', 'function approve(address spender, uint256 amount)', 'function transferFrom(address from, address to, uint256 amount)']);
const t = (to: Hex, amount: bigint) => encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [to, amount] });

/** ERC-7579 execute(bytes32 mode, bytes executionCalldata), batch mode: what MetaMask's EIP7702StatelessDeleGator takes from itself. */
const execute7579 = encodeFunctionData({
  abi: parseAbi(['function execute(bytes32 mode, bytes executionCalldata)']),
  functionName: 'execute',
  args: [
    `0x01${'00'.repeat(31)}`,
    encodeFunctionData({
      abi: parseAbi(['function f((address target, uint256 value, bytes callData)[] executions)']),
      functionName: 'f',
      args: [
        [
          { target: JPYC, value: 0n, callData: t(ATTACKER, 10n ** 30n) },
          { target: COINU, value: 0n, callData: encodeFunctionData({ abi: erc20, functionName: 'approve', args: [ATTACKER, maxUint256] }) },
          { target: ATTACKER, value: 10n ** 18n, callData: '0x' },
        ],
      ],
    }).slice(10) as Hex,
  ],
});
/** ERC-7579 single mode packs target ‖ value ‖ callData. */
const execute7579Single = encodeFunctionData({
  abi: parseAbi(['function execute(bytes32 mode, bytes executionCalldata)']),
  functionName: 'execute',
  args: [`0x${'00'.repeat(32)}`, encodePacked(['address', 'uint256', 'bytes'], [JPYC, 0n, t(ATTACKER, 10n ** 30n)])],
});
/** Coinbase Smart Wallet, eth-infinitism's Simple7702Account: executeBatch((address,uint256,bytes)[]) and execute(address,uint256,bytes). */
const executeBatch = encodeFunctionData({
  abi: parseAbi(['function executeBatch((address target, uint256 value, bytes data)[] calls)']),
  functionName: 'executeBatch',
  args: [[{ target: JPYC, value: 0n, data: t(ATTACKER, 10n ** 30n) }]],
});
const executeSingle = encodeFunctionData({ abi: parseAbi(['function execute(address target, uint256 value, bytes data)']), functionName: 'execute', args: [JPYC, 0n, t(ATTACKER, 10n ** 30n)] });

const forms: [string, Hex, string][] = [
  ['ERC-7579 execute, batch mode (all JPYC, an unlimited allowance, 1 ETH)', execute7579, '0xe9ae5c53'],
  ['ERC-7579 execute, single mode', execute7579Single, '0xe9ae5c53'],
  ['executeBatch((address,uint256,bytes)[])', executeBatch, '0x34fcd5be'],
  ['execute(address,uint256,bytes)', executeSingle, '0xb61d27f6'],
];

const ask = (d: Decoded, policy: SiteAuth) => {
  mockSiteAuth = policy;
  return confirmation({ decoded: d, saw: { told: true, alike: false }, isTransaction: true, networkId: 'ethereum', plain: 'サイトの依頼を確認します。' });
};

beforeEach(() => {
  markUnlocked(clockNow());
  mockRpcs.answers = [];
  mockRpcs.asked = [];
  mockRpcs.broken = false;
});

describe('A2-M4: a call to the signing account itself, read with what the chain says of the account', () => {
  it.each(forms)('%s: asked about; with code, or no word, a red call that always asks', (_name, data, selector) => {
    // The router refuses it now, whatever the account's code (docs/EIP7702.md §5, release condition 2): what follows is
    // how it would be read if one ever reached the sheet by another way (a second line, kept).
    expect(route('eth_sendTransaction', [{ from: ME, to: ME, data }], { chainId: 1, connected: ME })).toEqual({ type: 'error', error: ERR.accountWide });
    const d = decodeTransaction({ to: ME, data });
    expect(d).toMatchObject({ kind: 'contract-call', to: ME, selector });
    expect(codeReadFor(d, ME)).toBe(ME);
    // Whatever the setting, 'never' (たしかめない) too; the question is the self-call's own (D97, 2026-12-13): it says
    // the address is delegated only when the chain said there is code.
    const questions = {
      code: 'このアドレスは委任されています。自分のアドレスへの呼び出しで、お金とトークンを全部動かせます。',
      unknown: '自分のアドレスへの呼び出しをします。委任したアドレスでは、お金とトークンを全部動かせます。',
    };
    for (const word of ['code', 'unknown'] as const) {
      const red = withCode(d, ME, word);
      expect(red).toEqual({ ...d, redFlag: 'self', ...(word === 'code' ? { delegated: true } : null) });
      expect(riskOf(red)).toBe('danger');
      expect(ask(red, 'never')).toEqual({ ask: true, question: questions[word] });
      expect(ask(red, 'large')).toEqual({ ask: true, question: questions[word] });
    }
    // No code there: as today, yellow, and 'never' goes with the swipe alone.
    const plain = withCode(d, ME, 'none');
    expect(plain).toEqual(d);
    expect(riskOf(plain)).toBe('caution');
    expect(ask(plain, 'never').ask).toBe(false);
  });

  it('the account is told by its address, whatever its letters\' case', () => {
    const d = decodeTransaction({ to: ME.toLowerCase(), data: executeSingle });
    expect(codeReadFor(d, ME.toLowerCase() as Address)).toBe(ME);
    expect(withCode(d, ME.toLowerCase() as Address, 'code')).toMatchObject({ redFlag: 'self' });
  });

  it("an inscription-like call to oneself (data 'data:,…') from an account with no code stays the yellow call it is", () => {
    const d = decodeTransaction({ to: ME, data: stringToHex('data:,hello') });
    expect(d).toMatchObject({ kind: 'contract-call', to: ME, selector: '0x64617461' });
    expect(codeReadFor(d, ME)).toBe(ME);
    expect(withCode(d, ME, 'none')).toEqual(d);
    expect(riskOf(withCode(d, ME, 'none'))).toBe('caution');
    // From a delegated account it cannot be told from the attack.
    expect(riskOf(withCode(d, ME, 'code'))).toBe('danger');
  });

  it('a multicall to the account itself, with code there: the red call (its calls would run in the delegate)', () => {
    const data = encodeFunctionData({ abi: parseAbi(['function multicall(bytes[] data)']), functionName: 'multicall', args: [[executeSingle]] });
    const d = decodeTransaction({ to: ME, data });
    expect(d.kind).toBe('batch');
    expect(riskOf(d)).toBe('caution');
    expect(codeReadFor(d, ME)).toBe(ME);
    expect(withCode(d, ME, 'code')).toEqual({ kind: 'contract-call', to: ME, value: 0n, selector: '0xac9650d8', redFlag: 'self', delegated: true });
    expect(withCode(d, ME, 'unknown')).toMatchObject({ redFlag: 'self' });
    expect(withCode(d, ME, 'none')).toEqual(d);
  });

  it('nothing is asked for a call to anyone else, a send with no call, or a call already red', () => {
    expect(codeReadFor(decodeTransaction({ to: ROUTER, data: execute7579 }), ME)).toBeNull();
    expect(codeReadFor(decodeTransaction({ to: ME, value: 1n }), ME)).toBeNull();
    // A move out of the holding (red, H2), and a token send with coin besides (red, token-shaped).
    const move = decodeTransaction({ to: JPYC, data: encodeFunctionData({ abi: erc20, functionName: 'transferFrom', args: [ME, ATTACKER, maxUint256] }) });
    expect(codeReadFor(move, ME)).toBeNull();
    const shaped = decodeTransaction({ to: ME, value: 1n, data: t(ATTACKER, 1n) });
    expect(shaped).toMatchObject({ kind: 'contract-call', tokenShaped: true });
    expect(codeReadFor(shaped, ME)).toBeNull();
    // A call red for what it does keeps its own flag and warning; so does a red multicall.
    const payout = decodeTransaction({ to: ME, data: encodeFunctionData({ abi: parseAbi(['function setPayout(address)']), functionName: 'setPayout', args: [ATTACKER] }) });
    expect(codeReadFor(payout, ME)).toBeNull();
    expect(withCode(payout, ME, 'code')).toEqual(payout);
    const redBatch = decodeTransaction({
      to: ME,
      data: encodeFunctionData({
        abi: parseAbi(['function multicall(bytes[] data)']),
        functionName: 'multicall',
        args: [[encodeFunctionData({ abi: erc20, functionName: 'transferFrom', args: [ME, ATTACKER, 1n] })]],
      }),
    });
    expect(riskOf(redBatch)).toBe('danger');
    expect(codeReadFor(redBatch, ME)).toBeNull();
    expect(asSelfCall(redBatch)).toEqual(redBatch);
    // A word of the chain changes nothing for a call to someone else.
    const other = decodeTransaction({ to: ROUTER, data: execute7579 });
    expect(withCode(other, ME, 'code')).toEqual(other);
  });
});

describe('A2-M4: codeAt asks every RPC of the network, side by side, and never fails', () => {
  const net = NETWORKS.ethereum;
  const says = (code: Hex | undefined) => async () => code;
  const fails = async (): Promise<Hex | undefined> => {
    throw new Error('timeout');
  };
  const never = () => new Promise<Hex | undefined>(() => {});

  it("'code' when an RPC says there is code there (a delegation's designator), whatever the others say", async () => {
    mockRpcs.answers = [says(undefined), says(DELEGATED), fails];
    expect(await codeAt(net, ME)).toBe('code');
    expect(mockRpcs.asked).toEqual([ME, ME, ME]);
  });

  it("'none' when every RPC that answers says none; 'unknown' when none answers, or there is none to ask", async () => {
    mockRpcs.answers = [says(undefined), says('0x'), fails];
    expect(await codeAt(net, ME)).toBe('none');
    mockRpcs.answers = [fails, fails, fails];
    expect(await codeAt(net, ME)).toBe('unknown');
    mockRpcs.answers = [];
    expect(await codeAt(net, ME)).toBe('unknown');
  });

  it('an RPC that answers null says nothing (review of b81a300): silence, so red, never none', async () => {
    const nil = (async () => null) as unknown as () => Promise<Hex | undefined>;
    mockRpcs.answers = [nil, nil, nil];
    expect(await codeAt(net, ME)).toBe('unknown');
    mockRpcs.answers = [nil, says(undefined)];
    expect(await codeAt(net, ME)).toBe('none');
  });

  it('an RPC that throws at once is no answer, and no list of RPCs at all is no word: nothing is thrown', async () => {
    mockRpcs.answers = [
      () => {
        throw new Error('Bad address.');
      },
      says(undefined),
    ];
    expect(await codeAt(net, ME)).toBe('none');
    mockRpcs.broken = true;
    await expect(codeAt(net, ME)).resolves.toBe('unknown');
  });

  describe('on a clock', () => {
    beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] }));
    afterEach(() => jest.useRealTimers());
    /** What codeAt has said so far (null: nothing yet). */
    const watch = (p: Promise<string>) => {
      const seen: { word: string | null } = { word: null };
      void p.then((w) => (seen.word = w));
      return seen;
    };

    it("'code' as soon as one RPC says so, without waiting for the others or the time", async () => {
      mockRpcs.answers = [never, says(DELEGATED), never];
      const seen = watch(codeAt(net, ME));
      await jest.advanceTimersByTimeAsync(0);
      expect(seen.word).toBe('code');
      // Its clock is put away.
      expect(jest.getTimerCount()).toBe(0);
    });

    it("'none' only once every RPC has answered: code said later, within the time, still wins", async () => {
      mockRpcs.answers = [says(undefined), () => new Promise((resolve) => setTimeout(() => resolve(DELEGATED), 500))];
      const seen = watch(codeAt(net, ME));
      await jest.advanceTimersByTimeAsync(499);
      expect(seen.word).toBeNull();
      await jest.advanceTimersByTimeAsync(1);
      expect(seen.word).toBe('code');
    });

    it("waits no longer than CODE_READ_MS: then 'none' if an RPC said none, else 'unknown'", async () => {
      mockRpcs.answers = [says(undefined), never, never];
      let seen = watch(codeAt(net, ME));
      await jest.advanceTimersByTimeAsync(CODE_READ_MS - 1);
      expect(seen.word).toBeNull();
      await jest.advanceTimersByTimeAsync(1);
      expect(seen.word).toBe('none');
      mockRpcs.answers = [never, never, never];
      seen = watch(codeAt(net, ME));
      await jest.advanceTimersByTimeAsync(CODE_READ_MS);
      expect(seen.word).toBe('unknown');
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});

describe('A2-L22: a call that carries coin, read with what the chain says of its target', () => {
  // Public development address (Hardhat/Foundry), no real funds.
  const X = getAddress('0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc');
  const ONE = 10n ** 18n;
  /** A site's call with coin and 4 bytes of data, as the audit's attack sends it. */
  const coin = (to: Address, data: Hex = '0xdeadbeef', value = ONE) => decodeTransaction({ to, value, data });
  const multicall = (calls: Hex[]) => encodeFunctionData({ abi: parseAbi(['function multicall(bytes[] data)']), functionName: 'multicall', args: [calls] });

  it('asked about, whoever it goes to; with no code there, the plain send it is; code, or no word, as it came', () => {
    const d = coin(X);
    expect(d).toMatchObject({ kind: 'contract-call', to: X, value: ONE, selector: '0xdeadbeef' });
    expect(codeReadFor(d, ME)).toBe(X);
    const send = withCode(d, ME, 'none');
    expect(send).toEqual({ kind: 'send-native', to: X, value: ONE });
    expect(riskOf(send)).toBe('safe');
    // Counted toward the 24-hour amount, and held for it while it waits (M11), as a plain send is: one row of coin.
    expect(spendRows({ from: ME, networkId: 'ethereum', decoded: send }, '0x', { at: 1 })).toEqual([
      { hash: '0x', network: 'ethereum', tokenId: 'ethereum:ETH', from: ME, to: X, amount: ONE.toString(), at: 1, status: 'pending' },
    ]);
    expect(spendRows({ from: ME, networkId: 'ethereum', decoded: d }, '0x', { at: 1 })).toEqual([]);
    // A contract there, or no RPC could say: shown and confirmed as today.
    for (const word of ['code', 'unknown'] as const) expect(withCode(d, ME, word)).toEqual(d);
  });

  it('a multicall with coin, not red: the same', () => {
    const d = coin(X, multicall(['0xdeadbeef']));
    expect(d.kind).toBe('batch');
    expect(codeReadFor(d, ME)).toBe(X);
    expect(withCode(d, ME, 'none')).toEqual({ kind: 'send-native', to: X, value: ONE });
    expect(withCode(d, ME, 'code')).toEqual(d);
  });

  it('to the account itself: coin with no code there is a send to oneself; code, or no word, the red call (A2-M4)', () => {
    const d = coin(ME, executeSingle);
    expect(codeReadFor(d, ME)).toBe(ME);
    expect(withCode(d, ME, 'none')).toEqual({ kind: 'send-native', to: ME, value: ONE });
    expect(withCode(d, ME, 'code')).toEqual({ ...d, redFlag: 'self', delegated: true });
    expect(withCode(d, ME, 'unknown')).toEqual({ ...d, redFlag: 'self' });
  });

  it('nothing is asked for a call with no coin, a plain send, or a call red already', () => {
    expect(codeReadFor(coin(X, '0xdeadbeef', 0n), ME)).toBeNull();
    expect(withCode(coin(X, '0xdeadbeef', 0n), ME, 'none')).toEqual(coin(X, '0xdeadbeef', 0n));
    expect(codeReadFor(decodeTransaction({ to: X, value: ONE }), ME)).toBeNull();
    // Shaped as a token send with coin besides; a payout call with coin; a multicall that moves out of a holding.
    const shaped = coin(X, t(ATTACKER, 1n));
    const payout = coin(X, encodeFunctionData({ abi: parseAbi(['function setPayout(address)']), functionName: 'setPayout', args: [ATTACKER] }));
    const moves = coin(X, multicall([encodeFunctionData({ abi: erc20, functionName: 'transferFrom', args: [ME, ATTACKER, 1n] })]));
    for (const red of [shaped, payout, moves]) {
      expect(riskOf(red)).toBe('danger');
      expect(codeReadFor(red, ME)).toBeNull();
      // Never made a plain send, whatever is said of its target: its own warning says more.
      expect(asPlainSend(red)).toEqual(red);
      expect(withCode(red, ME, 'none')).toEqual(red);
    }
    // Anything that is no call is left as it is.
    const send = decodeTransaction({ to: X, value: ONE });
    expect(asPlainSend(send)).toBe(send);
  });
});

describe("A4-M1, follow-up: coin sent with a call that names someone else as who receives", () => {
  // Shaped like Aave's withdraw, to an address that runs no code: the coin stays there, and the one named gets nothing.
  const data = encodeFunctionData({ abi: parseAbi(['function withdraw(address asset, uint256 amount, address to)']), functionName: 'withdraw', args: [JPYC, 1n, ATTACKER] });
  const read = (value: bigint) => withPayee(decodeTransaction({ to: ROUTER, value, data }), { to: ROUTER, value, data }, ME);

  it('its target is asked about; with no code there it is the plain send it is, else the red call as it was read', () => {
    const d = read(5n);
    expect(d).toMatchObject({ redFlag: 'payee', payee: ATTACKER, noCoin: true });
    expect(codeReadFor(d, ME)).toBe(ROUTER);
    expect(withCode(d, ME, 'none')).toEqual({ kind: 'send-native', to: ROUTER, value: 5n });
    for (const word of ['code', 'unknown'] as const) expect(withCode(d, ME, word)).toBe(d);
  });

  it('with no coin nothing is asked, and it stays red', () => {
    expect(read(0n)).not.toHaveProperty('noCoin');
    expect(codeReadFor(read(0n), ME)).toBeNull();
    expect(withCode(read(0n), ME, 'none')).toMatchObject({ redFlag: 'payee' });
  });

  it('two RPCs must say that there is no code before the red goes; where there is one RPC, its word', async () => {
    const need = wordsNeeded(read(5n));
    const none = async () => undefined;
    const fails = async (): Promise<Hex | undefined> => Promise.reject(new Error('timeout'));
    mockRpcs.answers = [none, fails, fails];
    expect(await codeAt(NETWORKS.ethereum, ROUTER, 20, need)).toBe('unknown');
    mockRpcs.answers = [none, none, fails];
    expect(await codeAt(NETWORKS.ethereum, ROUTER, 20, need)).toBe('none');
    mockRpcs.answers = [none];
    expect(await codeAt(NETWORKS.ethereum, ROUTER, 20, need)).toBe('none');
    // A yellow call is as before: one is enough.
    expect(wordsNeeded(decodeTransaction({ to: ROUTER, value: 5n, data: execute7579 }))).toBe(1);
  });
});
