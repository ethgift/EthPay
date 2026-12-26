/**
 * Audit 3, range B (docs/security/AUDIT_2026-12-13_B.md): the fixes of the register's and the customer's checks of
 * 「手数料はお店」, on a local copy of Ethereum mainnet, against the real Calibur v1.0.0 and the real JPYC. The proofs of
 * concept they come from: docs/security/poc/2026-12-13-B/reg and cust.
 *
 * LOCAL ONLY. It starts its own anvil, forked from a public mainnet RPC (FORK_URL, default publicnode), on port 8591
 * (not the project's 8545, nor 8579 of sponsored.anvil.test.ts). Every key is made here and thrown away; nothing is
 * sent to a real chain. Run alone:
 *   npx jest -c jest.anvil.config.js src/core/sponsored/__tests__/audit3B.anvil.test.ts --forceExit
 */
import { createTestClient, createWalletClient, encodeAbiParameters, encodeFunctionData, erc20Abi, http, pad, parseAbi, parseEther, parseGwei, toHex, zeroAddress, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { mainnet } from 'viem/chains';

import { createChainClient, type ChainClient } from '@/core/chain/client';
import { quoteFee } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { signAndSend } from '@/test/chainSend';

import { confirmAccount, leftovers, readAccount } from '../account';
import { CALIBUR, caliburAbi, ENTRY_POINT_V08, ENTRY_POINTS } from '../calibur';
import { DEADLINE_S, NO_CLEANUP, paymentBatch, type Order } from '../payment';
import { encodeSponsoredAnswer, parseSponsoredAnswer } from '../qr';
import { signPayment } from '../sign';
import { prepareSponsored, SHOWN_SLACK_S } from '../submit';

// Node's own, typed by hand: the app's types have no Node in them.
type ChildProcess = { exitCode: number | null; kill(): boolean; once(event: 'exit', listener: () => void): void };
const { spawn } = jest.requireActual('child_process') as { spawn(command: string, args: string[], options: { stdio: 'ignore' }): ChildProcess };

const PORT = 8591;
const URL = `http://127.0.0.1:${PORT}`;
const FORK_URL = process.env.FORK_URL ?? 'https://ethereum-rpc.publicnode.com';
const ANVIL = `${process.env.HOME}/.foundry/bin/anvil`;
const JPYC: Address = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const YEN = 10n ** 18n;

let anvil: ChildProcess;
let client: ChainClient;
let forkBlock: bigint;
const testClient = createTestClient({ chain: mainnet, transport: http(URL, { timeout: 60_000 }), mode: 'anvil' });
const transport = http(URL, { timeout: 60_000 });

jest.setTimeout(240_000);

beforeAll(async () => {
  anvil = spawn(ANVIL, ['--fork-url', FORK_URL, '--port', String(PORT), '--silent'], { stdio: 'ignore' });
  for (let i = 0; ; i++) {
    try {
      client = createChainClient(NETWORKS.ethereum, [], http(URL, { timeout: 60_000 }));
      if ((await client.getChainId()) === 1) break;
    } catch {
      if (i > 150) throw new Error('anvil did not start');
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  forkBlock = await client.getBlockNumber();
});

afterAll(async () => {
  if (!anvil || anvil.exitCode !== null) return;
  const gone = new Promise<void>((r) => anvil.once('exit', () => r()));
  anvil.kill();
  await gone;
});

afterEach(async () => {
  await testClient.setAutomine(true);
});

const wholeRecord = (): ChainClient => ({ ...client, getLogs: ((args: Parameters<ChainClient['getLogs']>[0]) => client.getLogs({ ...args, fromBlock: forkBlock + 1n } as never)) as ChainClient['getLogs'] }) as ChainClient;
const jpyc = (a: Address) => client.readContract({ address: JPYC, abi: erc20Abi, functionName: 'balanceOf', args: [a] });

/** Gives `to` JPYC by writing its balance (as sponsored.anvil.test.ts does). */
async function giveJpyc(to: Address, amount: bigint) {
  const { accessList } = await client.createAccessList({ to: JPYC, data: encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [to] }) });
  const keys = accessList.filter((x) => x.address.toLowerCase() === JPYC.toLowerCase()).flatMap((x) => x.storageKeys);
  for (const index of keys) {
    const was = await client.getStorageAt({ address: JPYC, slot: index });
    await testClient.setStorageAt({ address: JPYC, index, value: pad(toHex(amount), { size: 32 }) });
    if ((await jpyc(to).catch(() => null)) === amount) return;
    await testClient.setStorageAt({ address: JPYC, index, value: was ?? pad('0x0', { size: 32 }) });
  }
  throw new Error('No balance slot found.');
}

function newKey() {
  const key = generatePrivateKey();
  const account = privateKeyToAccount(key);
  return { key, account, address: account.address };
}

async function newShop() {
  const shop = newKey();
  await testClient.setBalance({ address: shop.address, value: parseEther('1') });
  return shop;
}

async function newCustomer(eth = '0') {
  const c = newKey();
  await giveJpyc(c.address, 10_000n * YEN);
  if (eth !== '0') await testClient.setBalance({ address: c.address, value: parseEther(eth) });
  return c;
}

/** The customer's wallet, as the app does it: read, sign, answer QR text. */
async function customerSigns(customer: { key: Hex; address: Address }, order: Order) {
  const read = await readAccount(client, customer.address, { logClients: [wholeRecord()] });
  const block = await client.getBlock();
  const deadline = block.timestamp + BigInt(DEADLINE_S);
  const batch = paymentBatch({ account: customer.address, order, seq: read.seq, deadline, cleanup: NO_CLEANUP });
  const delegateNonce = read.delegation.kind === 'calibur' ? null : await client.getTransactionCount({ address: customer.address, blockTag: 'pending' });
  const s = await signPayment(customer.key, { account: customer.address, order, domain: read.domain, batch, read: NO_CLEANUP, delegateNonce });
  return encodeSponsoredAnswer({ chainId: 1, from: customer.address, nonce: batch.nonce, deadline, signature: s.signature, cleanup: NO_CLEANUP, ...(s.authorization ? { authorization: s.authorization } : null) });
}

/** The chain's time now: what the register keeps when it puts an order's QR up. */
const chainNow = async () => (await client.getBlock()).timestamp;
const later = async (seconds: number) => {
  await testClient.increaseTime({ seconds });
  await testClient.mine({ blocks: 1 });
};

describe('A3B-M1: the register takes only an answer signed after this order’s QR went up', () => {
  it('the PoC: A’s unused answer for order 1 (送らない; A paid the ordinary way) is refused for order 2 of the same amount, 9 minutes on', async () => {
    const shop = await newShop();
    const a = await newCustomer('0.01');

    // A paid here once before with 「手数料はお店」: A's account is on Calibur v1.0.0 already.
    const first: Order = { chainId: 1, token: JPYC, amount: 100n * YEN, shop: shop.address };
    const shown0 = await chainNow();
    const p0 = await prepareSponsored(client, shop.address, first, parseSponsoredAnswer(await customerSigns(a, first))!, { shownAt: shown0 });
    if (!p0.ok) throw new Error(p0.reason);
    expect((await client.waitForTransactionReceipt({ hash: await signAndSend(client, shop.key, p0.prepared.tx, await quoteFee(client, p0.prepared.tx)) })).status).toBe('success');

    // Order 1: A signs; the register says 送らない. A pays with the ordinary QR.
    const order1: Order = { chainId: 1, token: JPYC, amount: 1000n * YEN, shop: shop.address };
    const shown1 = await chainNow();
    await later(15);
    const answerOfA = parseSponsoredAnswer(await customerSigns(a, order1))!;
    // (Order 1 itself would have taken it.)
    expect((await prepareSponsored(client, shop.address, order1, answerOfA, { shownAt: shown1 })).ok).toBe(true);
    const wa = createWalletClient({ account: a.account, chain: mainnet, transport });
    await client.waitForTransactionReceipt({ hash: await wa.writeContract({ address: JPYC, abi: erc20Abi, functionName: 'transfer', args: [shop.address, 1000n * YEN] }) });

    // Nine minutes later: order 2 of the same amount; its QR goes up, and A's photographed answer is read.
    await later(540);
    const order2: Order = { chainId: 1, token: JPYC, amount: 1000n * YEN, shop: shop.address };
    const shown2 = await chainNow();
    await later(10);
    expect(await prepareSponsored(client, shop.address, order2, answerOfA, { shownAt: shown2 })).toEqual({ ok: false, reason: 'mismatch' });
    // A paid order 1 once.
    expect(await jpyc(a.address)).toBe(8900n * YEN);
  });

  it('REG-1b: 500 s on, the same answer for another order is refused too; an answer signed after the QR went up is taken', async () => {
    const shop = await newShop();
    const a = await newCustomer();
    const order: Order = { chainId: 1, token: JPYC, amount: 500n * YEN, shop: shop.address };
    const shown = await chainNow();
    await later(12);
    const text = await customerSigns(a, order);
    expect((await prepareSponsored(client, shop.address, order, parseSponsoredAnswer(text)!, { shownAt: shown })).ok).toBe(true);
    await later(500);
    const shownAgain = await chainNow();
    expect(await prepareSponsored(client, shop.address, { ...order }, parseSponsoredAnswer(text)!, { shownAt: shownAgain })).toEqual({ ok: false, reason: 'mismatch' });
    // The customer signs again for the new order: taken.
    await later(12);
    expect((await prepareSponsored(client, shop.address, order, parseSponsoredAnswer(await customerSigns(a, order))!, { shownAt: shownAgain })).ok).toBe(true);
  });

  it('the slack: a signature up to a minute older than the QR (a lagging endpoint) is taken, an older one is not', async () => {
    const shop = await newShop();
    const a = await newCustomer();
    const order: Order = { chainId: 1, token: JPYC, amount: 300n * YEN, shop: shop.address };
    const answer = parseSponsoredAnswer(await customerSigns(a, order))!;
    const signedAt = answer.deadline - BigInt(DEADLINE_S);
    expect((await prepareSponsored(client, shop.address, order, answer, { shownAt: signedAt + BigInt(SHOWN_SLACK_S) })).ok).toBe(true);
    expect(await prepareSponsored(client, shop.address, order, answer, { shownAt: signedAt + BigInt(SHOWN_SLACK_S) + 1n })).toEqual({ ok: false, reason: 'mismatch' });
  });
});

/** Sends a type-4 transaction from a helper, with the customer's authorization to `to` (the zero address takes it off). */
async function delegate(customer: PrivateKeyAccount, to: Address) {
  const helper = privateKeyToAccount(generatePrivateKey());
  await testClient.setBalance({ address: helper.address, value: parseEther('1') });
  const authorization = await customer.signAuthorization({ chainId: 1, address: to, nonce: await client.getTransactionCount({ address: customer.address }) });
  await client.waitForTransactionReceipt({ hash: await createWalletClient({ account: helper, chain: mainnet, transport }).sendTransaction({ to: helper.address, authorizationList: [authorization] }) });
}

const extra = parseAbi(['function register((uint8 keyType, bytes publicKey) key)']);

describe('A3B-L3: a delegation is signed only when other endpoints say the same of the account', () => {
  /** A customer with a key left by an earlier use of Calibur, and its entry point moved to v0.7. */
  async function leftKey() {
    const c = await newCustomer('1');
    await delegate(c.account, CALIBUR.address);
    const added = privateKeyToAccount(generatePrivateKey());
    const wc = createWalletClient({ account: c.account, chain: mainnet, transport });
    const self = async (data: Hex) => expect((await client.waitForTransactionReceipt({ hash: await wc.sendTransaction({ to: c.address, data, gas: 400_000n }) })).status).toBe('success');
    await self(encodeFunctionData({ abi: extra, functionName: 'register', args: [{ keyType: 2, publicKey: encodeAbiParameters([{ type: 'address' }], [added.address]) }] }));
    await self(encodeFunctionData({ abi: caliburAbi, functionName: 'updateEntryPoint', args: [ENTRY_POINTS[1]] } as never));
    await delegate(c.account, zeroAddress);
    return c;
  }

  /** An endpoint that says what the chain says, except for what `lie` answers. */
  const lyingClient = (lie: (functionName: string) => unknown): ChainClient =>
    ({
      ...client,
      readContract: ((args: { functionName: string }) => {
        const v = lie(args.functionName);
        return v === undefined ? client.readContract(args as never) : Promise.resolve(v);
      }) as ChainClient['readContract'],
    }) as ChainClient;

  it('the PoC: the usual endpoint says "no keys" and "Calibur’s own entry point"; the other endpoints say otherwise: not signed', async () => {
    const c = await leftKey();
    const lie = lyingClient((f) => (f === 'keyCount' ? 0n : f === 'ENTRY_POINT' ? ENTRY_POINT_V08 : undefined));
    const lied = await readAccount(lie, c.address, { logClients: [wholeRecord()] });
    // What the wallet would go by alone: nothing left, nothing asked.
    expect(lied.keys).toEqual([]);
    expect(lied.entryPointChanged).toBe(false);
    expect(leftovers(lied)).toBe(false);
    // opinions(): the same liar first (the owner's own endpoint, say), then two honest ones.
    expect(await confirmAccount([lie, client, client], c.address, lied)).toBe(false);
    expect(await confirmAccount([client, client], c.address, lied)).toBe(false);
  });

  it('the truth, from two endpoints: signed; one endpoint only, or two with one failing: not', async () => {
    const c = await leftKey();
    const read = await readAccount(client, c.address, { logClients: [wholeRecord()] });
    expect(read.keys).toHaveLength(1);
    expect(read.entryPointChanged).toBe(true);
    expect(await confirmAccount([client, client], c.address, read)).toBe(true);
    expect(await confirmAccount([client], c.address, read)).toBe(false);
    const down = { ...client, getCode: (async () => Promise.reject(new Error('offline'))) as ChainClient['getCode'] } as ChainClient;
    expect(await confirmAccount([client, down], c.address, read)).toBe(false);
    expect(await confirmAccount([client, down, client], c.address, read)).toBe(true);
    // An endpoint of another chain is not counted.
    const other = { ...client, chain: { ...client.chain!, id: 11_155_111 } } as ChainClient;
    expect(await confirmAccount([client, other], c.address, read)).toBe(false);
  });

  it('an account delegated elsewhere (Calibur v1.1.0): another endpoint that says "no code" disagrees', async () => {
    const c = await newCustomer('1');
    await delegate(c.account, '0x000000005c84F8Fd50b21CAC312528A64437030e');
    const read = await readAccount(client, c.address, { logClients: [wholeRecord()] });
    expect(read.delegation.kind).toBe('other');
    expect(await confirmAccount([client, client], c.address, read)).toBe(true);
    const none = { ...client, getCode: (async () => undefined) as ChainClient['getCode'] } as ChainClient;
    expect(await confirmAccount([client, none, client], c.address, read)).toBe(false);
  });
});

describe('A3B-L7: a customer with a transaction still waiting is refused before the register pays a fee for nothing', () => {
  it('the PoC (REG-2): a stuck transaction of the customer’s own; the delegation signed for the pending number is refused, and a new answer taken once it is gone', async () => {
    const shop = await newShop();
    const c = await newCustomer('0.01');
    const order: Order = { chainId: 1, token: JPYC, amount: 1000n * YEN, shop: shop.address };

    await testClient.setAutomine(false);
    const wc = createWalletClient({ account: c.account, chain: mainnet, transport });
    // A transaction that stays in the pool (on mainnet: a tip of 0, which builders leave out).
    const hash = await wc.sendTransaction({ to: shop.address, value: 0n, nonce: 0, gas: 21_000n, maxPriorityFeePerGas: 0n, maxFeePerGas: parseGwei('200') });
    const text = await customerSigns(c, order);
    expect(parseSponsoredAnswer(text)!.authorization!.nonce).toBe(1);
    const shown = (await chainNow()) - 5n;
    expect(await prepareSponsored(client, shop.address, order, parseSponsoredAnswer(text)!, { shownAt: shown })).toEqual({ ok: false, reason: 'refused' });

    // Gone from the pool: the answer for number 1 no longer fits the account's number ('account'); a new one is taken.
    await testClient.dropTransaction({ hash });
    await testClient.setAutomine(true);
    expect(await prepareSponsored(client, shop.address, order, parseSponsoredAnswer(text)!, { shownAt: shown })).toEqual({ ok: false, reason: 'account' });
    const again = await prepareSponsored(client, shop.address, order, parseSponsoredAnswer(await customerSigns(c, order))!, { shownAt: shown });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.prepared.tx.estimateAt).toBe('pending');
    expect((await client.waitForTransactionReceipt({ hash: await signAndSend(client, shop.key, again.prepared.tx, await quoteFee(client, again.prepared.tx)) })).status).toBe('success');
    expect(await jpyc(shop.address)).toBe(1000n * YEN);
  });

  it('a customer already on Calibur v1.0.0 with a transaction waiting is refused too', async () => {
    const shop = await newShop();
    const c = await newCustomer('0.01');
    const order: Order = { chainId: 1, token: JPYC, amount: 100n * YEN, shop: shop.address };
    const shown = await chainNow();
    const first = await prepareSponsored(client, shop.address, order, parseSponsoredAnswer(await customerSigns(c, order))!, { shownAt: shown });
    if (!first.ok) throw new Error(first.reason);
    await client.waitForTransactionReceipt({ hash: await signAndSend(client, shop.key, first.prepared.tx, await quoteFee(client, first.prepared.tx)) });

    const text = await customerSigns(c, order);
    await testClient.setAutomine(false);
    const wc = createWalletClient({ account: c.account, chain: mainnet, transport });
    const hash = await wc.sendTransaction({ to: shop.address, value: 0n, gas: 21_000n, maxPriorityFeePerGas: 0n, maxFeePerGas: parseGwei('200') });
    expect(await prepareSponsored(client, shop.address, order, parseSponsoredAnswer(text)!, { shownAt: shown })).toEqual({ ok: false, reason: 'refused' });
    await testClient.dropTransaction({ hash });
    expect((await prepareSponsored(client, shop.address, order, parseSponsoredAnswer(text)!, { shownAt: shown })).ok).toBe(true);
  });
});

