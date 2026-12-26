import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { erc20Abi, isAddressEqual, type Address, type Hex } from 'viem';

import { getNetwork, type Network } from '@/core/chain/networks';
import { addSend, keptName } from '@/core/history/history';
import { isSponsoredChain, MAINNET_CHAIN_ID, SEPOLIA_CHAIN_ID } from '@/core/sponsored/calibur';
import { confirmAccount, leftovers, NotPayable, readAccount, type AccountRead } from '@/core/sponsored/account';
import { NO_CLEANUP, paymentBatch, signDeadline, type Order } from '@/core/sponsored/payment';
import { encodeSponsoredAnswer, type SponsorRequest } from '@/core/sponsored/qr';
import { signPayment } from '@/core/sponsored/sign';
import { formatAmount } from '@/core/tokens/amount';
import type { Token } from '@/core/tokens/registry';
import { msg, t } from '@/i18n';

import { useAuthorize } from './authorizeContext';
import { getClient, getHistoryStore } from './chainState';
import { mustAuthorize, type ConfirmProof } from './humanCheck';
import { opinions } from './opinions';
import { signerPrompt } from './requestFlow';
import { handoff } from './shopChain';
import { needsAuthNow, sentAt } from './spending';
import { allTokens } from './tokenState';
import { trustedNow } from './unlockClock';
import { useWallet } from './WalletProvider';
import { rememberAnswer, useWatchState, watchSigned } from './sponsoredWatch';

/**
 * お店のレジの「手数料はお店」 (docs/EIP7702.md §8), the customer's side: the register's QR names a token, an amount and
 * the shop. The wallet reads the account, signs one payment (with, the first time, the delegation to Calibur v1.0.0)
 * and shows the answer as a QR for the register to read. The register sends it and pays the fee; nothing is sent from
 * here. The delegation is part of the payment's signature: the customer is asked nothing else about it (the owner's
 * decision of 2026-12-12). An account with keys, allowances or an entry point left by an earlier use of Calibur is not
 * paid from this way (audit A3B-M2, D153): it pays with the ordinary QR, and can remove them first with a transaction
 * of its own (「残った鍵を消す」, leftoverRemoval.ts).
 */

/** The register's QR, on its way from the scanner to the payment screen: the order, and the register's name when it carried one. */
export const sponsorDraft = handoff<SponsorRequest>();
export function useSponsorDraft(): SponsorRequest | null {
  return useSyncExternalStore(sponsorDraft.subscribe, sponsorDraft.get, sponsorDraft.get);
}

export type SponsoredRefusal =
  /** The token is not one the wallet lists on Ethereum. */
  | 'token'
  /** The QR is for this very account. */
  | 'self'
  | 'balance'
  /** The account is a contract: it cannot sign for itself. */
  | 'contract'
  /** The code at Calibur's address is not the code that was checked. */
  | 'delegate-code'
  /** More keys or allowances were left than one transaction removes. */
  | 'too-many'
  /** Keys, allowances or an entry point were left by an earlier use of Calibur (D153): 「残った鍵を消す」 first. */
  | 'leftovers'
  | 'offline';

export const SPONSORED_REFUSAL_TEXT: Record<SponsoredRefusal, string> = {
  token: msg('このお支払いのトークンが、ウォレットのトークンにありません。'),
  self: msg('このアカウントあてのお支払いです。'),
  balance: msg('残高が足りません。'),
  contract: msg('このアカウントでは、手数料をお店が払う支払いはできません。'),
  'delegate-code': msg('いまは、手数料をお店が払う支払いができません。'),
  'too-many': msg('このアカウントには、前にほかのアプリで足された鍵や許しが多く残っていて、手数料をお店が払う支払いができません。'),
  leftovers: msg('このアカウントには、前にほかのアプリで足された鍵や設定が残っているため、手数料をお店が払う支払いはできません。'),
  offline: msg('ネットワークにつながりませんでした。電波のよいところで、もう一度ためしてください。'),
};

export type SponsoredReady = { network: Network; token: Token; read: AccountRead; balance: bigint; amountText: string };
export type SponsoredCheck =
  | { kind: 'loading' }
  /**
   * `removable` (reason 'leftovers' only): whether 「残った鍵を消す」 can be offered. Not when no endpoint would search the
   * account's events back to Calibur's first block (read.spenders null): every public RPC refuses that range, on Sepolia
   * and on mainnet (seen 2026-12-16), and the removal is never sent without it, so the button could only fail. The
   * customer is told to ask for the ordinary QR, as for any refusal. An own endpoint that searches that far keeps it.
   */
  | { kind: 'refused'; reason: SponsoredRefusal; removable?: boolean }
  | { kind: 'ready'; ready: SponsoredReady };

/**
 * A signature that lives longer than this is not said to live ten minutes (audit A4-I31): the register's own bound for
 * how far a deadline may be (core/sponsored/submit.ts), which leaves room for a phone's clock that is a little slow.
 */
const LONG_MS = 12 * 60_000;

export type SponsoredPhase =
  | { kind: 'idle' }
  | { kind: 'signing' }
  /**
   * Signed: the answer is up for the register to read, until the deadline on the chain's clock. `long`: that is clearly
   * more than ten minutes away, so the screen says until when (audit A4-I31).
   */
  | { kind: 'answer'; text: string; deadline: bigint; digest: Hex; long?: true }
  /** Its time is over, and it is not known yet whether the shop was paid (audit A4-L84). */
  | { kind: 'checking' }
  /** Paid: the shop's deposit of this amount was found (D156). */
  | { kind: 'done'; hash: Hex }
  /** The signature was used up, but no deposit to this shop of this amount was found (D156, audit A3B-L4). */
  | { kind: 'gone' }
  /** Its time ran out before the shop used it. `digest`: which signature this says it of (audit A4-I182). */
  | { kind: 'expired'; digest: Hex; unsettled?: true }
  | { kind: 'failed' };

/** The sentence the customer signs to: 「1000JPYCの支払いを許可する署名です。」 (the owner's decision of 2026-12-12). */
export const signText = (amountText: string, symbol: string) => t('{amount}{symbol}の支払いを許可する署名です。', { amount: amountText, symbol });

/**
 * The account that pays, where the screen and the question after the swipe name it (audit A4-I89, as audit R2-L5 for a
 * site's request): only in a wallet with two or more addresses, where another could have been meant. Null otherwise.
 */
export function namedPayer<A extends { name: string; address: Address }>(account: A | null | undefined, accounts: readonly unknown[]): A | null {
  return account && accounts.length > 1 ? account : null;
}

/** The warnings the screen shows about a payment (D157, D155): its shop looks like a known address, or it may be a second payment. */
export type PayWarnings = { lookalike?: boolean; twin?: boolean };

/**
 * What Face ID or the PIN is asked with: the sentence, led by the account that pays where it is named, and before all
 * by what the screen warns of, in a few words (audit A4, C267): a phone's own prompt may cut the end of a long line.
 */
export function signQuestion(amountText: string, symbol: string, payer: { name: string; address: string } | null, warn: PayWarnings = {}): string {
  const sentence = signText(amountText, symbol);
  const named = payer ? signerPrompt(payer, sentence) : sentence;
  const twice = warn.twin ? t('2回払いかもしれません。{question}', { question: named }) : named;
  return warn.lookalike ? t('似たアドレスに注意。{question}', { question: twice }) : twice;
}

/** The app's own network for a chain of 「手数料はお店」 (never one the user added): null for any other chain. */
export function sponsoredNetwork(chainId: number): Network | null {
  if (!isSponsoredChain(chainId)) return null;
  const network = chainId === MAINNET_CHAIN_ID ? getNetwork('ethereum') : chainId === SEPOLIA_CHAIN_ID ? getNetwork('sepolia') : null;
  return network && network.chain.id === chainId ? network : null;
}

async function check(order: Order, account: Address): Promise<SponsoredCheck> {
  const network = sponsoredNetwork(order.chainId);
  if (!network) return { kind: 'refused', reason: 'offline' };
  if (isAddressEqual(order.shop, account)) return { kind: 'refused', reason: 'self' };
  const token = allTokens(network.id).find((x) => x.address && isAddressEqual(x.address, order.token));
  if (!token) return { kind: 'refused', reason: 'token' };
  const client = getClient(network.id);
  try {
    const [read, balance] = await Promise.all([
      readAccount(client, account, { logClients: opinions(network) }),
      client.readContract({ address: order.token, abi: erc20Abi, functionName: 'balanceOf', args: [account] }),
    ]);
    if (read.tooMany) return { kind: 'refused', reason: 'too-many' };
    // Never with leftovers (D153): the holder of a leftover key could use the delegation in the answer first.
    if (leftovers(read)) return { kind: 'refused', reason: 'leftovers', removable: read.spenders !== null };
    if (balance < order.amount) return { kind: 'refused', reason: 'balance' };
    return { kind: 'ready', ready: { network, token, read, balance, amountText: formatAmount(order.amount, token.decimals, token.decimals) } };
  } catch (e) {
    if (e instanceof NotPayable) return { kind: 'refused', reason: e.reason === 'read' ? 'offline' : e.reason };
    return { kind: 'refused', reason: 'offline' };
  }
}

/**
 * Keeps the signature in the send history: it counts toward 送金認証の設定 from now, used or not (as an
 * EIP-3009 signature does, audit H1). Not listed among sends: once the payment is in a block, its transaction takes
 * its place there. Throws when it cannot be written: the answer is then not shown (audit A4-L40).
 */
function recordSigned(order: SponsorRequest, token: Token, from: Address, digest: Hex, seq: bigint, deadline: bigint, block: bigint): void {
  getHistoryStore().update((l) =>
    l.some((x) => x.hash === digest)
      ? l
      : addSend(l, {
          hash: digest,
          network: token.network,
          tokenId: token.id,
          from,
          to: order.shop,
          amount: order.amount.toString(),
          ...sentAt(),
          status: 'confirmed',
          kind: 'signed',
          ...keptName(token),
          sponsored: { seq: seq.toString(), deadline: deadline.toString(), block: block.toString(), ...(order.name ? { name: order.name } : null) },
        }),
  );
}

/** One payment whose fee the shop pays, for the register's QR `order`, from `account`. */
export function useSponsoredPay(order: SponsorRequest | null, account: { id: string; address: Address; name: string } | null | undefined) {
  const wallet = useWallet();
  const authorize = useAuthorize();
  const payer = namedPayer(account, wallet.accounts.accounts);
  const key = order && account ? `${order.chainId}:${order.token}:${order.amount}:${order.shop}:${account.address}` : null;
  const [got, setGot] = useState<{ key: string; check: SponsoredCheck } | null>(null);
  const [at, setAt] = useState<{ key: string; phase: SponsoredPhase } | null>(null);
  const checked: SponsoredCheck = got && got.key === key ? got.check : { kind: 'loading' };
  const raw: SponsoredPhase = at && at.key === key ? at.phase : { kind: 'idle' };
  const busy = useRef(false);

  useEffect(() => {
    if (!key || !order || !account) return;
    let on = true;
    void check(order, account.address).then((c) => on && setGot({ key, check: c }));
    return () => {
      on = false;
    };
    // `key` stands for the order and the payer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  /**
   * `warn`: the warnings the screen shows (D157, D155): with any, Face ID or the PIN whatever the amount, as on the
   * ordinary send screen, and the question says which.
   */
  const pay = useCallback(
    async (proof?: ConfirmProof, warn: PayWarnings = {}): Promise<void> => {
      if (busy.current || !order || !account || !key) return;
      busy.current = true;
      const setPhase = (p: SponsoredPhase) => setAt({ key, phase: p });
      try {
        setPhase({ kind: 'signing' });
        // Read again just before signing: the sequence number, the keys and the domain are the chain's of this moment.
        const c = await check(order, account.address);
        setGot({ key, check: c });
        if (c.kind !== 'ready') return setPhase({ kind: 'idle' });
        const { network, token, read, amountText } = c.ready;
        const offline = () => {
          setGot({ key, check: { kind: 'refused', reason: 'offline' } });
          setPhase({ kind: 'idle' });
        };
        // The phone's clock bounds the deadline (A3B-L2): one that was set since the unlock is not taken.
        if (!trustedNow()) return offline();
        // A delegation is signed only on what other endpoints say too: the code, the keys, the entry point (A3B-L3).
        if (read.delegation.kind !== 'calibur' && !(await confirmAccount(opinions(network), account.address, read))) return offline();
        // 送金認証の設定, as for any send.
        const ask = needsAuthNow({ tokenId: token.id, to: order.shop, amount: order.amount }) || !!warn.lookalike || !!warn.twin;
        if (mustAuthorize(ask, proof) && !(await authorize(signQuestion(amountText, token.symbol, payer, warn), undefined, { high: ask }))) return setPhase({ kind: 'idle' });
        const client = getClient(network.id);
        // Ten minutes on the chain's clock, not the phone's; its block taken as no later than the phone's clock + an hour.
        const [block, txCount] = await Promise.all([client.getBlock(), read.delegation.kind === 'calibur' ? Promise.resolve(null) : client.getTransactionCount({ address: account.address, blockTag: 'pending' })]);
        const phone = trustedNow();
        if (!phone) return offline();
        const deadline = signDeadline(block.timestamp, phone.wall);
        // Nothing is ever removed in a payment (D153): check() refused an account with leftovers.
        const cleanup = NO_CLEANUP;
        const batch = paymentBatch({ account: account.address, order, seq: read.seq, deadline, cleanup });
        const s = await wallet.withSigningKey(account.id, (k) => signPayment(k, { account: account.address, order, domain: read.domain, batch, read: cleanup, delegateNonce: txCount }));
        recordSigned(order, token, account.address, s.digest, read.seq, deadline, block.number);
        // Watched until it is used or runs out, whatever screen is open (D155 3).
        watchSigned({ order, token, from: account.address, digest: s.digest, seq: read.seq, deadline, block: block.number });
        const text = encodeSponsoredAnswer({ chainId: order.chainId, from: account.address, nonce: batch.nonce, deadline, signature: s.signature, cleanup, ...(s.authorization ? { authorization: s.authorization } : null) });
        // Kept while it may be used, to be opened again from the home screen (2026-12-16).
        rememberAnswer(s.digest, text);
        setPhase({ kind: 'answer', text, deadline, digest: s.digest, ...(Number(deadline) * 1000 - phone.wall > LONG_MS ? { long: true as const } : null) });
      } catch {
        setPhase({ kind: 'failed' });
      } finally {
        busy.current = false;
      }
    },
    [account, authorize, key, order, payer, wallet],
  );

  // While the answer is up: what its watch says (sponsoredWatch, which goes on after this screen is closed).
  const watched = useWatchState(raw.kind === 'answer' ? raw.digest : null);
  const phase: SponsoredPhase =
    raw.kind !== 'answer' || watched.kind === 'waiting' ? raw : watched.kind === 'expired' ? { ...watched, digest: raw.digest } : watched;

  const again = useCallback(() => {
    if (!key) return;
    setAt({ key, phase: { kind: 'idle' } });
  }, [key]);

  return { check: checked, phase, pay, again };
}
