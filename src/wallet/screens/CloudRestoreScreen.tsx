import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { DoneRing } from '@/components/motion/DoneRing';
import { useShake } from '@/components/motion/useShake';
import { Button, Icon, Screen } from '@/components/ui';
import { Sensitive } from '@/components/ui/Sensitive';
import { A11yBlocked } from '@/components/wallet/A11yBlocked';
import { BackupPasswordField } from '@/components/wallet/SecretField';
import { CautionNote } from '@/components/wallet/CautionNote';
import type { CloudEntry } from '@/core/backup/cloudStore';
import { useProtectedSurface } from '@/core/guard/protect';
import { msg, t as tl } from '@/i18n';
import { formatDateTime } from '@/i18n/dates';
import { useTheme } from '@/theme';
import { serviceNames, useA11yGuard, useStrictGuard } from '@/wallet/a11yGuard';
import { canChooseCloudAccount, chooseCloudAccount, CLOUD_NAME, cloudAccount, cloudErrorLine, cloudKind, cloudStore, cloudUnusableText, forgetCloudAccount, listCloudBackups, openCloudBackup } from '@/wallet/cloudBackup';
import { cloudOutcome } from '@/wallet/cloudOutcome';
import { importDraft } from '@/wallet/importDraft';
import { lockCount } from '@/wallet/lockSignal';
import { useWallet } from '@/wallet/WalletProvider';

type Phase =
  | { kind: 'start' }
  | { kind: 'looking' }
  | { kind: 'list'; entries: CloudEntry[] }
  | { kind: 'password'; entry: CloudEntry; entries: CloudEntry[] }
  | { kind: 'opening'; entry: CloudEntry; entries: CloudEntry[] };

const OTHER = msg('別のアカウントで探す');

/**
 * クラウドからの復元: the backups the app saved in the owner's own cloud (6-3), the one to bring back picked by the
 * day it was saved, and opened with its password. What comes out is a secret phrase, which goes on to "pick
 * addresses" exactly as a typed-in one does (and with the same warning: a backup somebody else handed over, with
 * their account and their password, is theirs too; audit R2-L9).
 *
 * The cloud is asked only when the owner presses the button: Google's or Apple's own sheet never comes up by itself.
 * A wrong password is not counted: the file can be guessed at off the phone anyway, which is why the password is
 * run through a heavy Argon2id.
 */
export default function CloudRestoreScreen() {
  useProtectedSurface('import');
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const strict = useStrictGuard();
  const guard = useA11yGuard();
  const kind = cloudKind();
  const cloud = tl(CLOUD_NAME[kind]);
  const usable = cloudStore() !== null;
  const [phase, setPhase] = useState<Phase>({ kind: 'start' });
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The line is not an error, only said (Google's sheet was closed): the plain colour. */
  const [quiet, setQuiet] = useState(false);
  const say = (text: string | null, isQuiet = false) => {
    setError(text);
    setQuiet(isQuiet);
  };
  /** The account looked in, when Google says it (audit A4-L22). */
  const [where, setWhere] = useState<string | null>(null);
  const { style: shakeStyle, shake } = useShake();
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
      // The account looked in is not the one a later backup goes to (audit A4-L2).
      forgetCloudAccount();
    },
    [],
  );

  // A shown password is dots again after the app was left, as the private key is (ImportScreen; audit A4-I10).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') setShow(false);
    });
    return () => sub.remove();
  }, []);

  // The first run started over (away longer than the auto-lock time, D107): the screens go back to the first one, and
  // should this one still be there under another, it is as it was opened, without the password typed (audit A4-L39).
  const [round, setRound] = useState(wallet.setupRound);
  if (wallet.setupRound !== round) {
    setRound(wallet.setupRound);
    setPassword('');
    setShow(false);
    say(null);
    setWhere(null);
    setPhase({ kind: 'start' });
  }

  // While a service the app does not know is on, no password is taken and nothing is opened (audit R2-M1).
  const [wasStrict, setWasStrict] = useState(strict);
  if (strict !== wasStrict) {
    setWasStrict(strict);
    if (strict) {
      setPassword('');
      setShow(false);
      say(null);
      if (phase.kind === 'password') setPhase({ kind: 'list', entries: phase.entries });
    }
  }
  if (strict) return <A11yBlocked title={tl('いまはクラウドから戻せません')} names={serviceNames(guard.untrusted)} />;

  // Locked, or the first run started over, while the cloud was asked or a backup opened: the answer is dropped, and the
  // screen, should it still be there, is as it was opened (audit A4-L39).
  const lockedSince = (since: number) => {
    if (lockCount() === since) return false;
    setPassword('');
    setShow(false);
    setPhase((p) => (p.kind === 'looking' || p.kind === 'opening' ? { kind: 'start' } : p));
    return true;
  };

  const look = async (choose: boolean) => {
    say(null);
    setWhere(null);
    setPhase({ kind: 'looking' });
    const since = lockCount();
    try {
      if (choose) await chooseCloudAccount();
      const entries = await listCloudBackups();
      // Which account it was, so that the owner sees whether to look in another: also when something is there, which may
      // be an older wallet's, and its password then "wrong" (audit A4-J101).
      const looked = await cloudAccount();
      if (!alive.current || lockedSince(since)) return;
      setWhere(looked);
      setPhase({ kind: 'list', entries });
    } catch (e) {
      // At the first run the auto-lock is not the owner's yet, and there is no unlock to say it after.
      if (choose && wallet.status !== 'new') cloudOutcome.tellPick(e, since, OTHER);
      if (!alive.current || lockedSince(since)) return;
      setPhase({ kind: 'start' });
      const line = cloudErrorLine(e, true);
      say(line ? tl(line.text, line.values) : null, !!line?.quiet);
    }
  };

  const open = async () => {
    if (phase.kind !== 'password' || !password) return;
    const { entry, entries } = phase;
    say(null);
    setPhase({ kind: 'opening', entry, entries });
    const since = lockCount();
    try {
      // Opening holds the screen for a second or two: the ring is painted first.
      await new Promise((r) => setTimeout(r, 60));
      const r = await openCloudBackup(entry.id, password);
      if (!alive.current || lockedSince(since)) return;
      if (!r.ok) {
        setPhase({ kind: 'password', entry, entries });
        say(
          r.reason === 'wrong-password'
            ? tl('パスワードがちがいます')
            : r.reason === 'phone'
              ? tl('このスマホで、バックアップを開く計算ができませんでした。ほかのアプリを閉じて、もう一度ためしてください。バックアップは、クラウドにそのまま残っています。')
              : r.reason === 'newer'
                ? tl('このバックアップは、新しい EthPay で保存したものです。アプリを更新してから、もう一度ためしてください。')
                : tl('このファイルは、EthPay のバックアップとして読めませんでした'),
        );
        shake();
        return;
      }
      setPassword('');
      importDraft.set(r.mnemonic, kind);
      // First run and "add a wallet" use separate routes; see src/app/manage/import.tsx.
      router.replace(wallet.status === 'new' ? '/pick-address' : '/manage/pick-address');
    } catch (e) {
      if (!alive.current || lockedSince(since)) return;
      setPhase({ kind: 'password', entry, entries });
      const line = cloudErrorLine(e, true);
      say(line ? tl(line.text, line.values) : null, !!line?.quiet);
    }
  };

  if (!usable) {
    return (
      <Screen title={tl('クラウドから戻す')} back>
        <Text testID="cloud-unusable" style={[t.type.body, { color: t.colors.ink }]}>
          {tl(cloudUnusableText(true))}
        </Text>
      </Screen>
    );
  }

  if (phase.kind === 'looking' || phase.kind === 'opening') {
    const label = phase.kind === 'looking' ? tl('{cloud} を見ています', { cloud }) : tl('開いています');
    return (
      <Screen>
        <View style={styles.center}>
          <DoneRing state="loading" accessibilityLabel={label} />
          <Text style={[styles.big, { color: t.colors.ink }]}>{label}</Text>
          <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('このままお待ちください')}</Text>
        </View>
      </Screen>
    );
  }

  const errorLine = error ? (
    <Text testID={quiet ? 'cloud-note' : 'cloud-error'} accessibilityLiveRegion="polite" style={[t.type.label, { color: quiet ? t.colors.sub : t.colors.danger }]}>
      {error}
    </Text>
  ) : null;

  if (phase.kind === 'password') {
    return (
      <Screen
        scroll
        back
        onBack={() => {
          setPassword('');
          setShow(false);
          say(null);
          setPhase({ kind: 'list', entries: phase.entries });
        }}
        footer={<Button label={tl('ウォレットを戻す')} trailingIcon="arrowRight" disabled={!password} onPress={() => void open()} />}
      >
        <Text style={[t.type.h1, { color: t.colors.ink }]} accessibilityRole="header">
          {tl('パスワードを\n入れてください')}
        </Text>
        <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('{date} に保存したバックアップを開きます。保存した時に決めたパスワードを入れてください。', { date: savedAt(phase.entry) })}</Text>
        {/* Only accessibility tools may read what is typed (Android 14+; audit R2-M1). */}
        <Sensitive secretInputs>
          <Animated.View style={shakeStyle}>
            <BackupPasswordField
              label={tl('パスワード')}
              value={password}
              onChangeText={(v) => {
                setPassword(v);
                say(null);
              }}
              invalid={!!error}
              returnKeyType="done"
              onSubmitEditing={() => void open()}
              shown={show}
              onToggleShown={() => setShow((v) => !v)}
            />
          </Animated.View>
        </Sensitive>
        {errorLine}
      </Screen>
    );
  }

  const other = canChooseCloudAccount() ? <Button label={tl(OTHER)} variant="secondary" onPress={() => void look(true)} /> : null;

  if (phase.kind === 'list') {
    const { entries } = phase;
    const whereLine = where ? (
      <Text testID="cloud-list-where" style={[t.type.body, { color: t.colors.ink }]}>
        {tl('探したアカウント：{where}', { where })}
      </Text>
    ) : null;
    return (
      <Screen
        title={tl('クラウドから戻す')}
        back
        scroll
        footer={
          <>
            {other}
            <Button label={tl('もう一度探す')} variant={entries.length ? 'secondary' : 'primary'} onPress={() => void look(false)} />
          </>
        }
      >
        {entries.length === 0 ? (
          <>
            <Text testID="cloud-none" style={[styles.big, { color: t.colors.ink }]} accessibilityRole="header">
              {tl('バックアップが見つかりません')}
            </Text>
            <Text style={[t.type.body, { color: t.colors.sub }]}>
              {tl('この {cloud} のアカウントに、EthPay のバックアップはありません。保存した時と同じアカウントか、確かめてください。', { cloud })}
            </Text>
            {whereLine}
            {/* Each kind of phone has its own cloud: not found here is not the same as not there (audit A4-I11). */}
            <Text testID="cloud-none-other" style={[t.type.body, { color: t.colors.sub }]}>
              {tl('{phone} で保存したバックアップは、ここには出ません。{phone} の EthPay で戻せます。', { phone: kind === 'icloud' ? 'Android' : 'iPhone' })}
            </Text>
          </>
        ) : (
          <>
            <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('戻すバックアップを選んでください。')}</Text>
            {whereLine}
            {entries.map((e) => (
              <Pressable
                key={e.id}
                accessibilityRole="button"
                accessibilityLabel={tl('{date} に保存したバックアップ', { date: savedAt(e) })}
                onPress={() => {
                  say(null);
                  setPassword('');
                  setPhase({ kind: 'password', entry: e, entries });
                }}
                style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
              >
                <Icon name="cloudCheck" size={30} color={t.colors.accent} />
                <View style={styles.rowText}>
                  <Text style={[t.type.label, { color: t.colors.ink }]}>{savedAt(e)}</Text>
                  <Text style={[t.type.caption, { color: t.colors.sub }]}>{tl('{cloud} のバックアップ', { cloud })}</Text>
                </View>
                <Icon name="chevronRight" size={22} color={t.colors.sub} />
              </Pressable>
            ))}
          </>
        )}
        {errorLine}
      </Screen>
    );
  }

  return (
    <Screen title={tl('クラウドから戻す')} back footer={<Button label={tl('{cloud} から探す', { cloud })} onPress={() => void look(false)} />}>
      <Text style={[t.type.body, { color: t.colors.ink }]}>
        {tl('このアプリで {cloud} に保存したバックアップから、ウォレットを戻します。保存した時のパスワードが要ります。', { cloud })}
      </Text>
      {/* Before anything is opened: a backup somebody handed over is theirs too (audit R2-L9). */}
      <CautionNote testID="restore-warning" text={tl('他人に言われたアカウントやパスワードで戻さないでください。資産を入れると盗まれる恐れがあります。')} />
      {errorLine}
    </Screen>
  );
}

/** When a backup was saved, as the list says it; the cloud did not say: 「日時不明」. */
function savedAt(e: CloudEntry): string {
  return e.at > 0 ? formatDateTime(e.at) : tl('日時不明');
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  big: { fontSize: 24, fontWeight: '800' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 24, padding: 18 },
  rowText: { flex: 1, gap: 2 },
});
