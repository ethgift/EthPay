/**
 * Audit A2-L5 (docs/security/AUDIT_2026-12-11.md; PoC docs/security/poc/2026-12-11/tests/F08-04-code/valueOnlyGas.verify,
 * expectations reversed): a plain ETH send (no data) was quoted and signed with exactly 21,000 gas whatever the
 * recipient, and eth_estimateGas was never asked. 21,000 is what the transaction itself costs, so a payment to an
 * address with code (a Safe, an EIP-7702-delegated account) ran out of gas in its block: no ETH moved and the fee was
 * paid (forge PoC c-F08-04-code/poc-test/ValueOnly21k.t.sol). Now a value-only send is estimated too, by the usual
 * client and by the second RPC: the higher answer (audit A4, C253; it was the lower), never under 21,000, with the
 * usual 20% headroom only above it. An existing address without code stays at exactly 21,000; when neither can estimate,
 * there is no quote (it was 21,000: audit A4, C253) (a send to a new account, where the chain charges for making one under EIP-8037, gets its estimate too).
 * The real eip681 / transfer / feeQuote / opinions / chainState / nonces / broadcast / txActivity modules; fetch is a
 * fake chain per RPC (src/test/fakeChain.ts), nothing leaves the test. A public test key only, no real funds.
 */
import { getAddress, numberToHex, parseTransaction, type Address, type Hex } from 'viem';

import { priced } from '@/core/chain/feeGuard';
import { NETWORKS } from '@/core/chain/networks';
import { refusalOf } from '@/core/chain/sendErrors';
import { parsePaymentRequest } from '@/core/payment/eip681';
import { nativeToken, tokensFor } from '@/core/tokens/registry';
import { buildTransfer, maxSendable, signWithNonce } from '@/core/tokens/transfer';
import { fakeChain, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { getClient, getHistoryStore, NATIVE_SEND_GAS } from '../chainState';
import { guardedQuote, plainSendGas } from '../feeQuote';
import { getActivityStore, resetTxActivity, sendNow } from '../txActivity';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
// The integrity key, made up for the tests: the seal of a sent call (audit L30).
jest.mock('../protectedStores', () => {
  const { valueMac, valueMacHolds } = jest.requireActual('@/core/integrity/signed');
  const key = new Uint8Array(32).fill(7);
  return { macOf: (l: string, v: unknown) => valueMac(key, l, v), macHolds: (l: string, v: unknown, m: unknown) => valueMacHolds(key, l, v, m) };
});

// A public test key (the private key 1), no real funds.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
// A smart account: an EOA delegated by EIP-7702 (code 0xef0100 || delegate), or a Safe proxy.
const SMART = getAddress('0x00000000000000000000000000000000005afe00');
const DELEGATION = `0xef0100${'ab'.repeat(20)}`;
// An ordinary address: no code.
const PLAIN = '0x00000000000000000000000000000000000000aa' as Address;
const HALF = 5n * 10n ** 17n;
const ETH = nativeToken('ethereum');
const ethereum = NETWORKS.ethereum;
/** rpcs[0] (publicnode), which the usual client answers from; rpcs[1] (drpc), the second RPC guardedQuote asks (opinions()[1], no own RPC set). */
const [USUAL, SECOND, THIRD] = ethereum.rpcs;
/** What the fake chain holds for ME (fakeChain's eth_getBalance). */
const BALANCE = 10n * 10n ** 18n;
const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY) };

/** What each RPC answers to eth_estimateGas, by URL: the gas, the call turned back ('reverted'), or no answer ('down'). */
const says = new Map<string, bigint | 'reverted' | 'down'>();

let chain: FakeChain;
let net: { restore(): void };
beforeAll(() => {
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
});
afterAll(() => net.restore());
beforeEach(() => {
  chain = fakeChain({ from: ME, nonce: 7 });
  for (const url of ethereum.rpcs) {
    const rpc = chain.rpc(url);
    // What the chain says: SMART has code, and a plain send to it needs 35,000 gas.
    says.set(url, 35_000n);
    rpc.handlers.eth_getCode = (params) => ({ result: getAddress(params[0] as string) === SMART ? DELEGATION : '0x' });
    rpc.handlers.eth_estimateGas = () => {
      const g = says.get(url)!;
      return g === 'reverted' ? { error: { code: 3, message: 'execution reverted' } } : g === 'down' ? { drop: true } : { result: numberToHex(g) };
    };
    // A pool takes nothing that may cost more than the balance (value + gas × max fee per gas), as nodes do.
    const take = rpc.handlers.eth_sendRawTransaction;
    rpc.handlers.eth_sendRawTransaction = (params) => {
      const t = parseTransaction(params[0] as Hex);
      const cost = (t.value ?? 0n) + t.gas! * t.maxFeePerGas!;
      if (cost > BALANCE) return { error: { code: -32000, message: `insufficient funds for gas * price + value: balance ${BALANCE}, tx cost ${cost}, overshot ${cost - BALANCE}` } };
      return take(params);
    };
  }
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
});

/** How many times each RPC was asked eth_estimateGas. */
const estimates = () => Object.fromEntries([...chain.rpcs].map(([u, r]) => [u, r.calls.filter((m) => m === 'eth_estimateGas').length]));

describe('A2-L5: a plain ETH send to an address with code is estimated, never signed with 21,000 gas alone', () => {
  it('a scanned payment QR for 0.5 ETH to an EIP-7702-delegated account: both RPCs asked, 35,000 + 20% = 42,000 gas quoted and signed (the PoC signed 21,000)', async () => {
    const req = parsePaymentRequest(`ethereum:${SMART.toLowerCase()}@1?value=5e17`);
    expect(req).toEqual({ to: SMART, chainId: 1, token: null, amount: HALF });
    const tx = buildTransfer(ETH, ME, req!.to, req!.amount!);
    expect(tx.data).toBeUndefined();

    const quote = await guardedQuote(ethereum, tx);
    expect(quote.gas).toBe(42_000n);
    // The ratio moves the price, never the gas.
    expect(priced(quote, 2).gas).toBe(42_000n);
    expect(estimates()).toEqual({ [USUAL]: 1, [SECOND]: 1, [THIRD]: 0 });

    // What the wallet signs (signWithNonce is what sendNow's signForNonce ends in).
    const { raw } = await signWithNonce(getClient('ethereum'), KEY, tx, priced(quote, 1), 7, 1);
    const signed = parseTransaction(raw);
    expect(signed.to?.toLowerCase()).toBe(SMART.toLowerCase());
    expect(signed.value).toBe(HALF);
    expect(signed.data).toBeUndefined();
    expect(signed.gas).toBe(42_000n);
  });

  it('an ordinary address (every RPC estimates 21,000): exactly 21,000 gas, no headroom, as before', async () => {
    for (const url of ethereum.rpcs) says.set(url, 21_000n);
    const tx = buildTransfer(ETH, ME, PLAIN, HALF);
    const quote = await guardedQuote(ethereum, tx);
    expect(quote.gas).toBe(21_000n);
    expect(quote.maxFee).toBe(21_000n * quote.maxFeePerGas);
    const { raw } = await signWithNonce(getClient('ethereum'), KEY, tx, priced(quote, 1), 7, 1);
    expect(parseTransaction(raw).gas).toBe(21_000n);
  });

  it('neither can estimate (the call would be turned back): no quote, never 21,000 (audit A4, C253); one can: its answer', async () => {
    const tx = buildTransfer(ETH, ME, SMART, HALF);
    for (const url of ethereum.rpcs) says.set(url, 'reverted');
    await expect(guardedQuote(ethereum, tx)).rejects.toThrow('execution reverted');
    says.set(SECOND, 35_000n);
    says.set(THIRD, 35_000n);
    await expect(guardedQuote(ethereum, tx)).resolves.toMatchObject({ gas: 42_000n });
  });

  it('the higher answer of the two within the ceiling, never under 21,000: the usual says 5,000,000 and the second 35,000 → 42,000; the usual says 15,000 and the second does not answer → 21,000', async () => {
    const tx = buildTransfer(ETH, ME, SMART, HALF);
    says.set(USUAL, 5_000_000n);
    expect((await guardedQuote(ethereum, tx)).gas).toBe(42_000n);
    says.set(USUAL, 15_000n);
    says.set(SECOND, 'down');
    expect((await guardedQuote(ethereum, tx)).gas).toBe(21_000n);
  });

  it('unchanged: a JPYC transfer (with data) is estimated by both RPCs and padded', async () => {
    const jpyc = tokensFor('ethereum').find((t) => t.symbol === 'JPYC');
    expect(jpyc?.address).toBeTruthy();
    const tx = buildTransfer(jpyc!, ME, SMART, 10n ** 18n);
    const quote = await guardedQuote(ethereum, tx);
    expect(estimates()).toEqual({ [USUAL]: 1, [SECOND]: 1, [THIRD]: 0 });
    expect(quote.gas).toBe((35_000n * 120n) / 100n);
  });
});

describe('A2-L5, D131: all there is to a delegated account (no longer held for the owner)', () => {
  it('the amount screen keeps back the gas the recipient needs (plainSendGas), so the slider at 100% is sent as it is: one RPC takes it, and the fee fits', async () => {
    const client = getClient('ethereum');
    // The most the amount screen lets be sent (amount.tsx: useMaxFeePerGas, useSendGas → plainSendGas, maxSendable).
    const balance = await client.getBalance({ address: ME });
    const { maxFeePerGas } = await client.estimateFeesPerGas();
    const gas = await plainSendGas('ethereum', ME, SMART);
    expect(gas).toBe(42_000n);
    const all = maxSendable(ETH, balance, gas * maxFeePerGas);
    // The confirm screen: quoted with the gas the recipient needs, and sent as it sends.
    const tx = buildTransfer(ETH, ME, SMART, all);
    const fee = priced(await guardedQuote(ethereum, tx), 1);
    expect(fee.gas).toBe(42_000n);
    expect(all + fee.gas * fee.maxFeePerGas <= balance).toBe(true);
    const out = await sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx, fee, fn: '送金', site: null, kind: 'send' });
    expect(out.outcome).toBe('accepted');
  });

  it('what it kept back before (21,000 gas): turned away by every RPC for the balance, nothing in a pool', async () => {
    const client = getClient('ethereum');
    const balance = await client.getBalance({ address: ME });
    const { maxFeePerGas } = await client.estimateFeesPerGas();
    const all = maxSendable(ETH, balance, NATIVE_SEND_GAS * maxFeePerGas);
    const tx = buildTransfer(ETH, ME, SMART, all);
    const fee = priced(await guardedQuote(ethereum, tx), 1);
    const out = await sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx, fee, fn: '送金', site: null, kind: 'send' });
    expect(out.outcome).toBe('refused');
    expect(refusalOf(out.errors)).toBe('funds');
    expect(chain.taken).toEqual([]);
  });

  it('an ordinary address: exactly 21,000 kept back, as before', async () => {
    for (const url of ethereum.rpcs) says.set(url, 21_000n);
    expect(await plainSendGas('ethereum', ME, PLAIN)).toBe(21_000n);
  });
});
