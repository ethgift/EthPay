/** Words broken over lines, written on one: a space in the break's place, except after Japanese or Chinese. */
export function onOneLine(text: string): string {
  return text.replace(/([\u3000-\u9fff\uff00-\uffef])\n/g, '$1').replace(/\n/g, ' ');
}
