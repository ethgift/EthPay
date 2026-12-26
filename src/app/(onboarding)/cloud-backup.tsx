import { usePreventRemove, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { DoneRing } from '@/components/motion/DoneRing';
import { useToast } from '@/components/motion/Toast';
import { useShake } from '@/components/motion/useShake';
import { BackButton, Button, Screen, StepBar } from '@/components/ui';
import { Sensitive } from '@/components/ui/Sensitive';
import { A11yBlocked } from '@/components/wallet/A11yBlocked';
import { BackupPasswordField } from '@/components/wallet/SecretField';
import { CautionNote } from '@/components/wallet/CautionNote';
import { CloudDoneNotes } from '@/components/wallet/CloudDoneNotes';
import { originOf } from '@/core/accounts/accounts';
import { backupPasswordLevel, checkBackupPassword, GOOD_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, type PasswordLevel } from '@/core/backup/cloudBackup';
import { CloudError } from '@/core/backup/cloudStore';
import { monotonicNow } from '@/core/guard/clock';
import { useProtectedSurface } from '@/core/guard/protect';
import { msg, t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { serviceNames, useA11yGuard, useStrictGuard } from '@/wallet/a11yGuard';
import { useAuthorize } from '@/wallet/AuthProvider';
import { canChooseCloudAccount, chooseCloudAccount, CLOUD_NAME, cloudAccount, cloudErrorLine, cloudKind, cloudStore, cloudUnusableText, forgetCloudAccount, saveCloudBackup } from '@/wallet/cloudBackup';
import { cloudOutcome } from '@/wallet/cloudOutcome';
import { lockCount } from '@/wallet/lockSignal';
import { trySave } from '@/wallet/trySave';
import { useBackupTarget, useWallet } from '@/wallet/WalletProvider';

/** `gate`: before the owner has said yes; no password is taken yet. */
type Step = 'gate' | 'password' | 'repeat' | 'working' | 'done';

const ELSEWHERE = msg('別のアカウントに保存する');

/** How long a password being chosen stays with nothing done (ms). */
const HELD_MS = 60_000;
/** How long the owner's yes holds on this screen (ms), as the one for the words does (D48). */
const YES_MS = 10 * 60_000;

/**
 * 6-3 クラウドに保存: the secret phrase, encrypted on the phone with a password the owner makes up here, saved in
 * the owner's own cloud (iCloud on an iPhone, Google Drive on Android). The password is typed twice, is neither kept
 * nor sent, and nobody can bring it back: said before the save.
 *
 * The owner says yes (パスワード認証, unless it was just given) before a password can be chosen, as for the paper: with
 * the question at the end, someone who had the phone for a minute could choose a password of their own and leave only
 * the question to the owner (audit A4-L2). For the same reason what was typed is let go, and the question asked again,
 * when the app is left, after HELD_MS with nothing typed, or when the yes no longer holds. The yes given here is for
 * this screen only: it does not open the words (「紙に書く」 asks again). Once the save has begun, leaving does not count:
 * Google's own sheet, the first time, puts the app behind it. If the wallet locks meanwhile, this screen is gone: how the
 * save ended is then said on the home screen after the unlock (audit A4-L24).
 *
 * The words are read when the owner presses save, and are not shown. 「保存しました」 is said once the cloud has the file
 * and it was read back the same, with the Google account it went to. Not the owner's, or not the one meant: another one
 * is picked there and the save done again, from the password on (audit A4-L22).
 */
export default function CloudBackupScreen() {
  // The password is as good as the words once the file is out: out of screenshots and recordings while typed. Not the
  // keys of the phone's keyboard on Android 12 and below, which is said there (BackupPasswordField; audit A4-L26).
  useProtectedSurface('import');
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const authorize = useAuthorize();
  const toast = useToast();
  // The phrase this screen was opened for. Kept, as on backup-method.tsx: a save begun here before, and left, lets the
  // target go when it ends, and the save pressed here then did nothing and said nothing (audit A4-L6).
  const target = useBackupTarget();
  const [walletId, setWalletId] = useState(target);
  if (!walletId && target) setWalletId(target);
  const strict = useStrictGuard();
  const guard = useA11yGuard();
  const kind = cloudKind();
  const cloud = tl(CLOUD_NAME[kind]);
  const usable = cloudStore() !== null;
  const [step, setStep] = useState<Step>(() => (walletId && wallet.hasWordsGrant(walletId) ? 'password' : 'gate'));
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A plain line that is not an error: Google's sheet was closed, so nothing was saved. */
  const [note, setNote] = useState<string | null>(null);
  /** The account the backup went to, when the cloud says it. */
  const [where, setWhere] = useState<string | null>(null);
  /** The account was picked anew for this save, on the last screen. `kept`: it is known to be another one, so what was saved before stays where it is. */
  const [again, setAgain] = useState<{ kept: boolean } | null>(null);
  /** An earlier backup is still in the cloud beside the new one. */
  const [oldLeft, setOldLeft] = useState(false);
  const { style: shakeStyle, shake } = useShake();
  const alive = useRef(true);
  /** Going back while it is being saved is asked about, once (C312): it goes on without this screen. */
  const [leaving, setLeaving] = useState<'no' | 'asked' | 'yes'>('no');
  const leftByChoice = useRef(false);
  usePreventRemove(step === 'working' && leaving !== 'yes', () => setLeaving('asked'));
  useEffect(
    () => () => {
      alive.current = false;
      // The account picked here (elsewhere) is not the one a later save goes to (J11). One under way keeps its own.
      forgetCloudAccount();
    },
    [],
  );
  const wallets = wallet.accounts.wallets;
  const before = wallets.find((w) => w.id === walletId);
  // Not of words just made here, which nobody has saved before as a rule (they would have to be read here, typed into
  // another phone and saved from that one first; audit A4-J136). Of any others the phone does not know: another one, or
  // an earlier install, may have, and in whose account, only the cloud knows (audit A4-J99, A4-J100). Nor of an account
  // picked anew: these words may have been saved there before (audit A4-J135).
  const mayReplace = !!before && (!!again || originOf(before) !== 'created' || before.backup !== 'none');

  /** The owner's yes: until when, on the clock that the phone's date does not move. */
  const yes = useRef<{ boot: string; until: number } | null>(null);
  const sayYes = () => {
    const now = monotonicNow();
    yes.current = { boot: now.boot, until: now.ms + YES_MS };
  };
  const yesHolds = () => {
    const now = monotonicNow();
    return yes.current !== null && yes.current.boot === now.boot && now.ms < yes.current.until;
  };
  // Opened within the 10 minutes of a yes for the words (D48; right after setup, too): that one is taken over.
  useEffect(() => {
    if (step === 'password') sayYes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startOver = () => {
    yes.current = null;
    setPassword('');
    setRepeat('');
    setShow(false);
    setStep('gate');
  };
  /** Left, or untouched for a while: from the start, and said so. Not while it is being saved. */
  const left = () => {
    if (step !== 'password' && step !== 'repeat') return;
    startOver();
    setError(null);
    setNote(tl('アプリを離れたか、時間がたったので、はじめからになりました。'));
  };
  const leftRef = useRef(left);
  useEffect(() => {
    leftRef.current = left;
  });
  useEffect(() => {
    // 'background' only: 'inactive' is also a Face ID prompt or the notification shade (iOS).
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'background') return;
      // Also while saving: a password shown is dots again when the screen comes back to it (audit A4-I10).
      setShow(false);
      leftRef.current();
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (step !== 'password' && step !== 'repeat') return;
    const timer = setTimeout(() => leftRef.current(), HELD_MS);
    return () => clearTimeout(timer);
  }, [step, password, repeat, show]);

  const asking = useRef(false);
  const ask = async () => {
    if (asking.current) return;
    if (!walletId) return setError(tl('保存するひみつの言葉がありません。ウォレットの管理から開き直してください。'));
    asking.current = true;
    try {
      if (!(await authorize(tl('ひみつの言葉を暗号化してクラウドに保存'), undefined, { high: true }))) return;
      if (!alive.current) return;
      sayYes();
      setError(null);
      setNote(null);
      setStep('password');
    } finally {
      asking.current = false;
    }
  };
  const askRef = useRef(ask);
  useEffect(() => {
    askRef.current = ask;
  });
  // As the screen opens, as for the paper; after that, from the button.
  useEffect(() => {
    if (step === 'gate' && usable && !strict) void askRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While a service the app does not know is on, no password is taken and no words are read (audit R2-M1).
  const [wasStrict, setWasStrict] = useState(strict);
  if (strict !== wasStrict) {
    setWasStrict(strict);
    if (strict && step !== 'done') {
      setPassword('');
      setRepeat('');
      setShow(false);
      setError(null);
      setNote(null);
      if (step !== 'working') setStep('gate');
    }
  }
  if (strict && step !== 'done' && step !== 'working') {
    return <A11yBlocked title={tl('いまはクラウドに保存できません')} names={serviceNames(guard.untrusted)} />;
  }

  const level = backupPasswordLevel(password);

  const next = () => {
    const check = checkBackupPassword(password);
    if (!check.ok) {
      setError(refusedText(check.reason));
      shake();
      return;
    }
    setError(null);
    setShow(false);
    setStep('repeat');
  };

  const save = async () => {
    if (!walletId) return setError(tl('保存するひみつの言葉がありません。ウォレットの管理から開き直してください。'));
    if (repeat !== password) {
      setError(tl('パスワードが合いません'));
      shake();
      return;
    }
    // The yes no longer holds: not asked for here, over a password someone else may have chosen, but from the start.
    if (!yesHolds()) return left();
    setError(null);
    setNote(null);
    setStep('working');
    setLeaving('no');
    const locks = lockCount();
    // Whoever left it to go on was promised a word at its end, as after a lock.
    const told = () => leftByChoice.current || locks !== lockCount();
    // Google does not always say whose it is: then nothing is said.
    const whereOf = (acc: string | null) => (kind === 'icloud' ? tl('この iPhone の iCloud') : acc);
    try {
      const words = await wallet.readWords(walletId);
      // The encryption holds the screen for a second or two: the ring is painted first.
      await new Promise((r) => setTimeout(r, 60));
      // Gone before it began, and the account picked for it with it.
      if (!alive.current) throw new CloudError('stopped');
      const saved = await saveCloudBackup(words.join(' '), password);
      // The backup is made, whether or not it can be written down here (audit A4 C258).
      await trySave(toast, () => wallet.markBackedUp(walletId, saved.kind));
      if (!alive.current) {
        if (told()) cloudOutcome.tell({ kind: 'saved', walletId, cloud, where: whereOf(saved.account), oldLeft: saved.oldLeft });
        return;
      }
      setPassword('');
      setRepeat('');
      setWhere(whereOf(saved.account));
      setAgain(null);
      setOldLeft(saved.oldLeft);
      setStep('done');
      cloudOutcome.savedSince(walletId);
    } catch (e) {
      // Every failure says why (owner, 2026-12-17); closing Google's sheet says so quietly.
      const line = cloudErrorLine(e);
      if (!alive.current) {
        if (line && told()) cloudOutcome.tell({ kind: 'not-saved', walletId, line });
        return;
      }
      setStep('repeat');
      setError(line && !line.quiet ? tl(line.text, line.values) : null);
      setNote(line?.quiet ? tl(line.text) : null);
    }
  };
  const noteLine = note ? (
    <Text testID="cloud-note" accessibilityLiveRegion="polite" style={[t.type.label, { color: t.colors.sub }]}>
      {note}
    </Text>
  ) : null;

  // From the last screen, where Google's sheet does not count as leaving (`left`): nothing is typed there.
  const elsewhere = async () => {
    setNote(null);
    setError(null);
    const since = lockCount();
    try {
      await chooseCloudAccount();
      const picked = await cloudAccount();
      if (!alive.current) return;
      setWhere(picked);
      setAgain({ kept: picked !== null && picked !== where });
      setOldLeft(false);
      if (yesHolds()) setStep('password');
      else startOver();
    } catch (e) {
      cloudOutcome.tellPick(e, since, ELSEWHERE);
      // Google's sheet closed without a choice: nothing changed, and 「保存していません」 is not true here (audit A4-J220).
      const line = cloudErrorLine(e);
      if (alive.current) setNote(line && !line.quiet ? tl(line.text, line.values) : null);
    }
  };
  if (step === 'done') {
    return (
      <Screen
        scroll
        stagger={false}
        contentStyle={styles.page}
        footer={
          <>
            {where && canChooseCloudAccount() ? <Button label={tl(ELSEWHERE)} variant="ghost" onPress={() => void elsewhere()} /> : null}
            <Button label={tl('ホームへ')} onPress={() => router.dismissTo('/')} />
          </>
        }
      >
        <View style={styles.done}>
          <DoneRing state="done" color={t.colors.okFill} onColor="#FFFFFF" accessibilityLabel={tl('バックアップ完了')} />
          <Text style={[styles.doneText, { color: t.colors.ink }]} accessibilityRole="header">
            {tl('バックアップ完了')}
          </Text>
          <View style={styles.doneNotes}>
            <CloudDoneNotes cloud={cloud} where={where} oldLeft={oldLeft} />
            {noteLine}
          </View>
        </View>
      </Screen>
    );
  }

  if (step === 'working') {
    return (
      // Laid out as the done screen is, so that its ring is this one, closing.
      <Screen scroll stagger={false} contentStyle={styles.page}>
        <View style={styles.done}>
          <DoneRing state="loading" accessibilityLabel={tl('保存しています')} />
          <Text style={[styles.doneText, { color: t.colors.ink }]}>{tl('保存しています')}</Text>
          <Text style={[t.type.body, styles.doneSub, { color: t.colors.sub }]}>{tl('このままお待ちください')}</Text>
        </View>
        <BottomSheet
          visible={leaving === 'asked'}
          onClose={() => setLeaving('no')}
          onClosed={() => {
            if (leaving !== 'yes') return;
            leftByChoice.current = true;
            router.back();
          }}
          accessibilityLabel={tl('保存の途中です')}
        >
          <View style={{ gap: 18 }}>
            <Text style={[t.type.h1, styles.doneText, { color: t.colors.ink }]} accessibilityRole="header">
              {tl('保存の途中です')}
            </Text>
            <Text style={[t.type.body, { color: t.colors.ink }]}>
              {tl('離れても、保存は続きます。終わったら、ホームでお知らせします。「紙に書く」は、それから始めてください。')}
            </Text>
            <Button label={tl('このまま待つ')} onPress={() => setLeaving('no')} />
            <Button label={tl('離れる')} variant="secondary" onPress={() => setLeaving('yes')} />
          </View>
        </BottomSheet>
      </Screen>
    );
  }

  if (!usable) {
    return (
      <Screen title={tl('クラウドに保存')} back footer={<Button label={tl('紙に書く')} onPress={() => router.replace('/backup')} />}>
        <Text testID="cloud-unusable" style={[t.type.body, { color: t.colors.ink }]}>
          {tl(cloudUnusableText())}
        </Text>
      </Screen>
    );
  }

  const errorLine = error ? (
    <Text testID="cloud-error" accessibilityLiveRegion="polite" style={[t.type.label, { color: t.colors.danger }]}>
      {error}
    </Text>
  ) : null;

  if (step === 'gate') {
    return (
      <Screen title={tl('クラウドに保存')} back footer={<Button label={tl('つぎへ')} onPress={() => void ask()} />}>
        <Text testID="cloud-gate" style={[t.type.body, { color: t.colors.ink }]}>
          {tl('ひみつの言葉を、これから決めるパスワードで暗号化して {cloud} に保存します。はじめに、本人確認をします。', { cloud })}
        </Text>
        {errorLine}
        {noteLine}
      </Screen>
    );
  }

  const first = step === 'password';
  const field = (
    <BackupPasswordField
      label={first ? tl('パスワード') : tl('パスワード（もう一度）')}
      value={first ? password : repeat}
      onChangeText={(v) => {
        if (first) setPassword(v);
        else setRepeat(v);
        setError(null);
        setNote(null);
      }}
      invalid={!!error}
      returnKeyType={first ? 'next' : 'done'}
      onSubmitEditing={first ? next : () => void save()}
      shown={show}
      onToggleShown={() => setShow((v) => !v)}
    />
  );

  return (
    <Screen
      scroll
      stagger={false}
      footer={
        first ? (
          <Button label={tl('つぎへ')} disabled={level.level === 'empty'} onPress={next} />
        ) : (
          <Button label={tl('{cloud} に保存する', { cloud })} disabled={!repeat} onPress={() => void save()} />
        )
      }
    >
      <View style={styles.header}>
        <BackButton
          onPress={
            first
              ? undefined
              : () => {
                  setRepeat('');
                  setError(null);
                  setNote(null);
                  setShow(false);
                  setStep('password');
                }
          }
        />
        <StepBar step={[first ? 1 : 2, 2]} />
        <View style={{ width: 48 }} />
      </View>
      <Text style={[t.type.h1, { color: t.colors.ink }]} accessibilityRole="header">
        {first ? tl('パスワードを\n決めてください') : tl('もう一度\n入れてください')}
      </Text>
      <Text style={[t.type.body, { color: t.colors.sub }]}>
        {first
          ? tl('ひみつの言葉を、このパスワードで暗号化して {cloud} に保存します。パスワードは保存も送信もしません。', { cloud })
          : tl('同じパスワードを、もう一度入れてください。')}
      </Text>
      {again?.kept && where ? (
        <Text testID="cloud-another" style={[t.type.body, { color: t.colors.ink }]}>
          {`${tl('保存先：{where}', { where })}\n${tl('前のアカウントに保存したバックアップは、そのまま残ります。')}`}
        </Text>
      ) : null}
      {mayReplace ? (
        <Text testID="cloud-replaces" style={[t.type.body, { color: t.colors.ink }]}>
          {tl('保存先のアカウントに、このひみつの言葉の前のバックアップがあれば、消えて、ここで決めるパスワードのものに替わります。')}
        </Text>
      ) : null}
      {/* The other way round from restoring one that was handed over (audit R2-L9): saved into somebody's account, under
          their password, the words are theirs (audit A4-L23). */}
      {first ? <CautionNote testID="cloud-warning" text={tl('他人に言われたアカウントやパスワードで保存しないでください。資産を盗まれる恐れがあります。')} /> : null}
      {/* Only accessibility tools may read what is typed (Android 14+; audit R2-M1). */}
      <Sensitive secretInputs>
        <Animated.View style={shakeStyle}>{field}</Animated.View>
      </Sensitive>
      {errorLine}
      {noteLine}
      {first ? <Meter level={level} said={error} /> : <CautionNote testID="cloud-forget" text={tl('パスワードを忘れると、元に戻せません。運営者にも分かりません。')} />}
    </Screen>
  );
}

/** Why a password is not taken: said by the meter, and as an error when 「つぎへ」 is pressed anyway. */
function refusedText(reason: 'short' | 'same-char' | 'easy'): string {
  if (reason === 'short') return tl('{n}文字以上にしてください', { n: MIN_PASSWORD_LENGTH });
  if (reason === 'same-char') return tl('同じ文字だけのパスワードは使えません');
  return tl('当てられやすいパスワードです。よくある言葉、日付、電話番号、文字の並びやくり返しだけのものは使えません');
}

/** The account whoever reaches the file has got into: its password is the first one tried on it. */
const CLOUD_ACCOUNT = { icloud: 'Apple', google: 'Google' } as const;

function levelText(l: PasswordLevel): string {
  if (l.level === 'empty') return tl('{n}文字以上にしてください', { n: MIN_PASSWORD_LENGTH });
  if (l.level === 'refused') return refusedText(l.reason);
  if (l.level === 'weak') {
    if (l.reason === 'digits') return tl('使えますが、数字だけは当てられやすいです。文字もまぜることをおすすめします');
    if (l.reason === 'parts') return tl('使えますが、よくある言葉や日付、文字の並びが入っています。もっと長くすることをおすすめします');
    return tl('使えますが、{n}文字以上をおすすめします', { n: GOOD_PASSWORD_LENGTH });
  }
  // Never 「強い」: a password used elsewhere, or a name and a birthday, cannot be told from a good one (audit A4-M8).
  return tl('長さは十分です。{account} のアカウントなど、ほかと同じパスワードは使わないでください', { account: CLOUD_ACCOUNT[cloudKind()] });
}

/** Three bars and a line: how the password stands against guessing. `said`: the error on the screen, not said twice. */
function Meter({ level: l, said }: { level: PasswordLevel; said: string | null }) {
  const t = useTheme();
  const { level } = l;
  const lit = level === 'good' ? 3 : level === 'weak' ? 2 : level === 'refused' ? 1 : 0;
  const color = level === 'good' ? t.colors.ok : level === 'weak' ? t.colors.warn : t.colors.danger;
  const word = levelText(l);
  return (
    <View testID="cloud-meter" accessible accessibilityLabel={word} style={styles.meter}>
      <View style={styles.bars}>
        {[0, 1, 2].map((i) => (
          <View key={i} style={[styles.bar, { backgroundColor: i < lit ? color : t.colors.raise }]} />
        ))}
      </View>
      {word === said ? null : <Text style={[t.type.label, { color: level === 'empty' ? t.colors.sub : color }]}>{word}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  // In the middle while it fits; with a large text size the screen scrolls.
  page: { flexGrow: 1 },
  done: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  doneNotes: { alignSelf: 'stretch', paddingHorizontal: 12, gap: 12 },
  doneText: { fontSize: 26, fontWeight: '800', textAlign: 'center' },
  doneSub: { textAlign: 'center', paddingHorizontal: 12 },
  meter: { gap: 8 },
  bars: { flexDirection: 'row', gap: 6 },
  bar: { flex: 1, height: 8, borderRadius: 4 },
});
