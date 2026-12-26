import { encodeAbiParameters, getAddress, keccak256, parseAbiItem, type Address, type Hex } from 'viem';

/**
 * The one delegate this wallet ever puts on an account (docs/EIP7702.md §8, the owner's decisions of 2026-12-12 and
 * 13): Uniswap's Calibur, the audited v1.0.0, on Ethereum's mainnet (and, in a development build only, Sepolia:
 * sponsoredChains). Nothing a shop, a site or a QR says can change any of it. Before a delegation is signed, the code at this address must hash to `codeHash` on the chain
 * (release condition 3): one byte off and nothing is signed.
 *
 * The code was read from the app's three mainnet RPCs on 2026-12-13 (24,504 bytes each, the same hash), and the same
 * day found to match the source at tag v1.0.0 built with the repository's settings (EIP7702.md §8, condition 6).
 */
export const CALIBUR = {
  address: getAddress('0x000000009B1D0aF20D8C6d0A44e162d11F9b8f00'),
  codeHash: '0x7fa1bd2edb51499cb83a324acd9d0f35b31774cf8894e26fc13ac0474f4f57a4' as Hex,
  codeSize: 24_504,
  /** The EIP-712 domain the account gives under this code ("Calibur", "1.0.0"); the salt is read from the chain each time. */
  name: 'Calibur',
  version: '1.0.0',
} as const;

/** Ethereum's mainnet. */
export const MAINNET_CHAIN_ID = 1;
/**
 * Sepolia, Ethereum's test network. Calibur v1.0.0 is there at the same address with the very same code (24,504 bytes,
 * the same hash: read from two Sepolia RPCs on 2026-12-14; its constructor's values do not depend on the chain).
 */
export const SEPOLIA_CHAIN_ID = 11_155_111;

/**
 * The chains 「手数料はお店」 works on, and the only ones a delegation or a payment signature is ever made for: mainnet,
 * and Sepolia in a development build only (the owner, 2026-12-14: to run the whole flow on Sepolia before the release;
 * a release stays on mainnet alone). Read at each call. Never 0, which would let a delegation be used on every chain.
 */
export function sponsoredChains(): readonly number[] {
  // Where nothing says (plain Node, as the fork test runs): a release's, mainnet alone.
  const dev = typeof __DEV__ !== 'undefined' && __DEV__ === true;
  return dev ? [MAINNET_CHAIN_ID, SEPOLIA_CHAIN_ID] : [MAINNET_CHAIN_ID];
}

/** Whether `id` is one of sponsoredChains(). */
export function isSponsoredChain(id: unknown): id is number {
  return typeof id === 'number' && id !== 0 && sponsoredChains().includes(id);
}

/** What an account's code says of EIP-7702 (0xef0100 and the delegate's 20 bytes). */
export const DELEGATION_PREFIX = '0xef0100';

/** The account's code when it is delegated to Calibur v1.0.0. */
export const CALIBUR_DESIGNATION = `${DELEGATION_PREFIX}${CALIBUR.address.slice(2).toLowerCase()}` as Hex;

/**
 * ERC-4337's EntryPoints (v0.6, v0.7, v0.8, v0.9; code at each, read on mainnet 2026-12-13). Under Calibur the account
 * takes operations from v0.8 by default, signed by its own key over the EntryPoint's typed data: a site's typed data
 * for any of these is refused (release condition 2). v0.8 is also what Calibur falls back to (Static.ENTRY_POINT_V_0_8).
 */
export const ENTRY_POINT_V08 = getAddress('0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108');
export const ENTRY_POINTS: readonly Address[] = [
  getAddress('0x5FF137D4b0FDCD49DcA30c7CF57E578a026d2789'),
  getAddress('0x0000000071727De22E5E9d8BAf0edAc6f37da032'),
  ENTRY_POINT_V08,
  getAddress('0x433709009B8330FDa32311DF1C2AFA402eD8D009'),
];

/** How an account stands, by its code. */
export type Delegation =
  /** No code: a plain address. */
  | { kind: 'none' }
  /** Delegated to Calibur v1.0.0 already. */
  | { kind: 'calibur' }
  /** Delegated to anything else (another wallet's delegate, Calibur v1.1.0…): replaced with v1.0.0 by the first payment. */
  | { kind: 'other'; delegate: Address }
  /** A contract: it cannot sign, and is never paid from here. */
  | { kind: 'contract' };

export function delegationOf(code: Hex | undefined | null): Delegation {
  if (!code || code === '0x') return { kind: 'none' };
  const c = code.toLowerCase();
  if (/^0xef0100[0-9a-f]{40}$/.test(c)) {
    const delegate = getAddress(`0x${c.slice(8)}`);
    return delegate === CALIBUR.address ? { kind: 'calibur' } : { kind: 'other', delegate };
  }
  return { kind: 'contract' };
}

/** Whether an address's code is Calibur v1.0.0's designation: such an account is a plain one for the register and its coupons. */
export const isCaliburAccount = (code: Hex | undefined | null) => delegationOf(code).kind === 'calibur';

/** Whether `code` (as read at CALIBUR.address) is the code that was checked by hand. */
export const isPinnedCode = (code: Hex | undefined | null) => !!code && code.length === 2 + CALIBUR.codeSize * 2 && keccak256(code) === CALIBUR.codeHash;

const call = { type: 'tuple', components: [{ name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' }] } as const;
const batchedCall = { name: 'batchedCall', type: 'tuple', components: [{ ...call, name: 'calls', type: 'tuple[]' }, { name: 'revertOnFailure', type: 'bool' }] } as const;
const key = { type: 'tuple', components: [{ name: 'keyType', type: 'uint8' }, { name: 'publicKey', type: 'bytes' }] } as const;

/**
 * Calibur v1.0.0's execute(BatchedCall), apart from caliburAbi so that a payment's checks (checkBatch) never take it for
 * one of the calls a payment may make. Only the account itself (its own key, msg.sender = the account) may call it:
 * 「残った鍵を消す」 sends it from the account to itself (src/core/sponsored/cleanup.ts, audit A3B-M2, D153).
 */
export const caliburSelfExecuteAbi = [{ type: 'function', name: 'execute', stateMutability: 'payable', outputs: [], inputs: [batchedCall] }] as const;

/** The parts of Calibur v1.0.0 the wallet uses (src/Calibur.sol and its parts at tag v1.0.0). */
export const caliburAbi = [
  {
    type: 'function',
    name: 'execute',
    stateMutability: 'payable',
    outputs: [],
    inputs: [
      {
        name: 'signedBatchedCall',
        type: 'tuple',
        components: [batchedCall, { name: 'nonce', type: 'uint256' }, { name: 'keyHash', type: 'bytes32' }, { name: 'executor', type: 'address' }, { name: 'deadline', type: 'uint256' }],
      },
      { name: 'wrappedSignature', type: 'bytes' },
    ],
  },
  { type: 'function', name: 'getSeq', stateMutability: 'view', inputs: [{ name: 'key', type: 'uint256' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'keyCount', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'keyAt', stateMutability: 'view', inputs: [{ name: 'i', type: 'uint256' }], outputs: [key] },
  { type: 'function', name: 'ENTRY_POINT', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'nativeAllowance', stateMutability: 'view', inputs: [{ name: 'spender', type: 'address' }], outputs: [{ type: 'uint256' }] },
  {
    type: 'function',
    name: 'eip712Domain',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'fields', type: 'bytes1' },
      { name: 'name', type: 'string' },
      { name: 'version', type: 'string' },
      { name: 'chainId', type: 'uint256' },
      { name: 'verifyingContract', type: 'address' },
      { name: 'salt', type: 'bytes32' },
      { name: 'extensions', type: 'uint256[]' },
    ],
  },
  // The only self-calls the wallet ever signs, and only in 「消して払う」 (release condition 4's one exception).
  { type: 'function', name: 'revoke', stateMutability: 'nonpayable', inputs: [{ name: 'keyHash', type: 'bytes32' }], outputs: [] },
  { type: 'function', name: 'approveNative', stateMutability: 'nonpayable', inputs: [{ name: 'spender', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'updateEntryPoint', stateMutability: 'nonpayable', inputs: [{ name: 'entryPoint', type: 'address' }], outputs: [] },
  { type: 'error', name: 'Unauthorized', inputs: [] },
  { type: 'error', name: 'InvalidSignature', inputs: [] },
  { type: 'error', name: 'InvalidNonce', inputs: [] },
  { type: 'error', name: 'SignatureExpired', inputs: [] },
  { type: 'error', name: 'KeyDoesNotExist', inputs: [] },
  { type: 'error', name: 'CallFailed', inputs: [{ name: 'reason', type: 'bytes' }] },
] as const;

/** The events by which an account's leftover native-ETH allowances can be found (it keeps no list). */
export const APPROVE_NATIVE_EVENT = parseAbiItem('event ApproveNative(address indexed owner, address indexed spender, uint256 value)');
export const NATIVE_ALLOWANCE_UPDATED_EVENT = parseAbiItem('event NativeAllowanceUpdated(address indexed spender, uint256 value)');

/**
 * A block a little before Pectra reached mainnet (2025-05-07, block 22,431,084): no account was delegated before it, so
 * no account's events under Calibur are older.
 */
export const CALIBUR_FROM_BLOCK = 22_430_000n;
/** On Sepolia: a little before Calibur v1.0.0 was put there (block 8,391,464, 2025-05-23, read on 2026-12-14). */
export const CALIBUR_FROM_BLOCK_SEPOLIA = 8_391_000n;
/** Where the search for an account's events under Calibur starts, on `chainId`. */
export const caliburFromBlock = (chainId: number): bigint => (chainId === SEPOLIA_CHAIN_ID ? CALIBUR_FROM_BLOCK_SEPOLIA : CALIBUR_FROM_BLOCK);

/** EIP-712 types of Calibur's signed batch (SignedBatchedCallLib.SIGNED_BATCHED_CALL_TYPE). */
export const SIGNED_BATCH_TYPES = {
  SignedBatchedCall: [
    { name: 'batchedCall', type: 'BatchedCall' },
    { name: 'nonce', type: 'uint256' },
    { name: 'keyHash', type: 'bytes32' },
    { name: 'executor', type: 'address' },
    { name: 'deadline', type: 'uint256' },
  ],
  BatchedCall: [
    { name: 'calls', type: 'Call[]' },
    { name: 'revertOnFailure', type: 'bool' },
  ],
  Call: [
    { name: 'to', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'data', type: 'bytes' },
  ],
} as const;

/** A key added to an account under Calibur, as keyAt gives it. */
export type CaliburKey = { keyType: number; publicKey: Hex };

/** The hash Calibur keeps a key under (KeyLib.hash): keccak256(abi.encode(keyType, keccak256(publicKey))). */
export function keyHashOf(k: CaliburKey): Hex {
  return keccak256(encodeAbiParameters([{ type: 'uint8' }, { type: 'bytes32' }], [k.keyType, keccak256(k.publicKey)]));
}
