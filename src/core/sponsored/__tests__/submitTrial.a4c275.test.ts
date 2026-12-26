/**
 * The register's trial of a customer's payment (prepareSponsored, audit A4 C275): only the chain's own no is 「このまま
 * では通りません」, which sends the customer to the ordinary QR. No answer, or "too many requests", is a connection that failed.
 */
import { pad, type Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

import type { ChainClient } from '@/core/chain/client';
import { setClockSource } from '@/core/guard/clock';

import { CALIBUR, CALIBUR_DESIGNATION } from '../calibur';
import { batchTypedData, paymentBatch, type Order } from '../payment';
import { prepareSponsored } from '../submit';

// The code at Calibur's address is stood in for: its check is tested on a copy of mainnet (sponsored.anvil.test.ts).
jest.mock('../calibur', () => ({ ...jest.requireActual('../calibur'), isPinnedCode: () => true }));

// A key made here and thrown away; made-up addresses.
const customer = privateKeyToAccount(generatePrivateKey());
const SHOP = '0xddDD2228d250A8928Aa397339EC081f66cb79aC6' as Address;
const NOW = 1_900_000_000n;
const order: Order = { chainId: 1, token: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', amount: 1050n, shop: SHOP };
const cleanup = { keys: [], spenders: [], resetEntryPoint: false };
const domain = { name: 'Calibur', version: '1.0.0', chainId: 1, verifyingContract: customer.address, salt: pad(CALIBUR.address, { size: 32 }) };

const prepare = async (error: Error | null, deadline = NOW + 600n) => {
  const signature = await customer.signTypedData(batchTypedData(domain as Parameters<typeof batchTypedData>[0], paymentBatch({ account: customer.address, order, seq: 0n, deadline, cleanup })));
  const client = {
    chain: { id: 1 },
    getBlock: async () => ({ timestamp: NOW }),
    getCode: async () => CALIBUR_DESIGNATION,
    getTransactionCount: async () => 3,
    readContract: async ({ functionName }: { functionName: string }) => (functionName === 'getSeq' ? 0n : ['0x0f', domain.name, domain.version, 1n, domain.verifyingContract, domain.salt, []]),
    call: async () => {
      if (error) throw error;
      return {};
    },
  } as unknown as ChainClient;
  return prepareSponsored(client, SHOP, order, { chainId: 1, from: customer.address, nonce: 0n, deadline, signature, cleanup });
};
const trial = async (error: Error | null) => {
  const r = await prepare(error);
  return r.ok ? 'ok' : r.reason;
};

it('goes through when the chain says so', async () => {
  expect(await trial(null)).toBe('ok');
});

it.each(['execution reverted: ERC20: transfer amount exceeds balance', 'insufficient funds for gas * price + value'])('"%s" is the chain’s no', async (words) => {
  expect(await trial(new Error(words))).toBe('refused');
});

it.each(['The request took too long to respond.', 'HTTP request failed. Status: 429', 'fetch failed'])('"%s" says nothing of the payment', async (words) => {
  expect(await trial(new Error(words))).toBe('offline');
});

it('says until when it may be sent: 30 seconds before the signature runs out, by the clock nobody can set (audit A4 C363)', async () => {
  setClockSource({ wall: () => 0, mono: () => ({ boot: 'b', ms: 5_000 }) });
  try {
    expect(await prepare(null, NOW + 90n)).toMatchObject({ ok: true, prepared: { sendBy: { boot: 'b', ms: 65_000 } } });
  } finally {
    setClockSource(null);
  }
});
