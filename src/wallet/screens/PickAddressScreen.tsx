import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Skeleton } from '@/components/motion/Skeleton';
import { useToast } from '@/components/motion/Toast';
import { Button, Icon, Screen } from '@/components/ui';
import { CautionNote } from '@/components/wallet/CautionNote';
import { fetchBalances } from '@/core/tokens/balances';
import { deriveAddresses, seedFromMnemonic, type DerivedAccount } from '@/core/wallet/derive';
import { wipe } from '@/core/wallet/wipe';
import { ACCOUNT_COLORS } from '@/core/accounts/accounts';
import { t as tl } from '@/i18n';
import { avatarGradient, fonts, useTheme } from '@/theme';
import { getClient, useNetwork } from '@/wallet/chainState';
import { addWalletErrorText } from '@/wallet/addWalletError';
import { importDraft } from '@/wallet/importDraft';
import { IMPORT_WARNING } from '@/wallet/importWarning';
import { shownTokens } from '@/wallet/tokenState';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { useWallet } from '@/wallet/WalletProvider';

const PAGE = 5;

/** What the current network said of an address: something is there, nothing is, or not all of it could be read. */
type Held = 'some' | 'none' | 'unread';

/**
 * 6-5 使うアドレスを選ぶ: the first addresses of the imported phrase
 * (m/44'/60'/0'/0/n), five at a time. Ones holding something on the
 * current network say so and are pre-selected, the first one too unless it
 * was read as empty (C291); otherwise just the first. Which network that is
 * stands over the list, with whether the balances are being read or could
 * not be (C292, C301). An address in the wallet already says so and cannot
 * be picked.
 * 「残高あり」 is grey, not green: money on somebody else's words is no
 * reason to use them (audit R2-L9), and the warning about words somebody
 * gave stands over the list.
 */
export default function PickAddressScreen() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const authorize = useAuthorize();
  const toast = useToast();
  const [mnemonic, setMnemonic] = useState(() => importDraft.get());
  // Read back from the owner's cloud just now (クラウドからの復元): the wallet is marked as saved there.
  const [cloud] = useState(() => importDraft.cloud());
  // The screen keeps its own copy; the shared one goes when the screen goes, whether or not it added (audit A2-L13).
  useEffect(() => () => importDraft.clear(), []);
  // The first run started over (away longer than the auto-lock time, D107): the screens go back to the first one,
  // and this copy goes too, should the screen still be there.
  const [round] = useState(wallet.setupRound);
  if (wallet.setupRound !== round && mnemonic) setMnemonic(null);
  const [rows, setRows] = useState<DerivedAccount[]>([]);
  const [loading, setLoading] = useState(true);
  /** By index, once answered. */
  const [held, setHeld] = useState<ReadonlyMap<number, Held>>(new Map());
  /** Pages of balances being read. */
  const [reading, setReading] = useState(0);
  const [network] = useNetwork();
  const listed = new Set([...wallet.accounts.accounts, ...wallet.unverified].map((a) => a.address));
  // 6-5: picked by default, until the owner picks by hand.
  const byDefault = new Set(rows.filter((r) => held.get(r.index) === 'some' && !listed.has(r.address)).map((r) => r.index));
  if (rows.length && !listed.has(rows[0].address) && (!byDefault.size || held.get(0) !== 'none')) byDefault.add(0);
  const [byHand, setByHand] = useState<ReadonlySet<number> | null>(null);
  const selected = byHand ?? byDefault;

  const derivePage = (from: number) => {
    if (!mnemonic) return;
    // Runs after a short delay so the skeleton paints before the (blocking) derivation.
    setTimeout(() => {
      const seed = seedFromMnemonic(mnemonic);
      const more = deriveAddresses(seed, from, PAGE);
      wipe(seed);
      setRows((r) => [...r, ...more]);
      setLoading(false);
      void checkFunds(more);
    }, 30);
  };

  const checkFunds = async (list: DerivedAccount[]) => {
    const tokens = shownTokens(network.id);
    setReading((n) => n + 1);
    const results = await Promise.all(
      list.map((r) =>
        fetchBalances(getClient(network.id), r.address, tokens).then(
          // One left out could not be read: that is not nothing.
          (b): Held => (Object.values(b).some((v) => v > 0n) ? 'some' : tokens.every((x) => b[x.id] !== undefined) ? 'none' : 'unread'),
          (): Held => 'unread',
        ),
      ),
    );
    setReading((n) => n - 1);
    setHeld((h) => new Map([...h, ...list.map((r, i) => [r.index, results[i]] as const)]));
  };
  const unread = rows.filter((r) => held.get(r.index) === 'unread');

  const loadMore = () => {
    setLoading(true);
    derivePage(rows.length);
  };

  useEffect(() => {
    derivePage(0); // `loading` starts true for the first page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!mnemonic) {
    return (
      <Screen back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>{tl('もう一度、言葉を入れてください')}</Text>
      </Screen>
    );
  }

  const toggle = (i: number) => {
    const n = new Set(selected);
    if (n.has(i)) n.delete(i);
    else n.add(i);
    setByHand(n);
  };

  const add = async () => {
    const picks = rows.filter((r) => selected.has(r.index)).map((r) => ({ index: r.index, address: r.address }));
    const pending = { kind: 'mnemonic' as const, words: mnemonic, backup: cloud ?? ('imported' as const), picks };
    importDraft.clear();
    if (wallet.status === 'new') {
      wallet.startImport(pending);
      router.push('/pin-setup');
    } else {
      // Asked once, at the end of the import (audit R2-M3), with the warning read first (R2-L9).
      if (!(await authorize(authPrompts.walletImport, 'wallet.add', { warning: IMPORT_WARNING.words }))) return;
      try {
        await wallet.addWallet(pending);
      } catch (e) {
        // Nothing was added (no secret is kept either): one of the picked addresses is in the list already, or it could
        // not be saved. Said as the import screen says it (found 2026-12-17: nothing was said, and the screen stayed).
        toast.show(addWalletErrorText(e));
        return;
      }
      router.dismissTo('/manage/wallets');
    }
  };

  const count = selected.size;
  return (
    <Screen
      title={tl('使うアドレスを\n選んでください')}
      back
      scroll
      footer={<Button label={tl('{n} つを追加する', { n: count })} disabled={count === 0} onPress={add} />}
    >
      <CautionNote testID="import-warning" text={IMPORT_WARNING.words} />
      {/* The first run only: nothing else of the phone before comes back, and nothing said so (C294). */}
      {wallet.status === 'new' ? (
        <Text testID="restore-only" style={[t.type.body, { color: t.colors.ink }]}>
          {tl('戻るのは、アドレスとお金だけです。アドレス帳や送金の記録、設定は戻りません。')}
        </Text>
      ) : null}
      <View>
        <Text testID="pick-network" style={[t.type.body, { color: t.colors.sub }]}>
          {tl('ここに出る残高は、{network} のものだけです。', { network: network.name })}
        </Text>
        {loading || reading ? (
          <Text style={[styles.state, { color: t.colors.sub }]}>{tl('残高を読んでいます…')}</Text>
        ) : unread.length ? (
          <Pressable accessibilityRole="button" onPress={() => void checkFunds(unread)} style={styles.retry}>
            <Text style={[styles.state, { color: t.colors.sub }]}>{tl('残高を読めませんでした　もう一度')}</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={{ gap: 10 }}>
        {rows.map((r) => {
          const added = listed.has(r.address);
          const on = !added && selected.has(r.index);
          const number = { n: r.index + 1 };
          const note = added ? tl('{n}番目　追加済み', number) : held.get(r.index) === 'some' ? tl('{n}番目　残高あり', number) : tl('{n}番目', number);
          return (
            <Pressable
              key={r.index}
              role="checkbox"
              aria-checked={on}
              disabled={added}
              accessibilityLabel={tl('{n}番目のアドレス {address}', { n: r.index + 1, address: r.address })}
              accessibilityHint={added ? note : undefined}
              onPress={() => toggle(r.index)}
              style={[styles.row, { backgroundColor: on ? t.colors.accentSoft : t.colors.surface, boxShadow: t.shadows.soft }]}
            >
              <View style={[styles.avatar, { backgroundImage: avatarGradient(ACCOUNT_COLORS[r.index % ACCOUNT_COLORS.length]) }]} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={[styles.addr, { color: t.colors.ink }]}>
                  {tl('{start} ・・ {end}', { start: r.address.slice(0, 6), end: r.address.slice(-4) })}
                </Text>
                <Text style={[t.type.small, { color: t.colors.sub }]}>{note}</Text>
              </View>
              {added ? null : (
                <View style={[styles.box, { backgroundColor: on ? t.colors.accent : t.colors.raise }]}>
                  {on ? <Icon name="check" size={20} color={t.colors.onAccent} /> : null}
                </View>
              )}
            </Pressable>
          );
        })}
        {loading ? Array.from({ length: PAGE }, (_, i) => <Skeleton key={i} width="100%" height={80} radius={24} />) : null}
      </View>
      {!loading ? (
        <Pressable accessibilityRole="button" onPress={loadMore} style={styles.more}>
          <Text style={[styles.moreText, { color: t.colors.accent }]}>{tl('もっと表示する')}</Text>
        </Pressable>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { height: 80, borderRadius: 24, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatar: { width: 44, height: 44, borderRadius: 22 },
  addr: { fontSize: 19, fontFamily: fonts.latinBold },
  box: { width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  retry: { minHeight: 44, justifyContent: 'center' },
  state: { fontSize: 14, fontWeight: '700', lineHeight: 22 },
  more: { height: 44, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontSize: 16, fontWeight: '800' },
});
