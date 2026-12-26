import { useLocales } from 'expo-localization';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { useToast } from '@/components/motion/Toast';
import { Icon } from '@/components/ui';
import { LANGUAGE_NAMES, LANGUAGES, languageForPhone, t as tl, type LanguageChoice } from '@/i18n';
import { useSetting } from '@/store/settings';
import { useTheme } from '@/theme';
import { trySave } from '@/wallet/trySave';

/** The label of the language setting, for the settings row: the language's own name. */
export function languageLabel(choice: LanguageChoice, phone: ReturnType<typeof languageForPhone>): string {
  return choice === 'system' ? tl('スマホにあわせる（{name}）', { name: LANGUAGE_NAMES[phone] }) : LANGUAGE_NAMES[choice];
}

/**
 * 「言語」 (docs/I18N.md): the phone's language (the default), or one of the app's, each written in its own words so
 * anyone can find theirs. The sheet's heading also says "Language" in English unless the app is already in English,
 * for someone who chose a language they cannot read.
 */
export function LanguageSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const toast = useToast();
  const [choice, setChoice] = useSetting('language');
  const phone = languageForPhone(useLocales());
  const heading = tl('言語');
  const choices: LanguageChoice[] = ['system', ...LANGUAGES];
  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel={heading}>
      <View style={{ gap: 10 }}>
        <Text style={[t.type.title, { color: t.colors.ink }]}>{heading === 'Language' ? heading : `${heading} · Language`}</Text>
        {choices.map((c) => {
          const on = c === choice;
          return (
            <Pressable
              key={c}
              role="radio"
              aria-checked={on}
              accessibilityLabel={languageLabel(c, phone)}
              onPress={() => {
                onClose();
                if (c !== choice) void trySave(toast, () => setChoice(c));
              }}
              style={[styles.choice, { backgroundColor: on ? t.colors.accentSoft : t.colors.bg }]}
            >
              <Text style={[styles.label, { color: on ? t.colors.accent : t.colors.ink }]} numberOfLines={1}>
                {languageLabel(c, phone)}
              </Text>
              {on ? <Icon name="check" color={t.colors.accent} /> : null}
            </Pressable>
          );
        })}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  choice: { height: 56, borderRadius: 20, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center' },
  label: { flex: 1, fontSize: 18, fontWeight: '800' },
});
