import { t } from '@/i18n';
import { formatMonthDay, formatMonthDayTime, formatTime } from '@/i18n/dates';

/** "いつ送ったか" in plain words, for the recent-send rows on Home. */
export function sentAgo(at: number, now = Date.now()): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return t('たった今送りました');
  if (min < 60) return t('{n}分前に送りました', { n: min });
  const today = new Date(now);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (at >= startOfToday) return t('{n}時間前に送りました', { n: Math.floor(min / 60) });
  if (at >= startOfToday - 86_400_000) return t('きのう送りました');
  return t('{date}に送りました', { date: formatMonthDay(at) });
}

/** "14:05" or "あした 9:30", for when a limit frees up again. */
export function clockTime(at: number, now = Date.now()): string {
  const d = new Date(at);
  const hm = formatTime(d);
  const sameDay = new Date(now).toDateString() === d.toDateString();
  return sameDay ? hm : t('あした {time}', { time: hm });
}

/** "12月24日 21:00": a day and a time, as a site's timer or notice is dated in settings. */
export function monthDayTime(at: number): string {
  return formatMonthDayTime(at);
}
