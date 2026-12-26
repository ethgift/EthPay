import type { Address } from 'viem';

import { currentNetwork, selectableNetworks, type Network, type NetworkId } from '@/core/chain/networks';
import { parsePaymentRequest } from '@/core/payment/eip681';
import type { RecipientCheck } from '@/core/tokens/transfer';
import { majorContracts, majorTokens } from '@/core/tokens/majorList';
import { customToken, findToken, nativeToken, type Token } from '@/core/tokens/registry';
import { t as tl, msg } from '@/i18n';
import { getSettingsStore } from '@/store/settings';

import { sendDraft } from './sendDraft';
import { readTokenInfoChecked } from './tokenInfoCheck';
import { allTokens, checkSendTo, findAnyToken, removedTokens, shownTokens } from './tokenState';
import { saveErrorText } from './trySave';

/** Refused with a message to show; without one, the owner said no to the question (nothing to say). */
export type ApplyResult = { ok: true } | { ok: false; message?: string };

/** A request for another network: the one it asks for, and the one the wallet is on. */
export type SwitchQuestion = { want: Network; current: Network };

/** Why a recipient is refused, as the send screens say it (docs/SCREENS.md 2-3 ①). */
export const RECIPIENT_REASON: Record<Extract<RecipientCheck, { ok: false }>['reason'], string> = {
  format: msg('アドレスの形になっていません'),
  checksum: msg('アドレスの大文字・小文字がちがいます'),
  zero: msg('このアドレスには送れません'),
  'token-contract': msg('通貨そのもののアドレスです。送り先ではありません'),
  self: msg('自分のアドレスです'),
};

/**
 * A scanned or pasted text → the send draft (recipient, currency and, for a
 * request, the amount). The recipient is held to the same checks as a typed
 * one (audit L10): never the sender's own address (`self`, the account in use)
 * nor the contract of any token of that network, hidden or taken off the list
 * included. A request for another supported network is checked first and then
 * asked about (`askSwitch`, audit L29): only a yes moves the wallet to that
 * network; a no changes nothing. The currency is the one asked for, never
 * another (audit M15): a hidden one, a listed one taken off the list, or a
 * token never registered (read from its contract; refused when its symbol and
 * decimals cannot be read, or a public RPC of the network reads them otherwise,
 * audit A2-L33) is offered for this send alone.
 *
 * `reading` is told when a token's contract begins and ends being read (audit A2-L38, D129: the screen shows
 * 「読んでいます…」 and 「やめる」).
 *
 * `still` says whether the screen that asked still wants the answer (audit
 * A2-L38): reading a token's contract, or the owner's answer to the network
 * question, can take long. When it says no by then, nothing is asked, written
 * or switched, and the result is { ok: false } with nothing to say.
 */
export async function applyPaymentText(
  text: string,
  o: { self?: Address; askSwitch: (q: SwitchQuestion) => Promise<boolean>; still?: () => boolean; reading?: (on: boolean) => void },
): Promise<ApplyResult> {
  const req = parsePaymentRequest(text);
  if (!req) return { ok: false, message: tl('EthPay で読めないQRです') };

  const settings = getSettingsStore();
  // (The 'local' chain only while it may be used, audit L36.)
  const current = currentNetwork(settings.get('network'));
  let network: Network = current;
  if (req.chainId && req.chainId !== current.chain.id) {
    const n = selectableNetworks(__DEV__).find((x) => x.chain.id === req.chainId);
    if (!n) return { ok: false, message: tl('このネットワークにはまだ対応していません') };
    network = n;
  }

  const same = (t: Token) => !!req.token && t.address?.toLowerCase() === req.token.toLowerCase();
  let token: Token | undefined = req.token ? allTokens(network.id).find(same) : nativeToken(network.id);
  const registered = !!token;
  let reached = true;
  if (req.token && !token) token = removedTokens(network.id).find(same);
  if (req.token && !token) {
    // Read from its contract, which can take long: said by the screen that asked (`reading`, audit A2-L38, D129).
    o.reading?.(true);
    try {
      token = await readUnlisted(network.id, req.token);
    } catch {
      reached = false;
    } finally {
      o.reading?.(false);
    }
  }
  // Not reached is not "not supported" (audit A4-I80).
  if (!reached) return { ok: false, message: tl('ネットワークにつながりませんでした。電波のよいところで、もう一度ためしてください。') };
  if (!token) return { ok: false, message: tl('この通貨にはまだ対応していません') };
  const to = checkSendTo(network.id, req.to, { self: o.self, asked: token });
  if (!to.ok) return { ok: false, message: to.reason === 'self' || to.reason === 'token-contract' ? tl(RECIPIENT_REASON[to.reason]) : tl('この送り先には送れません') };

  // A late answer, after the asking screen was closed or moved on from, is dropped: never asked about, never written
  // over the send begun since (audit A2-L38).
  const gone = () => !!o.still && !o.still();
  if (network.id !== current.id) {
    if (gone() || !(await o.askSwitch({ want: network, current })) || gone()) return { ok: false };
    // Nothing is awaited between the check above and this write, so no stale request switches the network.
    try {
      settings.set('network', network.id);
    } catch (e) {
      // (The camera would only have asked the same thing again; audit A4-J221.)
      return { ok: false, message: saveErrorText(e) };
    }
  }
  // Every write below comes after this check, with nothing awaited in between (the switch above has its own).
  if (gone()) return { ok: false };
  const offered = shownTokens(network.id).some((t) => t.id === token.id && !t.unsure);
  // Begun in another currency (a JPYC card, and a QR with an address only opens in ETH): said on the amount screen,
  // never silently (audit A2-L10, D127). The currency it opens in is the request's, as before. Read again after going
  // back from there, it is still said to have changed from the one the send was begun in (audit A4-L56). Not when it is
  // the same currency on another network: that was just asked about, and 「JPYC から JPYC に」 says nothing (A4-J199).
  const was = sendDraft.get();
  const begun = was.switched && was.switched.to === was.tokenId ? was.switched.from : was.tokenId;
  sendDraft.set({
    to: to.address,
    tokenId: token.id,
    amount: req.amount ?? null,
    all: undefined,
    requested: req.amount !== undefined,
    asked: offered ? undefined : { token, registered },
    switched: begun && begun !== token.id && !sameCurrency(findAnyToken(begun), token) ? { from: begun, to: token.id } : undefined,
  });
  return { ok: true };
}

/**
 * Whether two tokens are one currency on two networks: both the app's own (JPYC, ETH), or both of the major tokens it
 * ships (AAVE, USDT; audit A4-J209), under the same name there. Never one whose address the app does not carry: it can
 * call itself anything.
 */
function sameCurrency(a: Token | undefined, b: Token): boolean {
  if (!a || a.network === b.network || a.symbol !== b.symbol) return false;
  const name = shippedName(a);
  return !!name && name === shippedName(b);
}

/** What the app's own lists call the token at this address (Polygon's USDC.e calls itself USDC); undefined for one on none. */
function shippedName(t: Token): string | undefined {
  const own = findToken(t.id)?.symbol;
  if (own || !t.address || !majorContracts(t.network).has(t.address.toLowerCase())) return own;
  return majorTokens(t.network).find((m) => m.address.toLowerCase() === t.address?.toLowerCase())?.symbol;
}

/**
 * A token the app does not know, as its contract describes itself: its symbol is only what it calls itself. No
 * picture is looked for (nothing is fetched for a contract the owner has not added). Its symbol and decimals are not
 * one RPC's word (audit A2-L33): when a public RPC of the network reads them otherwise, it is not offered. Fails when
 * the contract could not be asked.
 */
async function readUnlisted(networkId: NetworkId, address: Address): Promise<Token | undefined> {
  const info = await readTokenInfoChecked(networkId, address);
  return info ? customToken(networkId, info.address, info.symbol, info.decimals, { noImage: true }, info.name) : undefined;
}
