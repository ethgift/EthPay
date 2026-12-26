// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getAddress, isAddress, type Address } from 'viem';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { DoneRing } from '@/components/motion/DoneRing';
import { useToast } from '@/components/motion/Toast';
import { Button, Icon, Pill, Screen, TextField } from '@/components/ui';
import { QrCode } from '@/components/wallet/QrCode';
import { activeAccount } from '@/core/accounts/accounts';
import type { Network } from '@/core/chain/networks';
import { bytesToHex } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';
import { factoryFor, isFactoryShop, readShop, type ShopOnChain } from '@/core/shop/contract/chain';
import { encodeTill } from '@/core/shop/contract/payload';
import { NATIVE } from '@/core/shop/contract/ticket';
import { addShop, MAX_SHOPS, newShop } from '@/core/shop/shop';
import { nativeToken, type Token } from '@/core/tokens/registry';
import { alpha, useTheme } from '@/theme';
import { getClient, useNetwork } from '@/wallet/chainState';
import { networkOfChain } from '@/wallet/extensionState';
import { getShopsStore } from '@/wallet/protectedStores';
import { useScanned } from '@/wallet/shopChain';
import { adoptTillKey, ensureTillKey, OPENING_TILL, PENDING_TILL, replaceTillKey } from '@/wallet/tillKeys';
import { allTokens } from '@/wallet/tokenState';
import { useWallet } from '@/wallet/WalletProvider';

type Problem = 'network' | 'unverified' | 'unregistered' | 'challenge' | 'not-owner' | 'token' | 'exists' | 'full' | 'offline' | 'save';

const PROBLEM_TEXT: Record<Problem, string> = {
  network: 'このお店のネットワークが、ウォレットにありません。',
  unverified: '本物のお店のコントラクトか、確かめられませんでした。',
  unregistered: 'この端末は、まだお店に登録されていません。先に、持ち主の端末で、上のQRコードを読み取って登録してもらってください。',
  challenge: 'このお店のQRコードは、この端末がいま出したQRコードに答えたものではありません。持ち主の端末で、この端末のQRコードを読み取ってもらい、そこに出るお店のQRコードを読み取ってください。',
  'not-owner': 'いまのアカウントは、このお店の持ち主ではありません。持ち主のアカウントに切り替えてから、もう一度ためしてください。',
  token: 'このお店が受け取るトークンが、ウォレットのトークンにありません。先に、トークンの管理で足してください。',
  exists: 'このお店は、もうこの端末にあります。',
  full: `お店は ${MAX_SHOPS} 個までです。`,
  offline: 'ネットワークにつながりませんでした。もう一度ためしてください。',
  save: 'この端末に、お店を保存できませんでした。店員の端末の時は、この画面を開き直して、新しいQRコードを、持ち主にもう一度読み取ってもらってください。',
};

/** A shop that was looked up on the chain and can be added to this phone, shown before it is. */
type Found = { role: 'owner' | 'staff'; network: Network; address: Address; till: number; chain: ShopOnChain; token: Token };

/**
 * お店に加わる (docs/SHOP_CONTRACT.md 端末の共有): a phone that is not the
 * owner's becomes one of a shop's tills. It makes a signing-only key and
 * shows its address; the owner's phone reads that and registers it; this
 * phone then reads the owner's QR for the shop.
 *
 * The same screen puts an owner's own shop back on a phone (a new phone,
 * or after the shop was taken off this one): by its address, when the
 * contract names the wallet's account as its owner.
 *
 * Nothing from a QR or a pasted address is taken on trust: the contract
 * must be one the chain's factory made, and what it says (its name, its
 * owner, where the money goes) is shown before anything is saved. A staff
 * phone needs no money, and learns no secret.
 */
export default function JoinShopScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const wallet = useWallet();
  const account = activeAccount(wallet.accounts);
  const [current] = useNetwork();
  // A new key and a new random value each time this screen asks to join (audit L23).
  const [me, setMe] = useState<{ signer: Address; challenge: string } | null>(null);
  const [turn, setTurn] = useState(0);
  // The QR is put away once the owner has read it (this phone goes on to read the shop's).
  const [hidden, setHidden] = useState(false);
  const signer = me?.signer ?? null;
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'checking' } | { kind: 'failed'; problem: Problem } | { kind: 'found'; found: Found }>({ kind: 'idle' });
  const [own, setOwn] = useState('');

  useEffect(() => {
    let on = true;
    void replaceTillKey(PENDING_TILL).then(
      (a) => on && setMe({ signer: a, challenge: bytesToHex(randomBytes(8)) }),
      () => {},
    );
    return () => {
      on = false;
    };
  }, [turn]);
  const showAgain = () => {
    setHidden(false);
    setMe(null);
    setTurn((n) => n + 1);
  };

  const fail = (problem: Problem) => setState({ kind: 'failed', problem });

  /** Looks a shop up and, when this phone may be added to it, shows it. `till` null: as its owner. */
  const lookUp = async (chainId: number, address: Address, till: number | null, challenge?: string) => {
    // A shop's QR that does not answer this phone's own is someone else's (audit L23).
    if (till !== null && (!me || challenge !== me.challenge)) return fail('challenge');
    setState({ kind: 'checking' });
    const network = networkOfChain(chainId);
    if (!network) return fail('network');
    const list = getShopsStore().get();
    if (list.some((e) => e.shop.chainId === chainId && e.shop.contract?.address.toLowerCase() === address.toLowerCase())) return fail('exists');
    if (list.length >= MAX_SHOPS) return fail('full');
    try {
      const client = getClient(network.id);
      if (!factoryFor(chainId) || !(await isFactoryShop(client, chainId, address))) return fail('unverified');
      const chain = await readShop(client, address);
      // The register rings up in one token: the first one the shop takes that this wallet lists.
      const known = allTokens(network.id);
      const token = chain.tokens.map((a) => (a === NATIVE ? nativeToken(network.id) : known.find((x) => x.address?.toLowerCase() === a.toLowerCase()))).find((x) => !!x);
      if (!token) return fail('token');
      if (till === null) {
        if (!account || chain.owner.toLowerCase() !== account.address.toLowerCase()) return fail('not-owner');
        // This phone becomes a new till: the first number the shop does not use.
        let free = 1;
        while (chain.tills.some((x) => x.till === free)) free += 1;
        return setState({ kind: 'found', found: { role: 'owner', network, address, till: free, chain, token } });
      }
      const registered = chain.tills.find((x) => x.till === till)?.signer;
      if (!signer || !registered || registered.toLowerCase() !== signer.toLowerCase()) return fail('unregistered');
      setState({ kind: 'found', found: { role: 'staff', network, address, till, chain, token } });
    } catch {
      fail('offline');
    }
  };
  useScanned('join', (r) => void lookUp(r.chainId, r.shop, r.till, r.challenge));

  const adding = useRef(false);
  const add = async (f: Found) => {
    // One tap, one shop.
    if (adding.current) return;
    adding.current = true;
    try {
      if (getShopsStore().get().some((e) => e.shop.chainId === f.network.chain.id && e.shop.contract?.address.toLowerCase() === f.address.toLowerCase())) return fail('exists');
      const entryId = bytesToHex(randomBytes(8));
      const shop = newShop({ name: f.chain.name || 'お店', chainId: f.network.chain.id, token: f.token.address, contract: { address: f.address, till: f.till, role: f.role, owner: f.chain.owner, payout: f.chain.payout } });
      // The key first: a shop saved without its key could not ring anything up.
      if (f.role === 'staff') await adoptTillKey(PENDING_TILL, entryId);
      else {
        await ensureTillKey(OPENING_TILL);
        await adoptTillKey(OPENING_TILL, entryId);
      }
      getShopsStore().update((l) => addShop(l, { id: entryId, shop, now: Date.now() }));
      toast.show(f.role === 'staff' ? `「${shop.name}」に加わりました` : `「${shop.name}」を足しました`);
      // The owner's phone is not a till yet: the shop's contract screen offers to register it.
      if (f.role === 'owner') router.dismissTo({ pathname: '/register/contract', params: { id: entryId } });
      else router.dismissTo('/shop');
    } catch {
      fail('save');
    } finally {
      adding.current = false;
    }
  };

  const typed = own.trim();
  const ownValid = /^0x[0-9a-fA-F]{40}$/.test(typed) && isAddress(typed, { strict: false });
  const found = state.kind === 'found' ? state.found : null;

  return (
    <Screen title="お店に加わる" back scroll>
      <Text style={[styles.body, { color: t.colors.sub }]}>
        ほかの人のお店の、レジの端末になります。この端末に、署名だけの鍵を作りました。お金は入らず、お店のお金を動かすこともできません。
      </Text>

      <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <Text style={[styles.step, { color: t.colors.accent }]}>1　持ち主の端末で、このQRコードを読み取ってもらう</Text>
        {hidden ? (
          <View style={[styles.wait, { gap: 12 }]}>
            <Text style={[styles.hint, { color: t.colors.sub, textAlign: 'center' }]}>QRコードはしまいました。まだ読み取ってもらっていない時は、出し直してください（新しい鍵とQRコードになります）。</Text>
            <Button label="QRコードを出し直す" variant="secondary" icon="reload" onPress={showAgain} />
          </View>
        ) : me ? (
          <QrCode value={encodeTill(me.signer, me.challenge)} size={232} />
        ) : (
          <View style={styles.wait}>
            <DoneRing state="loading" size={40} color={t.colors.accent} trackColor={alpha(t.colors.accent, 0.2)} accessibilityLabel="準備しています" />
          </View>
        )}
        <Text style={[styles.hint, { color: t.colors.sub }]}>持ち主は、お店の設定 →「お店のコントラクト」→「店員の端末を足す」で読み取ります。</Text>
        {__DEV__ && me && !hidden ? (
          <View style={{ alignItems: 'center' }}>
            <Pill
              label="QRの中身をコピー（開発用）"
              icon="copy"
              size="sm"
              onPress={async () => {
                await Clipboard.setStringAsync(encodeTill(me.signer, me.challenge));
                toast.show('コピーしました');
              }}
            />
          </View>
        ) : null}
      </View>

      <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <Text style={[styles.step, { color: t.colors.accent }]}>2　登録がすんだら、持ち主の端末に出るお店のQRコードを読み取る</Text>
        <Text style={[styles.hint, { color: t.colors.sub }]}>お店が本物か、この端末が登録されているかを、チェーンで確かめてから加わります。</Text>
        <Button
          label="お店のQRを読み取る"
          icon="scan"
          disabled={!signer || state.kind === 'checking'}
          onPress={() => {
            setHidden(true);
            router.push({ pathname: '/scan', params: { want: 'join' } });
          }}
        />
      </View>

      {state.kind === 'checking' ? (
        <View style={styles.busy} accessibilityLiveRegion="polite">
          <DoneRing state="loading" size={28} color={t.colors.accent} trackColor={alpha(t.colors.accent, 0.2)} accessibilityLabel="確かめています" />
          <Text style={[styles.busyText, { color: t.colors.ink }]}>お店を確かめています</Text>
        </View>
      ) : null}
      {state.kind === 'failed' ? (
        <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.noticeText, { color: t.colors.danger }]}>{PROBLEM_TEXT[state.problem]}</Text>
        </View>
      ) : null}

      <View style={{ gap: 12 }}>
        <Text style={[styles.section, { color: t.colors.sub }]}>自分のお店を、この端末に入れ直す（持ち主）</Text>
        <Text style={[styles.hint, { color: t.colors.sub }]}>
          機種を変えた時や、この端末からお店を消した時に使います。お店を作ったアカウントで、{current.name} にあるお店のコントラクトのアドレスを入れてください。
        </Text>
        <TextField label="お店のコントラクトのアドレス（0x…）" value={own} onChangeText={setOwn} autoCapitalize="none" autoCorrect={false} keyboardType="visible-password" invalid={!!typed && !ownValid} />
        <Button label="確かめる" variant="secondary" disabled={!ownValid || state.kind === 'checking'} onPress={() => void lookUp(current.chain.id, getAddress(typed), null)} />
      </View>

      <BottomSheet visible={!!found} onClose={() => setState({ kind: 'idle' })} accessibilityLabel="お店を足す">
        {found ? (
          <View style={{ gap: 14 }}>
            <Text style={[t.type.title, { color: t.colors.ink }]}>{found.role === 'staff' ? 'このお店に加わりますか？' : 'このお店を、この端末に足しますか？'}</Text>
            <View style={[styles.box, { backgroundColor: t.colors.bg }]}>
              <Fact label="お店の名前" value={found.chain.name || '（名前なし）'} />
              {/* In full, to be held against the owner's screen (audit L23). */}
              <Fact label="持ち主" value={found.role === 'owner' ? `あなた（${found.chain.owner}）` : found.chain.owner} />
              <Fact label="お金の届け先" value={found.chain.payout} />
              <Fact label="受け取るトークン" value={`${found.token.symbol}・${found.network.name}`} />
              <Fact label="この端末" value={found.role === 'staff' ? `端末 ${found.till}（登録ずみ）` : `端末 ${found.till}（このあと登録します）`} />
            </View>
            <Text style={[styles.hint, { color: t.colors.sub }]}>
              {found.role === 'staff'
                ? 'お店の名前は、お店が自分でつけたものです。持ち主と届け先が、持ち主の端末に出ているものと同じか、最後の8文字まで確かめてください。会計のお金は、上の届け先に届きます。'
                : 'この端末は、まだお店の端末ではありません。足したあと、お店のコントラクトの画面で「この端末を登録する」を押してください。'}
            </Text>
            <Button label={found.role === 'staff' ? '加わる' : '足す'} onPress={() => void add(found)} />
            <Button label="やめる" variant="secondary" onPress={() => setState({ kind: 'idle' })} />
          </View>
        ) : null}
      </BottomSheet>
    </Screen>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={styles.fact}>
      <Text style={[styles.factLabel, { color: t.colors.sub }]}>{label}</Text>
      <Text style={[styles.factValue, { color: t.colors.ink }]} numberOfLines={3} selectable>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
  card: { borderRadius: 28, padding: 18, gap: 14 },
  step: { fontSize: 16, fontWeight: '800', lineHeight: 24 },
  section: { fontSize: 15, fontWeight: '800', marginTop: 6 },
  hint: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  wait: { height: 244, alignItems: 'center', justifyContent: 'center' },
  busy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, minHeight: 56 },
  busyText: { fontSize: 16, fontWeight: '800' },
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  box: { borderRadius: 22, paddingHorizontal: 18, paddingVertical: 6 },
  fact: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, minHeight: 44, paddingVertical: 6 },
  factLabel: { fontSize: 14, fontWeight: '700' },
  factValue: { flex: 1, fontSize: 16, fontWeight: '800', lineHeight: 23, textAlign: 'right' },
});
