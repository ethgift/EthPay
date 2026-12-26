import * as Clipboard from 'expo-clipboard';
import { Stack, useIsFocused, usePreventRemove, useRouter } from 'expo-router';
import { Fragment, useEffect, useRef, useState, type ComponentRef } from 'react';
import { AppState, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { useShake } from '@/components/motion/useShake';
import { QrScanner } from '@/components/scan/QrScanner';
import { Button, sayOnIphone, Screen, SCREEN_GAP, Segmented, TextField, type ScreenHandle } from '@/components/ui';
import { Sensitive } from '@/components/ui/Sensitive';
import { A11yBlocked } from '@/components/wallet/A11yBlocked';
import { CautionNote } from '@/components/wallet/CautionNote';
import { PrivateKeyField } from '@/components/wallet/SecretField';
import { SecretKeys, SHOWN_ONLY } from '@/components/wallet/SecretKeys';
import { bytesToHex } from '@/core/crypto/hex';
import { safeClockNow, type Stamp } from '@/core/guard/clock';
import { useProtectedSurface } from '@/core/guard/protect';
import { gap } from '@/core/guard/stamp';
import { parsePaymentRequest } from '@/core/payment/eip681';
import { checkPrivateKey } from '@/core/wallet/derive';
import { checkMnemonic, isWord, splitWords, suggestWords } from '@/core/wallet/mnemonic';
import { wipe } from '@/core/wallet/wipe';
import { t as tl, tr } from '@/i18n';
import { defaultSettings } from '@/store/settings';
import { fonts, space, useTheme } from '@/theme';
import { serviceNames, useA11yGuard, useStrictGuard } from '@/wallet/a11yGuard';
import { cloudStore } from '@/wallet/cloudBackup';
import { addWalletErrorText } from '@/wallet/addWalletError';
import { clearClipboard } from '@/wallet/clearClipboard';
import { importDraft } from '@/wallet/importDraft';
import { IMPORT_WARNING } from '@/wallet/importWarning';
import { autoLockSeconds } from '@/wallet/lockSettings';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { useWallet } from '@/wallet/WalletProvider';

type Mode = 'words' | 'key';

/**
 * 6-4 ウォレットの読み込み: the secret phrase one word at a time (with
 * suggestions, or a paste of the whole phrase, or of 24 words in two
 * halves), or a private key. On every phone both are typed on EthPay's own
 * keys, never on the phone's keyboard, which can be another company's app
 * (the owner's decision D9 of 2026-12-24, audit A4-L35). The fields only show
 * what is typed, so the phone's own paste menu does not reach them:
 * 「貼り付ける」 is always there, and the clipboard is cleared after it so the
 * secret does not linger there.
 *
 * A private key can also be read from a QR code, the way other wallets
 * show one (the key as text, with or without 0x): 「QRを読む」 puts the
 * camera over this screen. It is a part of this screen and not the
 * scanner's own route, so the key is never handed from screen to screen,
 * and it works on the first run too, before there is a wallet to unlock.
 */
export default function ImportScreen() {
  // Out of screenshots, recordings and the app switcher while a secret is typed here (audit L4), the keys too.
  useProtectedSurface('import');
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const authorize = useAuthorize();
  // The words go into the labels only for someone who listens to the screen (audit R2-M1).
  const guard = useA11yGuard();
  const listening = guard.assistOn;
  // While a service the app does not know is on, nothing secret is taken here, and what was typed is let go (R2-M1).
  const strict = useStrictGuard();
  const [mode, setMode] = useState<Mode>('words');
  const [count, setCount] = useState<12 | 24>(12);
  const [words, setWords] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [keyInput, setKeyInput] = useState('');
  /** The private key is shown as dots unless the owner asks to see it. */
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Index of an entered word being retyped (tapped in the list), else null. */
  const [editing, setEditing] = useState<number | null>(null);
  /** The camera is up, looking for a private key's QR code. */
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  /** The camera reports a code many times while it is in view: the key is taken once. */
  const scanTaken = useRef(false);
  /** The PIN is asked for, or the wallet is being saved. */
  const [busy, setBusy] = useState(false);
  /** Going back with something typed is asked about: the back key, or a swipe from the edge, where the keys begin, is easily made. */
  const [leaving, setLeaving] = useState<'no' | 'asked' | 'yes'>('no');
  const { style: shakeStyle, shake } = useShake();
  /**
   * The field, the keys under it and what is said there. On most phones the keys are below what is seen of the screen
   * when it opens, and the list of words is below them: a tap on the field, a word taken up again and something said
   * bring them into sight (`look` goes up), once they are laid out.
   */
  const typing = useRef<ComponentRef<typeof View>>(null);
  const screen = useRef<ScreenHandle>(null);
  const [look, setLook] = useState(0);
  const showTyping = () => setLook((n) => n + 1);
  useEffect(() => {
    if (look) screen.current?.show(typing.current);
  }, [look]);

  /**
   * Words that were put in and not taken stay on the clipboard for the button (J63). Emptied all the same once a phrase
   * is taken, typed or pasted, or the screen goes: the app says that it keeps none there (audit A4-J77). When the app is
   * left too, and never later: what is copied in another app then is not what was put in here (audit A4-J92).
   */
  const leftThere = useRef(false);
  const emptyAll = () => {
    leftThere.current = false;
    return clearClipboard();
  };
  const emptyLeft = () => {
    if (!leftThere.current) return;
    void emptyAll();
  };

  /** Nothing of what was typed stays here: it was taken in, or the app was left for too long. */
  const letGo = () => {
    setWords([]);
    setInput('');
    setKeyInput('');
    setShowKey(false);
    setEditing(null);
    setError(null);
    setLeaving('no');
  };

  // Away from the app: the key goes back to dots. Away for longer than the auto-lock time (or with the clock set
  // back meanwhile), what was typed is let go; a short time away keeps it, for the paper fetched from a drawer (D51).
  // The time away is also measured on the clock nobody can set, as the auto-lock is (D93): the phone's clock set
  // while away, or a time that cannot be told, lets it go too. At the first run the auto-lock has no wallet to lock,
  // so only this lets it go (audit A2-L26), after the time of a new phone, as the setup itself (audit A4-J181).
  const firstRun = wallet.status === 'new';
  useEffect(() => {
    let leftAt = 0;
    let left: Stamp | 'unknown' | null = null;
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') {
        emptyLeft();
        setShowKey(false);
        if (!leftAt) leftAt = Date.now();
        if (!left) left = safeClockNow() ?? 'unknown';
      } else if (next === 'active' && leftAt) {
        const away = Date.now() - leftAt;
        leftAt = 0;
        const from = left;
        left = null;
        const back = safeClockNow();
        const g = from && from !== 'unknown' && back ? gap(from, back) : null;
        const limit = (firstRun ? defaultSettings.autoLockSeconds : autoLockSeconds()) * 1000;
        if (away < 0 || away >= limit || !g || g.moved || g.ms >= limit) letGo();
      }
    });
    return () => {
      sub.remove();
      emptyLeft();
    };
    // emptyLeft works by its ref alone, letGo by what sets the state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstRun]);

  // When the strict guard comes on, what was typed is let go at once (state kept from the render before).
  const [wasStrict, setWasStrict] = useState(strict);
  if (strict !== wasStrict) {
    setWasStrict(strict);
    if (strict) {
      letGo();
      setScanning(false);
    }
  }
  // The first run starts over (D107): the screen goes, with what was typed.
  const [round, setRound] = useState(wallet.setupRound);
  if (wallet.setupRound !== round) {
    setRound(wallet.setupRound);
    letGo();
  }

  // Held back only while it is the screen in view: one that came over it can take it away with itself.
  const focused = useIsFocused();
  usePreventRemove(focused && (words.length > 0 || !!keyInput) && leaving !== 'yes', () => setLeaving('asked'));
  // The wallet is in. The next draw, with the guard off.
  const [added, setAdded] = useState(false);
  useEffect(() => {
    if (added) router.dismissTo('/manage/wallets');
  }, [added, router]);

  const done = words.length === count;
  const position = editing ?? words.length;
  const number = Math.min(position + 1, count);
  const showField = !done || editing !== null;
  const suggestions = showField ? suggestWords(input, 3) : [];
  // No word starts so: said at once, as nothing else would tell why 「つぎへ」 cannot be pressed.
  const noWord = mode === 'words' && showField && !!input && !suggestions.length && !error;
  useEffect(() => {
    if (noWord) sayOnIphone(tl('この言葉は使えません'));
  }, [noWord]);
  /** Which word it is now, for whoever listens to the screen: the number stands far from what was pressed. Android says it by itself. */
  const sayNumber = (i: number) => sayOnIphone(tl('{n}番目の言葉', { n: i + 1 }));

  const fail = (message: string) => {
    setError(message);
    sayOnIphone(message);
    shake();
    showTyping();
  };

  const finishWords = (all: string[]) => {
    const r = checkMnemonic(all.join(' '));
    if (r.ok) {
      emptyLeft();
      importDraft.set(r.mnemonic);
      letGo();
      // First run and "add a wallet" use separate routes; see src/app/manage/import.tsx.
      router.push(wallet.status === 'new' ? '/pick-address' : '/manage/pick-address');
      return;
    }
    if (r.reason === 'unknown-word' && r.badIndex !== undefined) return wrongWord(r.badIndex, all);
    // The checksum cannot say which word is wrong; the list below lets the
    // owner compare and fix them.
    setEditing(null);
    setInput('');
    const wrong = tl('どこかの言葉がちがいます。下の一覧をタップして直せます');
    // They may be the first half of 24: where the switch is, by the words on it (audit A4-L134).
    fail(all.length === 12 ? `${wrong}\n${tl('24語の時は、「{button}」を押して切り替えてください。', { button: tl('{n}語', { n: 12 }) })}` : wrong);
  };

  /** A whole phrase put in at once, 12 or 24 words: the switch goes with it, and it is checked. */
  const takePhrase = (all: string[]) => {
    setEditing(null);
    setCount(all.length === 24 ? 24 : 12);
    setWords(all);
    finishWords(all);
  };

  /**
   * Twelve words put in at once with the switch at 24: one half of them. Never a phrase of their own, as one first half
   * in sixteen passes for one and opens another, empty wallet (audit A4-L134). The phone's paste menu, which put in one
   * half after the other, does not come up over a field that only shows what is typed (D9).
   */
  const takeHalf = (half: string[]) => {
    const all = withHalf(words, half);
    if (all.length === 24) return takePhrase(all);
    const wrong = all.findIndex((w) => !isWord(w));
    if (wrong >= 0) return wrongWord(wrong, all);
    setEditing(null);
    setWords(all);
    setInput('');
    setError(null);
  };

  const startEdit = (i: number, list = words) => {
    setEditing(i);
    setInput(list[i] ?? '');
    setError(null);
    showTyping();
  };

  /** One of the words put in is none: told which, and taken up again. */
  const wrongWord = (i: number, all: string[]) => {
    setWords(all);
    startEdit(i, all);
    fail(tl('{n}番目の言葉がちがいます', { n: i + 1 }));
  };

  /** Puts a finished word after the others, or a retyped one back in its place, and checks the phrase once it is complete. */
  const addWord = (w: string) => {
    const next = editing === null ? [...words, w] : words.map((old, j) => (j === editing ? w : old));
    setError(null);
    setWords(next);
    setEditing(null);
    setInput('');
    if (next.length === count) finishWords(next);
  };

  /** The keys: a letter on the word, or one taken back. At its start the word before comes back, but not by holding the key down. */
  const wordKeys = {
    onKey: (ch: string) => {
      setInput((w) => w + ch);
      setError(null);
    },
    onDelete: (held: boolean) => {
      setError(null);
      if (input) return setInput((w) => w.slice(0, -1));
      if (held || editing !== null || !words.length) return;
      setInput(words[words.length - 1]);
      setWords(words.slice(0, -1));
      sayNumber(words.length - 1);
    },
  };
  const keyKeys = {
    onKey: (ch: string) => {
      setKeyInput((k) => k + ch);
      setError(null);
    },
    onDelete: () => {
      setKeyInput((k) => k.slice(0, -1));
      setError(null);
    },
  };

  /**
   * Goes on with the key if the text is one. Typed or pasted, it stays in the field until it is taken in: a PIN not given
   * does not cost 64 digits. What the camera read is kept nowhere; it can be read again.
   */
  const takeKey = (raw: string, by: 'hand' | 'camera' = 'hand') => {
    const r = checkPrivateKey(raw);
    if (!r.ok) return false;
    const pending = { kind: 'privateKey' as const, hex: bytesToHex(r.key), address: r.address };
    wipe(r.key);
    emptyLeft();
    if (by === 'hand') setKeyInput(pending.hex);
    void proceed(pending);
    return true;
  };

  const loadKey = (raw: string) => {
    if (!takeKey(raw)) fail(tl('秘密鍵の形がちがいます'));
  };

  const openScan = () => {
    scanTaken.current = false;
    setScanMessage(null);
    setError(null);
    setScanning(true);
  };

  /** What the camera read. Only ever says what kind of code it was: the text itself is shown and kept nowhere. */
  const onKeyQr = (text: string) => {
    if (scanTaken.current) return;
    if (takeKey(text, 'camera')) {
      scanTaken.current = true;
      setScanning(false);
      return;
    }
    setScanMessage(parsePaymentRequest(text) ? tl('これはアドレスのQRです。\n秘密鍵のQRを読んでください') : tl('秘密鍵のQRではありません'));
  };

  // Android's back key closes the camera first, not the whole screen.
  useEffect(() => {
    if (!scanning) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setScanning(false);
      return true;
    });
    return () => sub.remove();
  }, [scanning]);

  const proceed = async (p: Parameters<typeof wallet.startImport>[0]) => {
    if (wallet.status === 'new') {
      wallet.startImport(p);
      letGo();
      router.push('/pin-setup');
      return;
    }
    // A key put in while unlocked could be someone else's, shown as the owner's own (audit R2-M3): the PIN first,
    // with the warning about a key somebody gave read before it (R2-L9).
    const warning = p.kind === 'privateKey' ? IMPORT_WARNING.key : IMPORT_WARNING.words;
    setBusy(true);
    try {
      if (!(await authorize(authPrompts.walletImport, 'wallet.add', { warning }))) return;
      await wallet.addWallet(p);
      letGo();
      setAdded(true);
    } catch (e) {
      fail(addWalletErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  /** Why nothing of what was copied is taken as words, or null: no whole phrase, nor one word and a field for it. */
  const notWords = (all: string[]) => {
    if ([12, 24].includes(all.length)) return null;
    if (all.length !== 1 || !showField) return tl('12語か24語をまとめて貼り付けてください');
    // No word begins so. It is not shown either: it can be a private key, which would stand there in clear.
    return suggestWords(all[0], 1).length ? null : tl('この言葉は使えません');
  };

  const paste = async () => {
    const text = await Clipboard.getStringAsync();
    if (!text) return;
    const all = mode === 'key' ? [] : splitWords(text);
    const refused = mode === 'key' ? null : notWords(all);
    if (refused) {
      // It stays there for the next press (J63).
      leftThere.current = true;
      return fail(refused);
    }
    // Clear it straight away: a secret should not stay on the clipboard.
    await emptyAll();
    if (mode === 'key') return loadKey(text);
    if (all.length === 12 && count === 24) return takeHalf(all);
    if (all.length > 1) return takePhrase(all);
    setInput(all[0]);
    setError(null);
  };

  /** What is wrong. Over the keys it has a line that is always there: below them it is out of sight on a small phone, and moves them. */
  const said = error ?? (noWord ? tl('この言葉は使えません') : null);
  // All of a private key is in. Nothing in it tells a wrong character, as the last of the secret words does: the owner
  // wants that said, in few words and small (the decision D25 of 2026-12-25).
  const keyIn = mode === 'key' && !said && /^(0x)?[0-9a-f]{64}$/i.test(keyInput);
  useEffect(() => {
    if (keyIn) sayOnIphone(tl('1文字違っても別のアドレスになります。'));
  }, [keyIn]);
  const overKeys = mode === 'key' || showField;
  const saidText = said ? (
    // Larger with the phone's text size only as far as that line has room for it.
    <Text maxFontSizeMultiplier={overKeys ? 1.4 : undefined} style={[t.type.bodyBold, styles.said, { color: t.colors.danger }]} accessibilityLiveRegion="polite">
      {said}
    </Text>
  ) : null;

  if (strict) return <A11yBlocked title={tl('いまは読み込めません')} names={serviceNames(guard.untrusted)} />;

  return (
    <View style={{ flex: 1 }}>
      {/* With the camera up, a swipe from the edge must not take the whole screen away; nor one over the keys, ever (iOS 26). */}
      <Stack.Screen options={{ gestureEnabled: !scanning, fullScreenGestureEnabled: false }} />
      <View style={{ flex: 1 }} accessibilityElementsHidden={scanning} importantForAccessibility={scanning ? 'no-hide-descendants' : 'auto'}>
        {/* Only accessibility tools may read what is typed here (Android 14+; audit R2-M1). */}
        <Sensitive style={{ flex: 1 }}>
          <Screen
            back
            scroll
            handle={screen}
            footer={
              <>
                {mode === 'words' ? (
                  <Button label={tl('言葉を貼り付ける')} variant="secondary" icon="paste" onPress={paste} />
                ) : (
                  <View style={styles.pair}>
                    <Button label={tl('貼り付ける')} variant="secondary" icon="paste" style={styles.half} onPress={paste} />
                    <Button label={tl('QRを読む')} variant="secondary" icon="scan" style={styles.half} onPress={openScan} />
                  </View>
                )}
                {mode === 'key' ? (
                  <Button label={tl('読み込む')} trailingIcon="arrowRight" disabled={!keyInput || busy} onPress={() => loadKey(keyInput)} />
                ) : done && editing === null ? (
                  <Button label={tl('読み込む')} trailingIcon="arrowRight" onPress={() => finishWords(words)} />
                ) : (
                  <Button label={tl('つぎへ')} trailingIcon="arrowRight" disabled={!isWord(input)} onPress={() => addWord(input)} />
                )}
              </>
            }
          >
            <Segmented<Mode>
              accessibilityLabel={tl('読み込み方法')}
              value={mode}
              onChange={(m) => {
                setMode(m);
                setError(null);
              }}
              options={[
                { value: 'words', label: tl('ひみつの言葉') },
                { value: 'key', label: tl('秘密鍵') },
              ]}
            />

            {mode === 'words' ? (
              <>
                <Text style={[styles.lead, { color: t.colors.ink }]}>{tl('ひみつの言葉（シードフレーズ）を\n入力してください')}</Text>
                {/* Before anything is put in: words somebody gave are theirs too (audit R2-L9). */}
                <CautionNote testID="import-warning" text={IMPORT_WARNING.words} />
                {/* The other way in: the backup this app saved in the owner's own cloud (6-3). */}
                {cloudStore() ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => router.push(wallet.status === 'new' ? '/cloud-restore' : '/manage/cloud-restore')}
                    hitSlop={8}
                    style={styles.cloudLink}
                  >
                    <Text style={[t.type.label, { color: t.colors.accent }]}>{tl('クラウドのバックアップから戻す')}</Text>
                  </Pressable>
                ) : null}
                <View style={styles.numberRow}>
                  {/* Read as one. The switch beside it is not in it, or VoiceOver would never come to the switch. */}
                  <View style={styles.numberBox} accessible accessibilityLabel={tl('{n}番目の言葉', { n: number })} accessibilityLiveRegion="polite">
                    {/* The room for the widest number there is, seen by nobody. A 10 can need a second line where an 11 does
                        not, and the keys below must not move from word to word. */}
                    <View aria-hidden style={[styles.number, styles.unseen]}>
                      <WordNumber n={count === 12 ? 10 : 20} />
                    </View>
                    <View style={[styles.number, StyleSheet.absoluteFill]}>
                      <WordNumber n={number} />
                    </View>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={count === 12 ? tl('24語に切り替える') : tl('12語に切り替える')}
                    onPress={() => {
                      const next = count === 12 ? 24 : 12;
                      // What stands in the field stays for its word alone: not for the next one, nor for later where no field is left.
                      if (editing !== null || words.length >= next) setInput('');
                      setEditing(null);
                      setCount(next);
                      setError(null);
                      setWords(words.slice(0, next));
                    }}
                    style={[styles.countToggle, { backgroundColor: t.colors.surface }]}
                  >
                    <Text style={[t.type.label, { color: t.colors.accent }]}>{tl('{n}語', { n: count })}</Text>
                  </Pressable>
                </View>
                <View style={styles.progress} aria-hidden>
                  {Array.from({ length: count }, (_, i) => (
                    <View
                      key={i}
                      style={[
                        styles.bar,
                        {
                          backgroundColor:
                            i === position ? t.colors.ink : i < words.length ? t.colors.accent : t.colors.mute,
                        },
                      ]}
                    />
                  ))}
                </View>
                <View ref={typing} style={styles.typing}>
                  {showField ? (
                    <>
                      <Animated.View style={shakeStyle}>
                        {/* A tap on a field that cannot be typed into: the iPhone gives it to the field, Android to what is around it. */}
                        <Pressable accessible={false} focusable={false} onPress={showTyping}>
                          <TextField
                            {...SHOWN_ONLY}
                            onPress={showTyping}
                            // Which word it is stands above, large, and once (the owner's decision D25 of 2026-12-25).
                            labelAbove
                            label={tl('{n}番目の言葉', { n: position + 1 })}
                            value={input}
                            // Not for a spelling checker or a password manager either.
                            autoCorrect={false}
                            spellCheck={false}
                            autoComplete="off"
                            importantForAutofill="no"
                            invalid={!!said}
                          />
                        </Pressable>
                      </Animated.View>
                      {/* One line that is always there: the keys must not move under the finger as the suggestions come and go. */}
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chips} contentContainerStyle={[styles.chipRow, !!said && styles.asWide]}>
                        {saidText ??
                          suggestions.map((w, k) => (
                            <Pressable
                              key={w}
                              accessibilityRole="button"
                              accessibilityLabel={listening ? w : tl('{n}番目の候補', { n: k + 1 })}
                              onPress={() => addWord(w)}
                              style={[styles.chip, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
                            >
                              <Text maxFontSizeMultiplier={2} style={[styles.chipText, { color: t.colors.accent }]}>
                                {w}
                              </Text>
                            </Pressable>
                          ))}
                      </ScrollView>
                      <SecretKeys kind="letters" {...wordKeys} />
                    </>
                  ) : (
                    saidText
                  )}
                </View>
                {words.length ? (
                  <View style={styles.grid} role="list" aria-label={tl('入れた言葉')}>
                    {rowsOf3(words).map((row, r) => (
                      <View key={r} style={styles.row}>
                        {row.map((w, c) => {
                          const i = r * 3 + c;
                          const on = i === editing;
                          const bad = !isWord(w);
                          return (
                            <Pressable
                              key={i}
                              accessibilityRole="button"
                              accessibilityLabel={listening ? tl('{n}番目 {word} を入れ直す', { n: i + 1, word: w }) : tl('{n}番目の言葉を入れ直す', { n: i + 1 })}
                              accessibilityState={{ selected: on }}
                              onPress={() => {
                                startEdit(i);
                                sayNumber(i);
                              }}
                              style={[
                                styles.word,
                                {
                                  backgroundColor: on ? t.colors.accentSoft : bad ? t.colors.dangerSoft : t.colors.surface,
                                  boxShadow: t.shadows.soft,
                                },
                              ]}
                            >
                              <Text style={[styles.n, { color: bad ? t.colors.danger : t.colors.accent }]}>{i + 1}</Text>
                              <Text style={[styles.w, { color: bad ? t.colors.danger : t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit>
                                {w}
                              </Text>
                            </Pressable>
                          );
                        })}
                        {/* Keep the last row's cells the same width. */}
                        {Array.from({ length: 3 - row.length }, (_, k) => (
                          <View key={`gap${k}`} style={styles.wordGap} />
                        ))}
                      </View>
                    ))}
                  </View>
                ) : null}
              </>
            ) : (
              <>
                <Text style={[t.type.h1, { color: t.colors.ink }]} accessibilityRole="header">
                  {tl('秘密鍵を\n入れてください')}
                </Text>
                {/* Before the key is put in: a key somebody gave is theirs too (audit R2-L9). */}
                <CautionNote testID="import-warning" text={IMPORT_WARNING.key} />
                <View ref={typing}>
                  <Pressable accessible={false} focusable={false} onPress={showTyping}>
                    <PrivateKeyField
                      onPress={showTyping}
                      value={keyInput}
                      invalid={!!error}
                      shown={showKey}
                      onToggleShown={() => {
                        setShowKey((v) => !v);
                        // Shown, the key takes more lines, and the keys under it go down by as much.
                        showTyping();
                      }}
                    />
                  </Pressable>
                  <View style={styles.saidRoom}>
                    {saidText}
                    {keyIn ? (
                      <Text maxFontSizeMultiplier={1.4} style={[t.type.caption, { color: t.colors.danger }]} accessibilityLiveRegion="polite">
                        {tl('1文字違っても別のアドレスになります。')}
                      </Text>
                    ) : null}
                  </View>
                  <SecretKeys kind="hex" {...keyKeys} />
                </View>
                {/* The one sign of a fake scanner on a web page (audit R2-M2, D58). */}
                <Text style={[t.type.caption, { color: t.colors.sub }]}>{tl('EthPay がブラウザの中で秘密鍵の QR を求めることはありません。')}</Text>
              </>
            )}

          </Screen>
        </Sensitive>
      </View>
      {scanning ? (
        <Animated.View accessibilityViewIsModal entering={FadeIn.duration(160)} exiting={FadeOut.duration(160)} style={StyleSheet.absoluteFill}>
          <QrScanner title={tl('秘密鍵のQRを枠に入れる')} message={scanMessage} onRead={onKeyQr} onClose={() => setScanning(false)} />
        </Animated.View>
      ) : null}
      <BottomSheet
        visible={leaving === 'asked'}
        onClose={() => setLeaving('no')}
        onClosed={() => {
          if (leaving === 'yes') router.back();
        }}
        accessibilityLabel={tl('入力をやめますか？')}
      >
        <View style={styles.leaving}>
          <Text style={[t.type.h1, { color: t.colors.ink }]} accessibilityRole="header">
            {tl('入力をやめますか？')}
          </Text>
          <Text style={[t.type.body, { color: t.colors.ink }]}>{tl('ここまで入れたものは消えます。')}</Text>
          <Button label={tl('入力を続ける')} onPress={() => setLeaving('no')} />
          <Button label={tl('消して戻る')} variant="secondary" onPress={() => setLeaving('yes')} />
        </View>
      </BottomSheet>
    </View>
  );
}

/** The number of a word, large, and the words beside it, in the order the language puts them. */
function WordNumber({ n }: { n: number }) {
  const t = useTheme();
  return tr('{n}番目の言葉', { n: <Text style={[styles.num, { color: t.colors.accent }]}>{n}</Text> }).map((piece, k) => (
    <Fragment key={k}>{typeof piece === 'string' ? <Text style={[t.type.h1, { color: t.colors.ink }]}>{piece}</Text> : piece}</Fragment>
  ));
}

/**
 * The words that are in once these twelve are put in too, with the switch at 24. A half that is there already, with
 * mistakes or not all of it yet, is replaced in its own place, and the other half stays. After a first half comes the
 * second one. Otherwise they are a first half, in place of all that was there: at the start, and after 24 words that did
 * not fit together when one of the halves comes once more as it was (they were put in the wrong way round).
 */
function withHalf(words: string[], half: string[]): string[] {
  const first = words.slice(0, 12);
  const second = words.slice(12);
  // The same but for words that are none; or half of what is there is in these twelve too, wherever it stands (a word left
  // out moves all after it). Each word counts once: in a phrase made for tests both halves are one word over and over.
  const isAgain = (part: string[]) =>
    part.every((w, i) => w === half[i] || !isWord(w)) || new Set(half.filter((w) => part.includes(w))).size >= part.length / 2;
  if (words.length < 12) return half;
  if (words.length === 24 && [first, second].some((part) => part.join() === half.join())) return half;
  if (isAgain(first)) return [...half, ...second];
  // (True with nothing of a second half in yet.)
  return isAgain(second) ? [...first, ...half] : half;
}

/** A suggestion's height, and the room above and below it for its shadow. */
const CHIP = 48;
const CHIPS_ROOM = 14;

function rowsOf3<T>(items: T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 3) rows.push(items.slice(i, i + 3));
  return rows;
}

const styles = StyleSheet.create({
  cloudLink: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  // Two ways to bring a private key in, side by side over the main button.
  pair: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
  lead: { fontSize: 18, fontWeight: '800', lineHeight: 29 },
  numberRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  numberBox: { flex: 1 },
  // Broken over lines where a large text size leaves no room beside the switch, which stays on the screen.
  number: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', alignContent: 'center', columnGap: 10 },
  unseen: { opacity: 0 },
  num: { fontSize: 76, fontFamily: fonts.numeric },
  countToggle: { minHeight: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: 'center', alignSelf: 'center' },
  progress: { flexDirection: 'row', gap: 5 },
  bar: { flex: 1, height: 8, borderRadius: 4 },
  // The same room between its parts as the screen gives its own.
  typing: { gap: SCREEN_GAP },
  // As wide as the screen, and higher than the suggestions by the room around them, so that their shadow is not cut off.
  chips: { marginHorizontal: -space.screen, marginVertical: -CHIPS_ROOM },
  chipRow: { minHeight: CHIP + 2 * CHIPS_ROOM, paddingHorizontal: space.screen, alignItems: 'center', gap: 10 },
  // What is said there goes on over a second line, not out of the screen.
  asWide: { width: '100%' },
  said: { flexShrink: 1 },
  // Between a private key and the keys, whether something is said there or not.
  saidRoom: { minHeight: 36, justifyContent: 'center' },
  chip: { height: CHIP, paddingHorizontal: 20, borderRadius: CHIP / 2, justifyContent: 'center' },
  chipText: { fontSize: 18, fontWeight: '700' },
  grid: { gap: 10, marginTop: 8 },
  row: { flexDirection: 'row', gap: 10 },
  word: { flex: 1, minHeight: 58, borderRadius: 18, paddingVertical: 6, paddingHorizontal: 12, justifyContent: 'center', gap: 2 },
  wordGap: { flex: 1 },
  n: { fontSize: 12, fontWeight: '800' },
  w: { fontSize: 17, fontWeight: '800' },
  leaving: { gap: SCREEN_GAP },
});
