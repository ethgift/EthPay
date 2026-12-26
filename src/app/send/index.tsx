import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { Button, Icon, Screen, TextField, type IconName } from '@/components/ui';
import { useSwitchQuestion } from '@/components/wallet/NetworkSwitchSheet';
import { PersonRow } from '@/components/wallet/PersonRow';
import { ReadingNote, useReading } from '@/components/wallet/ReadingNote';
import { RecipientNote } from '@/components/wallet/RecipientNote';
import { TokenBackdrop } from '@/components/wallet/TokenBackdrop';
import { activeAccount } from '@/core/accounts/accounts';
import { findContact } from '@/core/contacts/contacts';
import { alikeRows } from '@/core/contacts/lookalike';
import { recentRecipients } from '@/core/history/history';
import { t as tl } from '@/i18n';
import { useJsonStore } from '@/store/jsonStore';
import { tokenColor, tokenFlow, useTheme } from '@/theme';
import { applyPaymentText, RECIPIENT_REASON } from '@/wallet/applyPayment';
import { getHistoryStore, useNetwork, useTokens } from '@/wallet/chainState';
import { useFlowSteps } from '@/wallet/flowSteps';
import { useKnownAddresses } from '@/wallet/knownRecipients';
import { getContactsStore } from '@/wallet/protectedStores';
import { offeredTokens, sendDraft, useSendDraft } from '@/wallet/sendDraft';
import { checkSendTo, useTokenPrefs } from '@/wallet/tokenState';
import { useCloseSend } from '@/wallet/useCloseSend';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * 2-3 ① 送り先: one address field (typed, pasted or from a QR), the address
 * book and recent recipients to pick from. The address is checked as it is
 * typed; a correct one shows a green check, and from then on a swipe to the
 * left goes on to the amount, like つぎへ.
 */
export default function SendToScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const wallet = useWallet();
  const [network] = useNetwork();
  const tokens = useTokens();
  const prefs = useTokenPrefs();
  const account = activeAccount(wallet.accounts);
  const contacts = useJsonStore(getContactsStore());
  const history = useJsonStore(getHistoryStore());
  const known = useKnownAddresses();
  const [text, setText] = useState(() => sendDraft.get().to ?? '');
  const visited = useFlowSteps('send', 1);
  // The currency being sent: the one whose card was showing, or the one chosen since on the amount screen.
  const draft = useSendDraft();
  const close = useCloseSend();
  // Asked before a pasted request for another network moves the wallet there (audit L29).
  const question = useSwitchQuestion();
  // A pasted request counts only while this screen is up and the owner has not gone on from it (picked someone, opened
  // the scanner, pasted again): each of those is a new turn (audit A2-L38).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const turn = useRef(0);
  // While a pasted request's token is read from its contract: 「読んでいます…」 and 「やめる」, which ends that turn
  // (audit A2-L38, D129).
  const [reading, setReading] = useReading();
  const stop = () => {
    turn.current++;
    setReading(false);
  };
  // The currency a payment request asked for is offered even when hidden or not registered (audit M15); the first card
  // only when none was chosen yet.
  const offered = offeredTokens(tokens, draft, network.id);
  const sending = draft.tokenId ? offered.findIndex((x) => x.id === draft.tokenId) : 0;
  const token = sending < 0 ? undefined : offered[sending];

  // Never a token's own contract, of any token of this network the app knows (audit L10, A4-L49), nor of the one a
  // payment request asked for (A2-I11).
  const checkTo = (address: string) => checkSendTo(network.id, address, { self: account?.address, asked: draft.asked?.token, prefs });
  const check = text.trim() ? checkTo(text) : null;
  const recents = recentRecipients(history, network.id, 6).filter((r) => !findContact(contacts, r.address));
  // Shown whole, and marked when one looks like another address the owner knows or another row (audit A2-L2, D126).
  const alike = alikeRows(
    recents.map((r) => r.address),
    known,
  );

  const choose = (address: string) => {
    setText(address);
    const c = checkTo(address);
    if (c.ok) next(c.address);
  };

  const next = (address: `0x${string}`) => {
    turn.current++;
    // Only the recipient changes here: an amount typed on the next screen before coming back is still there.
    sendDraft.set({ to: address });
    router.push('/send/amount');
  };

  const paste = async () => {
    // Its answer counts only while this paste is still the last thing done here and no new send was begun (audit A2-L38).
    const mine = ++turn.current;
    const round = sendDraft.round();
    const still = () => alive.current && turn.current === mine && sendDraft.round() === round;
    const s = (await Clipboard.getStringAsync()).trim();
    if (!s) return;
    if (s.startsWith('ethereum:')) {
      // Only this paste's read shows or hides the mark: one given up and ending late leaves a newer one's up.
      const reading = (on: boolean) => {
        if (turn.current === mine) setReading(on);
      };
      const r = await applyPaymentText(s, { self: account?.address, askSwitch: question.ask, still, reading });
      if (!still()) return;
      if (r.ok) router.push('/send/amount');
      else if (r.message) toast.show(r.message);
      return;
    }
    setText(s);
  };

  return (
    <>
      <Screen
        title={tl('だれに送りますか？')}
        onClose={close}
        step={[1, 3, visited]}
        backdrop={token ? <TokenBackdrop tokens={offered} index={sending} /> : undefined}
        onSwipeNext={check?.ok ? () => next(check.address) : undefined}
        scroll
        footer={
          // In the colour and with the sign of the currency being sent, like the buttons of the steps after this one.
          <Button
            label={tl('つぎへ')}
            trailingIcon="arrowRight"
            flow={token ? tokenFlow(tokenColor(token)) : undefined}
            coin={token}
            disabled={!check?.ok}
            onPress={() => check?.ok && next(check.address)}
          />
        }
      >
        <TextField
          label={tl('送り先のアドレス')}
          value={text}
          onChangeText={setText}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          spellCheck={false}
          keyboardType={'visible-password'}
          invalid={!!check && !check.ok && text.trim().length >= 42}
        />
        {/* A valid address is not called correct: a contact's name, an address swap, or not in the address book (audit M16). */}
        {check?.ok ? (
          <RecipientNote address={check.address} known={known} />
        ) : check && text.trim().length >= 42 ? (
          <Text style={[styles.err, { color: t.colors.danger }]}>{tl(RECIPIENT_REASON[check.reason])}</Text>
        ) : null}

        <View style={styles.cards}>
          <BigCard
            icon="scan"
            label={tl('QRを読む')}
            onPress={() => {
              turn.current++;
              router.push('/scan');
            }}
          />
          <BigCard icon="paste" label={tl('貼り付ける')} onPress={() => void paste()} />
        </View>
        {reading ? <ReadingNote onCancel={stop} /> : null}

        {contacts.length ? (
          <View style={{ gap: 10 }}>
            <Text style={[styles.section, { color: t.colors.sub }]}>{tl('アドレス帳')}</Text>
            {contacts.map((c) => (
              <PersonRow key={c.id} contact={c} onPress={() => choose(c.address)} />
            ))}
          </View>
        ) : null}
        {recents.length ? (
          <View style={{ gap: 10 }}>
            <Text style={[styles.section, { color: t.colors.sub }]}>{tl('さいきん送った相手')}</Text>
            {recents.map((r) => (
              <PersonRow key={r.address} address={r.address} whole alike={alike.has(r.address.toLowerCase())} onPress={() => choose(r.address)} />
            ))}
          </View>
        ) : null}
      </Screen>
      {question.sheet}
    </>
  );
}

function BigCard({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      onPress={onPress}
      kind="tile"
      wrapStyle={{ flex: 1 }}
      style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
    >
      <View style={[styles.cardIcon, { backgroundColor: t.colors.raise }]}>
        <Icon name={icon} size={28} color={t.colors.ink} strokeWidth={2.4} />
      </View>
      <Text style={[styles.cardText, { color: t.colors.ink }]}>{label}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  err: { fontSize: 16, fontWeight: '800', marginTop: -6 },
  cards: { flexDirection: 'row', gap: 14 },
  card: { height: 124, borderRadius: 28, alignItems: 'center', justifyContent: 'center', gap: 10 },
  cardIcon: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  cardText: { fontSize: 17, fontWeight: '800' },
  section: { fontSize: 15, fontWeight: '800' },
});
