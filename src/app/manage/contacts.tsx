import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { useToast } from '@/components/motion/Toast';
import { Button, EmptyState, Icon, Screen, Segmented, TextField } from '@/components/ui';
import { ContactSheet } from '@/components/wallet/ContactSheet';
import { PersonRow } from '@/components/wallet/PersonRow';
import { LookalikeText } from '@/components/wallet/RecipientNote';
import { activeAccount } from '@/core/accounts/accounts';
import { groupedAddress } from '@/core/accounts/addressText';
import { addContact, ContactsError, findContact, removeContact, updateContact, type Contact } from '@/core/contacts/contacts';
import { alikeRows, grouped, groupedLines, recipientKind, type KnownAddress } from '@/core/contacts/lookalike';
import { sentAgo } from '@/core/format/time';
import { recentRecipients } from '@/core/history/history';
import { authAmountName } from '@/core/limits/words';
import { msg, t as tl } from '@/i18n';
import { useJsonStore } from '@/store/jsonStore';
import { useTheme } from '@/theme';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { RECIPIENT_REASON } from '@/wallet/applyPayment';
import { getHistoryStore, useNetwork } from '@/wallet/chainState';
import { useKnownAddresses } from '@/wallet/knownRecipients';
import { getContactsStore, getLimitsStore, movedHere } from '@/wallet/protectedStores';
import { checkSendTo, useTokenPrefs } from '@/wallet/tokenState';
import { useTamperOnce } from '@/wallet/tamperOnce';
import { saveErrorText, trySave } from '@/wallet/trySave';
import { useAuthLabel } from '@/wallet/useAuthLabel';
import { useWallet } from '@/wallet/WalletProvider';

type Tab = 'book' | 'recent';

const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * 7-10 アドレス帳: people you send to, with a name, icon and 「認証なしOK」;
 * and recent recipients, each one tap away from the book. Swipe or use the
 * tabs to switch. Every change is confirmed with Face ID or the PIN.
 */
export default function ContactsScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const wallet = useWallet();
  const authorize = useAuthorize();
  const authLabel = useAuthLabel();
  const [network] = useNetwork();
  const prefs = useTokenPrefs();
  const store = getContactsStore();
  const contacts = useJsonStore(store);
  const held = useSyncExternalStore(store.subscribe, store.held, store.held);
  const history = useJsonStore(getHistoryStore());
  const limits = useJsonStore(getLimitsStore());
  const [tab, setTab] = useState<Tab>('book');
  const [editing, setEditing] = useState<Contact | null>(null);
  const [adding, setAdding] = useState(false);
  const [addText, setAddText] = useState('');
  const me = activeAccount(wallet.accounts)?.address;
  const known = useKnownAddresses();
  const recents = recentRecipients(history, network.id, 20).filter((r) => !findContact(contacts, r.address));
  // Shown whole, and marked when one looks like another address the owner knows or another row (audit A2-M5, D98).
  const alike = alikeRows(
    recents.map((r) => r.address),
    known,
  );
  // What an address to add is compared with: the known ones, and the rows of さいきん送った相手 (sent to, in a block or not).
  const near = [...known, ...recents.map((r): KnownAddress => ({ address: r.address, kind: 'sent' }))];
  /** The address `address` looks like without being it (audit A2-M5, D98), if any. */
  const likeOf = (address: `0x${string}`) => {
    const r = recipientKind(address, near);
    return r.kind === 'lookalike' ? r.like : undefined;
  };
  const amountsSet = Object.keys(limits).length;
  // With nobody left to look at, the notice is for this visit only (audit A4, C306).
  const emptied = useTamperOnce(store, 'contacts.v1', !contacts.length && !held.length);
  // From another iPhone: nobody edited it (audit A4, C259).
  const moved = held.length > 0 && movedHere('contacts.v1');

  const swipe = usePanGesture({
    activeOffsetX: [-20, 20],
    failOffsetY: [-15, 15],
    onDeactivate: (e) => {
      if (e.translationX < -40) scheduleOnRN(setTab, 'recent');
      else if (e.translationX > 40) scheduleOnRN(setTab, 'book');
    },
  });

  const add = async (address: `0x${string}`) => {
    // The whole address, by fours, in what is confirmed (audit A2-M5, D98): every time, look-alike or not.
    if (!(await authorize(tl('{address} をアドレス帳に登録します。', { address: grouped(address) }), undefined, { high: true }))) return;
    try {
      const id = newId();
      store.update((l) => addContact(l, { id, address, name: tl('相手 {n}', { n: l.length + 1 }), now: Date.now() }));
      setEditing(store.get().find((c) => c.id === id) ?? null);
    } catch (e) {
      toast.show(e instanceof ContactsError && e.code === 'duplicate' ? tl('もう登録されています') : saveErrorText(e, msg('登録できませんでした')));
    }
  };

  // No token's own contract (audit L10, A4-L49).
  const addCheck = addText.trim() ? checkSendTo(network.id, addText, { self: me, prefs }) : null;
  // A look-alike of an address the owner knows is said at the entrance, in red, with both addresses whole; it goes on
  // only through 「アドレス全体を確かめて登録する」 (audit A2-M5, D98).
  const addLike = addCheck?.ok ? likeOf(addCheck.address) : undefined;

  return (
    <Screen
      title={tl('アドレス帳')}
      back
      scroll
      footer={<Button label={tl('アドレスを追加')} variant="secondary" icon="plus" onPress={() => (setAddText(''), setAdding(true))} />}
    >
      {store.tampered() || emptied === 'changed' ? (
        <View style={[styles.warn, { backgroundColor: moved ? t.colors.accentSoft : t.colors.dangerSoft }]}>
          <Icon name={moved ? 'shield' : 'warning'} color={moved ? t.colors.accent : t.colors.danger} />
          <Text style={[styles.warnText, { color: moved ? t.colors.accent : t.colors.danger }]}>
            {moved
              ? tl('前の iPhone のアドレス帳です。下の人は、アドレスが正しいか一人ずつ確かめてください。')
              : held.length
              ? tl('アドレス帳の一部が、アプリの外で書き換えられました。下の人は、アドレスが正しいか一人ずつ確かめてください。')
              : tl('アドレス帳が、アプリの外で書き換えられました。登録した人がそろっているか確かめてください。')}
          </Text>
        </View>
      ) : null}

      {/* Held apart after the book was changed outside the app (audit L31): used nowhere until looked at, one by one. */}
      {held.map((c) => (
        <View key={c.id} style={[styles.held, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <Text style={[styles.heldName, { color: t.colors.ink }]} numberOfLines={1}>
            {c.name}
          </Text>
          <Text style={[styles.heldAddr, { color: t.colors.ink }]} selectable accessibilityLabel={tl('アドレス {address}', { address: c.address })}>
            {groupedAddress(c.address)}
          </Text>
          <View style={styles.heldButtons}>
            <Button
              label={tl('消す')}
              variant="secondary"
              style={{ flex: 1 }}
              onPress={async () => {
                if (await trySave(toast, () => store.dropHeld(c.id))) toast.show(tl('消しました'));
              }}
            />
            <Button
              label={tl('正しい')}
              style={{ flex: 1 }}
              onPress={async () => {
                if (!(await authorize(tl('「{name}」のアドレスを正しいとして、アドレス帳に戻します。', { name: c.name }), 'contact.release', { high: true }))) return;
                try {
                  store.release(c.id);
                  toast.show(tl('戻しました。「認証なしOK」は外してあります'));
                } catch (e) {
                  toast.show(saveErrorText(e, msg('戻せませんでした')));
                }
              }}
            />
          </View>
        </View>
      ))}

      <Pressable
        accessibilityRole="button"
        onPress={() => router.push('/manage/limits')}
        style={[styles.limits, { backgroundColor: t.colors.accentSoft }]}
      >
        <Icon name="shield" color={t.colors.accent} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.limitsTitle, { color: t.colors.accent }]}>{authAmountName()}</Text>
          <Text style={[styles.limitsSub, { color: t.colors.accent }]}>{amountsSet ? tl('{n}トークンで設定', { n: amountsSet }) : tl('毎回たしかめます')}</Text>
        </View>
        <Icon name="chevronRight" color={t.colors.accent} />
      </Pressable>

      <Segmented<Tab>
        accessibilityLabel={tl('表示する一覧')}
        value={tab}
        onChange={setTab}
        options={[
          { value: 'book', label: tl('アドレス帳') },
          { value: 'recent', label: tl('さいきん送った相手') },
        ]}
      />

      <GestureDetector gesture={swipe}>
        <View style={{ gap: 10, minHeight: 200 }}>
          {tab === 'book' ? (
            contacts.length ? (
              contacts.map((c) => (
                <PersonRow
                  key={c.id}
                  contact={c}
                  onPress={() => setEditing(c)}
                  right={
                    // A look-alike cannot be 認証なしOK (audit A2-M5, D98): its sends always ask.
                    c.trusted && !likeOf(c.address) ? (
                      <View style={[styles.ok, { backgroundColor: t.colors.okSoft }]}>
                        <Text style={[styles.okText, { color: t.colors.ok }]}>{tl('認証なしOK')}</Text>
                      </View>
                    ) : undefined
                  }
                />
              ))
            ) : (
              <EmptyState icon="book" text={tl('まだだれもいません')} />
            )
          ) : recents.length ? (
            recents.map((r) => {
              const marked = alike.has(r.address.toLowerCase());
              return (
                <View key={r.address} style={[styles.recent, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
                  <View style={{ gap: 1 }} accessible accessibilityLabel={marked ? tl('{address}。よく似たアドレスがあります', { address: r.address }) : r.address}>
                    {/* Whole, by fours, on two lines (audit A2-M5, D98): a look-alike shares the head and tail. */}
                    {groupedLines(r.address).map((line) => (
                      <Text key={line} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={[t.type.num, styles.recentAddr, { color: t.colors.ink }]}>
                        {line}
                      </Text>
                    ))}
                    {marked ? <Text style={[styles.recentNote, { color: t.colors.danger }]}>{tl('よく似たアドレスがあります')}</Text> : null}
                    <Text style={[styles.recentNote, { color: t.colors.sub }]}>{sentAgo(r.at)}</Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={tl('{address} を登録', { address: r.address })}
                    // A look-alike goes through the add sheet, where it is said in red and confirmed whole.
                    onPress={() => (marked ? (setAddText(r.address), setAdding(true)) : void add(r.address))}
                    style={[styles.chip, { backgroundColor: t.colors.accent }]}
                  >
                    <Icon name="plus" size={18} color={t.colors.onAccent} />
                    <Text style={[styles.chipText, { color: t.colors.onAccent }]}>{tl('登録')}</Text>
                  </Pressable>
                </View>
              );
            })
          ) : (
            <EmptyState icon="send" text={tl('このアプリから送った相手が、\nここに出ます')} />
          )}
        </View>
      </GestureDetector>

      <ContactSheet
        contact={editing}
        alike={!!editing && !!likeOf(editing.address)}
        authLabel={authLabel}
        onClose={() => setEditing(null)}
        onSave={async (patch) => {
          const target = editing;
          if (!target) return;
          // Close this sheet first: the confirmation draws up in its place.
          setEditing(null);
          // A look-alike is never saved as 認証なしOK (audit A2-M5, D98).
          const next = likeOf(target.address) ? { ...patch, trusted: false } : patch;
          if (!(await authorize(authPrompts.contactEdit(target, next), undefined, { high: true }))) return;
          if (await trySave(toast, () => store.update((l) => updateContact(l, target.id, next)))) toast.show(tl('保存しました'));
        }}
        onDelete={async () => {
          const target = editing;
          if (!target) return;
          setEditing(null);
          if (!(await authorize(authPrompts.contactRemove(target), undefined, { high: true }))) return;
          await trySave(toast, () => store.update((l) => removeContact(l, target.id)));
        }}
      />

      <BottomSheet visible={adding} onClose={() => setAdding(false)} accessibilityLabel={tl('アドレスを追加')}>
        <View style={{ gap: 14 }}>
          <TextField
            label={tl('相手のアドレス')}
            value={addText}
            onChangeText={setAddText}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="visible-password"
          />
          <Button
            label={tl('貼り付ける')}
            variant="secondary"
            icon="paste"
            onPress={async () => setAddText((await Clipboard.getStringAsync()).trim())}
          />
          {addCheck && !addCheck.ok && addText.trim().length >= 42 ? (
            <Text style={[styles.refused, { color: t.colors.danger }]}>{tl(RECIPIENT_REASON[addCheck.reason])}</Text>
          ) : null}
          {addCheck?.ok && addLike ? (
            <View testID="add-lookalike" style={[styles.warn, { backgroundColor: t.colors.dangerSoft }]}>
              <Icon name="warning" color={t.colors.danger} />
              <LookalikeText like={addLike} address={addCheck.address} showOwn style={[styles.warnText, { color: t.colors.danger }]} />
            </View>
          ) : null}
          <Button
            label={addLike ? tl('アドレス全体を確かめて登録する') : tl('つぎへ')}
            disabled={!addCheck?.ok}
            onPress={() => {
              if (!addCheck?.ok) return;
              setAdding(false);
              void add(addCheck.address);
            }}
          />
        </View>
      </BottomSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  warn: { borderRadius: 18, padding: 14, flexDirection: 'row', gap: 10 },
  warnText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 22 },
  refused: { fontSize: 16, fontWeight: '700' },
  held: { borderRadius: 24, padding: 16, gap: 8 },
  heldName: { fontSize: 17, fontWeight: '800' },
  heldAddr: { fontSize: 15, fontWeight: '700', lineHeight: 22 },
  heldButtons: { flexDirection: 'row', gap: 12 },
  limits: { height: 76, paddingHorizontal: 18, borderRadius: 24, flexDirection: 'row', alignItems: 'center', gap: 12 },
  limitsTitle: { fontSize: 17, fontWeight: '800' },
  limitsSub: { fontSize: 14, fontWeight: '700' },
  ok: { height: 28, paddingHorizontal: 12, borderRadius: 14, justifyContent: 'center' },
  okText: { fontSize: 13, fontWeight: '800' },
  // The button below the address, not beside it: the address keeps the whole width, to be compared (audit A4-C271).
  recent: { paddingVertical: 12, borderRadius: 24, paddingHorizontal: 16, gap: 10 },
  recentAddr: { fontSize: 16, lineHeight: 22, letterSpacing: 0.5 },
  recentNote: { fontSize: 13, fontWeight: '700' },
  chip: { alignSelf: 'flex-end', minHeight: 44, paddingHorizontal: 14, borderRadius: 22, flexDirection: 'row', alignItems: 'center', gap: 4 },
  chipText: { fontSize: 15, fontWeight: '800' },
});
