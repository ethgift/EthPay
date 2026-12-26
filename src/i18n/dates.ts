/**
 * Dates and times in the app's language. Japanese keeps the forms the screens have always had (「12月24日」); the
 * other languages take theirs from Intl.
 */
import { language, localeTag } from './index';

const two = (n: number) => String(n).padStart(2, '0');

/** Empty for what is no date, such as a number no clock gives in a saved row: Intl throws, and the screen went with it (audit A4-J249). */
function intl(d: Date, options: Intl.DateTimeFormatOptions): string {
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(localeTag(), options).format(d);
}

/** 「12月24日」 / "Dec 24". */
export function formatMonthDay(at: number | Date): string {
  const d = new Date(at);
  return language() === 'ja' ? `${d.getMonth() + 1}月${d.getDate()}日` : intl(d, { month: 'short', day: 'numeric' }); // i18n: skip
}

/** 「2026年12月24日」 / "Dec 24, 2026". */
export function formatDate(at: number | Date): string {
  const d = new Date(at);
  return language() === 'ja' ? `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日` : intl(d, { year: 'numeric', month: 'short', day: 'numeric' }); // i18n: skip
}

/** 「21:05」 (hours as they are, minutes in two digits; `padHours` gives 「09:05」), 24-hour in every language. */
export function formatTime(at: number | Date, padHours = false): string {
  const d = new Date(at);
  return `${padHours ? two(d.getHours()) : d.getHours()}:${two(d.getMinutes())}`;
}

/** 「12月24日 21:00」 / "Dec 24, 21:00". */
export function formatMonthDayTime(at: number | Date): string {
  const d = new Date(at);
  return language() === 'ja' ? `${formatMonthDay(d)} ${formatTime(d, true)}` : `${formatMonthDay(d)}, ${formatTime(d, true)}`;
}

/** 「2026年12月24日 21:00」 / "Dec 24, 2026, 21:00". */
export function formatDateTime(at: number | Date): string {
  const d = new Date(at);
  return language() === 'ja' ? `${formatDate(d)} ${formatTime(d, true)}` : `${formatDate(d)}, ${formatTime(d, true)}`;
}
