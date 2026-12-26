/** What a site asks the owner to sign, as the app reads it: for the tests of the decoder and of the request sheet. */
import { getAddress, type Address } from 'viem';

import { decodeTypedData, type Decoded } from '@/core/decode/decode';

// A public development address, no real funds; and Uniswap's Permit2.
export const ME = getAddress('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
export const PERMIT2 = getAddress('0x000000000022D473030F116dDEE9F6B43aC78BA3');
/** 2027-01-01 00:00 JST, a day a sheet can say. */
export const SOON = 1798729200n;

const fields = (of: string) => of.split(', ').map((x) => ({ type: x.split(' ')[0], name: x.split(' ')[1] }));
/** For the contract `at`: the types as Solidity writes them, the first one the whole. */
export const signed = (at: Address, types: Record<string, string>, message: Record<string, unknown>): Decoded =>
  decodeTypedData(
    { types: Object.fromEntries(Object.entries(types).map(([name, of]) => [name, fields(of)])), primaryType: Object.keys(types)[0], domain: { name: 'X', version: '2', chainId: 1, verifyingContract: at }, message },
    { self: ME },
  );

const DETAILS = 'address token, uint160 amount, uint48 expiration, uint48 nonce';
const PERMISSIONS = 'address token, uint256 amount';
/** The standards' own types: the forms of an allowance by a signature, and of what Permit2 takes by one, are read from these alone. */
const OWN = {
  Permit: { Permit: 'address owner, address spender, uint256 value, uint256 nonce, uint256 deadline' },
  DaiPermit: { Permit: 'address holder, address spender, uint256 nonce, uint256 expiry, bool allowed' },
  PermitSingle: { PermitSingle: 'PermitDetails details, address spender, uint256 sigDeadline', PermitDetails: DETAILS },
  PermitBatch: { PermitBatch: 'PermitDetails[] details, address spender, uint256 sigDeadline', PermitDetails: DETAILS },
  PermitTransferFrom: { PermitTransferFrom: 'TokenPermissions permitted, address spender, uint256 nonce, uint256 deadline', TokenPermissions: PERMISSIONS },
  PermitBatchTransferFrom: { PermitBatchTransferFrom: 'TokenPermissions[] permitted, address spender, uint256 nonce, uint256 deadline', TokenPermissions: PERMISSIONS },
  PermitWitnessTransferFrom: { PermitWitnessTransferFrom: 'TokenPermissions permitted, address spender, uint256 nonce, uint256 deadline, Order witness', TokenPermissions: PERMISSIONS, Order: 'bytes32 info' },
  PermitBatchWitnessTransferFrom: { PermitBatchWitnessTransferFrom: 'TokenPermissions[] permitted, address spender, uint256 nonce, uint256 deadline, Order witness', TokenPermissions: PERMISSIONS, Order: 'bytes32 info' },
} satisfies Record<string, Record<string, string>>;
export type Own = keyof typeof OWN;
export const typesOf = (form: Own) => Object.fromEntries(Object.entries(OWN[form]).map(([name, of]) => [name, fields(of)]));

const until = SOON.toString();
/** A token's own allowance by a signature (EIP-2612). */
export const permit = (token: Address, spender: Address, value: bigint): Decoded =>
  signed(token, OWN.Permit, { owner: ME, spender, value: value.toString(), nonce: '0', deadline: until });

type Row = readonly [token: Address, amount: bigint];
const rowOf = ([token, amount]: Row) => ({ token, amount: amount.toString(), expiration: until, nonce: '0' });
/** Permit2's allowance by a signature, until SOON: for one token, and for several. `at`: another contract than Permit2. */
export const permitSingle = (spender: Address, row: Row, at = PERMIT2): Decoded =>
  signed(at, OWN.PermitSingle, { details: rowOf(row), spender, sigDeadline: until });
export const permitBatch = (spender: Address, rows: readonly Row[], at = PERMIT2): Decoded =>
  signed(at, OWN.PermitBatch, { details: rows.map(rowOf), spender, sigDeadline: until });
