// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Address } from 'viem';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { DoneRing } from '@/components/motion/DoneRing';
import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { TxSheet, type TxAction } from '@/components/shop/TxSheet';
import { Button, Icon, Pill, Screen, Switch, TextField, type IconName } from '@/components/ui';
import { QrCode } from '@/components/wallet/QrCode';
import { activeAccount } from '@/core/accounts/accounts';
import { longAddress } from '@/core/accounts/addressText';
import { cancelOwnerOfferTx, cancelPayoutTx, contractText, publishMenuTx, setClosedTx, setNameTx, setTillTx } from '@/core/shop/contract/calls';
import { CONTRACT_LIMITS, type Till } from '@/core/shop/contract/chain';
import { encodeMenu, MenuTooLarge } from '@/core/shop/contract/menu';
import { encodeJoin } from '@/core/shop/contract/payload';
import { NATIVE } from '@/core/shop/contract/ticket';
import { allItems, CONTRACT_LIMITS_LOCAL, editContract, editShop, replaceShop, SHOP_LIMITS, type Shop } from '@/core/shop/shop';
import { alpha, useTheme } from '@/theme';
import { getShopsStore } from '@/wallet/protectedStores';
import { tillStatus, useScanned, useShopView, useTillAddress } from '@/wallet/shopChain';
import { SHOP_PROBLEM_TEXT, shopParts, useShop } from '@/wallet/shopState';
import { dayTimeText } from '@/wallet/shopWords';
import { useWallet } from '@/wallet/WalletProvider';

const short = (a: string) => `${a.slice(0, 6)}・・・${a.slice(-4)}`;

// `challenge`: the random value the staff phone's QR carried; the shop's QR gives it back (audit L23).
type Sheet = { kind: 'name' } | { kind: 'till'; till: Till } | { kind: 'addTill'; signer: Address; challenge: string } | { kind: 'joinQr'; till: number; challenge: string } | null;

/**
 * お店のコントラクト (docs/SHOP_CONTRACT.md): what the chain says about
 * the shop, and what its owner can set there. Everything shown is read
 * from the contract, after the chain's factory has confirmed that it made
 * it. Every change is one transaction, confirmed in a sheet with Face ID
 * or the PIN; the operator has no part in any of them.
 */
export default function ContractScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const wallet = useWallet();
  const account = activeAccount(wallet.accounts);
  const { id } = useLocalSearchParams<{ id?: string }>();
  const shop = useShop(id);
  const found = shop ? shopParts(shop) : null;
  const parts = found?.ok ? found.parts : null;
  const contract = shop?.contract;
  const view = useShopView(contract && parts ? parts.network : null, contract?.address, parts ? parts.token.address : undefined);
  const mine = useTillAddress(contract ? id : null);
  const [action, setAction] = useState<TxAction | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const close = () => setSheet(null);
  useScanned('till', (r) => setSheet({ kind: 'addTill', signer: r.signer, challenge: r.challenge }));

  if (!id || !shop || !contract || !account) {
    return (
      <Screen title="お店のコントラクト" back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>このお店は、もうありません。</Text>
      </Screen>
    );
  }
  if (!parts) {
    return (
      <Screen title="お店のコントラクト" back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>{SHOP_PROBLEM_TEXT[found && !found.ok ? found.problem : 'contract']}</Text>
      </Screen>
    );
  }

  const { network, token } = parts;
  const isOwner = contract.role === 'owner';

  if (!view.data) {
    return (
      <Screen title="お店のコントラクト" back footer={view.status === 'error' ? <Button label="もう一度読む" icon="reload" onPress={view.refresh} /> : undefined}>
        <View style={styles.center} accessibilityLiveRegion="polite">
          {view.status === 'error' ? (
            <Text style={[t.type.body, { color: t.colors.sub, textAlign: 'center' }]}>ネットワークにつながらないので、お店のコントラクトを読めませんでした。</Text>
          ) : (
            <DoneRing state="loading" size={56} color={t.colors.accent} trackColor={alpha(t.colors.accent, 0.2)} accessibilityLabel="読んでいます" />
          )}
        </View>
      </Screen>
    );
  }

  const chain = view.data.shop;
  if (!view.data.verified || !chain) {
    // Saved before its transaction went out, and never finished: the owner can finish it from here.
    const unfinished = isOwner && !!contract.salt;
    return (
      <Screen
        title="お店のコントラクト"
        back
        footer={unfinished ? <Button label="お店を置く" trailingIcon="arrowRight" onPress={() => router.push({ pathname: '/register/open', params: { id } })} /> : undefined}
      >
        <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]}>
          <Icon name="warning" size={22} color={t.colors.danger} />
          <Text style={[styles.noticeText, { color: t.colors.danger }]}>
            {unfinished
              ? 'このお店のコントラクトは、まだチェーンに置かれていません。置くと、会計ができるようになります。'
              : 'このアドレスが、本物のお店のコントラクトかどうか、確かめられませんでした。このお店では、会計をしないでください。'}
          </Text>
        </View>
        <Text style={[t.type.num, styles.address, { color: t.colors.sub }]} selectable>
          {contract.address}
        </Text>
      </Screen>
    );
  }

  const store = getShopsStore();
  const local = (fn: (s: Shop) => Shop) => {
    try {
      store.update((l) => replaceShop(l, id, fn, Date.now()));
      return true;
    } catch {
      toast.show('保存できませんでした');
      return false;
    }
  };
  const afterTx = () => view.refresh();
  const names = contract.tillNames ?? {};
  const status = tillStatus(view, contract.till, mine, contract);
  const ownerHere = chain.owner.toLowerCase() === account.address.toLowerCase();
  const canChange = isOwner && ownerHere;
  const nextTill = (() => {
    for (let n = 1; n <= 0xffff; n++) if (!chain.tills.some((x) => x.till === n)) return n;
    return 0;
  })();

  // The number this phone would be registered under: its own, unless another phone holds that one by now
  // (registering over it would take that phone out of the shop).
  const myNumber = chain.tills.some((x) => x.till === contract.till) ? nextTill : contract.till;

  const publish = () => {
    let data;
    try {
      data = encodeMenu(shop);
    } catch (e) {
      return toast.show(e instanceof MenuTooLarge ? 'メニューが大きすぎて、公開できません。品物や分類をへらしてください' : '公開できませんでした');
    }
    setAction({
      title: 'メニューを公開しますか？',
      lines: [
        { label: '公開するもの', value: `品物 ${allItems(shop.items).length} 品の名前と値段、クーポンの値引きの額` },
        { label: '版', value: `${chain.menu.version + 1} 番め` },
      ],
      note: '公開したメニューは、だれでも読めて、あとから消せません。人の名前や連絡先を、品物の名前に入れないでください。',
      danger: true,
      tx: publishMenuTx(account.address, contract.address, data),
      ask: 'お店のメニューを、チェーンに公開します。',
      swipe: 'スワイプで公開する',
      done: '公開しました',
      onDone: () => {
        local((s) => editContract(s, { menuVersion: chain.menu.version + 1 }));
        afterTx();
      },
    });
  };

  return (
    <Screen title="お店のコントラクト" back scroll refresh={{ refreshing: false, onRefresh: view.refresh }}>
      <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <Text style={[styles.name, { color: t.colors.ink }]} numberOfLines={2}>
          {chain.name}
        </Text>
        <View style={styles.checked}>
          <Icon name="shieldCheck" size={20} color={t.colors.accent} strokeWidth={2.4} />
          <Text style={[styles.checkedText, { color: t.colors.accent }]}>本物のお店のコントラクトです（{network.name}）</Text>
        </View>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="コントラクトのアドレスをコピーする"
          onPress={async () => {
            await Clipboard.setStringAsync(contract.address);
            toast.show('アドレスをコピーしました');
          }}
        >
          <Text style={[t.type.num, styles.address, { color: t.colors.sub }]}>{contract.address}</Text>
        </PressableScale>
        <Fact label="持ち主" value={ownerHere ? `あなた（${short(chain.owner)}）` : short(chain.owner)} />
        <Fact label="お金の届け先" value={chain.payout.toLowerCase() === account.address.toLowerCase() ? `あなた（${short(chain.payout)}）` : short(chain.payout)} />
        <Fact label="受け取るトークン" value={token.symbol} />
        <Fact label="これまでの会計" value={`${chain.orderCount} 件`} />
      </View>

      {chain.pendingPayout !== NATIVE ? (
        <Pending
          text={`お金の届け先を、${chain.pendingPayout} に変える手続きが始まっています。${dayTimeText(chain.payoutReadyAt)}から、変えられるようになります。持ち主が始めたのでなければ、すぐに取り消してください。`}
          onCancel={
            canChange
              ? () =>
                  setAction({
                    title: '届け先の変更を取り消しますか？',
                    lines: [
                      { label: '取り消す届け先', value: short(chain.pendingPayout) },
                      { label: 'いまの届け先', value: short(chain.payout) },
                    ],
                    tx: cancelPayoutTx(account.address, contract.address),
                    ask: 'お金の届け先を変える手続きを取り消します。',
                    swipe: 'スワイプで取り消す',
                    done: '取り消しました',
                    onDone: afterTx,
                  })
              : undefined
          }
        />
      ) : null}
      {chain.pendingOwner !== NATIVE ? (
        <Pending
          text={`このお店を、${chain.pendingOwner} に渡す手続きが始まっています。${dayTimeText(chain.ownerReadyAt)}から、相手がお店を受け取れるようになります。持ち主が始めたのでなければ、すぐに取り消してください。`}
          onCancel={
            canChange
              ? () =>
                  setAction({
                    title: 'お店を渡す手続きを取り消しますか？',
                    lines: [{ label: '取り消す相手', value: short(chain.pendingOwner) }],
                    tx: cancelOwnerOfferTx(account.address, contract.address),
                    ask: 'お店を渡す手続きを取り消します。',
                    swipe: 'スワイプで取り消す',
                    done: '取り消しました',
                    onDone: afterTx,
                  })
              : undefined
          }
        />
      ) : null}

      {isOwner && !ownerHere ? (
        <View style={[styles.notice, { backgroundColor: t.colors.accentSoft }]}>
          <Icon name="warning" size={22} color={t.colors.accent} />
          <Text style={[styles.noticeText, { color: t.colors.accent }]}>いまのアカウントは、このお店の持ち主ではありません。設定を変えるには、持ち主のアカウントに切り替えてください。</Text>
        </View>
      ) : null}
      {!isOwner ? <Text style={[styles.hint, { color: t.colors.sub }]}>この端末は、店員の端末（端末 {contract.till}）です。お店の設定は、持ち主の端末で変えます。</Text> : null}

      {canChange ? <Row icon="pen" label="お店の名前を変える" value={chain.name} onPress={() => setSheet({ kind: 'name' })} /> : null}

      <View style={{ gap: 12 }}>
        <Text style={[styles.section, { color: t.colors.sub }]}>端末（会計ができる端末）</Text>
        {chain.tills.map((x) => {
          const me = x.till === contract.till && !!mine && x.signer.toLowerCase() === mine.toLowerCase();
          return (
            <Row
              key={x.till}
              icon="phone"
              label={`端末 ${x.till}${me ? '（この端末）' : ''}`}
              value={names[x.till] ?? short(x.signer)}
              onPress={canChange ? () => setSheet({ kind: 'till', till: x }) : undefined}
            />
          );
        })}
        {status === 'unregistered' ? (
          <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]}>
            <Icon name="warning" size={22} color={t.colors.danger} />
            <View style={{ flex: 1, gap: 10 }}>
              <Text style={[styles.noticeText, { flex: 0, color: t.colors.danger }]}>この端末は、端末 {contract.till} として登録されていません。このままでは、会計ができません。</Text>
              {canChange && mine && myNumber ? (
                <Button
                  label="この端末を登録する"
                  variant="secondary"
                  onPress={() =>
                    setAction({
                      title: 'この端末を登録しますか？',
                      lines: [
                        { label: '端末の番号', value: String(myNumber) },
                        { label: '署名のアドレス', value: short(mine) },
                      ],
                      tx: setTillTx(account.address, contract.address, myNumber, mine),
                      ask: 'この端末を、お店の端末として登録します。',
                      swipe: 'スワイプで登録する',
                      done: '登録しました',
                      onDone: () => {
                        if (myNumber !== contract.till) local((s) => editContract(s, { till: myNumber }));
                        afterTx();
                      },
                    })
                  }
                />
              ) : null}
            </View>
          </View>
        ) : null}
        {canChange && chain.tills.length < CONTRACT_LIMITS.tills ? (
          <>
            <Button label="店員の端末を足す" variant="secondary" icon="plus" onPress={() => router.push({ pathname: '/scan', params: { want: 'till' } })} />
            <Text style={[styles.hint, { color: t.colors.sub }]}>店員の端末で、お店のタブの「お店に加わる・入れ直す」をひらき、出てきたQRコードを読み取ります。店員の端末に、お金やひみつの言葉は要りません。</Text>
          </>
        ) : null}
      </View>

      {isOwner ? (
        <View style={{ gap: 12 }}>
          <Text style={[styles.section, { color: t.colors.sub }]}>クーポンと記録</Text>
          <Row icon="heart" label="クーポンの種類と、配る決まり" value={chain.kinds.length ? `${chain.kinds.length} 種類` : 'まだありません'} onPress={() => router.push({ pathname: '/register/coupons', params: { id } })} />
          <Row icon="book" label="会計の記録" value={`${chain.orderCount} 件`} onPress={() => router.push({ pathname: '/register/records', params: { id } })} />
        </View>
      ) : null}

      {canChange ? (
        <View style={{ gap: 12 }}>
          <Text style={[styles.section, { color: t.colors.sub }]}>メニューを、ほかの端末に渡す</Text>
          <Row
            icon="share"
            label="メニューを公開する"
            value={chain.menu.version === 0 ? 'まだ公開していません' : contract.menuVersion === chain.menu.version ? `${chain.menu.version} 番めを公開ずみ` : `${chain.menu.version} 番めを公開ずみ（この端末のメニューと同じとは限りません）`}
            onPress={publish}
          />
          <Text style={[styles.hint, { color: t.colors.sub }]}>公開すると、店員の端末が、いまのメニューを自動で読みこみます。メニューを変えたら、もう一度公開します。</Text>
        </View>
      ) : null}

      {canChange ? (
        <View style={{ gap: 12 }}>
          <Text style={[styles.section, { color: t.colors.sub }]}>お店を閉じる</Text>
          <View style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
            <View style={[styles.tile, { backgroundColor: t.colors.accentSoft }]}>
              <Icon name="lock" size={22} color={t.colors.accent} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.rowValue, { color: t.colors.ink }]}>支払いを受けつけない</Text>
              <Text style={[styles.rowLabel, { color: t.colors.sub }]}>閉じているあいだ、どの端末のQRコードでも払えません。あとで開けられます</Text>
            </View>
            <Switch
              value={chain.closed}
              accessibilityLabel="支払いを受けつけない"
              onValueChange={(on) =>
                setAction({
                  title: on ? 'お店を閉じますか？' : 'お店を開けますか？',
                  lines: [{ label: '支払い', value: on ? '受けつけない' : '受けつける' }],
                  note: on ? 'お客さんが持っているクーポンは、そのまま残ります。' : undefined,
                  tx: setClosedTx(account.address, contract.address, on),
                  ask: on ? 'お店を閉じます。' : 'お店を開けます。',
                  swipe: on ? 'スワイプで閉じる' : 'スワイプで開ける',
                  done: on ? '閉じました' : '開けました',
                  onDone: afterTx,
                })
              }
            />
          </View>
        </View>
      ) : null}

      <BottomSheet visible={!!sheet} onClose={close} accessibilityLabel="お店のコントラクト">
        {sheet?.kind === 'name' ? (
          <NameSheet
            current={chain.name}
            onClose={close}
            onSave={(name) => {
              close();
              setAction({
                title: 'お店の名前を変えますか？',
                lines: [{ label: '新しい名前', value: name }],
                note: 'お客さんの支払いの画面に出る名前です。',
                tx: setNameTx(account.address, contract.address, name),
                ask: `お店の名前を「${name}」に変えます。`,
                swipe: 'スワイプで変える',
                done: '変えました',
                onDone: () => {
                  local((s) => editShop(s, { name }));
                  afterTx();
                },
              });
            }}
          />
        ) : null}
        {sheet?.kind === 'till' ? (
          <TillSheet
            till={sheet.till}
            name={names[sheet.till.till] ?? ''}
            own={sheet.till.till === contract.till}
            onClose={close}
            onName={(name) => {
              const next = { ...names };
              if (name) next[sheet.till.till] = name;
              else delete next[sheet.till.till];
              if (local((s) => editContract(s, { tillNames: next }))) toast.show('保存しました');
              close();
            }}
            onRemove={() => {
              const n = sheet.till.till;
              close();
              setAction({
                title: `端末 ${n} を外しますか？`,
                lines: [
                  { label: '端末', value: names[n] ? `${n}（${names[n]}）` : String(n) },
                  { label: '署名のアドレス', value: short(sheet.till.signer) },
                ],
                note: '外すと、この端末が出すQRコードでは払えなくなります。端末をなくした時は、すぐ外してください。',
                danger: true,
                tx: setTillTx(account.address, contract.address, n, null),
                ask: `端末 ${n} を、お店から外します。`,
                swipe: 'スワイプで外す',
                done: '外しました',
                onDone: () => {
                  const next = { ...names };
                  delete next[n];
                  local((s) => editContract(s, { tillNames: next }));
                  afterTx();
                },
              });
            }}
          />
        ) : null}
        {sheet?.kind === 'addTill' ? (
          <AddTillSheet
            signer={sheet.signer}
            number={nextTill}
            taken={chain.tills.find((x) => x.signer.toLowerCase() === sheet.signer.toLowerCase())?.till ?? null}
            onClose={close}
            onQr={(till) => setSheet({ kind: 'joinQr', till, challenge: sheet.challenge })}
            onAdd={(name) => {
              const signer = sheet.signer;
              const challenge = sheet.challenge;
              close();
              setAction({
                title: '店員の端末を登録しますか？',
                lines: [
                  { label: '端末の番号', value: String(nextTill) },
                  ...(name ? [{ label: '名前（この端末だけに保存）', value: name }] : []),
                  { label: '署名のアドレス', value: short(signer) },
                ],
                note: '登録した端末は、このお店の会計のQRコードを出せます。お金は、いつもお店の届け先に届きます。',
                tx: setTillTx(account.address, contract.address, nextTill, signer),
                ask: `店員の端末を、端末 ${nextTill} として登録します。`,
                swipe: 'スワイプで登録する',
                done: '登録しました',
                onDone: () => {
                  if (name) local((s) => editContract(s, { tillNames: { ...names, [nextTill]: name } }));
                  afterTx();
                  setAction(null);
                  setSheet({ kind: 'joinQr', till: nextTill, challenge });
                },
              });
            }}
          />
        ) : null}
        {sheet?.kind === 'joinQr' ? (
          <View style={{ gap: 14 }}>
            <Text style={[t.type.title, { color: t.colors.ink }]}>店員の端末で読み取る</Text>
            <Text style={[styles.sheetSub, { color: t.colors.sub }]}>店員の端末の「お店に加わる」で、このQRコードを読み取ると、端末 {sheet.till} としてレジが使えます。</Text>
            <QrCode value={encodeJoin({ chainId: network.chain.id, shop: contract.address, till: sheet.till, challenge: sheet.challenge })} size={248} />
            {/* What the staff phone will show, to be compared there with these: the first and the last eight characters, not the tail alone (audit L23, A2-L65). */}
            <Text style={[styles.sheetSub, { color: t.colors.sub }]}>店員の端末に出る持ち主と届け先が、つぎと同じか、最後の8文字まで確かめてもらってください。</Text>
            <Text style={[t.type.num, styles.address, { color: t.colors.ink }]} selectable>
              {`持ち主：${longAddress(chain.owner)}\n届け先：${longAddress(chain.payout)}`}
            </Text>
            {__DEV__ ? (
              <View style={{ alignItems: 'center' }}>
                <Pill
                  label="QRの中身をコピー（開発用）"
                  icon="copy"
                  size="sm"
                  onPress={async () => {
                    await Clipboard.setStringAsync(encodeJoin({ chainId: network.chain.id, shop: contract.address, till: sheet.till, challenge: sheet.challenge }));
                    toast.show('コピーしました');
                  }}
                />
              </View>
            ) : null}
            <Button label="とじる" variant="secondary" onPress={close} />
          </View>
        ) : null}
      </BottomSheet>

      <TxSheet action={action} network={network} account={account} onClose={() => setAction(null)} />
    </Screen>
  );
}

/** A change of the payout or the owner that is waiting (audit L17): in red, in full, with a way to take it back. */
function Pending({ text, onCancel }: { text: string; onCancel?: () => void }) {
  const t = useTheme();
  return (
    <View style={[styles.notice, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
      <Icon name="warning" size={22} color={t.colors.danger} />
      <View style={{ flex: 1, gap: 10 }}>
        <Text style={[styles.noticeText, { flex: 0, color: t.colors.danger }]} selectable>
          {text}
        </Text>
        {onCancel ? <Button label="取り消す" variant="secondary" onPress={onCancel} /> : null}
      </View>
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={styles.fact}>
      <Text style={[styles.rowLabel, { color: t.colors.sub }]}>{label}</Text>
      <Text style={[styles.factValue, { color: t.colors.ink }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function Row({ icon, label, value, onPress }: { icon: IconName; label: string; value: string; onPress?: () => void }) {
  const t = useTheme();
  const body = (
    <>
      <View style={[styles.tile, { backgroundColor: t.colors.accentSoft }]}>
        <Icon name={icon} size={22} color={t.colors.accent} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.rowLabel, { color: t.colors.sub }]}>{label}</Text>
        <Text style={[styles.rowValue, { color: t.colors.ink }]} numberOfLines={2}>
          {value}
        </Text>
      </View>
      {onPress ? <Icon name="chevronRight" color={t.colors.sub} /> : null}
    </>
  );
  if (!onPress) return <View style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>{body}</View>;
  return (
    <PressableScale accessibilityRole="button" accessibilityLabel={`${label} ${value}`} onPress={onPress} style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
      {body}
    </PressableScale>
  );
}

function NameSheet({ current, onSave, onClose }: { current: string; onSave: (name: string) => void; onClose: () => void }) {
  const t = useTheme();
  const [name, setName] = useState(current);
  const trimmed = name.trim();
  const ok = !!trimmed && trimmed !== current && contractText(trimmed);
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]}>お店の名前</Text>
      <TextField label="お店の名前" value={name} onChangeText={setName} maxLength={SHOP_LIMITS.name} autoFocus />
      {trimmed && !contractText(trimmed) ? <Text style={[styles.sheetSub, { color: t.colors.danger }]}>引用符（{'"'}）や {'\\'} は使えません。長すぎる名前も使えません。</Text> : null}
      <Button label="つぎへ" trailingIcon="arrowRight" disabled={!ok} onPress={() => onSave(trimmed)} />
      <Button label="キャンセル" variant="secondary" onPress={onClose} />
    </View>
  );
}

function TillSheet({ till, name, own, onName, onRemove, onClose }: { till: Till; name: string; own: boolean; onName: (name: string) => void; onRemove: () => void; onClose: () => void }) {
  const t = useTheme();
  const [text, setText] = useState(name);
  const trimmed = text.trim();
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]}>端末 {till.till}</Text>
      <Text style={[t.type.num, styles.address, { color: t.colors.sub }]} selectable>
        署名のアドレス：{till.signer}
      </Text>
      <TextField label="名前（この端末だけに保存）" value={text} onChangeText={setText} maxLength={CONTRACT_LIMITS_LOCAL.tillName} />
      {trimmed !== name ? <Button label="名前を保存する" onPress={() => onName(trimmed)} /> : null}
      {!own ? <Button label="この端末を外す" variant="danger" icon="trash" onPress={onRemove} /> : null}
      {own ? <Text style={[styles.sheetSub, { color: t.colors.sub }]}>いま使っている端末です。</Text> : null}
      <Button label="とじる" variant="secondary" onPress={onClose} />
    </View>
  );
}

function AddTillSheet({ signer, number, taken, onAdd, onQr, onClose }: { signer: Address; number: number; taken: number | null; onAdd: (name: string) => void; onQr: (till: number) => void; onClose: () => void }) {
  const t = useTheme();
  const [name, setName] = useState('');
  if (taken !== null) {
    return (
      <View style={{ gap: 14 }}>
        <Text style={[t.type.title, { color: t.colors.ink }]}>もう登録してあります</Text>
        <Text style={[styles.sheetSub, { color: t.colors.sub }]}>この端末は、端末 {taken} として登録ずみです。店員の端末で読み取るQRコードを出せます。</Text>
        <Button label="お店のQRを出す" icon="scan" onPress={() => onQr(taken)} />
        <Button label="とじる" variant="secondary" onPress={onClose} />
      </View>
    );
  }
  return (
    <View style={{ gap: 14 }}>
      <Text style={[t.type.title, { color: t.colors.ink }]}>店員の端末を足す</Text>
      <Text style={[styles.sheetSub, { color: t.colors.sub }]}>端末 {number} として登録します。</Text>
      <Text style={[t.type.num, styles.address, { color: t.colors.sub }]} selectable>
        署名のアドレス：{signer}
      </Text>
      <TextField label="名前（なくてもよい。例：ホールの端末）" value={name} onChangeText={setName} maxLength={CONTRACT_LIMITS_LOCAL.tillName} />
      <Button label="つぎへ" trailingIcon="arrowRight" disabled={number === 0} onPress={() => onAdd(name.trim())} />
      <Button label="キャンセル" variant="secondary" onPress={onClose} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  card: { borderRadius: 28, padding: 20, gap: 10 },
  name: { fontSize: 24, fontWeight: '800', lineHeight: 31 },
  checked: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  checkedText: { flex: 1, fontSize: 14, fontWeight: '800', lineHeight: 20 },
  address: { fontSize: 13, lineHeight: 20 },
  fact: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 32 },
  factValue: { flexShrink: 1, fontSize: 16, fontWeight: '800' },
  notice: { borderRadius: 20, padding: 16, flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  noticeText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 23 },
  section: { fontSize: 15, fontWeight: '800', marginTop: 6 },
  hint: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  row: { minHeight: 80, borderRadius: 26, paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 14 },
  tile: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  rowLabel: { fontSize: 14, fontWeight: '700', lineHeight: 20 },
  rowValue: { fontSize: 18, fontWeight: '800', lineHeight: 25 },
  sheetSub: { fontSize: 15, fontWeight: '700', lineHeight: 23 },
});
