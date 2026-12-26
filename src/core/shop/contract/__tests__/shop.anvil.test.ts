/**
 * The contract shop from end to end on the local chain, through the same
 * code the app uses: making a shop, a till signing a ticket, the QR text,
 * what the customer's phone reads, paying (the coin, a token by allowance,
 * a token by a signed permit), coupons out and in, handing over, the
 * published menu and the records.
 *
 * Run with `npm run test:anvil` (starts anvil, the mock tokens and the shop
 * factory first). Uses anvil's public test accounts only.
 */
import { createWalletClient, http, keccak256, stringToHex, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { foundry } from 'viem/chains';

import { createChainClient } from '@/core/chain/client';
import { quoteFee, type TxRequest } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { tokensFor } from '@/core/tokens/registry';
import { signAndSend } from '@/test/chainSend';

import { addKindTx, allowTx, createShopTx, giveTx, handOverTx, payTx, payWithPermitTx, publishMenuTx, setRulesTx, setTillTx, stopKindTx } from '../calls';
import { factoryFor, isFactoryShop, predictShop, readAllowance, readCoupons, readMenuBytes, readOrder, readPaid, readPaidLogs, readPayment, readRules, readShop, rewardFor } from '../chain';
import { decodeMenu, encodeMenu } from '../menu';
import { encodePay, parseShopPayload, type PayPayload } from '../payload';
import { permitDomain, permitNonce, signPermit } from '../permit';
import { NATIVE, newTicket, signTicket, tillAddress, ticketSigner, type Ticket } from '../ticket';

const { existsSync, readFileSync } = jest.requireActual('fs') as { existsSync(path: string): boolean; readFileSync(path: string, encoding: 'utf8'): string };

const CHAIN = 31337;
const OWNER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const OWNER_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const CUSTOMER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const CUSTOMER_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const FRIEND = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
// Signing-only keys of two tills: they hold nothing.
const TILL_KEY = '0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a';
const STAFF_KEY = '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba';

const client = createChainClient(NETWORKS.local);
const jpyc = tokensFor('local').find((t) => t.symbol === 'JPYC')!.address!;
const YEN = 10n ** 18n;

async function send(key: Hex, tx: TxRequest): Promise<{ hash: Hex; logs: Awaited<ReturnType<typeof client.waitForTransactionReceipt>>['logs'] }> {
  const fee = await quoteFee(client, tx);
  const hash = await signAndSend(client, key, tx, fee);
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error('reverted');
  return { hash, logs: receipt.logs };
}
const now = async () => Number((await client.getBlock({ blockTag: 'latest' })).timestamp);

jest.setTimeout(120_000);

describe('a contract shop on anvil', () => {
  let shop: Address;
  const salt = keccak256(stringToHex(`test-${Date.now()}-${Math.random()}`));

  const order = async (key: Hex, till: number, p: { token: Address | null; amount: bigint; uses?: Ticket['uses'] }): Promise<PayPayload> => {
    const ticket = newTicket({ till, ...p, now: await now() });
    const signature = await signTicket(key, CHAIN, shop, ticket);
    // What the customer's phone gets is what came through the QR text, nothing else.
    const read = parseShopPayload(encodePay({ chainId: CHAIN, shop, ticket, signature }));
    if (read?.kind !== 'pay') throw new Error('unreadable');
    return read;
  };

  it('has its factory on this chain', async () => {
    expect(factoryFor(CHAIN)).toBeTruthy();
    expect(await client.getCode({ address: factoryFor(CHAIN)! })).not.toBe('0x');
  });

  it('is made by its owner in one transaction, at the address that was foretold', async () => {
    shop = await predictShop(client, CHAIN, OWNER, salt);
    expect(await isFactoryShop(client, CHAIN, shop)).toBe(false);
    await send(OWNER_KEY, createShopTx(OWNER, CHAIN, { name: 'ことり珈琲', payout: OWNER, tokens: [jpyc, null], till: 1, tillSigner: tillAddress(TILL_KEY) }, salt));
    expect(await isFactoryShop(client, CHAIN, shop)).toBe(true);
    expect(await isFactoryShop(client, CHAIN, CUSTOMER)).toBe(false);

    const s = await readShop(client, shop);
    expect(s).toMatchObject({ name: 'ことり珈琲', owner: OWNER, payout: OWNER, closed: false, kinds: [], orderCount: 0 });
    expect(s.tokens).toEqual([jpyc, NATIVE]);
    expect(s.tills).toEqual([{ till: 1, signer: tillAddress(TILL_KEY) }]);
    expect(s.menu.version).toBe(0);
    // Making it again with the same salt is refused: the address is taken.
    await expect(quoteFee(client, createShopTx(OWNER, CHAIN, { name: 'x', payout: OWNER, tokens: [], till: 1, tillSigner: OWNER }, salt))).rejects.toThrow();
  });

  it('gets its coupon kinds and rules from the owner only', async () => {
    await send(OWNER_KEY, addKindTx(OWNER, shop, { name: 'スタンプ', transferable: false, expiresAt: 0 }));
    await send(OWNER_KEY, addKindTx(OWNER, shop, { name: '100円引き', transferable: true, expiresAt: 0 }));
    await send(OWNER_KEY, setRulesTx(OWNER, shop, jpyc, [{ kind: 1, min: 300n * YEN, per: 0n, fixedAmount: 1n, each: 0n, cap: 0n }, { kind: 2, min: 1000n * YEN, per: 1000n * YEN, fixedAmount: 0n, each: 1n, cap: 3n }]));
    await send(OWNER_KEY, setRulesTx(OWNER, shop, null, [{ kind: 1, min: 1n, per: 0n, fixedAmount: 1n, each: 0n, cap: 0n }]));
    await expect(quoteFee(client, addKindTx(CUSTOMER, shop, { name: 'にせ', transferable: true, expiresAt: 0 }))).rejects.toThrow();

    const s = await readShop(client, shop);
    expect(s.kinds).toEqual([
      { id: 1, name: 'スタンプ', transferable: false, stopped: false, expiresAt: 0 },
      { id: 2, name: '100円引き', transferable: true, stopped: false, expiresAt: 0 },
    ]);
    expect(await readRules(client, shop, jpyc)).toHaveLength(2);
  });

  it('is paid in a token: an allowance of exactly the amount, then the payment, with the coupons the rules give', async () => {
    const p = await order(TILL_KEY, 1, { token: jpyc, amount: 2500n * YEN });
    const view = await readPayment(client, shop, p.ticket, CUSTOMER);
    expect(view).toMatchObject({ name: 'ことり珈琲', payout: OWNER, closed: false, accepted: true, paid: false, payerHasCode: false });
    expect(await ticketSigner(CHAIN, shop, p.ticket, p.signature)).toBe(view.tillSigner);
    expect(rewardFor(view.rules, view.kinds, p.ticket.amount, view.now)).toEqual([{ kind: 1, amount: 1n }, { kind: 2, amount: 2n }]);

    // Without the allowance the payment does not even estimate.
    expect(await readAllowance(client, jpyc, CUSTOMER, shop)).toBe(0n);
    await expect(quoteFee(client, payTx(CUSTOMER, shop, p.ticket, p.signature))).rejects.toThrow();

    const before = await client.readContract({ address: jpyc, abi: [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }], functionName: 'balanceOf', args: [OWNER] });
    await send(CUSTOMER_KEY, allowTx(CUSTOMER, jpyc, shop, p.ticket.amount));
    const { logs } = await send(CUSTOMER_KEY, payTx(CUSTOMER, shop, p.ticket, p.signature));
    const after = await client.readContract({ address: jpyc, abi: [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }], functionName: 'balanceOf', args: [OWNER] });
    expect(after - before).toBe(2500n * YEN);
    expect(await readAllowance(client, jpyc, CUSTOMER, shop)).toBe(0n);

    expect(readPaidLogs(shop, logs, p.ticket.id)).toEqual({ payer: CUSTOMER, coupons: [{ kind: 1, amount: 1n }, { kind: 2, amount: 2n }], couponsSkipped: false });
    expect(await readOrder(client, shop, p.ticket.id)).toMatchObject({ amount: 2500n * YEN, till: 1, seq: 1 });
    expect(await readCoupons(client, shop, CUSTOMER, [1, 2])).toEqual(new Map([[1, 1n], [2, 2n]]));
    expect((await readPayment(client, shop, p.ticket, CUSTOMER)).paid).toBe(true);
    // The same ticket cannot be paid again.
    await send(CUSTOMER_KEY, allowTx(CUSTOMER, jpyc, shop, p.ticket.amount));
    await expect(quoteFee(client, payTx(CUSTOMER, shop, p.ticket, p.signature))).rejects.toThrow();
    await send(CUSTOMER_KEY, allowTx(CUSTOMER, jpyc, shop, 0n));
  });

  it('is paid in the coin, with coupons handed in', async () => {
    const p = await order(TILL_KEY, 1, { token: null, amount: 10n ** 16n, uses: [{ kind: 2, amount: 1n }] });
    const view = await readPayment(client, shop, p.ticket, CUSTOMER);
    expect(view.held).toEqual(new Map([[2, 2n]]));
    const { logs } = await send(CUSTOMER_KEY, payTx(CUSTOMER, shop, p.ticket, p.signature));
    expect(readPaidLogs(shop, logs, p.ticket.id)).toEqual({ payer: CUSTOMER, coupons: [{ kind: 1, amount: 1n }], couponsSkipped: false });
    expect(await readCoupons(client, shop, CUSTOMER, [1, 2])).toEqual(new Map([[1, 2n], [2, 1n]]));
    // Someone who does not hold the coupon cannot pay this kind of ticket.
    const q = await order(TILL_KEY, 1, { token: null, amount: 10n ** 16n, uses: [{ kind: 2, amount: 1n }] });
    expect((await readPayment(client, shop, q.ticket, FRIEND)).held).toEqual(new Map([[2, 0n]]));
    await expect(quoteFee(client, payTx(FRIEND, shop, q.ticket, q.signature))).rejects.toThrow();
  });

  it('refuses a ticket that a registered till did not sign, or that was changed', async () => {
    const forged = await order(STAFF_KEY, 1, { token: null, amount: 1n });
    const view = await readPayment(client, shop, forged.ticket, CUSTOMER);
    expect(await ticketSigner(CHAIN, shop, forged.ticket, forged.signature)).not.toBe(view.tillSigner);
    await expect(quoteFee(client, payTx(CUSTOMER, shop, forged.ticket, forged.signature))).rejects.toThrow();

    const p = await order(TILL_KEY, 1, { token: null, amount: 10n ** 15n });
    await expect(quoteFee(client, payTx(CUSTOMER, shop, { ...p.ticket, amount: 1n }, p.signature))).rejects.toThrow();
    // A till number nobody registered has the zero address as its signer.
    const unknown = await order(TILL_KEY, 9, { token: null, amount: 1n });
    expect((await readPayment(client, shop, unknown.ticket, CUSTOMER)).tillSigner).toBe(NATIVE);
  });

  it('lets another phone in as a till, and takes it out again', async () => {
    await send(OWNER_KEY, setTillTx(OWNER, shop, 2, tillAddress(STAFF_KEY)));
    expect((await readShop(client, shop)).tills).toEqual([{ till: 1, signer: tillAddress(TILL_KEY) }, { till: 2, signer: tillAddress(STAFF_KEY) }]);
    const p = await order(STAFF_KEY, 2, { token: null, amount: 10n ** 15n });
    const { logs } = await send(CUSTOMER_KEY, payTx(CUSTOMER, shop, p.ticket, p.signature));
    expect(readPaidLogs(shop, logs, p.ticket.id).payer).toBe(CUSTOMER);
    expect((await readOrder(client, shop, p.ticket.id))?.till).toBe(2);

    const q = await order(STAFF_KEY, 2, { token: null, amount: 10n ** 15n });
    await send(OWNER_KEY, setTillTx(OWNER, shop, 2, null));
    await expect(quoteFee(client, payTx(CUSTOMER, shop, q.ticket, q.signature))).rejects.toThrow();
  });

  it('hands over a transferable coupon, and never one that is not', async () => {
    await send(CUSTOMER_KEY, handOverTx(CUSTOMER, shop, FRIEND, 2, 1n));
    expect(await readCoupons(client, shop, FRIEND, [2])).toEqual(new Map([[2, 1n]]));
    await expect(quoteFee(client, handOverTx(CUSTOMER, shop, FRIEND, 1, 1n))).rejects.toThrow();
    // The owner gives by hand; a stopped kind is no longer given.
    await send(OWNER_KEY, giveTx(OWNER, shop, FRIEND, 1, 5n));
    await send(OWNER_KEY, stopKindTx(OWNER, shop, 1, true));
    await expect(quoteFee(client, giveTx(OWNER, shop, FRIEND, 1, 1n))).rejects.toThrow();
    await send(OWNER_KEY, stopKindTx(OWNER, shop, 1, false));
  });

  it('publishes its menu for its other phones, which believe it only when it hashes right', async () => {
    const items = [{ id: 'aaaaaaaa', name: 'コーヒー', price: (450n * YEN).toString() }, { id: 'bbbbbbbb', name: 'ドリンク', children: [{ id: 'cccccccc', name: 'お茶', price: (300n * YEN).toString() }] }];
    const data = encodeMenu({ items, contract: { address: shop, till: 1, role: 'owner', offs: { '2': (100n * YEN).toString() } } });
    await send(OWNER_KEY, publishMenuTx(OWNER, shop, data));
    const s = await readShop(client, shop);
    expect(s.menu.version).toBe(1);
    const read = await readMenuBytes(client, shop, s.menu);
    expect(read).toBe(data);
    expect(decodeMenu(read!)).toMatchObject({ items: [{ name: 'コーヒー' }, { name: 'ドリンク', children: [{ name: 'お茶' }] }], offs: { '2': (100n * YEN).toString() } });
    await expect(readMenuBytes(client, shop, { ...s.menu, hash: `0x${'00'.repeat(32)}` })).rejects.toThrow();
  });

  it('keeps a record of every payment, with the till it came from', async () => {
    const s = await readShop(client, shop);
    const latest = await client.getBlockNumber();
    const paid = await readPaid(client, shop, 0n, latest);
    expect(paid).toHaveLength(s.orderCount);
    expect(paid.map((x) => x.seq)).toEqual(paid.map((_, i) => i + 1));
    expect(paid.map((x) => x.till)).toEqual([1, 1, 2]);
    expect(paid[0]).toMatchObject({ payer: CUSTOMER, token: jpyc, amount: 2500n * YEN });
  });

  it('is paid in one transaction with a token that takes a signed allowance', async () => {
    const built = `${expect.getState().testPath!.replace(/\/src\/core\/shop\/contract\/__tests__\/[^/]+$/, '')}/contracts/out/Mocks.sol/PermitToken.json`;
    if (!existsSync(built)) return console.warn('skipped: contracts are not built (npm run test:contracts)');
    const artifact = JSON.parse(readFileSync(built, 'utf8')) as { abi: readonly unknown[]; bytecode: { object: Hex } };
    const wallet = createWalletClient({ account: privateKeyToAccount(OWNER_KEY), chain: foundry, transport: http(NETWORKS.local.rpcs[0]) });
    const deployed = await client.waitForTransactionReceipt({ hash: await wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object }) });
    const token = deployed.contractAddress!;
    const mint = [{ type: 'function', name: 'mint', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [] }] as const;
    await client.waitForTransactionReceipt({ hash: await wallet.writeContract({ address: token, abi: mint, functionName: 'mint', args: [CUSTOMER, 5000n * YEN] }) });
    await client.waitForTransactionReceipt({ hash: await wallet.writeContract({ address: shop, abi: [{ type: 'function', name: 'setToken', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'bool' }], outputs: [] }] as const, functionName: 'setToken', args: [token, true] }) });

    // The token states its own domain; the mock JPYC has no permit at all.
    const domain = await permitDomain(client, token, CHAIN);
    expect(domain).toEqual({ name: 'Permit Yen', version: '1', chainId: CHAIN, verifyingContract: token });
    expect(await permitDomain(client, jpyc, CHAIN)).toBeNull();

    const p = await order(TILL_KEY, 1, { token, amount: 1200n * YEN });
    const permit = await signPermit(CUSTOMER_KEY, domain!, { owner: CUSTOMER, spender: shop, value: p.ticket.amount, nonce: await permitNonce(client, token, CUSTOMER), deadline: BigInt(p.ticket.deadline) });
    await expect(signPermit(OWNER_KEY, domain!, { owner: CUSTOMER, spender: shop, value: 1n, nonce: 0n, deadline: 1n })).rejects.toThrow('Key does not match');
    const { logs } = await send(CUSTOMER_KEY, payWithPermitTx(CUSTOMER, shop, p.ticket, p.signature, permit));
    expect(readPaidLogs(shop, logs, p.ticket.id).payer).toBe(CUSTOMER);
    expect(await readAllowance(client, token, CUSTOMER, shop)).toBe(0n);

    // A permit for another amount gives no allowance for this one: the payment does not go through.
    const q = await order(TILL_KEY, 1, { token, amount: 700n * YEN });
    const wrong = await signPermit(CUSTOMER_KEY, domain!, { owner: CUSTOMER, spender: shop, value: 1n, nonce: await permitNonce(client, token, CUSTOMER), deadline: BigInt(q.ticket.deadline) });
    await expect(quoteFee(client, payWithPermitTx(CUSTOMER, shop, q.ticket, q.signature, wrong))).rejects.toThrow();
  });
});
