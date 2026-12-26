// i18n: skip-file — development builds only (docs/I18N.md): translated when the feature is released.
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { InfoPageView } from '@/components/extensions/InfoPageView';
import { useToast } from '@/components/motion/Toast';
import { Button, Screen } from '@/components/ui';
import { bytesToHex } from '@/core/crypto/hex';
import { randomBytes } from '@/core/crypto/random';
import { hostOfUrl, pictureShown, withKeptImage, type InfoPage } from '@/core/extensions/page';
import { MAX_WEB_IMAGE_BYTES, prepareWebImage, webImageDataUri, type WebImage } from '@/core/extensions/webImage';
import { useTheme } from '@/theme';
import { chat, useChat } from '@/wallet/chatSession';
import { downloadImage } from '@/wallet/downloadImage';
import { pageStore } from '@/wallet/pageStore';

type Picture = { state: 'none' } | { state: 'busy' } | { state: 'failed' } | { state: 'kept'; image: WebImage };

/**
 * AI拡張 情報の画面を保存する: the page the AI handed in, drawn as it will
 * be kept. A picture is fetched only when the owner taps for it, once,
 * from this phone (the site sees the phone's IP address), and kept as the
 * app re-wrote it; nothing is fetched again when the page is shown.
 */
export default function ReviewPageScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const session = useChat();
  // The page as it was when this screen opened: an AI still at work may hand in another, with another picture, but
  // what the owner looks at, fetches and saves is this one (audit A4-WD-13).
  const [opened] = useState(() => {
    const s = chat.get();
    return s?.mode === 'page' ? s.page : null;
  });
  const page = opened;
  const busy = !!session?.busy;
  const [picture, setPicture] = useState<{ of: InfoPage; p: Picture } | null>(null);
  const pic: Picture = picture && picture.of === page ? picture.p : { state: 'none' };

  if (!page) {
    return (
      <Screen title="保存する案がありません" back>
        <Text style={[t.type.body, { color: t.colors.sub }]}>相談にもどって、AI に画面の案を出してもらってください。</Text>
      </Screen>
    );
  }

  const fetchPicture = async () => {
    if (!page.image) return;
    setPicture({ of: page, p: { state: 'busy' } });
    // Let the busy state be drawn before the picture is decoded (it holds the JS thread for a second or more).
    await new Promise((r) => setTimeout(r, 30));
    const bytes = await downloadImage(page.image.url, { maxBytes: MAX_WEB_IMAGE_BYTES });
    const image = bytes ? prepareWebImage(bytes) : null;
    setPicture({ of: page, p: image ? { state: 'kept', image } : { state: 'failed' } });
  };

  // The page as it will be kept: with its picture's size and hash once the picture is in.
  const kept = pic.state === 'kept' ? withKeptImage(page, { sha256: pic.image.sha256, width: pic.image.width, height: pic.image.height }) : page;

  const save = () => {
    // The AI may have handed in a newer page while this one was looked at.
    if (chat.get()?.page !== page) return toast.show('AI が案を出し直しました。新しい案を見てください');
    if (page.image && pic.state !== 'kept') return toast.show('先に画像を取ってきてください');
    try {
      pageStore.add({ id: bytesToHex(randomBytes(8)), page: kept, image: pic.state === 'kept' ? pic.image.jpeg : undefined, now: Date.now() });
    } catch (e) {
      return toast.show(e instanceof Error && e.message === 'full' ? 'これ以上は保存できません。使わない画面を消してください' : '保存できませんでした');
    }
    // The conversation has done its work, as a recipe's does once registered.
    chat.end();
    toast.show('保存しました');
    router.dismissTo('/extensions');
  };

  const host = page.image ? hostOfUrl(page.image.url) : '';
  const address = page.image ? pictureShown(page.image.url) : '';
  return (
    <Screen
      title="情報の画面を保存する"
      back
      scroll
      footer={
        <>
          <Button label="保存する" disabled={!!page.image && pic.state !== 'kept'} onPress={save} />
          <Button label="相談にもどる" variant="secondary" onPress={() => router.back()} />
        </>
      }
    >
      <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <InfoPageView page={kept} imageUri={pic.state === 'kept' ? webImageDataUri(pic.image.jpeg) : null} plate={t.colors.bg} />
      </View>

      {page.image ? (
        <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <Text style={[styles.lead, { color: t.colors.ink }]}>画像は {host} から取ってきます</Text>
          <Text style={[styles.note, { color: t.colors.sub }]} selectable={false}>
            アドレス：{address}
          </Text>
          <Text style={[styles.note, { color: t.colors.sub }]}>
            押した時に一度だけ、この端末から {host} につなぎます。その時、この端末の IP アドレスが {host} に伝わります。PNG か JPEG だけを受け取り、アプリが小さく描き直して保存します。あとで画面を見る時は、つなぎません。
          </Text>
          {pic.state === 'failed' ? <Text style={[styles.note, { color: t.colors.danger }]}>画像を取ってこられませんでした（大きすぎる、形式がちがう、つながらない、など）。</Text> : null}
          {pic.state !== 'kept' ? (
            <Button label={pic.state === 'busy' ? '取ってきています…' : pic.state === 'failed' ? 'もう一度ためす' : '画像を取ってくる'} variant="secondary" disabled={pic.state === 'busy' || busy} onPress={fetchPicture} />
          ) : null}
        </View>
      ) : null}

      <Text style={[styles.note, { color: t.colors.sub }]}>
        保存した画面は「AI拡張」のタブに並びます。画面はお金を動かしません。文は AI がウェブから書いたもので、まちがいや、だまそうとする文がまじることがあります。
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 28, padding: 20, gap: 12 },
  lead: { fontSize: 17, fontWeight: '800' },
  note: { fontSize: 14, fontWeight: '700', lineHeight: 22 },
});
