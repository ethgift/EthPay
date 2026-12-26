import { Platform } from 'react-native';
import { keccak256, parseTransaction, recoverTransactionAddress, type Address, type Hex } from 'viem';

import { afterRestart, parseActivity, type TxCall, type TxRecord } from '@/core/activity/activity';
import { getNetwork, type NetworkId } from '@/core/chain/networks';
import { createJsonStore, type JsonStore } from '@/store/jsonStore';

import { appDriver } from './appDriver';
import { macHolds, macOf } from './protectedStores';

/**
 * The saved list of the wallet's transactions (activity.v1), and the checks that tell what in it this app wrote
 * itself. The list is a plain row of the app database: anyone with the database can change it, so nothing in it is
 * signed again, sent again or counted on unless it carries this app's own seal (audit L30) or is bytes signed by the
 * account itself.
 */
let store: JsonStore<TxRecord[]> | null = null;
export function getActivityStore(): JsonStore<TxRecord[]> {
  if (!store) store = createJsonStore(appDriver(), 'activity.v1', (raw) => afterRestart(parseActivity(raw)));
  return store;
}

/** For tests: the list is read from storage anew next time, as after the app was opened again. */
export function forgetActivityStore(): void {
  store = null;
}

/**
 * What the HMAC of a sent call covers (audit L30): the call, and the record, account, network and number it went out
 * with. A call or a number changed in the list, or a record put there, never gets signed again (a call sent again
 * under a new number would run twice).
 */
const CALL_LABEL = 'activity.call';
type Facts = { id: string; network: NetworkId; from: Address };
const callFacts = (r: Facts, nonce: number, call: TxCall) => [r.id, r.network, r.from.toLowerCase(), nonce, call.to.toLowerCase(), call.value, call.data ?? '0x'];

/** The call with its seal. Without the integrity key (not loaded), none: and none left from before. */
export function sealCall(r: Facts, nonce: number, call: TxCall): { call: TxCall; callMac: string | undefined } {
  return { call, callMac: macOf(CALL_LABEL, callFacts(r, nonce, call)) ?? undefined };
}

/** Whether the record's call and number are as this app sealed them when it was sent. */
export function callSealed(r: TxRecord): boolean {
  return r.nonce !== undefined && !!r.call && macHolds(CALL_LABEL, callFacts(r, r.nonce, r.call), r.callMac);
}

/**
 * Whether the record was sent by the owner's earlier iPhone: the list came with its backup, the key of the seals did not
 * (audit C308). What that phone did with it since (made it faster, cancelled it) is not in this list. One with no seal
 * (sent before L30, or with the account's own authorization) is taken for this phone's, as before.
 */
export function fromOldPhone(r: TxRecord): boolean {
  // (No seal can be made: the key is not loaded, so nothing is known of theirs.)
  return Platform.OS === 'ios' && !!r.callMac && !callSealed(r) && macOf(CALL_LABEL, r.id) !== null;
}

/**
 * Whether `raw` is the record's own transaction: the bytes of `hash`, one of the record's hashes, for the record's
 * number and network's chain, signed by the record's account. Bytes put into the list by anyone else are never sent.
 */
export async function rawHolds(r: TxRecord, hash: Hex, raw: Hex | undefined = r.raws?.[hash]): Promise<boolean> {
  if (!raw || r.nonce === undefined || !r.hashes.includes(hash)) return false;
  try {
    if (keccak256(raw) !== hash) return false;
    const tx = parseTransaction(raw);
    if (tx.nonce !== r.nonce || tx.chainId !== getNetwork(r.network).chain.id) return false;
    const signer = await recoverTransactionAddress({ serializedTransaction: raw as Parameters<typeof recoverTransactionAddress>[0]['serializedTransaction'] });
    return signer.toLowerCase() === r.from.toLowerCase();
  } catch {
    return false;
  }
}

/** Whether a record that holds a number is one this app sent: its call sealed, or bytes of its own signed by the account. */
export async function ownRecord(r: TxRecord): Promise<boolean> {
  if (callSealed(r)) return true;
  for (const h of r.hashes) if (await rawHolds(r, h)) return true;
  return false;
}
