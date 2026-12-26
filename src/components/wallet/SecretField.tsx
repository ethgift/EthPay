import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type TextInputInstance } from 'react-native';

import { TextField } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { secretKeyboard } from '@/wallet/secretKeyboard';

import { SHOWN_ONLY } from './SecretKeys';

type Props = Pick<ComponentProps<typeof TextField>, 'label' | 'invalid' | 'returnKeyType' | 'onSubmitEditing'> & {
  value: string;
  onChangeText: (value: string) => void;
  shown: boolean;
  onToggleShown: () => void;
  /** 「表示」 and 「かくす」 as a screen reader says them. */
  says: { show: string; hide: string };
};

/**
 * Android 12 and below (API 32 and below): the phone's keyboard is a window of its own, which the app's FLAG_SECURE
 * does not reach, so the keys pressed on it can show in a recording, a shared screen or a cast (audit A2-L49).
 */
const keyboardSeen = () => Platform.OS === 'android' && Number(Platform.Version) <= 32;

/**
 * The password of a cloud backup (6-3 and クラウドからの復元). The one secret still typed on the phone's keyboard, where
 * the secret words and a private key never are (D9; SecretKeys.tsx): EthPay's own keys have no かな, ü or signs, and a
 * password with those must open too. Where that keyboard can be seen by others, it is said (audit A4-L26).
 */
export function BackupPasswordField(props: Omit<Props, 'says'>) {
  const t = useTheme();
  const field = <SecretField {...props} says={{ show: tl('パスワードを表示する'), hide: tl('パスワードをかくす') }} />;
  if (!keyboardSeen()) return field;
  return (
    <View style={styles.withNote}>
      {field}
      <Text testID="keyboard-seen" style={[t.type.label, { color: t.colors.warn }]}>
        {tl('画面を共有・録画している間は、打たないでください。打つキーが相手に見えることがあります。')}
      </Text>
    </View>
  );
}

/**
 * One line of something secret, hidden or shown with 「表示」, and typed on the phone's password keyboard, which is asked
 * not to learn it: the password of a cloud backup. Never offered to a password manager.
 *
 * On Android the hidden and the shown field are two inputs, one replacing the other. React Native keeps the kind of
 * keyboard and "hidden" in the same native flags, and setting `secureTextEntry` to false wipes the password keyboard
 * if it happens to be applied last. So the shown input is a new one that never had `secureTextEntry`; focus (and the
 * keyboard) moves over to it, with the cursor at the end.
 */
function SecretField({ shown, ...rest }: Props) {
  const android = Platform.OS === 'android';
  /** Which of the two inputs has the focus: the old one's late blur must not clear the new one's. */
  const [focused, setFocused] = useState<boolean | null>(null);
  return (
    <SecretInput
      key={android && shown ? 'shown' : 'field'}
      {...rest}
      shown={shown}
      secure={shown ? (android ? undefined : false) : true}
      takeFocus={android && focused !== null}
      onFocus={() => setFocused(shown)}
      onBlur={() => setFocused((now) => (now === shown ? null : now))}
    />
  );
}

type InputProps = Props & { secure: boolean | undefined; takeFocus: boolean; onFocus: () => void; onBlur: () => void };

function SecretInput({ shown, onToggleShown, says, secure, takeFocus, value, ...rest }: InputProps) {
  const input = useRef<TextInputInstance>(null);
  // As it was when this input came up; later changes do not matter.
  const [start] = useState(takeFocus ? value.length : null);
  useEffect(() => {
    if (start) input.current?.setSelection(start, start);
  }, [start]);
  return (
    <TextField
      ref={input}
      {...rest}
      value={value}
      autoFocus={start !== null}
      secureTextEntry={secure}
      keyboardType={secretKeyboard(shown)}
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete="off"
      importantForAutofill="no"
      textContentType="none"
      spellCheck={false}
      trailing={<ShowButton shown={shown} says={says} onPress={onToggleShown} />}
    />
  );
}

/** 「表示」, or 「かくす」, at the right end of the field. */
function ShowButton({ shown, says, onPress }: Pick<Props, 'shown' | 'says'> & { onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={shown ? says.hide : says.show} onPress={onPress} hitSlop={8} style={styles.show}>
      <Text style={[t.type.label, { color: t.colors.accent }]}>{shown ? tl('かくす') : tl('表示')}</Text>
    </Pressable>
  );
}

/**
 * A private key, typed on EthPay's own keys (D9) and only shown here: as one line of dots, or with 「表示」 all of it.
 */
export function PrivateKeyField({ value, invalid, shown, onToggleShown, onPress }: Pick<Props, 'value' | 'invalid' | 'shown' | 'onToggleShown'> & { onPress?: () => void }) {
  const t = useTheme();
  const label = tl('秘密鍵');
  return (
    <View>
      {shown ? (
        <WholeKey label={label} value={value} invalid={invalid} />
      ) : (
        <TextField
          {...SHOWN_ONLY}
          onPress={onPress}
          label={label}
          value={value}
          invalid={invalid}
          secureTextEntry
          // Not for a spelling checker or a password manager either.
          autoCorrect={false}
          spellCheck={false}
          autoComplete="off"
          importantForAutofill="no"
          textContentType="none"
          style={styles.besideShow}
        />
      )}
      {/* The same button for both, in the same corner: a screen reader stays on it. */}
      <View style={[styles.corner, { height: t.size.field }]}>
        <ShowButton shown={shown} says={{ show: tl('秘密鍵を表示する'), hide: tl('秘密鍵をかくす') }} onPress={onToggleShown} />
      </View>
    </View>
  );
}

/** A private key's 64 digits, by fours; and the room between two of these groups. */
const FOURS = 16;
const BETWEEN = 8;
/**
 * Larger with the phone's text size only as far as four groups still go on a line of a phone 360 wide: the whole key and
 * the keys under it are in sight together.
 */
const LARGEST = 1.2;

const split = <T,>(all: readonly T[], by: number): T[][] => Array.from({ length: Math.ceil(all.length / by) }, (_, i) => all.slice(i * by, (i + 1) * by));

/**
 * All of a private key, by fours over as many lines as it takes. Whoever types one by hand has to be able to compare
 * each digit with the paper: a wrong one makes another key, as good as the right one, so the app cannot tell.
 *
 * In the look of TextField, and from the start as high as all 64 digits need: the keys below must not move under the
 * finger. A screen reader gets what it gets of a field, the label and the key, and nothing of the pieces.
 */
function WholeKey({ label, value, invalid }: Pick<Props, 'label' | 'value' | 'invalid'>) {
  const t = useTheme();
  // An 0x in front stands by itself.
  const typed: string[] = value.match(/^0x|.{1,4}/gi) ?? [];
  const fours = Array.from({ length: Math.max(FOURS, typed.length) }, (_, i) => typed[i] ?? '');
  const digits = [t.type.num, styles.digits, { color: invalid ? t.colors.danger : t.colors.ink }];
  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityValue={{ text: value }}
      style={[styles.whole, { borderRadius: t.radius.lg, backgroundColor: invalid ? t.colors.dangerSoft : t.colors.surface, boxShadow: t.shadows.soft }]}
    >
      <Text style={[styles.wholeLabel, { color: t.colors.sub }]}>{label}</Text>
      {/* Four groups on a line, or two where there is no room for more: a line is broken between the pairs, never inside one. */}
      {split(split(fours, 2), 2).map((line, l) => (
        <View key={l} style={styles.line}>
          {line.map((pair, p) => (
            <View key={p} style={styles.pair}>
              {pair.map((four, i) => (
                <View key={i}>
                  {/* The room for any four digits: 0 is the widest one. */}
                  <Text numberOfLines={1} maxFontSizeMultiplier={LARGEST} style={[digits, styles.room]}>
                    0000
                  </Text>
                  <Text numberOfLines={1} maxFontSizeMultiplier={LARGEST} style={[digits, styles.four]}>
                    {four}
                  </Text>
                </View>
              ))}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  withNote: { gap: 8 },
  show: { paddingHorizontal: 8, height: 40, justifyContent: 'center' },
  // Where TextField has its small control, and the room it leaves for it.
  corner: { position: 'absolute', right: 10, top: 0, justifyContent: 'center' },
  besideShow: { paddingRight: 86 },
  whole: { width: '100%', paddingHorizontal: 22, paddingBottom: 14 },
  // As TextField's label when it is raised, and as high as the button beside it reaches.
  wholeLabel: { minHeight: 52, paddingTop: 11, paddingRight: 64, fontSize: 12.6, lineHeight: 18, fontWeight: '800' },
  line: { flexDirection: 'row', flexWrap: 'wrap', columnGap: BETWEEN },
  pair: { flexDirection: 'row', columnGap: BETWEEN },
  digits: { fontSize: 20, lineHeight: 28 },
  room: { opacity: 0 },
  // Wider than its room by the space beside it: never cut short by a rounding.
  four: { position: 'absolute', top: 0, left: 0, right: -BETWEEN },
});
