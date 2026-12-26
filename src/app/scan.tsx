import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { QrScanner } from '@/components/scan/QrScanner';
import { Button } from '@/components/ui';
import { useSwitchQuestion } from '@/components/wallet/NetworkSwitchSheet';
import { ReadingNote, useReading } from '@/components/wallet/ReadingNote';
import { parsePaymentRequest } from '@/core/payment/eip681';
import { looksLikeShopPayload, parseShopPayload } from '@/core/shop/contract/payload';
import { activeAccount } from '@/core/accounts/accounts';
import { looksLikeSponsoredAnswer, looksLikeSponsorRequest, parseSponsoredAnswer, parseSponsorRequest } from '@/core/sponsored/qr';
import { t, msg } from '@/i18n';
import { applyPaymentText } from '@/wallet/applyPayment';
import { SHOP, SHOP_CONTRACT } from '@/wallet/features';
import { sendDraft } from '@/wallet/sendDraft';
import { scanResult, shopPayDraft, type ScanWant } from '@/wallet/shopChain';
import { useShopSession } from '@/wallet/shopState';
import { sponsorDraft } from '@/wallet/sponsoredPay';
import { useWallet } from '@/wallet/WalletProvider';
import { space } from '@/theme';

/** What the scanner says it is looking for, when a screen of the register or of a contract shop opened it for one thing. */
const WANT_TITLE: Record<ScanWant, string> = {
  till: msg('店員の端末のQRを枠に入れる'),
  join: msg('お店のQRを枠に入れる'),
  address: msg('相手のQRを枠に入れる'),
  signed: msg('お客さまのQRを枠に入れる'),
};

/**
 * 7-3 QRの読み取り: the camera with a frame (QrScanner). Reads a bare address or an EIP-681
 * request and opens the amount screen with it filled in; an order from a
 * contract shop (docs/SHOP_CONTRACT.md) opens its payment screen. Pasting
 * works too.
 *
 * Opened with `want`, it reads that one thing for the screen that asked
 * (a staff phone's signing address, a shop to join, an address), hands it
 * back and closes.
 */
export default function ScanScreen() {
  const router = useRouter();
  const wallet = useWallet();
  // Asked before a request for another network moves the wallet there (audit L29).
  const question = useSwitchQuestion();
  const params = useLocalSearchParams<{ want?: string }>();
  // A customer's address is asked for by the register (a coupon's receiver, audit R2-L18) as well as by the contract
  // shops; a staff phone or a shop to join only by the contract shops.
  // The register asks for a customer's answer to its 「手数料はお店」 QR (docs/EIP7702.md §8).
  const want: ScanWant | null =
    (params.want === 'address' || params.want === 'signed') && (SHOP || SHOP_CONTRACT)
      ? params.want
      : SHOP_CONTRACT && (params.want === 'till' || params.want === 'join')
        ? params.want
        : null;
  // Over a held register the scanner only reads what one of the shop's own screens asked for: it is not a way to the
  // wallet's send screens (register/_layout lets the scanner be, so this is where that is held to).
  const barred = useShopSession().held && !want;
  useEffect(() => {
    if (barred) router.back();
  }, [barred, router]);
  const [message, setMessage] = useState<string | null>(null);
  const handled = useRef(false);
  // A request the owner said やめる to: the camera, still on it, does not ask again.
  const declined = useRef<string | null>(null);
  // Whether the scanner is still up: a request's token can take long to read, and be read after it was closed (audit A2-L38).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** One thing, for the screen that asked: handed back, and the scanner closes. */
  const takeWanted = (text: string, wanted: ScanWant) => {
    if (wanted === 'signed') {
      const answer = parseSponsoredAnswer(text);
      if (!answer) {
        setMessage(looksLikeSponsoredAnswer(text) ? t('このQRは、読めませんでした') : t('お客さまの支払いのQRではありません'));
        return false;
      }
      scanResult.set({ kind: 'signed', answer });
      router.back();
      return true;
    }
    const shop = parseShopPayload(text);
    if (wanted === 'address') {
      const request = shop ? null : parsePaymentRequest(text);
      if (!request) {
        setMessage(t('アドレスのQRではありません'));
        return false;
      }
      scanResult.set({ kind: 'address', address: request.to });
    } else {
      if (shop?.kind !== wanted) {
        setMessage(wanted === 'till' ? t('店員の端末のQRではありません') : t('お店に加わるためのQRではありません'));
        return false;
      }
      scanResult.set(shop);
    }
    router.back();
    return true;
  };

  // While a request's token is read from its contract: 「読んでいます…」 and 「やめる」 (audit A2-L38, D129). やめる ends that
  // read's turn: its answer is dropped, the same QR still in view is not read again, and the next QR or paste is taken
  // at once (not after the dropped read ends).
  const [reading, setReading] = useReading();
  const turn = useRef(0);
  const readingText = useRef<string | null>(null);
  const stop = () => {
    turn.current++;
    handled.current = false;
    declined.current = readingText.current;
    setReading(false);
  };

  const takeText = async (text: string, mine: number): Promise<boolean> => {
    if (barred) return false;
    if (want) return takeWanted(text, want);
    // A register's 「手数料はお店」 QR: paid on its own screen, the fee on the shop.
    if (SHOP && looksLikeSponsorRequest(text)) {
      const order = parseSponsorRequest(text);
      if (!order) {
        setMessage(t('このお店のQRは、読めませんでした'));
        return false;
      }
      sponsorDraft.set(order);
      router.replace('/sponsored-pay');
      return true;
    }
    if (SHOP_CONTRACT && looksLikeShopPayload(text)) {
      const shop = parseShopPayload(text);
      if (shop?.kind !== 'pay') {
        setMessage(shop ? t('このQRは、お店の設定の画面から読み取ってください') : t('このお店のQRは、読めませんでした'));
        return false;
      }
      shopPayDraft.set(shop);
      router.replace('/shop-pay');
      return true;
    }
    // EthPay's own QRs begin with `ethpay:`, and those this version reads are taken above. Another one comes from a later
    // version (a register's, on a phone with the first release, which goes without it: D16 of 2026-12-24): an update may
    // read it. Not so a customer's answer where the register is on: that one is known, and only for the register that
    // asked for it.
    if (/^ethpay:/i.test(text.trim()) && !(SHOP && looksLikeSponsoredAnswer(text))) {
      setMessage(t('この版の EthPay では読めないQRです。アプリを新しくすると、読めることがあります。'));
      return false;
    }
    // Never to the account that pays (audit L10). The answer counts only while the scanner is still up and no new send
    // was begun: one that comes after it was closed is dropped, not written over the send begun since (audit A2-L38).
    const round = sendDraft.round();
    const still = () => alive.current && sendDraft.round() === round && turn.current === mine;
    readingText.current = text;
    // Only this turn's read shows or hides the mark: one given up and ending late leaves a newer one's up.
    const reading = (on: boolean) => {
      if (turn.current === mine) setReading(on);
    };
    const r = await applyPaymentText(text, { self: activeAccount(wallet.accounts)?.address, askSwitch: question.ask, still, reading });
    if (!still()) return false;
    if (!r.ok) {
      if (r.message) setMessage(r.message);
      else declined.current = text;
      return false;
    }
    router.replace('/send/amount');
    return true;
  };

  /**
   * One text at a time: nothing else is read while one is being taken (or asked about). A turn given up (やめる) lets
   * the next one in at once; its own end then changes nothing.
   */
  const take = (text: string) => {
    if (handled.current) return;
    handled.current = true;
    const mine = ++turn.current;
    takeText(text, mine).then(
      (ok) => {
        if (turn.current === mine) handled.current = ok;
      },
      () => {
        if (turn.current === mine) handled.current = false;
      },
    );
  };

  const onRead = (data: string) => {
    if (data !== declined.current) take(data);
  };

  const paste = async () => {
    const text = await Clipboard.getStringAsync();
    if (text) take(text);
  };

  return (
    <>
      <QrScanner
        title={want ? t(WANT_TITLE[want]) : t('QRを枠に入れる')}
        message={message}
        onRead={onRead}
        onClose={() => router.back()}
        footer={<Button label={want && want !== 'address' ? t('コピーしたものを貼り付ける') : t('アドレスを貼り付ける')} variant="secondary" icon="paste" onPress={paste} />}
      />
      {reading ? (
        <View style={styles.reading} pointerEvents="box-none">
          <ReadingNote onCamera onCancel={stop} />
        </View>
      ) : null}
      {question.sheet}
    </>
  );
}

const styles = StyleSheet.create({
  reading: { position: 'absolute', left: space.screen, right: space.screen, bottom: 140 },
});
