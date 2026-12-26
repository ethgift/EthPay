import { decodeFunctionData, getAddress, hexToString, isAddress, isHex, parseAbi, stringToHex, toFunctionSelector, type Address, type Hex } from 'viem';

import { parseWebUrl } from '@/core/browser/siteUrl';
import { t, msg } from '@/i18n';

import { stakeMovedTo } from './elsewhere';
import { noLimit } from './noLimit';
import { approvedBy, rightIn, sharesData, type Right } from './rights';
import { isNobody } from './weigh';

/**
 * Reads a site's request (docs/SCREENS.md 3-1) into something that can be
 * said in plain words, with a risk level. The sheet turns red, and its main
 * button becomes ことわる, for 'danger'.
 */
export type Risk = 'safe' | 'caution' | 'danger';

const RANK: Record<Risk, number> = { safe: 0, caution: 1, danger: 2 };

/** The strongest of the risks given; 'safe' when there are none. */
export function maxRisk(...rs: Risk[]): Risk {
  return rs.reduce<Risk>((a, b) => (RANK[b] > RANK[a] ? b : a), 'safe');
}

export type Decoded =
  /** `withData`: who receives is called with data besides, which nobody has read; so too for a token send, a move and an allowance. */
  | { kind: 'send-native'; to: Address; value: bigint; withData?: true }
  /**
   * `selector`: set for a send by another standard form (DAI's push, transferAndCall, ERC-777's send; audit A2-M8),
   * as for a move or an allowance by one: the call's own first four bytes, which still name it in lists.
   */
  | { kind: 'send-token'; token: Address; to: Address; amount: bigint; selector?: Hex; withData?: true }
  /**
   * `increase`: not "up to this much" but "this much more" (increaseAllowance and its older name). `via`: an
   * allowance given through Permit2 (`token` is then the call's first argument, until `expiration`; `contract`: set for
   * one that is not Uniswap's, audit A4-L137; of an amount of 0 there it is a call that is not read).
   * `form`: an allowance by approveAndCall, an ERC-777 operator (all of the token), or one whose words stand otherwise
   * than approve's ('other', audit A4-L144), with a `selector` as for a token send (audit A2-M8). withApproveAmount writes
   * a plain approve, so the sheet does not offer to lower these. `nft0`: of an amount of 0, at a contract that is not read
   * as a token: it may be the use of the NFT number 0, and takes nothing back (withNumberZero; never set by the decoder).
   * `unlimited`: by its own `amount`, or only with the others of its token in the same multicall (withAllTogether).
   */
  | { kind: 'approve'; token: Address; spender: Address; amount: bigint; unlimited: boolean; increase?: true; via?: 'permit2'; contract?: Address; expiration?: bigint; form?: 'and-call' | 'operator' | 'other'; selector?: Hex; nft0?: true; withData?: true }
  /** `selector`: of one by another function than setApprovalForAll (withOperators; never set by the decoder). */
  | { kind: 'approve-all'; collection: Address; operator: Address; approved: boolean; selector?: Hex }
  /**
   * Tokens or NFTs moved from `from`'s holding to `to` by a call to their contract (audit H2). `shape`: 'transferFrom'
   * (its third word is an ERC-20 amount or an ERC-721 number: the call does not tell, the sheet reads the token),
   * 'nft' (ERC-721's safeTransferFrom), 'multi' (ERC-1155). `amount`: the first item's (transferFrom's third word).
   * `selector`: as for a token send, for DAI's move, transferFromAndCall and ERC-777's operatorSend (audit A2-M8).
   */
  | { kind: 'move'; token: Address; from: Address; to: Address; shape: 'transferFrom' | 'nft' | 'multi'; amount: bigint; items: MoveItem[]; selector?: Hex; withData?: true }
  /**
   * A multicall: calls made one after another on the same contract, read one by one (audit H2). `redFlag` and what
   * follows it: as a contract-call's below, for the calls in it taken together (payee.ts); 'unreadable' here is one that
   * pays more people than a sheet names (audit A4-C280). `silent`, here and below: no RPC answered what the app asked of
   * the chain about it, which can be asked again. With 'unreadable' or 'router' that is the only reason for it (audit
   * A4-J179); with 'payee' it is red for those it is known to pay all the same (audit A4-J215), and it may pay others
   * too, also where what they answered does not say so (a position that is not there yet, audit A4-J233). `unread`: with
   * 'payee', how many of the calls the app does not read, besides those that pay somebody (payee.ts): a site can put one
   * that empties a deposit beside a payout of a cent, and this one alone was told of.
   */
  | { kind: 'batch'; to: Address; value: bigint; selector: Hex; calls: Decoded[]; redFlag?: 'payee' | 'router' | 'unreadable'; payee?: Address; payees?: Payout[]; far?: Payout['far']; shares?: bigint; takes?: Payout['takes']; nfts?: Payout['nfts']; sold?: Payout['sold']; fee?: bigint; bigFee?: true; more?: true; noCoin?: true; silent?: true; unread?: number; siteFee?: SiteFee }
  /**
   * `tokenShaped`: the call is shaped as a token send or an allowance, but carries the network's own coin too.
   * `redFlag`: a call to Permit2 the app does not read, a batch it cannot read (audit H2), or a call whose amount of
   * coin cannot be read (`value` is then 0: audit A4-H1). 'payout': a call that changes where a shop's money goes;
   * 'owner': one that hands a contract to someone else (or to no one); `handedTo`: with these two, who the money or the
   * contract goes to then, null when it cannot be read, left out for a call that names no one (audit A4-C331);
   * 'own-shop': any other call to a shop of this wallet's (audit L17). 'self': a call to the signing account itself
   * while the chain says the account runs code (an EIP-7702 delegation made in another wallet), or cannot say: the
   * delegate may then move everything the account holds (audit A2-M4). `delegated`: with 'self', set when the chain
   * said the account runs code (not when it could not say): the sheet says so (the owner's decision D97 of 2026-12-13).
   * 'payee': a call to Uniswap, or a vault's redeem or withdraw, that pays someone other than the owner (`payee`, shown
   * whole; a redeem's `shares` count toward the 24-hour amount; `noCoin`: coin goes with it, though the function takes
   * none, so the coin is not the payee's; `payees`: everyone, `payee` the first of them, when several receive, each
   * with the shares that go to them: audit A4-C280); 'router': a call to Uniswap the app does not read
   * (audit A2-M7 and A2-M8, the owner's decisions D100 and D101 of 2026-12-13; see payee.ts). 'elsewhere': a call to
   * another network's gateway that acts there as the owner; `there`: which network, null for one the app cannot name,
   * what is done there, null when it cannot be read, the coin it takes of what the owner holds there, besides what
   * this call sends along (audit A4-M14), and who gets back what is not used of the coin, where that is somebody else.
   * 'stake': a validator's stake moved into the one with the public key `validator` (audit A4-L132). See elsewhere.ts.
   * 'order': an order of the owner's own put up at an NFT market, for anyone to take (audit A4-L128; see market.ts), or
   * approved by the call, as a signature would do: `asset` then says what it trades, and `sells` the most it sells of
   * which token, where the call says so. 'hash': an order or a transaction approved by its hash, so that what it is does
   * not stand in the call. 'right': a lasting right over what the owner has put into a service, given to someone else
   * (`right`). See rights.ts for the last three (the owner's decision D7 of 2026-12-24).
   */
  | { kind: 'contract-call'; to: Address; value: bigint; selector: Hex; tokenShaped?: true; redFlag?: 'permit2' | 'unreadable' | 'payout' | 'owner' | 'own-shop' | 'self' | 'payee' | 'router' | 'elsewhere' | 'stake' | 'order' | 'hash' | 'right'; right?: Right; asset?: OrderAsset; sells?: PermitEntry; there?: { network: 'base' | null; call: Decoded | null; coin: bigint; refund?: Address }; validator?: Hex; delegated?: true; handedTo?: Address | null; payee?: Address; payees?: Payout[]; far?: Payout['far']; shares?: bigint; takes?: Payout['takes']; nfts?: Payout['nfts']; sold?: Payout['sold']; fee?: bigint; bigFee?: true; more?: true; noCoin?: true; silent?: true; siteFee?: SiteFee }
  | { kind: 'deploy'; value: bigint }
  | {
      kind: 'message';
      text: string;
      /** `uri`: set when the first line names this site and a `URI:` line does not: that line's own words (audit A4-I22). */
      signIn?: { domain: string; matches: boolean; uri?: string };
      /** Lines of a sign-in (URI:, Nonce: …) without its first line: whose it is cannot be told (audit M7). */
      signInLike?: true;
      /** Words of a signature that makes a key or an account for the site (audit M7). */
      keyLike?: true;
    }
  /**
   * A signature whose content cannot be told. `bytes`: for a personal_sign message, the bytes that are signed, as 0x…
   * hex (shown on the sheet: audit A2-M10, D102).
   */
  | { kind: 'raw-message'; bytes?: Hex }
  /**
   * `token` and `amount` are the first (or only) entry. `batch`: every entry of a Permit2 batch, when there is more
   * than one; `unlimited` then says whether any of them is. When all of them are of one token, `amount` and `unlimited`
   * are what can move of it in all (audit A4-I19).
   */
  | {
      kind: 'permit';
      token: Address;
      spender: Address;
      amount: bigint;
      unlimited: boolean;
      /** Until when the signature can be used (seconds since 1970); none for one that has no limit, as DAI's expiry of 0 (audit A4-I27). */
      deadline?: bigint;
      /** When the allowance ends, the latest of a batch's (0: in the block it is given in). Only Permit2's has an end; the others last until they are taken back. */
      expiration?: bigint;
      /** Permit2's signature transfer: the tokens can be taken once, and no allowance is left (audit A4-I28). */
      once?: true;
      permit2: boolean;
      batch?: PermitEntry[];
      /** A Permit for nothing: it takes back what was allowed (an EIP-2612 value of 0, DAI's allowed = false, or Permit2's allowance with 0 in every row). */
      revoke?: true;
      /** The network its domain names (D112 ②). */
      chainId?: number;
      /** Set for a signature of Permit2's form that is not for Permit2 itself: the contract it is for, null when it names none (audit A4-I21). */
      contract?: Address | null;
      /** A Permit in DAI's form (everything or nothing), not EIP-2612's. */
      dai?: true;
      /** A signature transfer that an order goes with (Permit2's "witness"), which the app does not read: what comes back for the tokens, and to whom. */
      witness?: true;
    }
  /**
   * `marketplace`: the name the site's data gives itself. `asset`: what the order trades, as far as its type tells.
   * `text`: the words that are signed, for an order that is words (audit A4-J102): the market is then the app's to name.
   * `price`: what those words ask for the NFT, in wei (audit A4-J138).
   */
  | { kind: 'order'; marketplace: string; asset: OrderAsset; text?: string; price?: bigint }
  /**
   * A send made by a signature alone (EIP-3009, the form JPYC and USDC take): whoever holds the signature can move
   * `amount` of `token` from `from` to `to`, between `validAfter` and `validBefore`. `receive`: the
   * ReceiveWithAuthorization form, which only the recipient's contract can use.
   */
  | {
      kind: 'signed-transfer';
      receive: boolean;
      token: Address;
      from: Address;
      to: Address;
      amount: bigint;
      validAfter: bigint;
      validBefore: bigint;
      chainId?: number;
    }
  /**
   * A signature that lets someone else carry out a call in the signer's name (a MetaTransaction, a forwarder's
   * ForwardRequest). `target`: the contract called; `inner`: the call, read as a transaction would be. Both null when
   * the fields are not the standard's. `deadline`: until when it can be used, for the form that has one (ERC-2771's).
   */
  | { kind: 'meta-tx'; primaryType: string; contract?: Address; target: Address | null; inner: Decoded | null; deadline?: bigint; chainId?: number }
  | { kind: 'typed-data'; primaryType: string; domainName?: string; contract?: Address; chainId?: number };

/**
 * Someone other than the owner that a call pays, with the shares of a vault's redeems that go to them. `takes`: the token
 * and the amount an Aave call names (none, for the coin sent along: the sheet says that one); `fee`: they get a fee and nothing else, all the fees of the call together this share
 * of what it moves (of payee.ts's FEE_ALL: audit A4-J54); `bigFee`: that too, but more than a fee may be (FEE_SAID_MAX there), so they are
 * named as anyone who receives, and only how much it is need not be said again (the row for it has it); `more`: something else goes to them too, in an amount not read
 * (audit A4-C332). `nfts`: the owner's NFTs that go to them by a market's call (audit A4-M17, A4-M18); `sold`: something
 * comes back to the owner for it by the same call, these tokens as far as it can be read (none: something else does).
 * `far`: they are on a network that is not Ethereum's kind, where the app cannot tell whose an address is; `payee` is then
 * no Address, but the address as the wallets there show it, or the bytes of it where the app cannot ('raw': audit A4-J180).
 */
export type Payout = { payee: Address; far?: 'shown' | 'raw'; shares?: bigint; takes?: { token: Address; amount: bigint }[]; nfts?: Nft[]; sold?: { token: Address; amount: bigint }[]; fee?: bigint; bigFee?: true; more?: true };

/**
 * What others take of what a call moves, as a fee (the owner's decision D22 of 2026-12-25): all of it together as a share of
 * payee.ts's FEE_ALL, who gets it, and of which tokens it is taken (the zero address: the coin); a share of 0 when the app
 * reads the whole call and nobody takes any. A call that has none of this is one where the app cannot tell (siteFeeOf).
 */
export type SiteFee = { share: bigint; to: Address[]; of: Address[] };

/** An NFT, or an `amount` of those there are several of; its number null when the call does not say it. */
export type Nft = { token: Address; id: bigint | null; amount: bigint };

export type PermitEntry = { token: Address; amount: bigint };

export type MoveItem = { id: bigint; amount: bigint };

export type OrderAsset = 'nft' | 'token' | 'any';

export { noLimit, UNLIMITED_FROM } from './noLimit';

/**
 * The calls that hand out the right to move tokens: ERC-20 approve, the two
 * "increase" forms (increaseApproval is the older name, on tokens from
 * before 2019), and an approval for a whole collection.
 */
const TRANSFER = '0xa9059cbb';
const TRANSFER_FROM = '0x23b872dd';
/** Calls that move tokens or NFTs out of someone's holding (audit H2). transferFrom is ERC-20's and ERC-721's alike. */
const MOVE = {
  safeTransferFrom721: '0x42842e0e',
  safeTransferFrom721Data: '0xb88d4fde',
  safeTransferFrom1155: '0xf242432a',
  safeBatchTransferFrom: '0x2eb2c2d6',
} as const;
/**
 * The other standard forms of a token send, of a move out of a holding and of an allowance, read word by word as
 * transfer, transferFrom and approve are (their first words are laid out the same way): a site's call by one of these
 * is what it does, not an unknown call (audit A2-M8).
 */
const SEND_FORMS: string[] = [
  '0xb753a98c', // push(address,uint256), DAI
  '0x4000aea0', // transferAndCall(address,uint256,bytes), ERC-677 and ERC-1363
  '0x1296ee62', // transferAndCall(address,uint256), ERC-1363
  '0x9bd9bbc6', // send(address,uint256,bytes), ERC-777
  // Found by going through every function of the tokens the app lists (audit A4-M19).
  '0xbe45fd62', // transfer(address,uint256,bytes), ERC-223
  '0xf6368f8a', // transfer(address,uint256,bytes,string), ERC-223
  '0x3c4461be', // transferAndCall(address,uint256,bytes4,bytes), BAND
  '0x2535f762', // transferWithData(address,uint256,bytes), ERC-1594
  '0xac35caee', // transferWithReference(address,uint256,string), UBT
];
const MOVE_FORMS: string[] = [
  '0xbb35783b', // move(address,address,uint256), DAI
  '0xd8fbe994', // transferFromAndCall(address,address,uint256), ERC-1363
  '0xc1d34b89', // transferFromAndCall(address,address,uint256,bytes), ERC-1363
  '0x62ad1b83', // operatorSend(address,address,uint256,bytes,bytes), ERC-777
  '0xee532f31', // transferFromWithData(address,address,uint256,bytes), ERC-1594
  '0x6461fe39', // transferFromWithReference(address,address,uint256,string), UBT
  '0x59b961ef', // unsafeTransferFrom(address,address,uint256), ILV
];
/** Sends and moves of a part of a token (`partition`, ERC-1400 and AMP): their words come after its name (audit A4-M19). */
const PART_SEND = '0xf3d490db'; // transferByPartition(bytes32,address,uint256,bytes)
const PART_MOVE = '0x2036a94d'; // transferByPartition(bytes32,address,address,uint256,bytes,bytes)
/** Laid out as ERC-1155's safeTransferFrom is: ERC-6909's transferFrom(address,address,uint256,uint256) (audit A4-M19), and safeTransferFrom(address,address,uint256,uint256), of the shares of LFJ's older pools in steps of a price (A4-J108). */
const MOVES_AS_1155 = ['0xfe99049a', '0x0febdd49'];
/**
 * A collection's own ways to move several NFTs at once (audit A4-L143): those of the part a maker may add to an ERC721A
 * collection, and of Courtyard, The Sandbox and Decentraland.
 */
const BATCH_721 = parseAbi([
  'function safeBatchTransferFrom(address from, address to, uint256[] ids)',
  'function safeBatchTransferFrom(address from, address to, uint256[] ids, bytes data)',
  'function batchTransferFrom(address from, address to, uint256[] ids)',
  'function batchTransferFrom(address from, address to, uint256[] ids, bytes data)',
  'function safeTransferManyFrom(address from, address to, uint256[] ids)',
  'function safeTransferManyFrom(address from, address to, uint256[] ids, bytes data)',
]);
const BATCH_721_FN = new Set<string>(BATCH_721.map((f) => toFunctionSelector(f)));
/**
 * The other forms of an allowance, by the words of the spender and of the amount. No amount: all of the token, now and
 * later. `on`: the word that says yes; with a no it takes the right back, and is the ordinary call it was. The first two
 * and authorizeOperator: audit A2-M8. The rest: A4-L144, from the sources of the tokens the app lists and from the
 * standards. approve(address) is that of DSToken, MKR's.
 */
type GrantForm = { spender: number; amount?: number; on?: number; increase?: true; form: 'and-call' | 'operator' | 'other' };
const GRANT_FORMS = new Map<string, GrantForm>([
  ['0x3177029f', { spender: 0, amount: 1, form: 'and-call' }], // approveAndCall(address,uint256), ERC-1363
  ['0xcae9ca51', { spender: 0, amount: 1, form: 'and-call' }], // approveAndCall(address,uint256,bytes), ERC-1363
  ['0x959b8c3f', { spender: 0, form: 'operator' }], // authorizeOperator(address), ERC-777
  ['0xdaea85c5', { spender: 0, form: 'other' }], // approve(address), DSToken
  ['0x571ac8b0', { spender: 0, form: 'other' }], // approveMax(address)
  ['0x426a8493', { spender: 0, amount: 2, form: 'other' }], // approve(address,uint256,uint256), ERC-6909 (of one of its tokens) and CEL (what it was, before what it will be)
  ['0x558a7297', { spender: 0, on: 1, form: 'operator' }], // setOperator(address,bool), ERC-6909 and ERC-7540
  ['0x8cb0a511', { spender: 1, amount: 2, form: 'other' }], // approve(uint256,address,uint256), ERC-3525
  ['0x2b991746', { spender: 1, amount: 2, form: 'other' }], // approveFor(address,address,uint256), SAND
  ['0x3b7b5a16', { spender: 1, amount: 2, form: 'other' }], // addAllowanceIfNeeded(address,address,uint256), SAND
  ['0xbb1e23cb', { spender: 0, amount: 1, form: 'and-call' }], // paidCall(address,uint256,bytes), SAND
  ['0x82857a03', { spender: 0, amount: 1, form: 'and-call' }], // approveAndCallWithSender(address,uint256,bytes4,bytes), OGN
  ['0x14d1e62f', { spender: 1, amount: 2, form: 'other' }], // approveByPartition(bytes32,address,uint256), AMP
  ['0xc2f89a51', { spender: 1, amount: 2, increase: true, form: 'other' }], // increaseAllowanceByPartition(bytes32,address,uint256), AMP
  ['0x103ef9e1', { spender: 1, form: 'operator' }], // authorizeOperatorByPartition(bytes32,address), ERC-1400 and AMP
]);
/** Uniswap's SwapRouter02 (Ethereum, Polygon, Arbitrum One; Base; Robinhood Chain; Sepolia), in small letters. */
export const SWAP_ROUTERS_02: ReadonlySet<string> = new Set(['0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45', '0x2626664c2603336e57b271c5c0b26f421741e481', '0xcaf681a66d020601342297493863e78c959e5cb2', '0x3bfa4769fb09eefc5a80d6e87c3b9c650f7ae48e']);
const APPROVE_MAX = '0x571ac8b0';
/**
 * What such a router puts into a position of what lies on it: mint and increaseLiquidity in its own forms, which no token
 * has. A multicall with one of them is the same router of another exchange (PancakeSwap's), where approveMax gives no
 * right either (audit A4-J192).
 */
const ROUTER_ADDS = new Set(['0x11ed56c9', '0xf100b205']);
/** How such a call reads its words; null for any other call, and for one that takes the right back. */
function grantForm(to: string, data: Hex): GrantForm | null {
  const sel = data.slice(0, 10).toLowerCase();
  // There approveMax names a token: the router lets the positions contract take what it holds of that one itself, on
  // the way to a position (audit A4-J87). The owner gives no right.
  if (sel === APPROVE_MAX && SWAP_ROUTERS_02.has(to.toLowerCase())) return null;
  const at = GRANT_FORMS.get(sel);
  return at && (at.on === undefined || word(data, at.on) !== 0n) ? at : null;
}
/** Uniswap's Permit2, at the same address on every network: it holds allowances for whoever approved it. */
export const PERMIT2 = getAddress('0x000000000022D473030F116dDEE9F6B43aC78BA3');
const PERMIT2_FN = {
  approve: '0x87517c45',
  // These only take back: what was allowed, or signatures not yet used (D38: yellow, named in the list).
  lockdown: '0xcc53287f',
  invalidateNonces: '0x65d9723c',
  invalidateUnorderedNonces: '0x3ff9dcb1',
} as const;
/**
 * Calls that move a shop's money or a contract itself to someone else (audit L17): red wherever they go, and named
 * for what they do. A site has no reason to ask for any of them.
 */
const PAYOUT_FN: string[] = [
  '0xa3ff39b2', // setPayout(address)
  '0x2e1ee47b', // acceptPayout()
];
const OWNER_FN: string[] = [
  '0xf2fde38b', // transferOwnership(address)
  '0x79ba5097', // acceptOwnership()
  '0x715018a6', // renounceOwnership()
  // A DSProxy holds its owner's positions at Maker and other services: whoever owns it has them (audit A4-L127).
  '0x13af4035', // setOwner(address)
  '0x078dfbe7', // transferOwnership(address,bool,bool): BoringSolidity's, at Sushi and others (audit 4, C376)
  // With the lasting rights (rights.ts, the owner's decision D7 of 2026-12-24): a proxy that OpenSea made for each of its
  // first users, and that may still move their NFTs; one of Lido's vaults, and one of Enzyme's (the new one says yes).
  '0xf1739cae', // transferProxyOwnership(address)
  '0xe071c0ca', // transferVaultOwnership(address)
  '0x5251ebf9', // abandonDashboard(address): the same, for a vault that is not connected to Lido any more
  '0x728e17a0', // setNominatedOwner(address)
];
/** Those of the two lists that name the new one, in their first word. */
const NAMES_NEW: string[] = ['0xa3ff39b2', '0xf2fde38b', '0x13af4035', '0x078dfbe7', '0xf1739cae', '0xe071c0ca', '0x5251ebf9', '0x728e17a0'];
/**
 * grantRole(bytes32,address), for the role 0: an admin of the contract, who may do all that its owner may (one of Lido's
 * vaults is run so: D7). Read as a new owner; a role of another name is not, but for Lido's own (rights.ts).
 */
const GRANT_ROLE = '0x2f2ff15d';

let ownShop: ((to: Address) => boolean) | null = null;
/**
 * Tells the reader which contracts are this wallet's own shops (audit L17): any call to one from a site is red. Set
 * by the wallet (shopState) from its list of shops; null in tests and before the list is read.
 */
export function setOwnShopCheck(check: ((to: Address) => boolean) | null): void {
  ownShop = check;
}

/** Calls made one after another on the same contract, each as the caller. `batch` is BoringSolidity's, at Sushi and others (audit A4-J88); `tryAggregate` that of Boros, where a right may be given in it (rights.ts). */
const MULTICALL_ABI = parseAbi([
  'function multicall(bytes[] calls)',
  'function multicall(uint256 deadline, bytes[] calls)',
  'function multicall(bytes32 previousBlockhash, bytes[] calls)',
  'function batch(bytes[] calls, bool revertOnFail)',
  'function tryAggregate(bool requireSuccess, bytes[] calls)',
]);
const MULTICALL = new Map(MULTICALL_ABI.map((f) => [toFunctionSelector(f) as string, f.inputs.findIndex((x) => x.name === 'calls')]));
/** Whether a call is one of those; and its calls (throws when they cannot be read, and when they share their data: sharesData). */
export const isMulticall = (data: Hex): boolean => MULTICALL.has(data.slice(0, 10).toLowerCase());
export function callsOf(data: Hex): readonly Hex[] {
  const sel = data.slice(0, 10).toLowerCase();
  const calls = decodeFunctionData({ abi: MULTICALL_ABI, data: `${sel}${data.slice(10)}` as Hex }).args[MULTICALL.get(sel)!] as readonly Hex[];
  if (sharesData(calls, data)) throw new Error('the calls share their data');
  return calls;
}
/** ERC-1155's own move of several, and that of the shares of a pool in steps of a price: PancakeSwap's, LFJ's (audit A4-J93), and the form of LFJ's older ones (A4-J108). */
const BATCH_1155 = parseAbi([
  'function safeBatchTransferFrom(address from, address to, uint256[] ids, uint256[] amounts, bytes data)',
  'function batchTransferFrom(address from, address to, uint256[] ids, uint256[] amounts)',
  'function safeBatchTransferFrom(address from, address to, uint256[] ids, uint256[] amounts)',
]);
const BATCH_1155_FN = new Set<string>(BATCH_1155.map((f) => toFunctionSelector(f)));
/** A batch nested deeper, or longer, is not read (red). */
const MAX_DEPTH = 2;
const MAX_CALLS = 32;
/** The most calls one request may hold in all, those of a batch in a batch and that batch itself counted (audit A4-L52): the sheet lists every one. */
const MAX_ROWS = 64;
/** An ERC-1155 batch with more entries than this is not read (red). */
const MAX_ITEMS = 100;
const GRANT = {
  approve: '0x095ea7b3',
  increaseAllowance: '0x39509351',
  increaseApproval: '0xd73dd623',
  setApprovalForAll: '0xa22cb465',
} as const;
/** Other forms of the last, by the words of the operator and of the yes: with a yes read as the standard's, with a no as the ordinary call it was. */
const APPROVE_ALL_FORMS = new Map<string, { operator: number; yes: number }>([
  ['0xeeb5a5d1', { operator: 1, yes: 2 }], // setApprovalForAllFor(address,address,bool), of The Sandbox's land and things (audit A4-L144)
  ['0xe584b654', { operator: 0, yes: 1 }], // approveForAll(address,bool), of the shares of a pool in steps of a price: PancakeSwap's, LFJ's (audit A4-J93)
]);
/** Who such a call lets move all of them; null for any other call, and for a no. */
function approvesAll(data: Hex): Address | null {
  const at = APPROVE_ALL_FORMS.get(data.slice(0, 10).toLowerCase());
  return at && word(data, at.yes) !== 0n ? addressWord(data, at.operator) : null;
}

/**
 * One 32-byte word of a call's arguments, the way a contract reads it:
 * bytes past the end of the data count as zero.
 */
export function word(data: Hex, index: number): bigint {
  const hex = data.slice(10 + index * 64, 10 + (index + 1) * 64);
  return hex ? BigInt(`0x${hex.padEnd(64, '0')}`) : 0n;
}

/** An address argument: the low 20 bytes of its word. */
export const addressWord = (data: Hex, index: number): Address => getAddress(`0x${(word(data, index) & (2n ** 160n - 1n)).toString(16).padStart(40, '0')}`);

export type TxParams = { to?: string | null; value?: string | bigint; data?: string };

/**
 * The coin a site's transaction carries (its `value`), the one way it is read: whole wei from 0 to a uint256, or null
 * for anything else. route() reads it once, refuses a null, and hands this number on to the sheet, the fee and the
 * signature (audit A4-H1: the sheet read the JSON number -1 as -1 and the signature as 0, so a move of all the tokens
 * was shown as an ordinary call, and signed). The owner's decision of 2026-12-23: below 0 is refused, whole numbers of
 * 0 or more pass.
 *
 * None, null, '' and '0x' are 0, as before. A string is a decimal or 0x-hex, nothing around it. A JSON number is read
 * only as long as it is exact (a safe integer, about 0.009 ETH at most). A fraction, a true, a list, an object or any
 * other text is null, never taken for some number. A string longer than a uint256 is not given to BigInt, which takes
 * time over a long one, and this is read before a blocked, paused or busy site is told no (audit A2-L18).
 */
export function txValue(v: unknown): bigint | null {
  const s = typeof v === 'string' ? v.replace(/^0X/, '0x') : v;
  return s === undefined || s === null || s === '' || s === '0x' ? 0n : number(s);
}

/**
 * A number written longer than a uint256 can be: a string of more than 78 characters (a uint256 has 78 digits at
 * most), or 0x with more than 64 characters after it (64 hex digits at most); or a list, which BigInt reads by its
 * text. toBig would read it with BigInt, which takes time over a long decimal (a million digits, about 60 ms in V8;
 * Hermes not measured). route() refuses a signature's deadline written so before anything reads it (audit A2-L18;
 * typedChainIdForRoute).
 */
function overlong(v: unknown): boolean {
  if (Array.isArray(v)) return true;
  if (typeof v !== 'string') return false;
  if (v.length > 78) return true;
  // BigInt reads a number with white space around it.
  const s = v.trim();
  return /^0x/i.test(s) && s.length > 66;
}

/** A signature's deadline, for the sheet; 0 when it cannot be read. Never an amount: that is txValue or number(). */
function toBig(v: string | bigint | undefined): bigint {
  if (v === undefined || v === '') return 0n;
  if (typeof v === 'bigint') return v;
  try {
    return BigInt(v);
  } catch {
    return 0n;
  }
}

/**
 * An allowance, by any of its forms (Permit2's included), with the network's own coin besides: no proper use sends
 * one, and it is refused before anything is shown (D42, audit M9). An amount that cannot be read counts as coin.
 */
export function allowanceWithCoin(tx: TxParams): boolean {
  if (txValue(tx.value) === 0n || typeof tx.data !== 'string' || !isHex(tx.data) || tx.data.length < 10) return false;
  const sel = tx.data.slice(0, 10).toLowerCase();
  if ((Object.values(GRANT) as string[]).includes(sel)) return true;
  // approveAndCall, an ERC-777 operator and the other forms are allowances too (audit A2-M8, A4-L144).
  if (grantForm(tx.to ?? '', tx.data) || approvesAll(tx.data)) return true;
  return sel === PERMIT2_FN.approve;
}

/**
 * A plain call that the chain says goes to a shop of the signing account's, though the wallet's list does not name it
 * (audit L17): red, as a call to a listed shop is. Anything else is returned as it was read.
 */
export function asOwnShopCall(d: Decoded): Decoded {
  return d.kind === 'contract-call' && !d.redFlag && !d.tokenShaped ? { ...d, redFlag: 'own-shop' } : d;
}

/**
 * A call to the signing account itself that the chain says runs code there, or cannot say (audit A2-M4): red, as one
 * call (a multicall's calls would run in the account's delegate). Anything already red is returned as it was read:
 * its own warning says more. `delegated`: the chain said there is code (D97: the sheet says the address is delegated).
 */
export function asSelfCall(d: Decoded, delegated = false): Decoded {
  const mark = delegated ? ({ redFlag: 'self', delegated: true } as const) : ({ redFlag: 'self' } as const);
  if (d.kind === 'contract-call') return !d.redFlag && !d.tokenShaped ? { ...d, ...mark } : d;
  if (d.kind === 'batch' && riskOf(d) !== 'danger') return { kind: 'contract-call', to: d.to, value: d.value, selector: d.selector, ...mark };
  return d;
}

/**
 * A call (or a multicall) to an address that the chain says runs no code (audit A2-L22): it runs no code there, and
 * the coin it carries simply goes, so it is read as the plain send it is on chain (its recipient weighed, the 24-hour
 * amount counted). So is one that names someone else as who receives, or another network's gateway (redFlag 'payee',
 * 'elsewhere'): nobody is paid there, and that someone gets nothing of the coin (A4-M1, follow-up). The transaction keeps its data, which the send's sheet does not show: a protocol that reads calldata
 * off the chain (an Ethscriptions transfer, a Facet action) may still give it a meaning. Anything else red is returned
 * as it was read: its own warning says more.
 */
export function asPlainSend(d: Decoded): Decoded {
  return (d.kind === 'contract-call' || d.kind === 'batch') && (paysOther(d) || riskOf(d) !== 'danger') ? { kind: 'send-native', to: d.to, value: d.value } : d;
}

/**
 * The gas a take-back of an allowance for a whole collection may be quoted, and still be read as one (audit A4-I24).
 * Measured on 2026-12-23 on 40 real collections and position managers of Ethereum, Polygon, Base and Arbitrum One:
 * 22,000 to 34,000 for nearly all, 86,000 at most (The Sandbox's on Polygon): 103,000 with the quote's headroom.
 */
export const TAKE_BACK_GAS_CEILING = 120_000n;

/**
 * A take-back of an allowance for a whole collection, once its gas is known (audit A4-I24). Any contract can have a
 * function by that number, with code of its own behind it: one quoted more gas than a take-back uses is the ordinary
 * call it may be, blue and confirmed. Anything else, and every real take-back, is returned as it was read.
 */
export function asCostlyCall(d: Decoded, gas: bigint): Decoded {
  if (d.kind !== 'approve-all' || d.approved || gas <= TAKE_BACK_GAS_CEILING) return d;
  return { kind: 'contract-call', to: d.collection, value: 0n, selector: GRANT.setApprovalForAll };
}

/** Everyone other than the owner that a call or a multicall pays, as payee.ts read it (redFlag 'payee'). */
export function payoutsOf(d: Decoded): Payout[] {
  if ((d.kind !== 'contract-call' && d.kind !== 'batch') || d.redFlag !== 'payee' || !d.payee) return [];
  return d.payees ?? [{ payee: d.payee, ...(d.far ? { far: d.far } : null), ...(d.shares !== undefined ? { shares: d.shares } : null), ...(d.takes ? { takes: d.takes } : null), ...(d.nfts ? { nfts: d.nfts } : null), ...(d.sold ? { sold: d.sold } : null), ...(d.fee !== undefined ? { fee: d.fee } : null), ...(d.bigFee ? { bigFee: d.bigFee } : null), ...(d.more ? { more: d.more } : null) }];
}

/** Whether a call is red only for naming someone else as who receives, or for what it has another network do (audit A4-M14): a multicall with a call in it that is red itself is not. */
export const paysOther = (d: Decoded): boolean =>
  (d.kind === 'contract-call' && d.redFlag === 'elsewhere') || ((d.kind === 'contract-call' || (d.kind === 'batch' && d.calls.every((c) => riskOf(c) !== 'danger'))) && d.redFlag === 'payee');

function isOwnShop(to: Address): boolean {
  try {
    return !!ownShop?.(to);
  } catch {
    // The list could not be read: the shop screens cannot be used either. Payout and owner calls are red anyway.
    return false;
  }
}

/** How many lines the calls inside a batch take, one for each, a batch in it included. */
const rowsOf = (d: Decoded): number => (d.kind === 'batch' ? d.calls.reduce((n, c) => n + 1 + rowsOf(c), 0) : 0);

/** How many calls a request carries out, those of a batch inside a batch too (audit A4-L52); 1 for anything but a batch. */
export const callCount = (d: Decoded): number => (d.kind === 'batch' ? d.calls.reduce((n, c) => n + callCount(c), 0) : 1);

/** The token sends a request makes, those inside a batch too, in order (audit A4-L62): all of the batch's own contract. */
export const sendsOf = (d: Decoded): Extract<Decoded, { kind: 'send-token' }>[] => (d.kind === 'batch' ? d.calls.flatMap(sendsOf) : d.kind === 'send-token' ? [d] : []);

/** The lasting rights a request gives on this network, those of a multicall's calls too, in order (rights.ts, D7). What it does on another network (`there`) has its own. */
export const rightsOf = (d: Decoded): Right[] => (d.kind === 'batch' ? d.calls.flatMap(rightsOf) : d.kind === 'contract-call' && d.right ? [d.right] : []);

/**
 * The forms of a send, a move or an allowance that hand data to who receives, by the words that say where it lies; none for
 * one that names the function to call there besides.
 */
const DATA_AT: Record<string, number[] | undefined> = {
  '0x4000aea0': [2], // transferAndCall(address,uint256,bytes)
  '0x9bd9bbc6': [2], // send(address,uint256,bytes)
  '0xbe45fd62': [2], // transfer(address,uint256,bytes)
  '0x2535f762': [2], // transferWithData(address,uint256,bytes)
  '0xcae9ca51': [2], // approveAndCall(address,uint256,bytes)
  '0xbb1e23cb': [2], // paidCall(address,uint256,bytes)
  '0xf3d490db': [3], // transferByPartition(bytes32,address,uint256,bytes)
  '0xc1d34b89': [3], // transferFromAndCall(address,address,uint256,bytes)
  '0x62ad1b83': [3, 4], // operatorSend(address,address,uint256,bytes,bytes)
  '0xee532f31': [3], // transferFromWithData(address,address,uint256,bytes)
  '0x2036a94d': [4, 5], // transferByPartition(bytes32,address,address,uint256,bytes,bytes)
  [MOVE.safeTransferFrom721Data]: [3],
  [MOVE.safeTransferFrom1155]: [4],
  [MOVE.safeBatchTransferFrom]: [4],
  // Those of BATCH_721 that take some.
  ...Object.fromEntries(BATCH_721.filter((f) => f.inputs.length === 4).map((f) => [toFunctionSelector(f), [3]])),
};
const NAMES_CALL = new Set(['0xf6368f8a', '0x3c4461be', '0x82857a03']); // transfer(address,uint256,bytes,string), transferAndCall(address,uint256,bytes4,bytes), approveAndCallWithSender(address,uint256,bytes4,bytes)
/** Bytes that are all 0 tell nobody anything: some sites write "none" as one of these. */
const saysNothing = (bytes: string): boolean => /^0*$/.test(bytes);
/** Whether a call by such a form hands anything over. What its receiver does with that nobody has read. */
function handsData(data: Hex): boolean {
  const sel = data.slice(0, 10).toLowerCase();
  const at = DATA_AT[sel];
  if (!at) return NAMES_CALL.has(sel);
  return at.some((i) => {
    // How long it is stands where that word points to, counted in bytes from the first argument on; what there is, after it.
    const from = word(data, i);
    const start = 10 + Number(from > 2n ** 32n ? 2n ** 32n : from) * 2;
    if (start + 64 > data.length) return true;
    const length = BigInt(`0x${data.slice(start, start + 64)}`);
    const end = start + 64 + Number(length > 2n ** 32n ? 2n ** 32n : length) * 2;
    return end > data.length || !saysNothing(data.slice(start + 64, end));
  });
}

/**
 * A multicall, with each allowance of a token without a limit where those of it only come to that together: the sheet's
 * colour and its words, the question after the swipe and what is always confirmed go by the same then (audit A4-J274).
 * Each counts whole, as the sheet adds them up (allowedBeside in lead.ts); its own `amount` stays what the call names. One
 * for nobody, or for the account that signs (`self`), lets nobody use anything, and is not among them (audit A4-J286).
 */
function withAllTogether(d: Extract<Decoded, { kind: 'batch' }>, self?: string): Decoded {
  const [sums, single] = [new Map<Address, bigint>(), new Set<Address>()];
  const counts = (c: Extract<Decoded, { kind: 'approve' }>): boolean => c.amount > 0n && !isNobody(c.spender) && c.spender.toLowerCase() !== self?.toLowerCase();
  const add = (c: Decoded): void => {
    if (c.kind === 'batch') c.calls.forEach(add);
    if (c.kind !== 'approve' || !counts(c)) return;
    sums.set(c.token, (sums.get(c.token) ?? 0n) + c.amount);
    if (c.unlimited) single.add(c.token);
  };
  add(d);
  // (Beside one that is without a limit by itself the others stay as they are: that one says it.)
  const together = new Set([...sums].filter(([token, sum]) => noLimit(sum) && !single.has(token)).map(([token]) => token));
  if (!together.size) return d;
  const mark = (c: Decoded): Decoded => {
    if (c.kind === 'batch') return { ...c, calls: c.calls.map(mark) };
    return c.kind === 'approve' && counts(c) && together.has(c.token) ? { ...c, unlimited: true } : c;
  };
  return mark(d);
}

/**
 * eth_sendTransaction params → what it does. `depth`: how deep in multicalls this call is. `self`: the owner's address,
 * where the caller knows it: a right given to the owner is none, nor is an allowance (withPayee reads a site's call again
 * with it).
 */
export function decodeTransaction(tx: TxParams, depth = 0, self?: string): Decoded {
  const d = readTransaction(tx, depth, self);
  switch (d.kind) {
    case 'batch':
      // (Of the whole of it, those in a multicall inside it too: once.)
      return depth === 0 ? withAllTogether(d, self) : d;
    case 'send-native':
      // (Bytes that are too few to name a function.)
      return tx.data && isHex(tx.data) && !saysNothing(tx.data.slice(2)) ? { ...d, withData: true } : d;
    case 'send-token':
    case 'approve':
    case 'move':
      return handsData(tx.data as Hex) ? { ...d, withData: true } : d;
    default:
      return d;
  }
}

function readTransaction(tx: TxParams, depth: number, self?: string): Decoded {
  const coin = txValue(tx.value);
  const value = coin ?? 0n;
  const data = (tx.data && isHex(tx.data) ? tx.data : '0x') as Hex;
  // Making a contract: every caller refuses it before this, whatever it carries.
  if (!tx.to) return { kind: 'deploy', value };
  const to = getAddress(tx.to);
  const call = { kind: 'contract-call' as const, to, value, selector: data.slice(0, 10) as Hex };
  // An amount below 0, or one that is no amount, leaves the whole unread: red, whatever the call is. A move of tokens
  // is read only with no coin (below), and must not come out as an ordinary call for a strange amount (audit A4-H1). A
  // second guard: route() refuses such a request before anything reads it.
  if (coin === null) return { ...call, redFlag: 'unreadable' };
  // Fewer than four bytes call no function. A call of a multicall is no send for that: its contract runs what it has for
  // such a call, with the coin sent with the whole (WETH takes it as a deposit), and what that is nobody can read.
  if (data.length < 10) return depth ? call : { kind: 'send-native', to, value };
  // Told by the contract, before anything is read by a function's first four bytes: it has no functions (audit A4-L132).
  const validator = stakeMovedTo(to, data);
  if (validator) return { ...call, redFlag: 'stake', validator };
  const sel = data.slice(0, 10).toLowerCase();

  const admin = sel === GRANT_ROLE && word(data, 0) === 0n;
  if (PAYOUT_FN.includes(sel) || OWNER_FN.includes(sel) || admin) {
    // The new one, for the calls that name it; null when it is not there to read (audit A4-C331).
    const at = admin ? 1 : 0;
    const handedTo = admin || NAMES_NEW.includes(sel) ? { handedTo: data.length >= 74 + 64 * at ? addressWord(data, at) : null } : null;
    return { ...call, redFlag: PAYOUT_FN.includes(sel) ? 'payout' : 'owner', ...handedTo };
  }
  // A shop of this wallet's is set up from its own screens, never by a site. (A multicall to it is read, and each of
  // its calls is red on its own.)
  if (!isMulticall(data) && isOwnShop(to)) return { ...call, redFlag: 'own-shop' };

  // An allowance through Permit2, red: told by the function, at Uniswap's and at any other, since PancakeSwap has one of
  // its own (audit A4-L137; a signature for one is read so too, A4-I21). One of 0 lets nobody use anything: at Uniswap's it
  // takes an allowance back (D38), at another contract it is a call like any that is not read. (As an allowance of 0 it had
  // the title of a multicall, beside one of 500 that stood below.)
  if (sel === PERMIT2_FN.approve && value === 0n && (to === PERMIT2 || word(data, 2) > 0n)) {
    const amount = word(data, 2);
    return { kind: 'approve', via: 'permit2', ...(to === PERMIT2 ? null : { contract: to }), token: addressWord(data, 0), spender: addressWord(data, 1), amount, unlimited: noLimit(amount), expiration: word(data, 3) };
  }
  // Permit2 holds the allowances given to it: anything else there that is not read is red too (D39).
  if (to === PERMIT2) {
    if (sel === PERMIT2_FN.lockdown || sel === PERMIT2_FN.invalidateNonces || sel === PERMIT2_FN.invalidateUnorderedNonces) return call;
    return { ...call, redFlag: 'permit2' };
  }
  // A multicall: its calls go to the same contract, one by one, and share the coin sent with the whole.
  if (isMulticall(data)) {
    if (depth >= MAX_DEPTH) return { ...call, redFlag: 'unreadable' };
    let inner: readonly Hex[];
    try {
      inner = callsOf(data);
    } catch {
      return { ...call, redFlag: 'unreadable' };
    }
    if (!inner.length || inner.length > MAX_CALLS) return { ...call, redFlag: 'unreadable' };
    const fns = inner.map((x) => x.slice(0, 10).toLowerCase());
    const adds = fns.some((f) => ROUTER_ADDS.has(f));
    const read = (x: Hex, i: number): Decoded =>
      adds && fns[i] === APPROVE_MAX ? { kind: 'contract-call', to, value: 0n, selector: x.slice(0, 10) as Hex } : decodeTransaction({ to, value: 0n, data: x }, depth + 1, self);
    const batch: Decoded = { kind: 'batch', to, value, selector: call.selector, calls: inner.map(read) };
    // Every call is listed on the sheet, one by one; more than that is not a list anyone reads (audit A4-L52).
    return depth === 0 && rowsOf(batch) > MAX_ROWS ? { ...call, redFlag: 'unreadable' } : batch;
  }
  // Moving tokens or NFTs out of a holding, read word by word as the contract reads it (audit H2). With coin besides,
  // it is a call shaped like a token move (below).
  if (value === 0n) {
    // DAI's move, transferFromAndCall and ERC-777's operatorSend are read as transferFrom (audit A2-M8).
    if (sel === TRANSFER_FROM || MOVE_FORMS.includes(sel)) {
      const amount = word(data, 2);
      return { kind: 'move', token: to, from: addressWord(data, 0), to: addressWord(data, 1), shape: 'transferFrom', amount, items: [{ id: amount, amount }], ...(sel === TRANSFER_FROM ? null : { selector: call.selector }) };
    }
    if (sel === PART_MOVE) {
      const amount = word(data, 3);
      return { kind: 'move', token: to, from: addressWord(data, 1), to: addressWord(data, 2), shape: 'transferFrom', amount, items: [{ id: amount, amount }], selector: call.selector };
    }
    if (BATCH_721_FN.has(sel)) {
      try {
        const [from, dest, ids] = decodeFunctionData({ abi: BATCH_721, data: `${sel}${data.slice(10)}` as Hex }).args;
        if (!ids.length || ids.length > MAX_ITEMS) return { ...call, redFlag: 'unreadable' };
        const items = ids.map((id) => ({ id, amount: 1n }));
        return { kind: 'move', token: to, from: getAddress(from), to: getAddress(dest), shape: ids.length === 1 ? 'nft' : 'multi', amount: ids.length === 1 ? ids[0] : 1n, items, selector: call.selector };
      } catch {
        return { ...call, redFlag: 'unreadable' };
      }
    }
    if (sel === MOVE.safeTransferFrom721 || sel === MOVE.safeTransferFrom721Data) {
      const id = word(data, 2);
      return { kind: 'move', token: to, from: addressWord(data, 0), to: addressWord(data, 1), shape: 'nft', amount: id, items: [{ id, amount: 1n }] };
    }
    if (sel === MOVE.safeTransferFrom1155 || MOVES_AS_1155.includes(sel)) {
      const item = { id: word(data, 2), amount: word(data, 3) };
      return { kind: 'move', token: to, from: addressWord(data, 0), to: addressWord(data, 1), shape: 'multi', amount: item.amount, items: [item], ...(sel === MOVE.safeTransferFrom1155 ? null : { selector: call.selector }) };
    }
    if (BATCH_1155_FN.has(sel)) {
      try {
        const { args } = decodeFunctionData({ abi: BATCH_1155, data: `${sel}${data.slice(10)}` as Hex });
        const [from, dest, ids, amounts] = args;
        if (!ids.length || ids.length !== amounts.length || ids.length > MAX_ITEMS) return { ...call, redFlag: 'unreadable' };
        const items = ids.map((id, i) => ({ id, amount: amounts[i] }));
        return { kind: 'move', token: to, from: getAddress(from), to: getAddress(dest), shape: 'multi', amount: items[0].amount, items, ...(sel === MOVE.safeBatchTransferFrom ? null : { selector: call.selector }) };
      } catch {
        return { ...call, redFlag: 'unreadable' };
      }
    }
  }

  // The calls that hand out the right to move tokens are told by their first four bytes and read
  // word by word, as the contract itself reads them. A stricter reading would let a call slip by
  // as "unknown" when it is not laid out by the book (a "true" written as 2, a missing byte), and
  // contracts built before Solidity 0.8 act on such calls all the same.
  const selector = data.slice(0, 10).toLowerCase();
  // A call that also carries the network's own coin is, first of all, coin leaving: a token send, a bounded
  // allowance or the taking back of one says nothing of it, so such a call is not read as one of those. It is
  // shown as a call with coin going out (and confirmed as a large one). The dangerous grants stay what they are:
  // their red warning is the stronger one.
  const carries = value > 0n;
  const grant = grantForm(to, data);
  const allTo = approvesAll(data);
  if (selector === GRANT.approve || selector === GRANT.increaseAllowance || selector === GRANT.increaseApproval) {
    const amount = word(data, 1);
    const unlimited = noLimit(amount);
    if (!carries || unlimited) return { kind: 'approve', token: to, spender: addressWord(data, 0), amount, unlimited, ...(selector === GRANT.approve ? null : { increase: true as const }) };
  } else if (selector === GRANT.setApprovalForAll) {
    const approved = word(data, 1) !== 0n;
    if (!carries || approved) return { kind: 'approve-all', collection: to, operator: addressWord(data, 0), approved };
  } else if (allTo) {
    return { kind: 'approve-all', collection: to, operator: allTo, approved: true };
  } else if (grant) {
    // An approve that then calls the spender, or one in another form; an operator may move all of the holder's tokens:
    // an unlimited allowance, whatever comes with it (audit A2-M8, A4-L144).
    const amount = grant.amount === undefined ? 2n ** 256n - 1n : word(data, grant.amount);
    const unlimited = noLimit(amount);
    if (!carries || unlimited) return { kind: 'approve', token: to, spender: addressWord(data, grant.spender), amount, unlimited, ...(grant.increase ? { increase: true as const } : null), form: grant.form, selector: call.selector };
  } else if (!carries) {
    // A send, by transfer or another standard form, read word by word too (audit A2-M8): a stricter reading took one
    // a byte short for an unknown call, and a token that does not check the length sends it all the same.
    if (selector === TRANSFER || SEND_FORMS.includes(selector)) {
      return { kind: 'send-token', token: to, to: addressWord(data, 0), amount: word(data, 1), ...(selector === TRANSFER ? null : { selector: call.selector }) };
    }
    if (selector === PART_SEND) return { kind: 'send-token', token: to, to: addressWord(data, 1), amount: word(data, 2), selector: call.selector };
  }
  // Shaped as a token send or an allowance, with coin besides: the token side is not shown as such (the coin is the
  // first thing said), so the call is red, and the sheet says what its shape is.
  const tokenShaped =
    carries &&
    (selector === GRANT.approve ||
      selector === GRANT.increaseAllowance ||
      selector === GRANT.increaseApproval ||
      selector === GRANT.setApprovalForAll ||
      selector === TRANSFER ||
      selector === TRANSFER_FROM ||
      Object.values(MOVE).includes(selector as (typeof MOVE)[keyof typeof MOVE]) ||
      // The other standard forms of these (audit A2-M8).
      SEND_FORMS.includes(selector) ||
      MOVE_FORMS.includes(selector) ||
      [PART_SEND, PART_MOVE, ...MOVES_AS_1155].includes(selector) ||
      BATCH_721_FN.has(selector) ||
      BATCH_1155_FN.has(selector) ||
      !!grant);
  // A lasting right over a deposit, and an order or a transaction approved by the call: red (rights.ts, the owner's
  // decision D7 of 2026-12-24), with the coin that goes along still in `value`. Not in a call to the owner's own address:
  // whether code runs there is asked of the chain, and that warning is the stronger one (asSelfCall).
  if (to.toLowerCase() !== self?.toLowerCase()) {
    const right = rightIn(to, data, self);
    if (right) return right === 'unread' ? { ...call, redFlag: 'unreadable' } : { ...call, redFlag: 'right', right };
    const approved = approvedBy(to, data);
    if (approved) return { ...call, ...approved };
  }
  return { kind: 'contract-call', to, value, selector: data.slice(0, 10) as Hex, ...(tokenShaped ? { tokenShaped: true as const } : null) };
}

/**
 * EIP-4361's first line: [scheme "://"] authority " wants you to sign in with your Ethereum account". Any scheme,
 * in any case (audit M7: "wss://", "HTTPS://" and the like are sign-ins too, and services take them).
 */
const SIWE_HEAD = /^(?:([A-Za-z][A-Za-z0-9+.-]*):\/\/)?([^\s/]+) wants you to sign in with your Ethereum account/m;

const DEFAULT_PORT: Record<string, string> = { http: '80', https: '443' };
/** The other lines of a sign-in (EIP-4361). */
const SIWE_FIELDS = /^(URI|Version|Chain ID|Nonce|Issued At): /m;
/**
 * Words of a signature that makes a key or an account for the site ("Sign this message to generate your encryption key").
 * A few letters after "generat", not any number: `\w*` went back over the whole of a long word at every "generat" in
 * it, in time in step with the text's length squared (audit A2-L18). A text that registers a key, which then acts for the
 * owner there, is one too ("Register Lighter Account … pubkey: 0x… api key index: 3"; audit A4-I193): by these two words,
 * not by "register" or "public key", which the words of an ordinary sign-in may hold. Immutable X makes its trading key
 * from a sentence that names none, ApeX from one that says "L2 Key": by those words (audit A4-J105).
 */
const KEY_WORDS = /(encryption|derive|generat\w{0,12}|access)\s.{0,40}(key|account)|\b(pub|api[ _-]?|L2 )keys?\b|action with Immutable X|暗号鍵|鍵を(作|生成)/i;

/** A hash written out as words: 64 digits, with or without 0x, and nothing beside them (audit A4-J102). */
const HASH_WORDS = /^\s*(0x)?[0-9a-f]{64}\s*$/i;
/**
 * The words that Rarible's first sale contracts take for an order to sell an NFT, whoever wrote them: "0x… tokenId: 8.
 * price: 0. nonce: 0", with ". fee: …" or ". value: …" after them. The right those contracts were given to move a
 * collection has no end (audit A4-J102). They sell for the coin alone, by the price in wei.
 */
const SALE_WORDS = /^\s*0x[0-9a-f]{40}\. tokenId: \d+\. price: \d+(\. [a-z]+: \d+)*\s*$/i;
/** Characters that are not shown: control characters, and the ones that hide text or turn its direction. */
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g;

/** How many bytes 0x-hex of whole bytes stands for. */
const hexByteLength = (h: Hex) => (h.length - 2) / 2;

/** A page's authority that is this machine or an IP address ("localhost:8090", "127.0.0.1", "[::1]:8080"). */
const LOCAL_HOST = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])(:\d{1,5})?$/;

/** An http(s) authority as "host[:port]", the scheme's own port left out; null for any other scheme, or with a user name. */
function webAuthority(scheme: string, authority: string): string | null {
  if (scheme !== 'http' && scheme !== 'https') return null;
  const m = /^([^:@]+)(?::(\d{1,5}))?$/.exec(authority.toLowerCase());
  if (!m) return null;
  return m[2] === undefined || m[2] === DEFAULT_PORT[scheme] ? m[1] : `${m[1]}:${m[2]}`;
}

/** A URI's web origin, or null when it is not a plain web address (core/browser/siteUrl). */
function originOfUri(uri: string): string | null {
  const p = parseWebUrl(uri);
  return p.ok ? p.url.origin : null;
}

/** An EIP-4361 time, by its form (RFC 3339). It is not compared with the phone's clock, which may be off. */
const SIWE_TIME = String.raw`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})`;
/** The lines after a sign-in's statement, in their order. */
const SIWE_LINES: { is: RegExp; optional?: true }[] = [
  { is: /^URI: \S+$/ },
  { is: /^Version: 1$/ },
  { is: /^Chain ID: \d+$/ },
  { is: /^Nonce: [A-Za-z0-9]{8,}$/ },
  { is: new RegExp(`^Issued At: ${SIWE_TIME}$`, 'i') },
  { is: new RegExp(`^Expiration Time: ${SIWE_TIME}$`, 'i'), optional: true },
  { is: new RegExp(`^Not Before: ${SIWE_TIME}$`, 'i'), optional: true },
  { is: /^Request ID: \S*$/, optional: true },
];

/**
 * Whether a text is a sign-in in the whole form of EIP-4361, by the account that signs it (audit A4-I116): its first
 * line `head`, the address, a statement of one line or none, then every line the standard asks for, in its order, and
 * nothing after them. Read line by line, in time in step with the text's length (audit A2-L18). Looser than the
 * standard where sites are: blank lines round it, lines that end in CR LF, one blank line or two where there is no
 * statement, a statement in any language, and the address in any case of its letters. A resource that hands out rights
 * beside the sign-in (EIP-5573's "urn:recap:…", unreadable to the owner) makes it more than one (audit A4-J103).
 */
function isSignInForm(text: string, head: string, signer: string): boolean {
  const lines = text.trim().split(/\r?\n/);
  // Nothing in it that is not seen (another kind of line break, letters that hide or turn text).
  if (lines.some((l) => l.search(UNSEEN) >= 0)) return false;
  if (lines[0] !== `${head}:` || lines[1]?.toLowerCase() !== signer.toLowerCase() || lines[2] !== '') return false;
  let i = 3;
  if (lines[i] === '') i++;
  else if (!lines[i]?.startsWith('URI: ')) {
    if (lines[i + 1] !== '') return false;
    i += 2;
  }
  for (const { is, optional } of SIWE_LINES) {
    if (lines[i] !== undefined && is.test(lines[i])) i++;
    else if (!optional) return false;
  }
  if (lines[i] === 'Resources:') {
    i++;
    while (lines[i] !== undefined && /^- (?!urn:recap:)\S+$/i.test(lines[i])) i++;
  }
  return i === lines.length;
}

/**
 * personal_sign data → readable text, or raw bytes we refuse to call safe.
 * `site`: the page's origin ("https://host[:port]"), or its bare host (taken as https).
 * A sign-in matches only when it is for http(s) (or names no scheme, which EIP-4361 takes as https) on the page's
 * own host and port, starts the text (blank lines before it allowed), and has every "URI: " in it on the page's own
 * origin. The text's first head is the one read: one that does not match is "another site's" (red) wherever it
 * stands; one that would match but does not start the text is no sign-in, and the text is read as words. So is one
 * that is not in the standard's whole form, has another address in it than `signer`, or has words of a key (audit
 * A4-I116): the app does not call it 「このサイトへのログイン」.
 * `signer`: the account that would sign. Without it no text is this site's sign-in.
 */
export function decodeMessage(data: string, site: string, signer?: string): Decoded {
  let text: string;
  // The bytes that are signed, as the sheet shows them when it cannot show words (audit A2-M10, D102).
  const raw = (): Decoded => ({ kind: 'raw-message', bytes: isHex(data) ? (data as Hex) : stringToHex(data) });
  if (isHex(data)) {
    try {
      text = hexToString(data as Hex);
    } catch {
      return raw();
    }
    // Text only when the bytes are UTF-8 exactly as they stand: a stray or broken byte (shown as U+FFFD, so the text
    // shown is not what is signed) or an odd number of digits makes them opaque bytes, red (audit A2-M10).
    if (stringToHex(text) !== data.toLowerCase()) return raw();
  } else {
    text = data;
  }
  // Exactly 32 bytes, as signed (a string's UTF-8 bytes): the size of a transaction's or an order's hash, the eth_sign
  // the app refuses, whatever its bytes read as. Red, never words (audit A2-M10, the owner's decision D102 of
  // 2026-12-13, an exception to D71): a printable digest is easy to find.
  if (hexByteLength(isHex(data) ? (data as Hex) : stringToHex(text)) === 32) return raw();
  // Mostly printable text (newlines and tabs allowed) is a message; anything else is opaque bytes.
  // U+FFFD is not counted as readable, whether it is sent as such or as its own UTF-8 bytes (hex that is not UTF-8 is
  // opaque bytes already, above).
  const printable = [...text].filter(
    (c) => c !== '\uFFFD' && (c === '\n' || c === '\r' || c === '\t' || (c >= ' ' && !(c >= '\u007F' && c <= '\u009F'))),
  ).length;
  if (!text.length || printable / [...text].length < 0.95) return raw();
  // A hash in words says as little as its 32 bytes do.
  if (HASH_WORDS.test(text)) return raw();
  if (SALE_WORDS.test(text)) {
    // (No longer than a number of the chain's can be.)
    const price = /\. price: (\d{1,78})(?!\d)/i.exec(text)?.[1];
    return { kind: 'order', marketplace: 'Rarible', asset: 'nft', text, ...(price ? { price: BigInt(price) } : null) };
  }
  const m = SIWE_HEAD.exec(text);
  if (m) {
    const scheme = m[1]?.toLowerCase();
    const authority = m[2].toLowerCase();
    const s = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)/i.exec(site.trim());
    const own = s ? webAuthority(s[1].toLowerCase(), s[2]) : webAuthority('https', site.trim());
    const asked = webAuthority(scheme ?? 'https', authority);
    // Its URI line, when there is one, must be on the page's own site too (audit M7). Every "URI: " in the text, a
    // statement's included, with all that follows it on its line: a reader of sign-ins may take any of them as the
    // URI, not only the first, nor only one that starts its line (audit A2-L35).
    const uris = [...text.matchAll(/URI: (.*)$/gm)].map((u) => u[1].trim());
    const ownOrigin = parseWebUrl(s ? site.trim() : `https://${site.trim()}`);
    const stray = uris.find((uri) => !(ownOrigin.ok && originOfUri(uri) === ownOrigin.url.origin));
    const uriOk = stray === undefined;
    // Shown as "another site": with its scheme when that is not the web's, so "wss://opensea.io" is not read as opensea.io.
    const domain = (scheme && scheme !== 'http' && scheme !== 'https' ? `${scheme}://${authority}` : authority).replace(UNSEEN, '');
    // A named http page (an http test site in a development build; a release build opens no http page on the
    // internet): only a sign-in that writes http:// is its own. One with no scheme (taken as https) or with https:// is
    // for the https site of that name, which someone on the same network may be answering for (audit A2-L35, D111 ①).
    // localhost, 127.0.0.1 and other IP addresses are as before (the development pages).
    const namedHttp = !!s && s[1].toLowerCase() === 'http' && !LOCAL_HOST.test(s[2].toLowerCase());
    const matches = asked !== null && asked === own && uriOk && (!namedHttp || scheme === 'http');
    // A sign-in starts the text (EIP-4361), blank lines before it allowed. A head that would match further down is no
    // sign-in: the text is read as words, a key's first. A head that does not match (another site's, or this site's
    // with another URI) stays red wherever it stands (audit A2-L35).
    const first = /^\s*$/.test(text.slice(0, m.index));
    // Only the URI is another's: it is carried, so that the sheet names what differs and not this site (audit A4-I22).
    const uri = asked !== null && asked === own && stray !== undefined ? { uri: stray.replace(UNSEEN, '') } : null;
    if (!matches) return { kind: 'message', text, signIn: { domain, matches, ...uri } };
    if (first && signer !== undefined && !KEY_WORDS.test(text) && isSignInForm(text, m[0], signer)) return { kind: 'message', text, signIn: { domain, matches } };
  }
  // Words of a key first: lines like a sign-in's (Nonce:, URI:) must not take its warning away (audit A2-L35, D111 ②).
  if (KEY_WORDS.test(text)) return { kind: 'message', text, keyLike: true };
  if (SIWE_FIELDS.test(text)) return { kind: 'message', text, signInLike: true };
  return { kind: 'message', text };
}

type Field = { name: string; type: string };
type TypedData = {
  domain?: { name?: string; version?: string; chainId?: unknown; verifyingContract?: string; salt?: string };
  types?: Record<string, Field[]>;
  primaryType?: string;
  message?: Record<string, unknown>;
};

/**
 * The typed data's domain.chainId: 'none' when it names none, 'bad' when it is not a whole number the app can use.
 * A number, or a decimal or hex string, is read (audit H1: a signature for another network is refused before it is
 * shown, and the one signed carries the number checked here). Throws when the JSON cannot be read.
 */
export function typedChainId(json: string): number | 'none' | 'bad' {
  return chainOf(JSON.parse(json) as TypedData);
}

function chainOf(td: TypedData | null | undefined): number | 'none' | 'bad' {
  const v = td?.domain?.chainId;
  return v === undefined ? 'none' : chainNumber(v);
}

/** The network a site's transaction names (its `chainId`), read as a typed data's is; null is none given (audit A4-L44). */
export const txChainId = (v: unknown): number | 'none' | 'bad' => (v === undefined || v === null ? 'none' : chainNumber(v));

function chainNumber(v: unknown): number | 'bad' {
  const n = number(v);
  return n !== null && n > 0n && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : 'bad';
}

/**
 * The network a typed data's domain names by its salt, as Polygon's bridged tokens do (their MetaTransaction's domain
 * has no chainId: the salt is the chain's number as 32 bytes); null when it has none or it is no such number. The
 * router refuses one that names another network the app knows, as it refuses another chainId (audit A2-L47, the
 * owner's decision D112 ① of 2026-12-13). Throws when the JSON cannot be read.
 */
export function typedSaltChain(json: string): number | null {
  const domain = (JSON.parse(json) as TypedData | null)?.domain;
  // Only a domain without a chainId names its network by its salt (review of b81a300), as readTypedData reads it.
  return domain?.chainId === undefined ? saltOf(domain?.salt) : null;
}

function saltOf(v: unknown): number | null {
  if (typeof v !== 'string' || !isHex(v) || v.length !== 66) return null;
  const n = number(v);
  return n !== null && n > 0n && n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : null;
}

/** When something signed ends, in seconds since 1970 (toBig, never below 0); undefined when the data names no end. */
function endOf(v: unknown): bigint | undefined {
  if (v === undefined) return undefined;
  const n = toBig(v as string);
  return n < 0n ? 0n : n;
}

/** Permit2's signature transfers: their deadline is read with toBig, as a Permit's is. */
const PERMIT2_TRANSFERS = new Set(['PermitTransferFrom', 'PermitBatchTransferFrom', 'PermitWitnessTransferFrom', 'PermitBatchWitnessTransferFrom']);

/**
 * What route() reads of typed data, at one parse: its chainId as typedChainId gives it, and 'bad' as well for a
 * deadline written longer than a uint256 (overlong). The sheet reads a deadline with toBig (the other numbers of typed
 * data go through number()), so such a one is refused before anything reads it, as such a transaction value is (audit
 * A2-L18). For every primaryType 'Permit', both deadline and expiry are checked, whatever its form (EIP-2612's or
 * DAI's); for a Permit2 transfer or a ForwardRequest, its deadline; for a Permit2 allowance, its sigDeadline (both
 * shown since audit A4-I27); each in the message as sent. Not narrowed to the one field the sheet
 * reads: the sheet tells the forms apart in the declared message, so a DAI-shaped Permit whose types leave out a key
 * the message carries would then be checked on the wrong field. Throws when the JSON cannot be read.
 */
export function typedChainIdForRoute(json: string): number | 'none' | 'bad' {
  const td = JSON.parse(json) as TypedData | null;
  const m: unknown = td?.message;
  if (m && typeof m === 'object') {
    const { deadline, expiry, sigDeadline } = m as Record<string, unknown>;
    if (td?.primaryType === 'Permit' && (overlong(deadline) || overlong(expiry))) return 'bad';
    if (typeof td?.primaryType === 'string' && (PERMIT2_TRANSFERS.has(td.primaryType) || td.primaryType === 'ForwardRequest') && overlong(deadline)) return 'bad';
    if ((td?.primaryType === 'PermitSingle' || td?.primaryType === 'PermitBatch') && overlong(sigDeadline)) return 'bad';
  }
  return chainOf(td);
}

/** Orders a signature puts up, by their type's name. 'Order' is a name many use (Blur, CoW, 1inch): not said to be an NFT's. */
const ORDER_TYPES: Record<string, { market: string; asset: OrderAsset }> = {
  OrderComponents: { market: 'OpenSea', asset: 'nft' },
  BulkOrder: { market: 'OpenSea', asset: 'nft' },
  Root: { market: 'Blur', asset: 'nft' },
  Maker: { market: 'LooksRare', asset: 'nft' },
  MakerOrder: { market: 'LooksRare', asset: 'nft' },
  ERC721Order: { market: '0x', asset: 'nft' },
  ERC1155Order: { market: '0x', asset: 'nft' },
  LimitOrder: { market: '0x', asset: 'token' },
  RfqOrder: { market: '0x', asset: 'token' },
  Order: { market: msg('注文'), asset: 'any' },
};

/**
 * Permit2's tokens, every one of them. A batch is read whole, never by its first entry alone: a small allowance put
 * first must not hide an unlimited one after it. null when an entry cannot be read (no list, a token that is not an
 * address, an amount that is not a number): the signature is then one whose content is not known.
 */
function permitEntries(list: unknown, ends?: 'expiration'): { entries: PermitEntry[]; last?: bigint } | null {
  const raw = Array.isArray(list) ? list : [list];
  if (!raw.length) return null;
  const entries: PermitEntry[] = [];
  let last: bigint | undefined;
  for (const e of raw) {
    if (!e || typeof e !== 'object') return null;
    const { token, amount, expiration } = e as Record<string, unknown>;
    if (typeof token !== 'string' || !isAddress(token, { strict: false })) return null;
    const n = number(amount);
    if (n === null) return null;
    entries.push({ token: getAddress(token), amount: n });
    if (ends && expiration !== undefined) {
      const x = number(expiration);
      if (x === null) return null;
      if (last === undefined || x > last) last = x;
    }
  }
  return { entries, ...(last !== undefined ? { last } : null) };
}

/** How many tokens a permit is for, each once: a site may ask for one of them in several rows (audit A4-I19). */
export const batchKinds = (d: Extract<Decoded, { kind: 'permit' }>): number => new Set((d.batch ?? [d]).map((e) => e.token)).size;

/**
 * A Permit2 batch whose rows are all of one token is spoken of as that one token (audit A4-I19), for what can move in
 * all: a signature transfer takes every row (`adds`), while in an allowance a row takes the place of the one before it,
 * and the largest is meant. The rows stay in `batch`.
 */
function asOneToken(d: Extract<Decoded, { kind: 'permit' }>, adds: boolean): Extract<Decoded, { kind: 'permit' }> {
  if (!d.batch || batchKinds(d) > 1) return d;
  const amount = d.batch.map((e) => e.amount).reduce((all, x) => (adds ? all + x : x > all ? x : all));
  return { ...d, amount, unlimited: noLimit(amount) };
}

/**
 * How much of each token a signature lets go in all, each token once, by the same rule: every row of it where the signature
 * is used once, else the largest. What the sheet says goes by it, and so do the owner's own amounts (authPolicy.ts) and what
 * is counted for 24 hours: those had added up rows of which the sheet named one.
 */
export function allowedBySignature(d: Extract<Decoded, { kind: 'permit' }>): PermitEntry[] {
  const all = new Map<Address, bigint>();
  for (const { token, amount } of d.batch ?? [d]) {
    const before = all.get(token) ?? 0n;
    all.set(token, d.once ? before + amount : amount > before ? amount : before);
  }
  return [...all].map(([token, amount]) => ({ token, amount }));
}

/**
 * A whole number as typed data carries it (a decimal or hex string, or a number), from 0 to a uint256; null for
 * anything else. A larger one fits no type a site can name, so it can never be signed: it is not shown as if it could
 * (audit A4-H1). A string is read only up to a uint256's 78 digits (64 in hex): BigInt takes time over a longer one,
 * and route() reads the chainId with it (typedChainIdForRoute), before a blocked or busy site is told no (audit A2-L18).
 */
function number(v: unknown): bigint | null {
  let n: bigint;
  if (typeof v === 'bigint') n = v;
  else if (typeof v === 'number' && Number.isSafeInteger(v)) n = BigInt(v);
  else if (typeof v === 'string' && v.length <= 78 && /^(0x[0-9a-fA-F]{1,64}|[0-9]+)$/.test(v)) n = BigInt(v);
  else return null;
  return n >= 0n && n < 2n ** 256n ? n : null;
}

function permit2(found: { entries: PermitEntry[] }, spender: Address, ends: { deadline?: bigint; expiration?: bigint; once?: true }): Extract<Decoded, { kind: 'permit' }> {
  const [first] = found.entries;
  return {
    kind: 'permit',
    token: first.token,
    spender,
    amount: first.amount,
    unlimited: found.entries.some((e) => noLimit(e.amount)),
    ...ends,
    permit2: true,
    ...(found.entries.length > 1 ? { batch: found.entries } : null),
  };
}

/** EIP-3009's fields, in its order: a token hashes exactly these, so any other list is not a send it would honour. */
const EIP3009: Field[] = [
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'validAfter', type: 'uint256' },
  { name: 'validBefore', type: 'uint256' },
  { name: 'nonce', type: 'bytes32' },
];

function sameFields(list: unknown, std: Field[]): boolean {
  return (
    Array.isArray(list) &&
    list.length === std.length &&
    list.every((f, i) => !!f && typeof f === 'object' && (f as Field).name === std[i].name && (f as Field).type === std[i].type)
  );
}

/**
 * EIP-2612's Permit, and DAI's older form: a Permit is read only from exactly these. (Of the tokens that the app lists one
 * hashes another, looked at on chain, 2026-12-25: KP3R, with its numbers written `uint`, which viem does not sign.)
 */
const EIP2612: Field[] = [
  { name: 'owner', type: 'address' },
  { name: 'spender', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint256' },
];
const DAI_PERMIT: Field[] = [
  { name: 'holder', type: 'address' },
  { name: 'spender', type: 'address' },
  { name: 'nonce', type: 'uint256' },
  { name: 'expiry', type: 'uint256' },
  { name: 'allowed', type: 'bool' },
];

/** Permit2's allowance by a signature (PermitHash.sol of Uniswap/permit2), for one token and for several: read from these alone, too. */
const PERMIT2_DETAILS: Field[] = [
  { name: 'token', type: 'address' },
  { name: 'amount', type: 'uint160' },
  { name: 'expiration', type: 'uint48' },
  { name: 'nonce', type: 'uint48' },
];
const permit2Allowance = (details: string): Field[] => [
  { name: 'details', type: details },
  { name: 'spender', type: 'address' },
  { name: 'sigDeadline', type: 'uint256' },
];

/** Its signature transfers. One with a "witness" has one field more, of any name and type. */
const TOKEN_PERMISSIONS: Field[] = [
  { name: 'token', type: 'address' },
  { name: 'amount', type: 'uint256' },
];
const permit2Transfer = (permitted: string): Field[] => [
  { name: 'permitted', type: permitted },
  { name: 'spender', type: 'address' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint256' },
];

/** Polygon's MetaTransaction (executeMetaTransaction). */
const META_TX: Field[] = [
  { name: 'nonce', type: 'uint256' },
  { name: 'from', type: 'address' },
  { name: 'functionSignature', type: 'bytes' },
];
/** OpenZeppelin's MinimalForwarder, and its ERC2771Forwarder (with a deadline). */
const FORWARD: Field[] = [
  { name: 'from', type: 'address' },
  { name: 'to', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'gas', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'data', type: 'bytes' },
];
const FORWARD_2771: Field[] = [...FORWARD.slice(0, 5), { name: 'deadline', type: 'uint48' }, FORWARD[5]];

/**
 * The message as it is signed: only the fields types[primaryType] declares, in nested structs and lists too. viem's
 * hashTypedData hashes these and nothing else, so a key a site puts beside them is not read (audit A2-M3).
 */
export function declaredMessage(types: Record<string, unknown>, primaryType: string, message: unknown): unknown {
  // Each struct's members by name, made once: a long list of members is not gone through again for every entry of a
  // list, which would take time and memory that grow as their product (audit A2-M3).
  const members = new Map<string, Map<string, string>>();
  const read = (type: string, value: unknown): unknown => {
    const fields = Object.hasOwn(types, type) ? types[type] : undefined;
    if (Array.isArray(fields)) {
      if (value === null || value === undefined) return value;
      let named = members.get(type);
      if (!named) {
        const wellFormed = fields.filter((f): f is Field => !!f && typeof f === 'object' && typeof (f as Field).type === 'string');
        // A member is named by its name's text, as viem names it when it hashes and signs: a name sent as ["value"] is
        // the member "value", 5 and "5" are one name, and a missing name is "undefined". One that cannot be made text
        // throws, as it does in viem.
        named = new Map(wellFormed.map((f) => [String(f.name), f.type]));
        // No struct has two members of one name: such a list is not read. Going through each of the two, as viem
        // does when it signs, doubles the time at every level (audit A2-M3).
        if (named.size !== wellFormed.length) throw new Error('A member is declared twice.');
        members.set(type, named);
      }
      // By the value's own keys, each read once: a declared member the value lacks stays out, and reads as it does in
      // the site's message.
      const kept: [string, unknown][] = [];
      // (Words where a struct is declared: of them, too, only what it names is signed; audit A4-J137.)
      for (const key of Object.keys(Object(value))) {
        const member = named.get(key);
        if (member !== undefined) kept.push([key, read(member, (value as Record<string, unknown>)[key])]);
      }
      return Object.fromEntries(kept);
    }
    if (type.endsWith(']') && Array.isArray(value)) return value.map((v) => read(type.slice(0, type.lastIndexOf('[')), v));
    return value;
  };
  return read(primaryType, message);
}

/**
 * Typed data as the site gave it, with its addresses in their right form, for the signature (audit A4-I23). The readers
 * above take an address in capitals or with a letter's case off; the signer refuses it, after the whole sheet and the
 * confirmation. The 20 bytes that are signed are the same. Only what the types declare as an address is written again,
 * by the value's own keys, each read once: a member declared twice is left alone (going through each of the two doubles
 * the time at every level, audit A2-M3), and so is a value that is no address, for the signer to refuse as before.
 * With nothing to write, the very same object comes back.
 */
export function withAddressForm(types: Record<string, unknown>, primaryType: string, message: unknown): unknown {
  const members = new Map<string, Map<string, string | null>>();
  const write = (type: string, value: unknown): unknown => {
    if (type === 'address') return typeof value === 'string' && isAddress(value, { strict: false }) && !isAddress(value) ? getAddress(value) : value;
    if (!value || typeof value !== 'object') return value;
    const fields = Object.hasOwn(types, type) ? types[type] : undefined;
    if (Array.isArray(fields)) {
      let named = members.get(type);
      if (!named) {
        named = new Map();
        for (const f of fields as (Partial<Field> | null)[]) {
          if (!f || typeof f !== 'object' || typeof f.type !== 'string') continue;
          const name = String(f.name);
          named.set(name, named.has(name) ? null : f.type);
        }
        members.set(type, named);
      }
      const given = Object.entries(value);
      const written = given.map(([key, v]): [string, unknown] => {
        const member = named.get(key);
        return [key, member ? write(member, v) : v];
      });
      return written.some(([, v], i) => v !== given[i][1]) ? Object.fromEntries(written) : value;
    }
    if (type.endsWith(']') && Array.isArray(value)) {
      const inner = type.slice(0, type.lastIndexOf('['));
      const written = value.map((v) => write(inner, v));
      return written.some((v, i) => v !== value[i]) ? written : value;
    }
    return value;
  };
  return write(primaryType, message);
}
/** The one address of a domain, as withAddressForm reads it. */
export const DOMAIN_ADDRESS = { EIP712Domain: [{ name: 'verifyingContract', type: 'address' }] };

const addr = (v: unknown): Address | null => (typeof v === 'string' && isAddress(v, { strict: false }) ? getAddress(v) : null);

/**
 * eth_signTypedData_v4 JSON → Permit / Permit2 / a send by signature / marketplace order / other. Data that cannot
 * be read is opaque. `ctx.self`: the account that would sign (a send by signature from anyone else is not read as one).
 */
export function decodeTypedData(json: string | object, ctx?: { self?: string }): Decoded {
  try {
    return readTypedData(json, ctx);
  } catch {
    return { kind: 'raw-message' };
  }
}

function readTypedData(json: string | object, ctx?: { self?: string }): Decoded {
  const td = (typeof json === 'string' ? JSON.parse(json) : json) as TypedData;
  const primaryType = td.primaryType ?? '';
  // Only what is signed is read (audit A2-M3). Without a declared list there is nothing to sign: viem refuses it.
  const msg = (Array.isArray(td.types?.[primaryType]) ? declaredMessage(td.types!, primaryType, td.message ?? {}) : td.message ?? {}) as Record<string, unknown>;
  const contract = td.domain?.verifyingContract && isHex(td.domain.verifyingContract) && td.domain.verifyingContract.length === 42
    ? getAddress(td.domain.verifyingContract)
    : undefined;
  // The network it names: its chainId, or else the one its salt names (D112 ②: the sheet names it).
  const c = number(td.domain?.chainId);
  const salt = td.domain?.chainId === undefined ? saltOf(td.domain?.salt) : null;
  const chain = c !== null && c > 0n && c <= BigInt(Number.MAX_SAFE_INTEGER) ? { chainId: Number(c) } : salt !== null ? { chainId: salt } : null;
  // What the app cannot read: red (riskOf), and confirmed whatever the owner chose (alwaysAsked).
  const unknown = (): Decoded => ({ kind: 'typed-data', primaryType, domainName: td.domain?.name, contract, ...chain });
  // Not the signer's own money: it should not work on chain, but it is not an ordinary request.
  const isAnothers = (from: Address | null) => !!ctx?.self && (!isAddress(ctx.self, { strict: false }) || from !== getAddress(ctx.self));

  // A send made by the signature alone (audit H1). Read only when it is exactly the standard's: any other field list
  // would not be honoured by the token, and is not something the app can say anything about.
  if ((primaryType === 'TransferWithAuthorization' || primaryType === 'ReceiveWithAuthorization') && contract) {
    if (!sameFields(td.types?.[primaryType], EIP3009)) return unknown();
    const from = addr(msg.from);
    const to = addr(msg.to);
    const amount = number(msg.value);
    const after = number(msg.validAfter);
    const before = number(msg.validBefore);
    if (!from || !to || amount === null || after === null || before === null) return unknown();
    if (isAnothers(from)) return unknown();
    return { kind: 'signed-transfer', receive: primaryType === 'ReceiveWithAuthorization', token: contract, from, to, amount, validAfter: after, validBefore: before, ...chain };
  }

  if (primaryType === 'Permit' && msg.spender && contract) {
    // DAI's form has no value: `allowed` gives everything or takes it back, until `expiry` (audit H1: it read as "0 DAI").
    const dai = 'allowed' in msg && !('value' in msg);
    // Read only in the standard's own fields, as the send above is, and of the signer's own money. With any others the token
    // honours no such signature, or it says something that the app knows nothing of: it is then one whose content it cannot
    // tell, and always confirmed (since D27 of 2026-12-25 a Permit with an amount is not).
    if (!sameFields(td.types?.Permit, dai ? DAI_PERMIT : EIP2612)) return unknown();
    if (isAnothers(addr(dai ? msg.holder : msg.owner))) return unknown();
    if (dai && typeof msg.allowed !== 'boolean') return unknown();
    const amount = dai ? (msg.allowed ? 2n ** 256n - 1n : 0n) : number(msg.value);
    // An amount that is not a whole number is not read as nothing (which would be a harmless-looking take-back).
    if (amount === null) return unknown();
    // Until when the signature can be used, not when the allowance ends: DAI's 0 is no limit (audit A4-I27).
    const ends = endOf(dai ? msg.expiry : msg.deadline);
    return {
      kind: 'permit',
      token: contract,
      spender: getAddress(String(msg.spender)),
      amount,
      unlimited: noLimit(amount),
      deadline: dai && ends === 0n ? undefined : ends,
      permit2: false,
      ...(amount === 0n ? { revoke: true as const } : null),
      ...(dai ? { dai: true as const } : null),
      ...chain,
    };
  }
  // Permit2's forms are told by their type's name alone. Others run the same contract at an address of their own
  // (PancakeSwap does), and a site may name any, or none: which one is then carried, for the sheet (audit A4-I21).
  const elsewhere = contract === PERMIT2 ? null : { contract: contract ?? null };
  if ((primaryType === 'PermitSingle' || primaryType === 'PermitBatch') && msg.spender) {
    const found = permitEntries(msg.details, 'expiration');
    if (!found) return { kind: 'raw-message' };
    const ends = { deadline: endOf(msg.sigDeadline), expiration: found.last };
    if (!sameFields(td.types?.[primaryType], permit2Allowance(primaryType === 'PermitBatch' ? 'PermitDetails[]' : 'PermitDetails')) || !sameFields(td.types?.PermitDetails, PERMIT2_DETAILS)) return unknown();
    const revoke = !elsewhere && found.entries.every((e) => e.amount === 0n);
    return { ...asOneToken(permit2(found, getAddress(String(msg.spender)), ends), false), ...(revoke ? { revoke: true as const } : null), ...elsewhere, ...chain };
  }
  // The signature-transfer forms, the ones with a "witness" (an order the signature also stands for) included: the
  // tokens can be taken at once, by whoever holds the signature.
  if (PERMIT2_TRANSFERS.has(primaryType)) {
    const found = permitEntries(msg.permitted);
    if (!found) return { kind: 'raw-message' };
    const [fields, isWitness] = [td.types?.[primaryType], primaryType.includes('Witness')];
    const own = !isWitness ? fields : Array.isArray(fields) && fields.length === 5 ? fields.slice(0, 4) : null;
    if (!msg.spender || !sameFields(own, permit2Transfer(primaryType.includes('Batch') ? 'TokenPermissions[]' : 'TokenPermissions')) || !sameFields(td.types?.TokenPermissions, TOKEN_PERMISSIONS)) return unknown();
    return { ...asOneToken(permit2(found, getAddress(String(msg.spender)), { deadline: endOf(msg.deadline), once: true }), true), ...(isWitness ? { witness: true as const } : null), ...elsewhere, ...chain };
  }
  // Someone else carries out a call in the signer's name (audit H1): always red, with the call read when it can be.
  if (primaryType === 'MetaTransaction' || primaryType === 'ForwardRequest') {
    const fields = td.types?.[primaryType];
    // Each form's own field: a MetaTransaction's functionSignature, a ForwardRequest's data (audit A2-M3).
    const call = primaryType === 'MetaTransaction' ? msg.functionSignature : msg.data;
    const data = typeof call === 'string' ? call : null;
    let target: Address | null = null;
    let value: bigint | null = 0n;
    if (primaryType === 'MetaTransaction' && sameFields(fields, META_TX)) target = contract ?? null;
    if (primaryType === 'ForwardRequest' && (sameFields(fields, FORWARD) || sameFields(fields, FORWARD_2771))) {
      target = addr(msg.to);
      value = number(msg.value);
    }
    if (!target || value === null || data === null || !isHex(data)) return { kind: 'meta-tx', primaryType, contract, target: null, inner: null, ...chain };
    // Bytes of odd length are signed with a 0 put in front (viem's hashTypedData): read as they stand, the call is one
    // digit off. It is left unread, red as ever; whom it goes to is still known (audit A2-L31).
    const inner = data.length % 2 === 0 ? decodeTransaction({ to: target, value, data }, 0, ctx?.self) : null;
    const until = sameFields(fields, FORWARD_2771) ? { deadline: endOf(msg.deadline) } : null;
    return { kind: 'meta-tx', primaryType, contract, target, inner, ...until, ...chain };
  }
  const order = Object.hasOwn(ORDER_TYPES, primaryType) ? ORDER_TYPES[primaryType] : undefined;
  if (order) return { kind: 'order', marketplace: td.domain?.name ?? t(order.market), asset: order.asset };
  return unknown();
}

/**
 * An allowance of 0, which takes back the one before it: the token's own approve, or Uniswap's Permit2's. Not one that adds
 * nothing to what is allowed, nor approve in another form, which may do more (call the spender), nor a contract that only
 * has Permit2's function. Of a contract that is no token, 0 may be the NFT number 0: that is for the caller to know, or
 * marked already (withNumberZero). (What one call of a request gives counts all the same, whatever a later one of it takes
 * back: allowedBeside of lead.ts.)
 */
export const takesBack = (d: Decoded): boolean => d.kind === 'approve' && d.amount === 0n && !d.increase && !d.form && !d.contract && !d.nft0;

/**
 * A request with each operator for all that somebody has (`form`: ERC-777's, ERC-6909's) read as one for the whole
 * collection, where the contract has NFTs (`isNft`): the largest number there is stood in the title as that of one NFT.
 * For the words alone. The same object where there is none.
 */
export function withOperators(d: Decoded, isNft: (contract: Address) => boolean): Decoded {
  if (d.kind === 'approve') return d.form === 'operator' && isNft(d.token) ? { kind: 'approve-all', collection: d.token, operator: d.spender, approved: true, ...(d.selector ? { selector: d.selector } : null) } : d;
  if (d.kind !== 'batch') return d;
  const calls = d.calls.map((c) => withOperators(c, isNft));
  return calls.some((c, i) => c !== d.calls[i]) ? { ...d, calls } : d;
}

/**
 * A request with every allowance of 0 marked (`nft0`) that is at a contract not read as a token: the number of an NFT, for
 * all that the app can tell, whose use somebody gets by it. As a plain take-back it gave nobody anything: who gets it was
 * not among those the sheet compares with the addresses the owner knows, nor the one the question after the swipe names.
 * `isToken`: whether the contract is read as one, on this network or on the one that the call is run on (`on`). (Permit2's
 * own allowances are of tokens alone.) The same object where there is none.
 */
export function withNumberZero(d: Decoded, isToken: (token: Address, on?: There['network']) => boolean): Decoded {
  switch (d.kind) {
    case 'approve':
      return takesBack(d) && d.via !== 'permit2' && !isToken(d.token) ? { ...d, nft0: true } : d;
    case 'batch': {
      const calls = d.calls.map((c) => withNumberZero(c, isToken));
      return calls.some((c, i) => c !== d.calls[i]) ? { ...d, calls } : d;
    }
    case 'meta-tx': {
      const inner = d.inner && withNumberZero(d.inner, isToken);
      return inner === d.inner ? d : { ...d, inner };
    }
    case 'contract-call': {
      const { there } = d;
      const call = there?.call ? withNumberZero(there.call, (token) => isToken(token, there.network)) : null;
      return there && call !== (there.call ?? null) ? { ...d, there: { ...there, call } } : d;
    }
    default:
      return d;
  }
}
type There = NonNullable<Extract<Decoded, { kind: 'contract-call' }>['there']>;

export function riskOf(d: Decoded): Risk {
  switch (d.kind) {
    case 'send-native':
    case 'send-token':
      return 'safe';
    case 'signed-transfer':
      // Its amount and recipient are read and shown, and it asks as any other send does (D27 of 2026-12-25, authPolicy).
      return 'caution';
    case 'message':
      // A sign-in to this site is green; to another, red. Any other text is yellow (D71): a key for the site, or a
      // sign-in to somewhere else, can hide in words. (Exactly 32 bytes is never words: decodeMessage, D102.)
      if (d.signIn) return d.signIn.matches ? 'safe' : 'danger';
      return 'caution';
    case 'approve':
      // (Taken back by Permit2 too: the owner's decision D38 of 2026-12-09, and the comment on a permit's below.)
      return d.unlimited || (d.via === 'permit2' && !takesBack(d)) ? 'danger' : 'caution';
    case 'move':
      return 'danger';
    case 'batch':
      return d.redFlag ? 'danger' : maxRisk('caution', ...d.calls.map(riskOf));
    case 'approve-all':
      return d.approved ? 'danger' : 'safe';
    case 'permit':
      // Taking an allowance back is not shown in red: a red sheet that is fine to swipe teaches that red is fine.
      return d.revoke ? 'caution' : 'danger';
    case 'order':
    case 'raw-message':
    case 'meta-tx':
      return 'danger';
    case 'contract-call':
      return d.tokenShaped || d.redFlag ? 'danger' : 'caution';
    case 'deploy':
      return 'caution';
    case 'typed-data':
      // A typed-data signature the app cannot read may move money on its own (TransferWithAuthorization, a
      // forwarder's request, an order): red, and confirmed whatever the owner chose (alwaysAsked; SCREENS 3-1, audit H1).
      return 'danger';
  }
}

/**
 * "許可する量を自分で決める": the same approve to the same spender, with a
 * new amount. It is written out afresh, by the book: nothing else from the
 * site's data is carried over. Only for a plain approve: an "increase"
 * call adds to what is already allowed, so a number put there would not be
 * the limit the owner means (the sheet does not offer it for those).
 */
export function withApproveAmount(data: Hex, amount: bigint): Hex {
  if (data.slice(0, 10).toLowerCase() !== GRANT.approve) throw new Error('Not an approve call.');
  if (amount < 0n || amount >= 2n ** 256n) throw new Error('Amount out of range.');
  return `${GRANT.approve}${addressWord(data, 0).slice(2).toLowerCase().padStart(64, '0')}${amount.toString(16).padStart(64, '0')}` as Hex;
}
