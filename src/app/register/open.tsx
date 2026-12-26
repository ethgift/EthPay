// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Address, Hex } from 'viem';

import { DoneRing } from '@/components/motion/DoneRing';
import { SwipeToConfirm } from '@/components/motion/SwipeToConfirm';
import { Button, Icon, Screen } from '@/components/ui';
import { KeepClear } from '@/components/ui/Sensitive';
import { activeAccount } from '@/core/accounts/accounts';
import { longAddress } from '@/core/accounts/addressText';
import type { TxRequest } from '@/core/chain/fees';
import type { Network } from '@/core/chain/networks';
import { bytesToHex } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';
import { useProtectedSurface } from '@/core/guard/protect';
import { contractText, createShopTx } from '@/core/shop/contract/calls';
import { factoryFor, isFactoryShop, madeByFactory, predictShop, shopAddressOf } from '@/core/shop/contract/chain';
import { addShop, editContract, findShop, MAX_SHOPS, newShop, replaceShop } from '@/core/shop/shop';
import { formatAmount } from '@/core/tokens/amount';
import { nativeToken, type Token } from '@/core/tokens/registry';
import { alpha, useTheme } from '@/theme';
import { getClient, useNetwork } from '@/wallet/chainState';
import { networkOfChain } from '@/wallet/extensionState';
import { SHOP_CONTRACT } from '@/wallet/features';
import { getShopsStore } from '@/wallet/protectedStores';
import { useShops } from '@/wallet/shopState';
import type { ConfirmProof } from '@/wallet/humanCheck';
import { txBusy, useFeeQuote, useShopTx } from '@/wallet/shopTx';
import { adoptTillKey, ensureTillKey, OPENING_TILL } from '@/wallet/tillKeys';
import { allTokens } from '@/wallet/tokenState';
import { useAuthLabel } from '@/wallet/useAuthLabel';
import { useWallet } from '@/wallet/WalletProvider';


/** What is about to be put on the chain, either new (from the 「お店をつくる」 screen) or kept from a try that did not finish. */
type Plan = { entryId: string; name: string; network: Network; token: Token; salt: Hex; saved: boolean };

type Prepared = { address: Address; tx: TxRequest; payoutHasCode: boolean } | { problem: 'offline' | 'account' | 'exists' | 'mismatch' };

/**
 * お店を置く (docs/SHOP_CONTRACT.md 置き方): making a shop's own contract.
 * One transaction to the chain's factory makes it and sets it up: its
 * name, the token it takes, this wallet's address as where the money goes,
 * and this phone as its first till.
 *
 * The shop is saved on the phone before the transaction goes out, with the
 * address it will have. If the app is closed in between, nothing is lost:
 * the same screen opens again from the shop and finishes the job, and the
 * same shop cannot be made twice.
 */
/** What the パスワード認証 for putting the shop's contract on the chain says. */
const openQuestion = (name: string) => `お店「${name}」のコントラクトを置きます。`;

export default function OpenShopScreen() {
  const t = useTheme();
  // Other apps' windows kept off the swipe that puts the contract on the chain (audit L34, A4-L76).
  useProtectedSurface('confirm');
  const router = useRouter();
  const wallet = useWallet();
  const authLabel = useAuthLabel();
  const account = activeAccount(wallet.accounts);
  const [current] = useNetwork();
  const params = useLocalSearchParams<{ id?: string; name?: string; token?: string }>();
  const shops = useShops();
  // A new shop gets its id and its salt once, for as long as this screen is up.
  const [fresh] = useState(() => ({ entryId: bytesToHex(randomBytes(8)), salt: `0x${bytesToHex(randomBytes(32))}` as Hex }));
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [notMade, setNotMade] = useState(false);

  const existing = findShop(shops, params.id ?? savedId);
  let plan: Plan | null = null;
  if (existing?.shop.contract?.salt) {
    const network = networkOfChain(existing.shop.chainId);
    const token = network ? (existing.shop.token === null ? nativeToken(network.id) : allTokens(network.id).find((x) => x.address?.toLowerCase() === existing.shop.token!.toLowerCase())) : undefined;
    if (network && token) plan = { entryId: existing.id, name: existing.shop.name, network, token, salt: existing.shop.contract.salt, saved: true };
  } else if (!params.id && params.name && params.token) {
    const token = allTokens(current.id).find((x) => x.id === params.token);
    if (token) plan = { entryId: fresh.entryId, name: params.name, network: current, token, salt: fresh.salt, saved: false };
  }

  const usable = SHOP_CONTRACT && !!plan && !!factoryFor(plan.network.chain.id) && contractText(plan.name);
  const planKey = usable && plan && account ? `${plan.entryId}:${plan.network.id}:${account.address}` : null;
  const [prepared, setPrepared] = useState<{ key: string; value: Prepared } | null>(null);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    if (!planKey || !plan || !account) return;
    let on = true;
    const p = plan;
    void (async () => {
      let value: Prepared;
      try {
        const client = getClient(p.network.id);
        const chainId = p.network.chain.id;
        // The address is worked out here; the chain's answer is only compared with it (audit R2-L14).
        const address = shopAddressOf(chainId, account.address, p.salt);
        const [said, signer, code] = await Promise.all([predictShop(client, chainId, account.address, p.salt), ensureTillKey(p.saved ? p.entryId : OPENING_TILL), client.getCode({ address: account.address })]);
        // A shop kept from an earlier try belongs to the account that began it.
        const kept = existing?.shop.contract?.address;
        if (!address || said.toLowerCase() !== address.toLowerCase()) value = { problem: 'mismatch' };
        else if (kept && kept.toLowerCase() !== address.toLowerCase()) value = { problem: 'account' };
        else if (await isFactoryShop(client, chainId, address)) value = { problem: 'exists' };
        else {
          const tx = createShopTx(account.address, chainId, { name: p.name, payout: account.address, tokens: [p.token.address], till: 1, tillSigner: signer }, p.salt);
          value = { address, tx, payoutHasCode: !!code && code !== '0x' };
        }
      } catch {
        value = { problem: 'offline' };
      }
      if (on) setPrepared({ key: planKey, value });
    })();
    return () => {
      on = false;
    };
    // `planKey` stands for the plan and the account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planKey, turn]);

  const ready = prepared && prepared.key === planKey ? prepared.value : null;
  const tx = ready && 'tx' in ready ? ready.tx : null;
  const { phase, run } = useShopTx(plan?.network ?? null, account);
  const { fee, error: feeError } = useFeeQuote(plan?.network ?? null, phase.kind === 'idle' || phase.kind === 'failed' || phase.kind === 'unknown' ? tx : null);
  const busy = txBusy(phase);

  if (!plan || !account || !usable) {
    return (
      <Screen title="お店を置く" back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>
          {plan && !contractText(plan.name) ? 'この名前は、コントラクトに書けません。引用符（"）や \\ をなくすか、短くしてください。' : 'このネットワークでは、コントラクトのお店を置けません。'}
        </Text>
      </Screen>
    );
  }

  const entryId = plan.entryId;
  // On to the shop's settings: the menu, the coupons and the button that opens the register are there.
  const done = () => router.dismissTo({ pathname: '/register/setup', params: { id: entryId } });

  // Already on the chain (an earlier try went through after all): there is nothing left to send.
  if (ready && 'problem' in ready && ready.problem === 'exists' && plan.saved) {
    return (
      <Screen title="お店を置く" back footer={<Button label="お店の設定へ" trailingIcon="arrowRight" onPress={done} />}>
        <View style={styles.center}>
          <DoneRing state="done" size={96} color={t.colors.accent} onColor="#FFFFFF" accessibilityLabel="置いてあります" />
          <Text style={[styles.title, { color: t.colors.ink }]}>このお店は、もう置いてあります</Text>
        </View>
      </Screen>
    );
  }

  if (notMade) {
    return (
      <Screen title="お店を置く" back>
        <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]}>
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.noticeText, { color: t.colors.danger }]} accessibilityLiveRegion="polite">
            取引は通りましたが、このお店のコントラクトが、このアカウントのものとして置かれたことを確かめられませんでした。このお店では、会計をしないでください。
          </Text>
        </View>
      </Screen>
    );
  }

  if (phase.kind === 'done') {
    return (
      <Screen footer={<Button label="お店の設定へ" trailingIcon="arrowRight" onPress={done} />}>
        <View style={styles.center}>
          <DoneRing state="done" size={120} color={t.colors.accent} onColor="#FFFFFF" accessibilityLabel="お店を置きました" />
          <Text style={[styles.title, { color: t.colors.ink }]} accessibilityLiveRegion="polite">
            お店を置きました
          </Text>
          <Text style={[styles.sub, { color: t.colors.sub, textAlign: 'center' }]}>つぎに、クーポンの種類や、配る決まりを決められます。決めなくても、会計はできます。</Text>
        </View>
      </Screen>
    );
  }

  const open = async (proof: ConfirmProof) => {
    if (!tx || !ready || !('address' in ready)) return;
    const p = plan!;
    if (!p.saved) {
      try {
        // The key the transaction names is this shop's from here on (a shop saved without its key could ring nothing up).
        await adoptTillKey(OPENING_TILL, p.entryId);
        getShopsStore().update((l) =>
          findShop(l, p.entryId)
            ? l
            : addShop(l, {
                id: p.entryId,
                shop: newShop({
                  name: p.name,
                  chainId: p.network.chain.id,
                  token: p.token.address,
                  contract: { address: ready.address, till: 1, role: 'owner', salt: p.salt, owner: account!.address, payout: account!.address },
                }),
                now: Date.now(),
              }),
        );
        setSavedId(p.entryId);
        setSaveFailed(false);
      } catch {
        // Nothing was sent. The key is made again the next time this screen is opened.
        return setSaveFailed(true);
      }
    }
    const result = await run(tx, openQuestion(p.name), undefined, proof);
    // Went through: the factory must say it made this shop, for this account (audit R2-L14). Otherwise the shop
    // the phone saved is not the one that was made, and no order is taken for it.
    if (result.ok && !madeByFactory(p.network.chain.id, result.logs, ready.address, account!.address)) {
      setNotMade(true);
      return;
    }
    if (result.ok) {
      try {
        getShopsStore().update((l) => replaceShop(l, p.entryId, (s) => editContract(s, { fromBlock: Number(result.blockNumber) }), Date.now()));
      } catch {
        // The shop is on the chain; its records will be read from a little further back.
      }
    }
  };

  const problem = ready && 'problem' in ready ? ready.problem : null;
  const full = !plan.saved && shops.length >= MAX_SHOPS;
  const coin = nativeToken(plan.network.id);
  return (
    <Screen title="お店を置く" back scroll>
      <Text style={[styles.sub, { color: t.colors.sub }]}>
        このお店だけのコントラクトを、{plan.network.name} に 1 つ置きます。置いたあとは、あなたのアカウントだけが設定を変えられます。運営は、鍵もお金も手数料も受け取りません。
      </Text>

      <KeepClear style={[styles.box, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <Line label="お店の名前" value={plan.name} />
        <Line label="受け取るトークン" value={`${plan.token.symbol}・${plan.network.name}`} />
        {/* Whose address: the name and 8 + 8 characters (audit R2-M3). */}
        <Line label="お金の届け先" value={`あなた（『${account.name}』${longAddress(account.address)}）`} />
        <Line label="この端末" value="端末 1 として登録" />
        <Line
          label={'ネットワーク手数料\n（運営は受け取りません）'}
          value={fee ? `約 ${formatAmount(fee.likelyFee, 18, 6)} ${coin.symbol}` : feeError ? '見積もれません' : '…'}
        />
      </KeepClear>

      <View style={[styles.notice, { backgroundColor: t.colors.accentSoft }]}>
        <Icon name="warning" size={22} color={t.colors.accent} />
        <Text style={[styles.noticeText, { color: t.colors.accent }]}>
          コントラクトは、あとから作り変えられません。お店の名前は変えられます。外部の監査は、まだ受けていません（開発用のビルドだけの機能です）。
        </Text>
      </View>

      {ready && 'payoutHasCode' in ready && ready.payoutHasCode && plan.token.address === null ? (
        <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]}>
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.noticeText, { color: t.colors.danger }]}>
            このアカウントには、プログラムが付いています（スマートアカウントなど）。{plan.token.symbol} の支払いを受け取れないと、お客さんの支払いが通りません。ふつうのアカウントで作ることを、おすすめします。
          </Text>
        </View>
      ) : null}
      {problem === 'offline' ? (
        <View style={{ gap: 12 }}>
          <Text style={[styles.sub, { color: t.colors.danger }]}>ネットワークにつながりませんでした。</Text>
          <Button label="もう一度ためす" variant="secondary" icon="reload" onPress={() => setTurn((n) => n + 1)} />
        </View>
      ) : null}
      {problem === 'mismatch' ? (
        <Text style={[styles.sub, { color: t.colors.danger }]}>接続先（RPC）の答えが、この端末で計算したお店のアドレスと合いません。接続先が正しいか確かめてください。何も送っていません。</Text>
      ) : null}
      {problem === 'account' ? <Text style={[styles.sub, { color: t.colors.danger }]}>このお店は、別のアカウントで作りはじめたものです。そのアカウントに切り替えてから、もう一度ひらいてください。</Text> : null}
      {problem === 'exists' ? <Text style={[styles.sub, { color: t.colors.danger }]}>同じお店が、もう置かれています。お店の一覧にもどってください。</Text> : null}
      {full ? <Text style={[styles.sub, { color: t.colors.danger }]}>お店は {MAX_SHOPS} 個までです。</Text> : null}
      {saveFailed ? <Text style={[styles.sub, { color: t.colors.danger }]}>この端末に、お店を保存できませんでした。何も送っていません。前の画面にもどって、もう一度ためしてください。</Text> : null}
      {feeError && !problem ? <Text style={[styles.sub, { color: t.colors.danger }]}>手数料のための残高（{coin.symbol}）が足りないようです。</Text> : null}
      {phase.kind === 'failed' || phase.kind === 'reverted' ? (
        // `turn`: kept, and goes in after the account's earlier transaction (D161): not a failure.
        <Text style={[styles.sub, { color: phase.kind === 'failed' && phase.turn ? t.colors.sub : t.colors.danger }]} accessibilityLiveRegion="polite">
          {phase.kind === 'reverted'
            ? '置けませんでした。手数料だけかかっています。'
            : phase.turn
              ? '前の取引が入るのを待っています'
              : '送れませんでした。もう一度スワイプすると、同じものを送り直します（お店が 2 つできることはありません）。'}
        </Text>
      ) : null}
      {phase.kind === 'unknown' ? <Text style={[styles.sub, { color: t.colors.sub }]}>送れたか、まだ確かめられません。もう一度スワイプすると、同じものを送り直します（お店が 2 つできることはありません）。</Text> : null}
      {phase.kind === 'slow' ? <Text style={[styles.sub, { color: t.colors.sub }]}>送りました。完了まで少し時間がかかっています。お店の一覧から、あとで確かめられます。</Text> : null}

      {busy ? (
        <View style={styles.busy} accessibilityLiveRegion="polite">
          <DoneRing state="loading" size={28} color={t.colors.accent} trackColor={alpha(t.colors.accent, 0.2)} accessibilityLabel="置いています" />
          <Text style={[styles.busyText, { color: t.colors.ink }]}>{phase.kind === 'preparing' ? '準備しています' : phase.kind === 'sending' ? '送っています' : 'ブロックに入るのを待っています'}</Text>
        </View>
      ) : phase.kind === 'slow' ? (
        <Button label="お店の一覧へ" onPress={() => router.dismissTo('/shop')} />
      ) : (
        <View style={{ gap: 10 }}>
          <SwipeToConfirm label="スワイプでお店を置く" disabled={!tx || !fee || full} resetKey={phase} assistPrompt={openQuestion(plan?.name ?? '')} onConfirm={(proof) => void open(proof)} />
          <Text style={[styles.sub, { color: t.colors.sub, textAlign: 'center' }]}>スワイプのあと、{authLabel}で確かめます</Text>
        </View>
      )}
    </Screen>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={styles.line}>
      <Text style={[styles.label, { color: t.colors.sub }]}>{label}</Text>
      <Text style={[styles.value, { color: t.colors.ink }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  title: { fontSize: 26, fontWeight: '800', textAlign: 'center' },
  sub: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
  box: { borderRadius: 26, paddingHorizontal: 18, paddingVertical: 6 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, minHeight: 52, paddingVertical: 8 },
  label: { fontSize: 14, fontWeight: '700', lineHeight: 20 },
  value: { flex: 1, fontSize: 16, fontWeight: '800', lineHeight: 23, textAlign: 'right' },
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  busy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, minHeight: 64 },
  busyText: { fontSize: 16, fontWeight: '800' },
});
