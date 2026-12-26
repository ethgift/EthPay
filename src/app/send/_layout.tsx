import { Stack, useFocusEffect, usePreventRemove, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button } from '@/components/ui';
import type { Token } from '@/core/tokens/registry';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { useNetwork } from '@/wallet/chainState';
import { sendDraft, sendSymbol, useUnregisteredToken } from '@/wallet/sendDraft';
import { findAnyToken } from '@/wallet/tokenState';
import { useEndSend } from '@/wallet/useCloseSend';

const SCREEN_OPTIONS = { headerShown: false, animation: 'ios_from_right' } as const;
/** An added network's own currency, as tokensFor names it: `custom:<chainId>:<symbol>` (its network is the first two parts, isNetworkId). */
const OWN_CURRENCY = /^(custom:\d{1,16}):/;

/** How many groups of send screens are up for each send (sendDraft.round). */
const up = new Map<number, number>();

export default function GroupLayout() {
  const t = useTheme();
  const router = useRouter();
  // Leaving the send screens altogether (the back button or a gesture past the first step, as well as × and ホームへ)
  // forgets what was being sent (audit L9). Not when a new send was started meanwhile: that one cleared the draft
  // already, and what it has put in since is its own. Nor while other send screens of the same send are still up: a QR
  // read from 送り先 opens the amount in a second group over it, and going back from there leaves the first (audit
  // A4-L56).
  const [round] = useState(() => sendDraft.round());
  useEffect(() => {
    up.set(round, (up.get(round) ?? 0) + 1);
    return () => {
      const left = (up.get(round) ?? 1) - 1;
      if (left > 0) return void up.set(round, left);
      up.delete(round);
      if (sendDraft.round() === round) sendDraft.reset();
    };
  }, [round]);

  // Coming back to the send screens (from the browser over them, by 見る or a site's notice) after the wallet moved to
  // another network there: the send ends, as one come to with nothing it may send does (audit L9). The draft keeps no
  // network of its own (audit L29) and the amount screen puts no currency of the new network in its place, so what it
  // holds is never sent there (audit A2-L53). A payment request for another network switches the network and writes
  // the draft together: never ended here. The own currency of an added network that was removed since is in no list
  // (findAnyToken): its network is read from its id, so that send ends the same way (cross-lane review).
  const [network] = useNetwork();
  const close = useEndSend();
  useFocusEffect(
    useCallback(() => {
      const d = sendDraft.get();
      const token = d.tokenId ? (d.asked?.token.id === d.tokenId ? d.asked.token : findAnyToken(d.tokenId)) : undefined;
      const on = token ? token.network : d.tokenId ? OWN_CURRENCY.exec(d.tokenId)?.[1] : undefined;
      if (on && on !== network.id) close();
      // `close` is made anew on every draw. Run on coming back, and when the network changes while focused.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [network.id]),
  );

  // A payment request for a token the owner has not registered: as the send screens are left, paid or not, they are
  // asked whether to register it (audit M15). Yes opens the token's registration with its address in, where its own
  // checks are made; no leaves the list as it is.
  const unregistered = useUnregisteredToken();
  const [asking, setAsking] = useState<{ token: Token; label: string } | null>(null);
  const [answer, setAnswer] = useState<boolean | null>(null);
  usePreventRemove(!!unregistered && !asking, () => unregistered && setAsking({ token: unregistered, label: sendSymbol(unregistered, sendDraft.get()) }));
  // The next draw, with the guard off.
  useEffect(() => {
    if (!asking || answer === null) return;
    sendDraft.reset();
    router.dismissTo('/');
    if (answer && asking.token.address) router.push({ pathname: '/manage/token-add', params: { address: asking.token.address } });
  }, [asking, answer, router]);

  return (
    <>
      <Stack screenOptions={SCREEN_OPTIONS} />
      <BottomSheet visible={!!asking && answer === null} onClose={() => setAnswer(false)} accessibilityLabel={tl('このトークンを登録しますか')}>
        {asking ? (
          <View style={{ gap: 18 }}>
            <Text style={[t.type.h1, styles.center, { color: t.colors.ink, fontSize: 24 }]} accessibilityRole="header">
              {tl('このトークンを登録しますか？')}
            </Text>
            {asking.token.address ? (
              <Text style={[styles.which, styles.center, { color: t.colors.sub }]}>
                {tl('{start} ・・ {end} のトークン。{label}', { start: asking.token.address.slice(0, 6), end: asking.token.address.slice(-4), label: asking.label })}
              </Text>
            ) : null}
            <Button label={tl('登録する')} onPress={() => setAnswer(true)} />
            <Button label={tl('登録しない')} variant="secondary" onPress={() => setAnswer(false)} />
          </View>
        ) : null}
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  which: { fontSize: 15, fontWeight: '700', lineHeight: 22 },
});
