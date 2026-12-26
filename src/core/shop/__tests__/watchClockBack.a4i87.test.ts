/**
 * Audit A4-I87: the register, open while the phone's clock was moved back, saw no payment for as long as it had been
 * moved: viem keeps the newest block's number for 4 seconds, by that clock, and the kept one looked new until then.
 * startWatch/lookAgain, the app's client and viem are the real code; the endpoint is played.
 */
import { custom, encodeAbiParameters, encodeEventTopics, numberToHex, parseAbiItem, type Address, type Hex } from 'viem';

import { createChainClient } from '@/core/chain/client';
import { NETWORKS } from '@/core/chain/networks';

import { lookAgain, startWatch, type WatchTarget } from '../watch';

// Public development addresses (Hardhat/Foundry): nothing is sent anywhere.
const SHOP = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const CUSTOMER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const JPYC = '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29' as Address;
const HASH = `0x${'7'.padStart(64, '0')}` as Hex;
const BLOCK_HASH = `0x${'b'.repeat(64)}` as Hex;
const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');

afterEach(() => jest.useRealTimers());

it('a payment is seen at the next look after the clock went back an hour', async () => {
  const now = Date.UTC(2027, 0, 10, 3, 0, 0);
  // The clock alone: the timers stay the real ones.
  jest.useFakeTimers({ now, doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask'] });
  let head = 100n;
  const log = {
    address: JPYC,
    topics: encodeEventTopics({ abi: [TRANSFER], args: { from: CUSTOMER, to: SHOP } }),
    data: encodeAbiParameters([{ type: 'uint256' }], [450n]),
    blockNumber: numberToHex(101n),
    blockHash: BLOCK_HASH,
    transactionHash: HASH,
    transactionIndex: '0x0',
    logIndex: '0x0',
    removed: false,
  };
  const request = jest.fn(async ({ method }: { method: string }) => {
    if (method === 'eth_blockNumber') return numberToHex(head);
    if (method === 'eth_getLogs') return head > 100n ? [log] : [];
    if (method === 'eth_getTransactionReceipt') return { status: '0x1', type: '0x2', blockNumber: numberToHex(101n), blockHash: BLOCK_HASH, transactionHash: HASH, from: CUSTOMER, to: JPYC, logs: [log], gasUsed: '0x5208', effectiveGasPrice: '0x1', cumulativeGasUsed: '0x5208', transactionIndex: '0x0', logsBloom: '0x', contractAddress: null };
    throw new Error(method);
  });
  const clients = [createChainClient(NETWORKS.ethereum, [], custom({ request }))];
  const target: WatchTarget = { token: JPYC, to: SHOP, amount: 450n, need: 1 };
  let state = await startWatch(clients, target);

  jest.setSystemTime(now - 3_600_000);
  head = 101n;
  state = await lookAgain(clients, target, state);
  expect(state.found).toMatchObject({ hash: HASH, payer: CUSTOMER, amount: 450n });
});
