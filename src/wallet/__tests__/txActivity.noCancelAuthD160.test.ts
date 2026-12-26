/**
 * D160 (audit A3B-L11): a transaction of ours that carries the account's OWN EIP-7702 authorization (「委任の取り消し」,
 * 「残った鍵を消す」 of D153) is never cancelled nor signed again faster: a cancel would use up its number and leave the
 * authorization, public once sent, good for the next number. A register's 「手数料はお店」 (the customer's authorization)
 * is still cancelled as before (build choice 8), never made faster. The rule is keyed on the authorization
 * (carriesOwnAuthorization / TxRecord.authorization / a type-4 raw with one for the number after its own), never on
 * the name the list gives it. The real txActivity and signing, with a stand-in chain (as in txActivity.test.ts).
 */
import type { Address, Hex } from 'viem';

import { holdsAuthorization, parseActivity, type TxRecord } from '@/core/activity/activity';
import { carriesAuthorization, carriesOwnAuthorization, type FeeQuote, type TxRequest } from '@/core/chain/fees';
import { cleanupData } from '@/core/sponsored/cleanup';
import { grant } from '@/wallet/authGate';

import { getActivityStore, keptCall, quoteReplacement, replaceTx, resetTxActivity, sendNow, setTxSigner } from '../txActivity';

// A key made up for the tests (the number one), and its address.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const OTHER = '0x00000000000000000000000000000000000000bb' as Address;

const mockChain = { sent: [] as Hex[] };
const mockClient = {
  chain: { id: 1 },
  getTransactionCount: jest.fn(async () => 5),
  sendRawTransaction: jest.fn(async ({ serializedTransaction }: { serializedTransaction: Hex }) => {
    mockChain.sent.push(serializedTransaction);
    return '0x' as Hex;
  }),
  getTransactionReceipt: jest.fn(async () => {
    throw new Error('not found');
  }),
  estimateFeesPerGas: jest.fn(async () => ({ maxFeePerGas: 100n, maxPriorityFeePerGas: 10n })),
};
jest.mock('../opinions', () => ({ publicOpinions: () => [mockClient], opinions: () => [] }));
jest.mock('../chainState', () => ({ getClient: () => mockClient, getHistoryStore: () => ({ get: () => [], update: () => {} }) }));
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  let d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d, __fresh: () => (d = memoryDriver()) };
});
jest.mock('../protectedStores', () => {
  const { valueMac, valueMacHolds } = jest.requireActual('@/core/integrity/signed');
  const key = new Uint8Array(32).fill(7);
  return { macOf: (l: string, v: unknown) => valueMac(key, l, v), macHolds: (l: string, v: unknown, m: unknown) => valueMacHolds(key, l, v, m) };
});
const mockSign = jest.fn();
jest.mock('../requestFlow', () => ({
  recordSent: jest.fn(),
  signForNonce: (...a: unknown[]) => {
    mockSign(...a);
    return jest.requireActual('../requestFlow').signForNonce(...a);
  },
  spendRows: () => [],
}));

const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY), accountIdOf: (a: Address) => (a === ME ? 'acc' : undefined) };
const fee: FeeQuote = { gas: 60_000n, maxFeePerGas: 80n, maxPriorityFeePerGas: 8n, maxFee: 60_000n * 80n, likelyFee: 60_000n * 58n };
const list = () => getActivityStore().get();
// A customer's delegation as a register hands it in (its signature need not hold for the signing here).
const AUTH = { chainId: 1, address: '0x000000009B1D0aF20D8C6d0A44e162d11F9b8f00' as Address, nonce: 3, r: `0x${'1'.repeat(64)}` as Hex, s: `0x${'2'.repeat(64)}` as Hex, yParity: 0 };

const REGISTER: TxRequest = { from: ME, to: OTHER, value: 0n, data: '0xa694fc3a', authorizationList: [AUTH] };
const KINDS: [string, TxRequest][] = [
  ['a removal of the account\'s own delegation (removeDelegation)', { from: ME, to: ME, value: 0n, removeDelegation: true }],
  ['the cleaning of leftovers (cleanLeftovers, D153)', { from: ME, to: ME, value: 0n, data: cleanupData(ME, { keys: [`0x${'ab'.repeat(32)}`], spenders: [], resetEntryPoint: false }), cleanLeftovers: true }],
];

beforeEach(() => {
  resetTxActivity();
  jest.requireMock('../appDriver').__fresh();
  jest.clearAllMocks();
  mockChain.sent = [];
  setTxSigner(signer);
});

describe('carriesAuthorization', () => {
  it.each(KINDS)('%s: carries its own', (_name, tx) => {
    expect(carriesAuthorization(tx)).toBe(true);
    expect(carriesOwnAuthorization(tx)).toBe(true);
  });
  it('a register’s payment carries the customer’s, not its own', () => {
    expect(carriesAuthorization(REGISTER)).toBe(true);
    expect(carriesOwnAuthorization(REGISTER)).toBe(false);
  });
  it('a plain send, a contract call, an empty authorizationList: carry none', () => {
    const plain: TxRequest = { from: ME, to: OTHER, value: 1n };
    const contract: TxRequest = { from: ME, to: OTHER, value: 0n, data: '0xa694fc3a' };
    const empty: TxRequest = { from: ME, to: OTHER, value: 0n, authorizationList: [] };
    expect(carriesAuthorization(plain)).toBe(false);
    expect(carriesAuthorization(contract)).toBe(false);
    expect(carriesAuthorization(empty)).toBe(false);
  });
});

describe('D160: one that carries an authorization is never cancelled nor made faster', () => {
  it.each(KINDS)('%s: marked in the list, no call kept, no price for a cancel, and no replacement signed', async (_name, tx) => {
    const { id } = await sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx, fee, fn: '何かの名前', site: null, kind: 'shop' });
    const r = list().find((x) => x.id === id)!;
    expect(r.state).toBe('sent');
    expect(r.authorization).toBe(true);
    expect(r.call).toBeUndefined();
    expect(holdsAuthorization(r)).toBe(true);
    expect(keptCall(r)).toBeNull();
    expect(await quoteReplacement(id, 'cancel')).toBeNull();
    expect(await quoteReplacement(id, 'faster')).toBeNull();

    // Even with a price from elsewhere, nothing is signed or sent in its place.
    const signs = mockSign.mock.calls.length;
    const sends = mockChain.sent.length;
    const price = { gas: 21_000n, maxFeePerGas: 200n, maxPriorityFeePerGas: 20n, maxFee: 21_000n * 200n };
    expect(await replaceTx(id, 'cancel', price)).toBe('failed');
    grant('tx.faster');
    expect(await replaceTx(id, 'faster', price)).toBe('failed');
    expect(mockSign.mock.calls.length).toBe(signs);
    expect(mockChain.sent.length).toBe(sends);
    expect(list().find((x) => x.id === id)).toMatchObject({ hashes: [r.hashes[0]] });
    expect(list().find((x) => x.id === id)?.cancelHash).toBeUndefined();
  });

  it('a register’s 「手数料はお店」: no call kept (never faster), but a cancel as before (build choice 8)', async () => {
    const { id } = await sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx: REGISTER, fee, fn: 'お店', site: null, kind: 'shop' });
    const r = list().find((x) => x.id === id)!;
    expect(r.authorization).toBeUndefined();
    expect(r.call).toBeUndefined();
    expect(holdsAuthorization(r)).toBe(false);
    expect(await quoteReplacement(id, 'faster')).toBeNull();
    const price = await quoteReplacement(id, 'cancel');
    expect(price).not.toBeNull();
    expect(await replaceTx(id, 'cancel', price!)).toBe('ok');
  });

  it('keyed on the authorization, not the name: a removal under any name, and a plain send named 委任の取り消し', async () => {
    const removal = await sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx: { from: ME, to: ME, value: 0n, removeDelegation: true }, fee, fn: '送金', site: null, kind: 'send' });
    expect(await quoteReplacement(removal.id, 'cancel')).toBeNull();
    const plain = await sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx: { from: ME, to: OTHER, value: 1n }, fee, fn: '委任の取り消し', site: null, kind: 'shop' });
    expect(list().find((x) => x.id === plain.id)?.authorization).toBeUndefined();
    expect(await quoteReplacement(plain.id, 'cancel')).not.toBeNull();
  });

  it('a plain send can still be cancelled, as before', async () => {
    const { id } = await sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx: { from: ME, to: OTHER, value: 1n }, fee, fn: '送金', site: null, kind: 'send' });
    const price = await quoteReplacement(id, 'cancel');
    expect(price).not.toBeNull();
    expect(await replaceTx(id, 'cancel', price!)).toBe('ok');
    expect(list().find((x) => x.id === id)?.cancelHash).toBeDefined();
  });

  it('a removal written down before the mark was kept (or whose mark was taken off the list) is known by its type-4 bytes', async () => {
    const { id } = await sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx: { from: ME, to: ME, value: 0n, removeDelegation: true }, fee, fn: '委任の取り消し', site: null, kind: 'shop' });
    getActivityStore().update((l) => l.map((x) => (x.id === id ? { ...x, authorization: undefined } : x)));
    const r = list().find((x) => x.id === id)!;
    expect(r.authorization).toBeUndefined();
    expect(Object.values(r.raws ?? {})[0].startsWith('0x04')).toBe(true);
    expect(holdsAuthorization(r)).toBe(true);
    expect(await quoteReplacement(id, 'cancel')).toBeNull();
    expect(await replaceTx(id, 'cancel', { gas: 21_000n, maxFeePerGas: 200n, maxPriorityFeePerGas: 20n, maxFee: 21_000n * 200n })).toBe('failed');
  });
});

describe('the mark in the saved list', () => {
  const base: TxRecord = { id: 'x', network: 'ethereum', from: ME, fn: 'f', site: null, at: 1, state: 'sent', nonce: 1, hashes: [`0x${'a'.repeat(64)}`] };
  it('is read back as it was written, and only as true', () => {
    expect(parseActivity(JSON.stringify([{ ...base, authorization: true }]))[0].authorization).toBe(true);
    expect(parseActivity(JSON.stringify([{ ...base, authorization: 'yes' }]))[0].authorization).toBeUndefined();
    expect(parseActivity(JSON.stringify([base]))[0].authorization).toBeUndefined();
  });
  it('holdsAuthorization: the mark, or a kept type-4 raw (one that cannot be read counts); a type-2 raw alone is not', () => {
    expect(holdsAuthorization({ authorization: true })).toBe(true);
    const h = `0x${'a'.repeat(64)}` as Hex;
    expect(holdsAuthorization({ raws: { [h]: '0x04f8' as Hex } })).toBe(true);
    expect(holdsAuthorization({ raws: { [h]: '0x02f8' as Hex } })).toBe(false);
    expect(holdsAuthorization({})).toBe(false);
  });
});
