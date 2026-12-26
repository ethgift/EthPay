import { act, fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

/** A button, by its whole name. */
export const pressButton = (name: string) => act(async () => void fireEvent.press(screen.getByRole('button', { name })));

/**
 * Types on EthPay's own keys, the only ones the secret words and a private key are typed on (D9, audit A4-L35). A space
 * takes the word in the field with 「つぎへ」: 'abandon aban' leaves "abandon" in the list and "aban" in the field.
 */
export async function typeOnKeys(text: string) {
  for (const ch of text) await pressButton(ch === ' ' ? 'つぎへ' : ch);
}

/** The field that shows what is typed on them, by its label (other parts of the screen can carry the same one). */
export function shownField(label: string | RegExp) {
  const found = screen.getAllByLabelText(label).filter((n) => n.type === 'TextInput');
  expect(found).toHaveLength(1);
  return found[0];
}

/** The private key as 「表示」 shows it: what a screen reader reads of it, and its groups of four, line by line. */
export function wholeKey() {
  const found = screen.getAllByLabelText('秘密鍵').filter((n) => typeof n.props.accessibilityValue?.text === 'string');
  expect(found).toHaveLength(1);
  const [, ...lines] = found[0].children;
  const texts = lines.map((line) => (typeof line === 'string' ? [] : line.queryAll((n) => n.type === 'Text')));
  const seen = (n: (typeof texts)[number][number]) => StyleSheet.flatten(n.props.style).opacity !== 0;
  return {
    box: found[0],
    read: found[0].props.accessibilityValue.text as string,
    lines: texts.map((line) => line.filter(seen).map((n) => n.props.children as string).filter(Boolean)).filter((line) => line.length),
    /** What keeps the room for the digits that are not there yet, line by line. */
    room: texts.map((line) => line.filter((n) => !seen(n)).map((n) => n.props.children as string)),
  };
}
