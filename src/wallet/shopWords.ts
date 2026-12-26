import type { Kind } from '@/core/shop/contract/chain';
import { t } from '@/i18n';
import { formatDate, formatMonthDay, formatTime } from '@/i18n/dates';

/** Words the screens of a contract shop share. */

export const shortAddress = (a: string) => t('{start}・・・{end}', { start: a.slice(0, 6), end: a.slice(-4) });

/** A day, from chain time (seconds). */
export function dayText(seconds: number): string {
  return formatDate(seconds * 1000);
}

/** A day and the time of day, from chain time (seconds). */
export function dayTimeText(seconds: number): string {
  const d = new Date(seconds * 1000);
  return `${formatMonthDay(d)} ${formatTime(d)}`;
}

/** A kind of coupon in a few words: whether it can be handed on, and until when it lasts. */
export function kindFacts(k: Kind): string {
  if (k.expiresAt) return k.transferable ? t('人に渡せる・{date}まで', { date: dayText(k.expiresAt) }) : t('人に渡せない・{date}まで', { date: dayText(k.expiresAt) });
  return k.transferable ? t('人に渡せる・期限なし') : t('人に渡せない・期限なし');
}
