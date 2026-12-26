// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { getAddress, isAddress, type Address } from 'viem';

import { AmountText } from '@/components/motion/AmountText';
import { PressableScale } from '@/components/motion/PressableScale';
import { useShake } from '@/components/motion/useShake';
import { Button, Icon, NumberPad, Slider, TextField } from '@/components/ui';
import { PersonRow } from '@/components/wallet/PersonRow';
import { RecipientNote } from '@/components/wallet/RecipientNote';
import { TokenMark } from '@/components/wallet/TokenMark';
import { nextAmountText } from '@/components/wallet/useAmountInput';
import type { Network } from '@/core/chain/networks';
import type { InputDef } from '@/core/extensions/recipe';
import type { InputValue } from '@/core/extensions/run';
import { looksLikeSecret } from '@/core/extensions/secretLike';
import { amountAt, formatAmount, formatTyped, fractionOf, parseAmount, sliderStep, toDecimalString } from '@/core/tokens/amount';
import { chainFee, fetchBalances, type Balances } from '@/core/tokens/balances';
import { useJsonStore } from '@/store/jsonStore';
import { alpha, lighten, mixRamp, tokenAccent, tokenColor, useTheme } from '@/theme';
import { getClient } from '@/wallet/chainState';
import { clearClipboard } from '@/wallet/clearClipboard';
import { readTokenAgain, useBalanceOf, useTokenFacts } from '@/wallet/extensionState';
import { useKnownAddresses } from '@/wallet/knownRecipients';
import { getContactsStore } from '@/wallet/protectedStores';
import { shownTokens } from '@/wallet/tokenState';

/**
 * The five ready-made input screens an extension is put together from
 * (docs/AI_EXTENSIONS.md 拡張機能の作り方). Each takes the value kept for
 * its step so far and reports what is entered; `null` while there is
 * nothing usable. Everything on them is the app's own: a recipe supplies
 * only the label.
 */
type StepProps<K extends InputDef['kind']> = {
  def: Extract<InputDef, { kind: K }>;
  value: InputValue | undefined;
  onChange: (v: InputValue | null) => void;
};

/** What is typed so far as a number; "1." counts as 1, nothing typed is nothing. */
function typedNumber(text: string, decimals: number): bigint | null {
  return text ? parseAmount(text.replace(/\.$/, ''), decimals) : null;
}

/** The most digits a whole number can have and still fit what a contract takes (2^256 has 78). */
const MAX_DIGITS = 78;

/** The next text of a plain whole number after a key: digits only, as many as a contract can take. */
function nextWholeText(text: string, key: string): string {
  if (!/^\d$/.test(key)) return text;
  if (text === '0') return key;
  return text.length >= MAX_DIGITS ? text : text + key;
}

/**
 * Number pad → a whole number (scaled by the step's decimals, if it has
 * any). A number without decimals may be very long (the number of a
 * proposal, a token's id), so it can also be pasted.
 */
export function NumberStep({ def, value, onChange }: StepProps<'number'>) {
  const t = useTheme();
  const decimals = def.decimals ?? 0;
  const [text, setText] = useState(() => (value?.kind === 'number' ? toDecimalString(value.value, decimals) : ''));
  const [notPasted, setNotPasted] = useState(false);
  // More than a contract can take (it has room for 256 binary digits): said, not silently left unkept.
  const tooLarge = !decimals && text !== '' && BigInt(text) >= 2n ** 256n;
  const push = (next: string) => {
    setText(next);
    setNotPasted(false);
    const v = decimals ? typedNumber(next, decimals) : next && BigInt(next) < 2n ** 256n ? BigInt(next) : null;
    onChange(v === null ? null : { kind: 'number', value: v });
  };
  // Up to fifteen digits are drawn large with separators; a longer number is an id, drawn small and whole.
  const long = !decimals && text.length > 15;
  const shown = text ? formatTyped(text) : '0';
  const size = shown.length > 11 ? 42 : shown.length > 8 ? 52 : 68;
  return (
    <>
      <View style={styles.top} accessibilityLiveRegion="polite">
        {long ? (
          <Text style={[t.type.num, styles.longNumber, { color: tooLarge ? t.colors.danger : t.colors.ink }]} selectable>
            {text}
          </Text>
        ) : (
          <AmountText text={shown} color={text ? t.colors.ink : t.colors.mute} style={{ ...t.type.amount, fontSize: size, lineHeight: size + 6 }} />
        )}
        {decimals ? null : (
          <Button
            label="貼り付ける"
            variant="ghost"
            icon="paste"
            onPress={async () => {
              const digits = (await Clipboard.getStringAsync()).normalize('NFKC').replace(/[\s,_]/g, '');
              if (/^\d{1,78}$/.test(digits)) push(digits.replace(/^0+(?=\d)/, ''));
              else setNotPasted(true);
            }}
          />
        )}
        {tooLarge ? <Text style={[styles.msg, { color: t.colors.danger }]}>大きすぎる数です。コントラクトが受け取れる大きさをこえています。</Text> : null}
        {notPasted ? <Text style={[styles.msg, { color: t.colors.danger }]}>貼り付けられるのは、数字だけです。</Text> : null}
      </View>
      <NumberPad onDigit={(k) => push(decimals ? nextAmountText(text, k, decimals) : nextWholeText(text, k))} onDelete={() => push(text.slice(0, -1))} extraKey={decimals ? 'decimal' : undefined} />
    </>
  );
}

/**
 * Keyboard → text. Never a place for the wallet's secrets: what is typed here ends up public on the chain.
 * `others`: what was typed on this run's other text screens and on earlier runs of any recipe, looked at together
 * with this (a secret typed in pieces, audits L14, A2-L66).
 */
export function TextStep({ def, value, onChange, others = [] }: StepProps<'text'> & { others?: string[] }) {
  const t = useTheme();
  const max = def.maxLength ?? 200;
  const [text, setText] = useState(() => (value?.kind === 'text' ? value.value : ''));
  const [secret, setSecret] = useState(false);
  const change = (next: string) => {
    // A private key or a secret phrase typed or pasted here (alone, or with what was typed before) is dropped at once,
    // from the clipboard too (audit A4-L32).
    if (looksLikeSecret(next) || (others.length > 0 && looksLikeSecret([...others, next].join(' ')))) {
      void clearClipboard();
      setText('');
      setSecret(true);
      onChange(null);
      return;
    }
    const cut = Array.from(next).slice(0, max).join('');
    // The reason stays on the screen while the owner types on: it was shown the moment the text vanished,
    // and one more keystroke should not take it away again.
    setText(cut);
    onChange(cut.trim() ? { kind: 'text', value: cut } : null);
  };
  return (
    <>
      <TextField label={def.label} value={text} onChangeText={change} multiline autoCorrect={false} />
      <Text style={[styles.count, { color: t.colors.sub }]}>
        {Array.from(text).length} / {max}
      </Text>
      {secret ? <Text style={[styles.msg, { color: t.colors.danger }]}>秘密鍵かひみつの言葉のようです。ここには入れません（消しました）。</Text> : null}
      <View style={[styles.note, { backgroundColor: t.colors.accentSoft }]}>
        <Icon name="warning" size={20} color={t.colors.accent} />
        <Text style={[styles.noteText, { color: t.colors.accent }]}>ここに書いたものは、だれでも読めるかたちで残ります。ひみつの言葉や秘密鍵は、ぜったいに入れないでください。</Text>
      </View>
    </>
  );
}

/** Pick one of my tokens on the recipe's chain → its contract. */
export function TokenStep({ value, onChange, network, owner }: StepProps<'token'> & { network: Network; owner: Address }) {
  const t = useTheme();
  const tokens = shownTokens(network.id).filter((x) => x.address && !x.unsure);
  const picked = value?.kind === 'token' ? value.address.toLowerCase() : null;
  const [balances, setBalances] = useState<Balances | null>(null);
  const key = tokens.map((x) => x.id).join(',');
  useEffect(() => {
    let live = true;
    fetchBalances(getClient(network.id), owner, shownTokens(network.id).filter((x) => x.address)).then(
      (b) => live && setBalances(b),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [network.id, owner, key]);
  if (!tokens.length) {
    return <Text style={[styles.msg, { color: t.colors.sub }]}>{network.name} に、登録したトークンがありません。設定の「トークンの管理」から追加できます。</Text>;
  }
  return (
    <View style={{ gap: 10 }} accessibilityRole="radiogroup">
      {tokens.map((token) => {
        const on = token.address!.toLowerCase() === picked;
        const held = balances?.[token.id];
        return (
          <PressableScale
            key={token.id}
            role="radio"
            aria-checked={on}
            accessibilityLabel={token.symbol}
            onPress={() => onChange({ kind: 'token', address: getAddress(token.address!) })}
            style={[styles.tokenRow, { backgroundColor: on ? t.colors.accentSoft : t.colors.surface, boxShadow: on ? t.shadows.none : t.shadows.soft }]}
          >
            <TokenMark token={token} size={44} room={14} />
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={[styles.tokenName, { color: t.colors.ink }]}>{token.symbol}</Text>
              <Text style={[styles.tokenHeld, { color: t.colors.sub }]}>{held === undefined ? '…' : `もっている額 ${formatAmount(held, token.decimals, 6)}`}</Text>
            </View>
            {on ? <Icon name="check" color={t.colors.accent} /> : null}
          </PressableScale>
        );
      })}
    </View>
  );
}

/** Gas kept back when the amount is of the network's own coin: the call itself has to be paid for from the same balance. */
const CALL_GAS_RESERVE = 300_000n;

/**
 * An amount of a token I hold (or of the network's own coin): the number
 * pad, with the slider under what I hold, as when sending. `token` is the
 * contract the amount is of; null for the network's own coin.
 */
export function AmountStep({ value, onChange, network, owner, token }: StepProps<'amount'> & { network: Network; owner: Address; token: Address | null }) {
  const t = useTheme();
  const facts = useTokenFacts(network, token);
  const balance = useBalanceOf(network, owner, token);
  const { style: shakeStyle, shake } = useShake();
  const decimals = facts?.decimals ?? 18;
  // An amount typed for another token (the owner went back and picked again) does not carry over.
  const kept = value?.kind === 'amount' && (value.token?.toLowerCase() ?? null) === (token?.toLowerCase() ?? null) ? value.value : null;
  const [text, setText] = useState(() => (kept !== null && kept > 0n ? toDecimalString(kept, decimals) : ''));
  const [feePerGas, setFeePerGas] = useState<bigint | null>(null);
  useEffect(() => {
    if (value && kept === null) onChange(null);
    // Only when the token changes under an amount already typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  const [feeAttempt, setFeeAttempt] = useState(0);
  useEffect(() => {
    if (token !== null) return;
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    getClient(network.id)
      .estimateFeesPerGas()
      // A fee no chain can charge is no answer either (chainFee, audit A2-L18).
      .then((f) => live && setFeePerGas(chainFee(f.maxFeePerGas, chainFee(f.maxPriorityFeePerGas))))
      // No answer: asked again in a little while (how much must stay for the fee is not known before).
      .catch(() => {
        if (live) again = setTimeout(() => setFeeAttempt((n) => n + 1), 3000);
      });
    return () => {
      live = false;
      clearTimeout(again);
    };
  }, [network.id, token, feeAttempt]);

  // The network's own coin: some of it must stay for the fee, and how much is only known once the fee is.
  const reserve = token === null ? (feePerGas === null ? null : CALL_GAS_RESERVE * feePerGas) : 0n;
  const max = balance === null || reserve === null ? null : balance > reserve ? balance - reserve : 0n;
  const parsed = typedNumber(text, decimals);
  const typed = parsed ?? 0n;
  const over = max !== null && typed > max;
  // More decimals than the token has: not an amount of it.
  const misfit = text !== '' && parsed === null;
  // What is kept for this step is what can be vouched for now: a real amount of a token that was read, not above
  // what is held. Typed before the holding was known, it is kept only once it is, and dropped if it turns out too much.
  const good = facts && max !== null && parsed !== null && parsed > 0n && parsed <= max ? parsed : null;
  useEffect(() => {
    if (good !== kept) onChange(good === null ? null : { kind: 'amount', value: good, token });
    // `onChange` and `token` belong to this step; only what is typed and what is known change here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [good]);

  if (facts === null) {
    return (
      <>
        <Text style={[styles.msg, { color: t.colors.danger }]}>このトークンを読めませんでした。電波のよいところで、もう一度ためしてください。</Text>
        {token ? <Button label="もう一度読む" variant="secondary" icon="reload" onPress={() => readTokenAgain(network, token)} /> : null}
      </>
    );
  }

  const push = (next: string) => {
    setText(next);
    const v = typedNumber(next, decimals);
    if (max !== null && v !== null && v > max) shake();
  };
  const mark = facts?.token ?? { id: `${network.id}:${token ?? 'coin'}`, symbol: facts?.symbol ?? '…' };
  const c = tokenAccent(tokenColor(mark), t.scheme);
  const dark = t.scheme === 'dark';
  const step = max ? sliderStep(max, decimals) : 1n;
  const fraction = max ? fractionOf(typed, max) : 0;
  const percent = Math.round(fraction * 100);
  const shown = text ? formatTyped(text) : '0';
  const size = shown.length > 11 ? 42 : shown.length > 8 ? 52 : 68;
  const pctColor = dark ? lighten(mixRamp(c.ramp, fraction), 0.45) : mixRamp(c.ramp, fraction);
  return (
    <>
      <View style={styles.top}>
        <Animated.View style={shakeStyle} accessibilityLiveRegion="polite">
          <AmountText text={shown} color={over || misfit ? t.colors.danger : text ? t.colors.ink : t.colors.mute} style={{ ...t.type.amount, fontSize: size, lineHeight: size + 6 }} />
        </Animated.View>
        <View style={[styles.pill, { backgroundColor: dark ? alpha(c.main, 0.26) : c.main }]}>
          <Text style={[t.type.num, styles.pillText, { color: dark ? c.light : c.on }]}>{facts?.symbol ?? '…'}</Text>
        </View>
        <Text style={[styles.held, { color: over ? t.colors.danger : t.colors.sub }]}>
          {max === null || !facts
            ? 'もっている額を確かめています'
            : misfit
              ? `小数は ${decimals} けたまでです`
              : over
              ? `足りません（のこり ${formatAmount(max ?? 0n, decimals, 6)}）`
              : `もっている額 ${formatAmount(balance ?? 0n, decimals, 6)}`}
        </Text>
      </View>
      <View style={styles.sliderRow}>
        <View style={{ flex: 1 }}>
          <Slider
            value={fraction}
            ramp={c.ramp}
            accessibilityLabel="もっている額に対する割合で額を決める"
            onChange={(f) => {
              if (max === null) return;
              const v = amountAt(f, max, step);
              push(v === 0n ? '' : toDecimalString(v, decimals));
            }}
          />
        </View>
        <Text style={[t.type.num, styles.pct, { color: percent > 0 ? pctColor : t.colors.sub }]}>{percent}%</Text>
      </View>
      <NumberPad onDigit={(k) => push(nextAmountText(text, k, decimals))} onDelete={() => push(text.slice(0, -1))} extraKey="decimal" tint={c.main} />
    </>
  );
}

/** Why an address is not accepted, or null when it is one. */
function addressProblem(text: string): string | null {
  const s = text.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(s)) return 'アドレスの形になっていません';
  const mixed = s.slice(2) !== s.slice(2).toLowerCase() && s.slice(2) !== s.slice(2).toUpperCase();
  if (mixed && !isAddress(s, { strict: true })) return 'アドレスの大文字・小文字がちがいます';
  if (/^0x0{40}$/.test(s)) return 'このアドレスは使えません';
  return null;
}

/** An address: typed, pasted, or picked from the address book. */
export function AddressStep({ def, value, onChange }: StepProps<'address'>) {
  const t = useTheme();
  const contacts = useJsonStore(getContactsStore());
  const known = useKnownAddresses();
  const [text, setText] = useState(() => (value?.kind === 'address' ? value.address : ''));
  const problem = text.trim() ? addressProblem(text) : null;
  const ok = !!text.trim() && !problem;
  const change = (next: string) => {
    setText(next);
    onChange(next.trim() && !addressProblem(next) ? { kind: 'address', address: getAddress(next.trim()) } : null);
  };
  return (
    <>
      <TextField
        label={def.label}
        value={text}
        onChangeText={change}
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        spellCheck={false}
        keyboardType="visible-password"
        invalid={!!problem && text.trim().length >= 42}
      />
      {/* As under the send screen's recipient (audit M16): a contact's name, an address swap, or not in the address book. */}
      {ok ? (
        <RecipientNote address={getAddress(text.trim())} known={known} />
      ) : problem && text.trim().length >= 42 ? (
        <Text style={[styles.msg, { color: t.colors.danger }]}>{problem}</Text>
      ) : null}
      <Button label="貼り付ける" variant="secondary" icon="paste" onPress={async () => change((await Clipboard.getStringAsync()).trim())} />
      {contacts.length ? (
        <View style={{ gap: 10 }}>
          <Text style={[styles.section, { color: t.colors.sub }]}>アドレス帳</Text>
          {contacts.map((c) => (
            <PersonRow key={c.id} contact={c} onPress={() => change(c.address)} />
          ))}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  // The number sits just above the keys, with the open sky above it (as on the send screen).
  top: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 8, paddingBottom: 6 },
  longNumber: { fontSize: 22, lineHeight: 32, textAlign: 'center' },
  count: { fontSize: 14, fontWeight: '700', textAlign: 'right', marginTop: -8 },
  msg: { fontSize: 16, fontWeight: '800', lineHeight: 24 },
  note: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noteText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  tokenRow: { height: 72, borderRadius: 24, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14 },
  tokenName: { fontSize: 18, fontWeight: '800' },
  tokenHeld: { fontSize: 13, fontWeight: '700' },
  pill: { height: 40, paddingHorizontal: 18, borderRadius: 20, justifyContent: 'center' },
  pillText: { fontSize: 18 },
  held: { fontSize: 15, fontWeight: '700' },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pct: { width: 52, textAlign: 'right', fontSize: 17 },
  section: { fontSize: 15, fontWeight: '800' },
});
