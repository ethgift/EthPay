import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { useToast } from '@/components/motion/Toast';
import { Button, Icon, Screen, TextField } from '@/components/ui';
import { AccountAvatar, accountGradient } from '@/components/wallet/AccountAvatar';
import { type BackupTag, BackupTags, backupTags, IMPORTED } from '@/components/wallet/BackupTags';
import { CautionNote } from '@/components/wallet/CautionNote';
import { withTakenBack } from '@/core/activity/activity';
import {
  ACCOUNT_COLORS,
  ACCOUNT_ICONS,
  addedAtOf,
  type Account,
  type AccountColor,
  type AccountIcon,
  type AccountsState,
  nameTaken,
  ORIGIN_LABEL,
  originOf,
  removeAccount,
  type Wallet,
} from '@/core/accounts/accounts';
import { msg, t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { addWalletErrorText } from '@/wallet/addWalletError';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { useNetwork } from '@/wallet/chainState';
import { useDelegated } from '@/wallet/delegation';
import { removalNote, useDelegationRemoval, type RemovalPhase } from '@/wallet/delegationRemoval';
import { importWarningFor } from '@/wallet/importWarning';
import { saveErrorText, trySave } from '@/wallet/trySave';
import { cancelWaitingWhere } from '@/wallet/txActivity';
import { LastAddress, useWallet } from '@/wallet/WalletProvider';

/** The address's delegation (EIP-7702), as the request sheet says it (D97). */
const DELEGATED_LINE = msg('このアドレスは委任されています');

const ICON_LABEL: Record<AccountIcon, string> = { user: msg('人'), home: msg('家'), shop: msg('お店'), star: msg('星'), heart: msg('ハート'), key: msg('鍵') };
const COLOR_LABEL: Record<AccountColor, string> = { blue: msg('青'), violet: msg('紫'), pink: msg('ピンク'), red: msg('赤'), olive: msg('黄緑'), green: msg('緑') };

/** What taking an address out of use does, said before it is done (audit R2-L8). Null: it is the last one. */
type Removal = { lines: string[]; warn: string | null; gone: 'words' | 'key' | null };

/** `twin`: another card holds the same words, so they stay on the phone (C338). */
function removalOf(state: AccountsState, unverified: Account[], account: Account, twin: boolean): Removal | null {
  const others = state.accounts.filter((a) => a.id !== account.id);
  if (!others.length) return null;
  const w = state.wallets.find((x) => x.id === account.walletId);
  // As the wallet will do it, with the addresses it could not check counted in (they keep their wallet).
  const empty = removeAccount({ ...state, accounts: [...state.accounts, ...unverified] }, account.id).removedWalletId !== null;
  const gone = !empty ? null : w?.kind === 'privateKey' ? 'key' : twin ? null : 'words';
  const lines = [tl('このアドレスを一覧から外します。お金は、このアドレスに残ります。')];
  let warn: string | null = null;
  if (!gone) lines.push(tl('ひみつの言葉は残ります。あとで、また加えられます。'));
  else if (gone === 'key') {
    lines.push(tl('読み込んだ鍵も、この電話から消します。'));
    warn = tl('鍵の控えがなければ、このアドレスのお金は、もう動かせません。');
  } else {
    lines.push(tl('このひみつの言葉のアドレスは、ほかにありません。ひみつの言葉も、この電話から消します。'));
    // Always: that a backup was made once does not say that it is still there, nor that its password is known (audit A4-L25).
    warn =
      w?.backup === 'none'
        ? tl('ひみつの言葉のバックアップが、まだです。消すと、このアドレスのお金は、もう動かせません。')
        : tl('バックアップがなければ、このアドレスのお金は、もう動かせません。クラウドのバックアップには、パスワードも要ります。');
  }
  if (account.id === state.activeId) lines.push(tl('使用中のアドレスです。やめると「{name}」を使います。', { name: others[0].name }));
  lines.push(tl('このアドレスにつないだサイトは、切れます。'));
  return { lines, warn, gone };
}

/** 「2026/12/10 追加・ここで作った」 (audit R2-L8). */
function addedLine(state: AccountsState, account: Account): string | null {
  const w = state.wallets.find((x) => x.id === account.walletId);
  const at = addedAtOf(state, account);
  if (!w || at === null) return null;
  const d = new Date(at);
  return tl('{year}/{month}/{day} 追加・{origin}', { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), origin: tl(ORIGIN_LABEL[originOf(w)]) });
}

/**
 * 6-6 ウォレットの管理: one card per secret phrase (with its backup state)
 * plus one card for every imported private key. Tap an address to rename
 * it, pick an icon and colour, make it the one in use, or stop using it
 * (with the PIN; audit R2-L8). Each address says when it was added and how.
 *
 * Switching to another address asks for nothing (owner, 2026-12-23: it was behind the PIN, D79). Opened from Home
 * (`from: 'home'`), a switch goes straight back there.
 */
export default function WalletsScreen() {
  const router = useRouter();
  const wallet = useWallet();
  const authorize = useAuthorize();
  const toast = useToast();
  const { wallets, accounts, activeId } = wallet.accounts;
  const [editing, setEditing] = useState<Account | null>(null);
  // Changes made in the sheet, saved when it closes.
  const [draft, setDraft] = useState<Partial<Pick<Account, 'icon' | 'color'>>>({});
  const [adding, setAdding] = useState(false);
  const params = useLocalSearchParams<{ from?: string }>();
  // Fixed when the screen opens: coming back to it from an import drops the parameter.
  const [fromHome] = useState(params.from === 'home');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  /** Set from the moment the edit sheet is told to close until it has gone: a second tap on it does nothing. */
  const sheetGone = useRef<(() => void) | null>(null);
  /** The wallet of the address being edited, when another card holds the same words. */
  const [twinOf, setTwinOf] = useState<string | null>(null);
  const phrases = wallets.filter((w) => w.kind === 'mnemonic');
  const edit = (a: Account) => {
    sheetGone.current = null;
    setEditing(a);
    setTwinOf(null);
    if (phrases.length > 1) void wallet.phraseElsewhere(a.walletId).then((yes) => yes && alive.current && setTwinOf(a.walletId));
  };
  const removal = editing ? removalOf(wallet.accounts, wallet.unverified, editing, twinOf === editing.walletId) : null;

  /**
   * The sheet closes: the address is used if asked, and what was changed in it (name, icon, colour) is saved. Only
   * the change is confirmed (audit R2-M3; switching asks for nothing since 2026-12-23), after the switch, which stays
   * whatever the answer. The sheet goes first, so the confirmation draws up in its place. An empty name is just not
   * saved.
   */
  const finish = async (name: string, use: boolean) => {
    const at = editing;
    if (!at || sheetGone.current) return;
    const gone = new Promise<void>((resolve) => (sheetGone.current = resolve));
    setEditing(null);
    const look = { ...draft, ...(name.trim() ? { name: name.trim() } : null) };
    const patch = Object.fromEntries(Object.entries(look).filter(([k, v]) => at[k as keyof typeof look] !== v)) as typeof look;
    const changed = Object.keys(patch).length > 0;
    use = use && at.id !== activeId;
    setDraft({});
    if (!changed && !use) return;
    // Two accounts with one name could be taken for each other on the receive screen (audit R2-M3).
    if (patch.name !== undefined && nameTaken(wallet.accounts, at.id, patch.name)) {
      toast.show(tl('同じ名前のアドレスがあります。ほかの名前にしてください'));
      return;
    }
    // The 使用中 badge moving is the confirmation.
    if (use && !(await trySave(toast, () => wallet.setActiveAccount(at.id)))) return;
    if (changed && (await authorize(authPrompts.accountEdit(at, patch), 'account.edit'))) {
      try {
        wallet.editAccount(at.id, patch);
      } catch (e) {
        toast.show(saveErrorText(e));
      }
    }
    if (!use || !fromHome) return;
    // Home at once, but never from under the sheet. Gone already (swiped back, locked): nothing to leave.
    await gone;
    if (alive.current) router.dismissTo('/');
  };

  // このアドレスを使うのをやめる: the sheet goes first, so the confirmation draws up in its place.
  const remove = async () => {
    const at = editing;
    if (!at || !removal) return;
    setEditing(null);
    setDraft({});
    if (!(await authorize(authPrompts.accountRemove(at, removal.gone), 'account.remove', { high: true }))) return;
    try {
      await wallet.removeAccount(at.id);
      // What a site had waiting to go from it is taken back at once (audit C287).
      const n = cancelWaitingWhere((w) => w.from.toLowerCase() === at.address.toLowerCase());
      toast.show(withTakenBack(tl('使うのをやめました'), n));
    } catch (e) {
      toast.show(e instanceof LastAddress ? tl('最後のアドレスなので、やめられません') : saveErrorText(e, msg('やめられませんでした')));
    }
  };

  // 正しいアドレスに戻す: an address the vault did not give is made again from the stored secret (audit L31).
  const repair = async (a: Account) => {
    if (!(await authorize(authPrompts.accountRepair(a), 'account.repair', { high: true }))) return;
    try {
      const outcome = await wallet.repairAccount(a.id);
      toast.show(outcome === 'fixed' ? tl('正しいアドレスに戻しました') : tl('一覧から外しました'));
    } catch {
      toast.show(tl('戻せませんでした'));
    }
  };

  const keyAccounts = accounts.filter((a) => wallets.find((w) => w.id === a.walletId)?.kind === 'privateKey');

  // The one row of every phrase, backed up or not (owner, 2026-12-22), and the red badge.
  const openBackup = (w: Wallet) => {
    wallet.startBackup(w.id);
    router.push('/backup-method');
  };

  return (
    <Screen
      title={tl('ウォレット')}
      back
      scroll
      footer={<Button label={tl('新しく作る・読み込む')} variant="secondary" icon="plus" onPress={() => setAdding(true)} />}
    >
      {phrases.map((w, i) => (
        <Group
          key={w.id}
          title={tl('ひみつの言葉 {n}', { n: i + 1 })}
          badges={backupTags(w)}
          onBadge={w.backup === 'none' ? () => openBackup(w) : undefined}
          onAdd={() => wallet.addAddress(w.id).catch((e) => toast.show(addWalletErrorText(e)))}
          onBackup={() => openBackup(w)}
          backedUp={w.backup !== 'none'}
        >
          {accounts
            .filter((a) => a.walletId === w.id)
            .map((a) => (
              <Row key={a.id} account={a} added={addedLine(wallet.accounts, a)} active={a.id === activeId} onPress={() => edit(a)} />
            ))}
        </Group>
      ))}
      {keyAccounts.length ? (
        <Group title={tl('秘密鍵を読み込み')} badges={[IMPORTED]}>
          {keyAccounts.map((a) => (
            <Row key={a.id} account={a} added={addedLine(wallet.accounts, a)} active={a.id === activeId} onPress={() => edit(a)} />
          ))}
        </Group>
      ) : null}
      {wallet.unverified.length ? <Unverified accounts={wallet.unverified} onRepair={(a) => void repair(a)} /> : null}

      <EditSheet
        account={editing ? { ...editing, ...draft } : null}
        removal={removal}
        caution={editing ? importWarningFor(wallet.accounts, editing) : null}
        onClosed={() => {
          sheetGone.current?.();
          sheetGone.current = null;
        }}
        onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        onDone={(name, use) => void finish(name, use)}
        onRemove={() => void remove()}
      />

      <BottomSheet visible={adding} onClose={() => setAdding(false)} accessibilityLabel={tl('ウォレットを追加')}>
        <View style={{ gap: 12 }}>
          <Button
            label={tl('新しく作る')}
            onPress={async () => {
              setAdding(false);
              if (!(await authorize(authPrompts.walletCreate, 'wallet.add'))) return;
              try {
                await wallet.createAnotherWallet();
              } catch (e) {
                // It was not caught: no wallet, and no word of it (audit A4-L8).
                toast.show(addWalletErrorText(e));
                return;
              }
              router.push('/backup-ask');
            }}
          />
          <Button
            label={tl('前のウォレットを読み込む')}
            variant="secondary"
            onPress={() => {
              setAdding(false);
              router.push('/manage/import');
            }}
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}

function Group({
  title,
  badges,
  onBadge,
  onAdd,
  onBackup,
  backedUp,
  children,
}: {
  title: string;
  badges: BackupTag[];
  onBadge?: () => void;
  onAdd?: () => void;
  /** To the ways to back the phrase up (6-2), again or for the first time; its words are seen there, by 「紙に書く」. */
  onBackup?: () => void;
  /** False: that row is 「バックアップする」 in red. In blue it looked as if the backup were made (owner, 2026-12-23). */
  backedUp?: boolean;
  children: React.ReactNode;
}) {
  const t = useTheme();
  const rowColor = backedUp ? t.colors.accent : t.colors.danger;
  return (
    <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
      {/* The badges under the name, a size smaller (owner, 2026-12-17: beside it, the name went onto two lines), side by
          side; one that has no room there goes onto a line of its own. */}
      <View style={styles.groupHead}>
        <View style={styles.groupNames}>
          <Text style={[styles.groupTitle, { color: t.colors.ink }]}>{title}</Text>
          <BackupTags tags={badges} onPress={onBadge} style={styles.badges} />
        </View>
        {onAdd ? (
          <Pressable accessibilityRole="button" accessibilityLabel={tl('このひみつの言葉からアドレスを追加')} onPress={onAdd} style={styles.add}>
            <Icon name="plus" color={t.colors.accent} />
          </Pressable>
        ) : null}
      </View>
      {children}
      {onBackup ? (
        <Pressable accessibilityRole="button" onPress={onBackup} style={styles.backup}>
          <Icon name="shieldCheck" size={18} color={rowColor} />
          <Text style={[styles.backupText, { color: rowColor }]}>{backedUp ? tl('バックアップ') : tl('バックアップする')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Row({ account, added, active, onPress }: { account: Account; added: string | null; active: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={active ? tl('{label} 使用中', { label: `${account.name} ${account.address}${added ? ` ${added}` : ''}` }) : `${account.name} ${account.address}${added ? ` ${added}` : ''}`}
      onPress={onPress}
      style={[styles.row, { backgroundColor: active ? t.colors.accentSoft : 'transparent' }]}
    >
      <AccountAvatar icon={account.icon} color={account.color} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text style={[styles.name, { color: t.colors.ink }]} numberOfLines={1}>
          {account.name}
        </Text>
        <Text style={[styles.addr, { color: t.colors.sub }]}>
          {tl('{head} ・・ {tail}', { head: account.address.slice(0, 6), tail: account.address.slice(-4) })}
        </Text>
        {added ? (
          <Text style={[styles.added, { color: t.colors.sub }]} numberOfLines={1}>
            {added}
          </Text>
        ) : null}
      </View>
      {active ? (
        <View style={[styles.badge, { backgroundColor: t.colors.accent }]}>
          <Text style={[styles.badgeText, { color: t.colors.onAccent }]}>{tl('使用中')}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * Addresses in the saved list that the vault does not give (audit L31): the list was changed outside the app. They
 * are used nowhere; here they are shown in full, so the owner can see what was put there.
 */
function Unverified({ accounts, onRepair }: { accounts: Account[]; onRepair: (a: Account) => void }) {
  const t = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: t.colors.dangerSoft, gap: 8, paddingBottom: 14 }]} accessibilityLiveRegion="polite">
      <View style={styles.groupHead}>
        <Icon name="warning" color={t.colors.danger} />
        <Text style={[styles.groupTitle, { color: t.colors.danger }]} accessibilityRole="header">
          {tl('確かめられなかったアドレス')}
        </Text>
      </View>
      <Text style={[styles.unverifiedText, { color: t.colors.danger }]}>
        {tl('保管しているひみつの言葉や鍵から、このアドレスを作れませんでした。アプリの外で書き換えられたおそれがあります。使わないでください。')}
      </Text>
      <Text style={[styles.unverifiedText, { color: t.colors.danger }]}>
        {tl('「正しいアドレスに戻す」を押すと、保管しているひみつの言葉や鍵から、アドレスを作り直します。')}
      </Text>
      {accounts.map((a) => (
        <View key={a.id} style={styles.unverifiedRow}>
          {/* The button stays out of this: inside one spoken element VoiceOver could not press it (audit A4, C322). */}
          <View style={styles.unverifiedWho} accessible accessibilityLabel={tl('{name} {address} 確かめられませんでした', { name: a.name, address: a.address })}>
            <Text style={[styles.name, { color: t.colors.ink }]} numberOfLines={1}>
              {a.name}
            </Text>
            <Text style={[styles.full, { color: t.colors.ink }]} selectable>
              {a.address.slice(0, 22)}
              {'\n'}
              {a.address.slice(22)}
            </Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={tl('{name} を正しいアドレスに戻す', { name: a.name })} hitSlop={8} onPress={() => onRepair(a)} style={styles.removeLink}>
            <Text style={[styles.removeText, { color: t.colors.danger }]}>{tl('正しいアドレスに戻す')}</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

/**
 * The account is delegated by EIP-7702 on the network in use: the status line (D97) and 「委任を取り消す」 under it
 * (docs/EIP7702.md §8, release condition 5). In the settings, not as a notice.
 */
function DelegationLine({ phase, busy, onRemove }: { phase: RemovalPhase; busy: boolean; onRemove: () => void }) {
  const t = useTheme();
  const note = removalNote(phase);
  if (phase.kind === 'done') return <Text style={[styles.status, { color: t.colors.sub }]}>{tl('委任を取り消しました')}</Text>;
  return (
    <View style={{ gap: 6 }}>
      <Text style={[styles.status, { color: t.colors.sub }]}>{tl(DELEGATED_LINE)}</Text>
      <Button label={phase.kind === 'working' ? tl('取り消しています…') : tl('委任を取り消す')} variant="secondary" disabled={busy} onPress={onRemove} />
      {note ? (
        <Text style={[styles.status, { color: t.colors.sub }]} accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : phase.kind === 'failed' ? (
        <Text style={[styles.status, { color: t.colors.danger }]} accessibilityLiveRegion="polite">
          {phase.reason === 'fee'
            ? tl('取り消せませんでした。手数料のための残高が足りないようです。')
            : phase.reason === 'still'
              ? tl('取引は通りましたが、委任は残っています。もう一度ためしてください。')
              : tl('取り消せませんでした。もう一度ためしてください。')}
        </Text>
      ) : null}
    </View>
  );
}

function EditSheet({
  account,
  removal,
  caution,
  onChange,
  onDone,
  onClosed,
  onRemove,
}: {
  account: Account | null;
  /** What stopping to use it does; null when it is the last address. */
  removal: Removal | null;
  /** For an address brought in from outside: what to think of before using it (audit R2-L9). */
  caution: string | null;
  /** An icon or a colour picked: shown at once, saved when the sheet closes. */
  onChange: (patch: Partial<Pick<Account, 'icon' | 'color'>>) => void;
  /** The sheet closes, with the name as typed; `use`: これを使う. */
  onDone: (name: string, use: boolean) => void;
  /** The sheet has gone from the screen. */
  onClosed: () => void;
  /** やめる, after what it does was read. */
  onRemove: () => void;
}) {
  const t = useTheme();
  const [name, setName] = useState('');
  const [forId, setForId] = useState<string | null>(null);
  // このアドレスを使うのをやめる was pressed: the sheet says what that does, and asks once more.
  const [asking, setAsking] = useState(false);
  // Delegated by EIP-7702 on the network in use (in another wallet, say): a plain status line, not a notice (D97).
  const delegated = useDelegated(account?.address ?? null);
  // Kept here, not in the line: on an iPhone the sheet goes away while the PIN is asked for, and comes back with how it
  // went (audit A4 C262).
  const [network] = useNetwork();
  const undo = useDelegationRemoval(network, account);
  const aside = Platform.OS === 'ios' && undo.asking;
  if (account && account.id !== forId) {
    setForId(account.id);
    setName(account.name);
    setAsking(false);
  }
  // Closed: the next time starts from the address as it is, not from a name that was not taken.
  if (!account && forId !== null) setForId(null);
  return (
    <BottomSheet visible={!!account && !aside} onClose={() => onDone(name, false)} onClosed={onClosed} accessibilityLabel={tl('アドレスの編集')}>
      {account && asking && removal ? (
        <View style={{ gap: 14 }}>
          <Text style={[styles.askTitle, { color: t.colors.ink }]} accessibilityRole="header">
            {tl('「{name}」を使うのをやめますか？', { name: account.name })}
          </Text>
          <Text style={[styles.full, { color: t.colors.sub, flex: 0 }]} selectable>
            {account.address.slice(0, 22)}
            {'\n'}
            {account.address.slice(22)}
          </Text>
          {removal.lines.map((l) => (
            <Text key={l} style={[styles.askLine, { color: t.colors.ink }]}>
              {l}
            </Text>
          ))}
          {removal.warn ? (
            <View style={[styles.askWarn, { backgroundColor: t.colors.dangerSoft }]}>
              <Icon name="warning" color={t.colors.danger} />
              <Text style={[styles.askWarnText, { color: t.colors.danger }]}>{removal.warn}</Text>
            </View>
          ) : null}
          {/* Its own words, never 「やめる」 alone: that is "Cancel" in the other languages (audit A4-M12). One above the
              other: they do not fit in half the width. */}
          <View style={{ gap: 12 }}>
            <Button label={tl('使うのをやめる')} variant="danger" onPress={onRemove} />
            <Button label={tl('もどる')} variant="secondary" onPress={() => setAsking(false)} />
          </View>
        </View>
      ) : account ? (
        <View style={{ gap: 16 }}>
          <View style={styles.sheetHead}>
            <AccountAvatar icon={account.icon} color={account.color} size={64} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.full, { color: t.colors.sub, flex: 0 }]} selectable>
                {/* No spaces to wrap on, so split it in two lines by hand. */}
                {account.address.slice(0, 22)}
                {'\n'}
                {account.address.slice(22)}
              </Text>
              {/* Which one of its secret words: the number to pick where they are read in again (C339). Its name's number is another. */}
              {account.index === null ? null : (
                <Text style={[t.type.small, { color: t.colors.sub }]}>{tl('{n}番目', { n: account.index + 1 })}</Text>
              )}
            </View>
          </View>
          {delegated ? <DelegationLine phase={undo.phase} busy={undo.busy} onRemove={() => void undo.remove()} /> : null}
          <TextField
            label={tl('アドレスの名前')}
            value={name}
            maxLength={24}
            onChangeText={setName}
          />
          <View style={styles.iconRow} role="group" aria-label={tl('アイコン')}>
            {ACCOUNT_ICONS.map((ic) => {
              const on = ic === account.icon;
              return (
                <Pressable
                  key={ic}
                  accessibilityRole="button"
                  accessibilityLabel={tl(ICON_LABEL[ic])}
                  aria-selected={on}
                  onPress={() => onChange({ icon: ic })}
                  style={[styles.iconBtn, { backgroundColor: on ? t.colors.accentSoft : t.colors.bg }]}
                >
                  <Icon name={ic} color={on ? t.colors.accent : t.colors.sub} />
                </Pressable>
              );
            })}
          </View>
          <View style={styles.colorRow} role="group" aria-label={tl('色')}>
            {ACCOUNT_COLORS.map((c) => {
              const on = c === account.color;
              return (
                <Pressable
                  key={c}
                  accessibilityRole="button"
                  accessibilityLabel={tl(COLOR_LABEL[c])}
                  aria-selected={on}
                  onPress={() => onChange({ color: c })}
                  style={[
                    styles.colorBtn,
                    { backgroundImage: accountGradient(c), boxShadow: on ? `0 0 0 3px ${t.colors.bg}, 0 0 0 5px ${t.colors.accent}` : 'none' },
                  ]}
                />
              );
            })}
          </View>
          {caution ? <CautionNote testID="use-warning" text={caution} /> : null}
          <View style={styles.sheetButtons}>
            <Button label={tl('とじる')} variant="secondary" style={{ flex: 1 }} onPress={() => onDone(name, false)} />
            <Button label={tl('これを使う')} style={{ flex: 1 }} onPress={() => onDone(name, true)} />
          </View>
          {removal ? (
            <Pressable accessibilityRole="button" onPress={() => setAsking(true)} style={styles.removeLink}>
              <Text style={[styles.removeText, { color: t.colors.danger }]}>{tl('このアドレスを使うのをやめる')}</Text>
            </Pressable>
          ) : (
            <Text style={[styles.lastText, { color: t.colors.sub }]}>{tl('最後のアドレスなので、やめられません。')}</Text>
          )}
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 26, paddingTop: 4, paddingBottom: 8, paddingHorizontal: 14 },
  groupHead: { minHeight: 44, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 8 },
  groupNames: { flex: 1, alignItems: 'flex-start', gap: 4 },
  groupTitle: { fontSize: 15, fontWeight: '800' },
  badges: { alignSelf: 'stretch' },
  // Grows with a large text size, and folds its words rather than running out of the card.
  badge: { minHeight: 24, maxWidth: '100%', paddingHorizontal: 10, paddingVertical: 2, borderRadius: 12, justifyContent: 'center' },
  badgeText: { fontSize: 12, fontWeight: '800' },
  add: { width: 44, height: 44, marginRight: -8, alignItems: 'center', justifyContent: 'center' },
  row: { minHeight: 56, paddingVertical: 6, marginHorizontal: -6, paddingHorizontal: 6, borderRadius: 18, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontSize: 17, fontWeight: '800' },
  addr: { fontSize: 13, fontWeight: '700' },
  added: { fontSize: 12, fontWeight: '700' },
  removeLink: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  removeText: { fontSize: 15, fontWeight: '800' },
  status: { fontSize: 14, fontWeight: '700' },
  lastText: { fontSize: 13, fontWeight: '700', textAlign: 'center' },
  askTitle: { fontSize: 20, fontWeight: '800' },
  askLine: { fontSize: 15, fontWeight: '700', lineHeight: 22 },
  askWarn: { borderRadius: 16, padding: 12, flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  askWarnText: { flex: 1, fontSize: 14, fontWeight: '800', lineHeight: 21 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  full: { flex: 1, fontSize: 14, fontWeight: '700', lineHeight: 21 },
  iconRow: { flexDirection: 'row', gap: 8 },
  iconBtn: { flex: 1, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  colorRow: { flexDirection: 'row', justifyContent: 'space-between' },
  colorBtn: { width: 44, height: 44, borderRadius: 22 },
  sheetButtons: { flexDirection: 'row', gap: 12 },
  backup: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 2 },
  backupText: { fontSize: 15, fontWeight: '800' },
  unverifiedText: { fontSize: 14, fontWeight: '800', lineHeight: 21 },
  unverifiedRow: { gap: 2, paddingVertical: 6 },
  unverifiedWho: { gap: 2 },
});
