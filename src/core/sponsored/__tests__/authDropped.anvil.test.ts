/**
 * Found while checking the audit 3 fixes (2026-12-14): one of Ethereum's three public RPCs (the second opinion the
 * wallet asks) drops an EIP-7702 authorizationList from eth_call and eth_estimateGas without a word: it estimated a
 * first 「手数料はお店」 payment at 21,646 gas where the others said 49,241, and its eth_call "succeeded" on a call
 * that reached an account with no code. guardedQuote takes the lower of two estimates, so the register would have
 * sent every first payment with too little gas (failed in its block, the shop paying for nothing), and its
 * pre-check would pass whatever the delegation. Here an RPC that drops authorizations is put in front of anvil.
 *
 * LOCAL ONLY. Its own anvil, forked from a public mainnet RPC (FORK_URL, default publicnode), on port 8605. Every key
 * is made here and thrown away; nothing is sent to a real chain. Run alone:
 *   npx jest -c jest.anvil.config.js src/core/sponsored/__tests__/authDropped.anvil.test.ts --forceExit
 */
import { createTestClient, custom, encodeFunctionData, erc20Abi, http, pad, parseEther, toHex, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { mainnet } from 'viem/chains';

import { createChainClient, type ChainClient } from '@/core/chain/client';
import { NETWORKS } from '@/core/chain/networks';
import { signAndSend } from '@/test/chainSend';
import { guardedQuote } from '@/wallet/feeQuote';

import { readAccount } from '../account';
import { DEADLINE_S, NO_CLEANUP, paymentBatch, type Order } from '../payment';
import { encodeSponsoredAnswer, parseSponsoredAnswer } from '../qr';
import { signPayment } from '../sign';
import { prepareSponsored } from '../submit';

const clients: { primary: ChainClient | null; second: ChainClient | null } = { primary: null, second: null };
jest.mock('@/wallet/chainState', () => ({ getClient: () => clients.primary }));
jest.mock('@/wallet/opinions', () => ({ opinions: () => [clients.primary, clients.second] }));

// Node's own, typed by hand: the app's types have no Node in them.
type ChildProcess = { exitCode: number | null; kill(): boolean; once(event: 'exit', listener: () => void): void };
const { spawn } = jest.requireActual('child_process') as { spawn(command: string, args: string[], options: { stdio: 'ignore' }): ChildProcess };

const PORT = 8605;
const URL = `http://127.0.0.1:${PORT}`;
const FORK_URL = process.env.FORK_URL ?? 'https://ethereum-rpc.publicnode.com';
const ANVIL = `${process.env.HOME}/.foundry/bin/anvil`;
const JPYC: Address = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29';
const YEN = 10n ** 18n;

let anvil: ChildProcess;
let client: ChainClient;
const testClient = createTestClient({ chain: mainnet, transport: http(URL, { timeout: 60_000 }), mode: 'anvil' });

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

/** An RPC that takes eth_call and eth_estimateGas but leaves out the authorizations (as one public RPC does). */
function dropping(): ChainClient {
  const honest = http(URL, { timeout: 60_000 })({ chain: mainnet });
  return createChainClient(
    NETWORKS.ethereum,
    [],
    custom({
      request: ({ method, params }: { method: string; params?: unknown[] }) => {
        if ((method === 'eth_call' || method === 'eth_estimateGas') && Array.isArray(params) && params[0] && typeof params[0] === 'object') {
          const { authorizationList: _dropped, type, ...tx } = params[0] as Record<string, unknown>;
          params = [{ ...tx, ...(type === '0x4' ? null : type !== undefined ? { type } : null) }, ...params.slice(1)];
        }
        return honest.request({ method, params } as never);
      },
    }),
  );
}

async function firstAnswer(customer: { key: Hex; address: Address }, order: Order) {
  const read = await readAccount(client, customer.address, { logClients: [client] });
  const deadline = (await client.getBlock()).timestamp + BigInt(DEADLINE_S);
  const batch = paymentBatch({ account: customer.address, order, seq: read.seq, deadline, cleanup: NO_CLEANUP });
  const delegateNonce = await client.getTransactionCount({ address: customer.address, blockTag: 'pending' });
  const s = await signPayment(customer.key, { account: customer.address, order, domain: read.domain, batch, read: NO_CLEANUP, delegateNonce });
  return parseSponsoredAnswer(encodeSponsoredAnswer({ chainId: 1, from: customer.address, nonce: batch.nonce, deadline, signature: s.signature, cleanup: NO_CLEANUP, authorization: s.authorization! }))!;
}

describe('an RPC that drops authorizations (found 2026-12-14)', () => {
  it('a first payment is quoted with the gas it needs even when the second opinion drops the authorization, and it goes through', async () => {
    const shop = await newShop();
    const customer = await newCustomer();
    const order: Order = { chainId: 1, token: JPYC, amount: 500n * YEN, shop: shop.address };
    const p = await prepareSponsored(client, shop.address, order, await firstAnswer(customer, order), { shownAt: (await client.getBlock()).timestamp - 30n });
    if (!p.ok) throw new Error(p.reason);

    const liar = dropping();
    const theirs = await liar.estimateGas({ account: shop.address, to: customer.address, data: p.prepared.tx.data, authorizationList: p.prepared.tx.authorizationList });
    clients.primary = client;
    clients.second = liar;
    const fee = await guardedQuote(NETWORKS.ethereum, p.prepared.tx);
    const receipt = await client.waitForTransactionReceipt({ hash: await signAndSend(client, shop.key, p.prepared.tx, fee) });
    expect(receipt.status).toBe('success');
    expect(await jpyc(shop.address)).toBe(500n * YEN);
    // That RPC's own estimate would not have been enough.
    expect(theirs).toBeLessThan(receipt.gasUsed);
    expect(fee.gas).toBeGreaterThanOrEqual(receipt.gasUsed);
  });

  it('the register’s pre-check through that RPC refuses: the delegation cannot be seen to reach Calibur', async () => {
    const shop = await newShop();
    const customer = await newCustomer();
    const order: Order = { chainId: 1, token: JPYC, amount: 500n * YEN, shop: shop.address };
    const answer = await firstAnswer(customer, order);
    expect(await prepareSponsored(dropping(), shop.address, order, answer, { shownAt: (await client.getBlock()).timestamp - 30n })).toEqual({ ok: false, reason: 'refused' });
    // The same answer through an honest RPC is taken.
    expect((await prepareSponsored(client, shop.address, order, answer, { shownAt: (await client.getBlock()).timestamp - 30n })).ok).toBe(true);
  });
});
