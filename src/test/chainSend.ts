import type { Hex } from 'viem';

import type { ChainClient } from '@/core/chain/client';
import type { FeeQuote, TxRequest } from '@/core/chain/fees';
import { signWithNonce } from '@/core/tokens/transfer';

/**
 * Test helper for the tests against a local chain (*.anvil.test.ts): signs for the account's next number as the
 * chain counts it and sends. The app never sends this way: its numbers come from one allocator and every transaction
 * is written down before it goes (src/wallet/txActivity.ts, sendNow).
 */
export async function signAndSend(client: ChainClient, privateKey: Hex, tx: TxRequest, fee: FeeQuote): Promise<Hex> {
  const nonce = await client.getTransactionCount({ address: tx.from, blockTag: 'pending' });
  const { raw } = await signWithNonce(client, privateKey, tx, fee, nonce, client.chain!.id);
  return client.sendRawTransaction({ serializedTransaction: raw });
}
