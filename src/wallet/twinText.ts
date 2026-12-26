import { namesOf } from '@/core/history/history';
import { TWIN_WINDOW_MS, type Twin } from '@/core/history/twin';
import { formatAmount } from '@/core/tokens/amount';
import { t } from '@/i18n';

import { findAnyToken } from './tokenState';

/**
 * What the notice about paying twice says (recentTwin), on the send screen and on 「お店に支払う」. The words fit whom
 * the earlier payment went to (audit A4-L72): 「このお店」 and 「同じ相手」 only where it is the same one. A signature the
 * shop may still send comes first, what went to this recipient besides below it (audit A4 C328).
 */
export const twinText = (twin: Twin): string => [twin, ...(twin.next ? [twin.next] : [])].map(textOf).join('\n\n');

function textOf(twin: Twin): string {
  const { send, minutes } = twin;
  if (twin.refused) return t('さっきの送金は、接続先に断られました。届いていないか確かめてください。');
  // (Of a token the owner has taken off the list since: as the row kept it, audit A4-J200.)
  const token = namesOf(send, findAnyToken(send.tokenId));
  const paid = { amount: token ? formatAmount(BigInt(send.amount), token.decimals, 4) : '?', symbol: token?.symbol ?? '' };
  if (twin.left !== undefined)
    return twin.other
      ? t('さっき『手数料はお店』で {amount} {symbol} の支払いに署名しました。お店がまだ送れます（あと {n} 分）。同じ買い物なら、2回払うことになります。', { n: twin.left, ...paid })
      : t('このお店に、さっき『手数料はお店』で署名しました。お店がまだ送れます（あと {n} 分）。いま払い直すと、2 回払うことになるかもしれません。', { n: twin.left });
  if (twin.other) return t('さっき『手数料はお店』で {amount} {symbol} を払いました（{n}分前）。同じ買い物なら、2回払うことになります。', { n: minutes, ...paid });
  const when = whenOf(minutes, token ? paid : null);
  if (minutes < TWIN_WINDOW_MS / 60_000) return t('同じ相手に先ほど送金しています。\n{when}\nよろしいですか？', { when });
  // Longer ago (audit A4, J29): a signature the site may still use, or a send that is still out (recentTwin).
  return send.kind === 'signed' ? t('同じ相手に送金しています。\n{when}\nよろしいですか？', { when }) : t('同じ相手への送金が、まだ終わっていません。\n{when}\nよろしいですか？', { when });
}

/** How long ago, with what was paid where it is known: in minutes under an hour, in hours under a day, else in days. */
function whenOf(minutes: number, paid: { amount: string; symbol: string } | null): string {
  if (minutes < 60) return paid ? t('（{n}分前、{amount} {symbol}）', { n: minutes, ...paid }) : t('（{n}分前）', { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return paid ? t('（{n}時間前、{amount} {symbol}）', { n: hours, ...paid }) : t('（{n}時間前）', { n: hours });
  const n = Math.floor(hours / 24);
  return paid ? t('（{n}日前、{amount} {symbol}）', { n, ...paid }) : t('（{n}日前）', { n });
}
