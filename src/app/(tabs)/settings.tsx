import Constants from 'expo-constants';
import { useLocales } from 'expo-localization';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { useToast } from '@/components/motion/Toast';
import { Icon, Points, Screen, Segmented, Switch } from '@/components/ui';
import { GemBackdrop } from '@/components/ui/GemBackdrop';
import { SettingsRow as Row } from '@/components/ui/SettingsRow';
import { BrandMark } from '@/components/wallet/BrandMark';
import { CurrencySheet, currencyLabel } from '@/components/wallet/CurrencySheet';
import { LanguageSheet, languageLabel } from '@/components/wallet/LanguageSheet';
import type { PinResult } from '@/components/wallet/PinPad';
import { authAmountName } from '@/core/limits/words';
import type { SiteAuth } from '@/core/provider/authPolicy';
import { languageForPhone, msg, t as tl } from '@/i18n';
import { useJsonStore } from '@/store/jsonStore';
import { getSettingsStore, useSetting } from '@/store/settings';
import { useTheme, useThemePreference } from '@/theme';
import { useMaskedAiKeys } from '@/wallet/aiKeys';
import { authPrompts } from '@/wallet/authPrompts';
import { useAskPin, useAuthorize } from '@/wallet/AuthProvider';
import { AI_EXTENSIONS, SHOP, SHOP_CONTRACT } from '@/wallet/features';
import { isLongerAutoLock, setAutoLockSeconds, takeAutoLockNotice, useAutoLockSeconds } from '@/wallet/lockSettings';
import { getSiteAuthStore } from '@/wallet/protectedStores';
import { takeDroppedRpc } from '@/wallet/rpcTrust';
import { trySave } from '@/wallet/trySave';
import { useAuthLabel } from '@/wallet/useAuthLabel';
import { useWallet } from '@/wallet/WalletProvider';

/** When a request from a site also needs Face ID or the PIN after the swipe (core/provider/authPolicy.ts). */
const SITE_AUTH: { value: SiteAuth; label: string; sub?: string; short: string; recommended?: boolean }[] = [
  { value: 'always', label: msg('すべての署名'), short: msg('すべて') },
  { value: 'money', label: msg('送金のある署名すべて'), short: msg('送金すべて') },
  { value: 'large', label: msg('送金認証の設定の通り'), short: msg('金額による'), recommended: true },
  { value: 'never', label: msg('たしかめない'), sub: msg('スワイプだけ'), short: msg('なし') },
];
/**
 * What is confirmed whatever is chosen, all of it said where the choice is made: the owner wants no rule for this that
 * Settings does not tell (D15 of 2026-12-24). In the owner's own words (D27 of 2026-12-25, and the last one D28 of
 * 2026-12-26): the first two are alwaysAsked and what the sheet could not read (SheetSaw), the third is feeUpQuestion, and
 * the last a look-alike that the sheet warns of (SheetSaw), whether it is sent something or allowed to take it.
 * One more thing is asked at any level, and the app says why at that time: every send, for a day after the app's records
 * were changed from outside or until the next unlock after the phone's clock was set.
 */
const ALWAYS_ASKED = [msg('無制限の金額の引き出し許可'), msg('内容がわからない署名'), msg('手数料が大きく変動した場合'), msg('似ているアドレスへの送金')];

const AUTO_LOCK: { value: number; label: string }[] = [
  { value: 0, label: msg('すぐ') },
  { value: 30, label: msg('30秒') },
  { value: 60, label: msg('1分') },
  { value: 300, label: msg('5分') },
  { value: 900, label: msg('15分') },
];

/**
 * The three management rows wear the colours of the app icon: each tile is
 * a pane of its glass (a lighter facet over a slant of colour), and
 * together they run from the gem's sky through blue to violet.
 */
const FACET = 'linear-gradient(135deg, rgba(255,255,255,0.26) 0%, rgba(255,255,255,0.10) 50%, rgba(255,255,255,0) 50%)';
const PANE = {
  sky: `${FACET}, linear-gradient(135deg, #3AA8FF 0%, #1F62FF 100%)`,
  blue: `${FACET}, linear-gradient(135deg, #2F78FF 0%, #5B5BFF 100%)`,
  violet: `${FACET}, linear-gradient(135deg, #6660FF 0%, #A47CFF 100%)`,
} as const;

/**
 * 3-3 設定: management on top (wallets, tokens, address book), the theme,
 * the lock (Face ID / fingerprint beside a passcode of the app's own, what opens EthPay, auto-lock, requests from sites),
 * where the app connects (network and RPC, one row), then the rest.
 */
export default function SettingsScreen() {
  const t = useTheme();
  const toast = useToast();
  const router = useRouter();
  // An endpoint saved before the host rules, of a form never taken, was dropped at start (audit H3, R2-L2).
  useEffect(() => {
    if (takeDroppedRpc()) toast.show(tl('使えない接続先を外しました'));
  }, [toast]);
  const wallet = useWallet();
  const { preference, setPreference } = useThemePreference();
  const [biometrics] = useSetting('biometrics');
  const autoLock = useAutoLockSeconds();
  // Found changed outside the app and put back to 「すぐ」: said under the row, this once (D134, audit A2-L43).
  const [autoLockReset] = useState(takeAutoLockNotice);
  const [lockSheet, setLockSheet] = useState(false);
  const authorize = useAuthorize();
  const authLabel = useAuthLabel();
  const siteAuthStore = getSiteAuthStore();
  const siteAuth = useJsonStore(siteAuthStore);
  const [siteSheet, setSiteSheet] = useState(false);
  const [currency] = useSetting('displayCurrency');
  const [currencySheet, setCurrencySheet] = useState(false);
  const [language] = useSetting('language');
  const phoneLanguage = languageForPhone(useLocales());
  const [languageSheet, setLanguageSheet] = useState(false);
  const hasAiKey = Object.values(useMaskedAiKeys()).some(Boolean);
  const [shopOn, setShopOn] = useSetting('shop');

  // Only offered when the phone has a biometric that can guard the key
  // (not Android's weak camera face unlock). Checked again on return to the
  // app, in case it was just set up in the phone's settings.
  const [bioLabel, setBioLabel] = useState<string | null>(null);
  const askPin = useAskPin();
  // The phone's own lock opens EthPay: no fingerprint or face is turned on apart (docs/DEVICE_LOCK.md 4.1).
  const ownPasscode = wallet.mode !== 'device';
  const { biometricSupport, biometricLabel } = wallet;
  useEffect(() => {
    let live = true;
    const check = async () => {
      const label = (await biometricSupport()) === 'ok' ? await biometricLabel() : null;
      if (live) setBioLabel(label);
    };
    void check();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void check());
    return () => {
      live = false;
      sub.remove();
    };
  }, [biometricSupport, biometricLabel]);

  // On or off, the app PIN first: knowing the phone's passcode is not enough to tie a finger to EthPay (L3, D55).
  const onBiometrics = async (on: boolean) => {
    if (on && (await biometricSupport()) !== 'ok') return toast.show(tl('オンにできませんでした'));
    await askPin(on ? tl('指紋・顔での解除をオンにします。') : tl('指紋・顔での解除をオフにします。'), async (pin): Promise<PinResult> => {
      const r = await wallet.setBiometrics(on, pin);
      if (r === 'ok') return { kind: 'ok' };
      if (typeof r === 'object') return r.waitMs > 0 ? { kind: 'wait', ms: r.waitMs } : { kind: 'wrong' };
      return { kind: 'wrong', message: on ? tl('オンにできませんでした') : tl('できませんでした') };
    });
  };

  // The question comes before the screen: closed, Settings stays (the owner, 2026-12-26).
  const asking = useRef(false);
  const onPasscode = async () => {
    if (asking.current) return;
    asking.current = true;
    try {
      if (await authorize(authPrompts.passcodeOpen, 'passcode.open')) router.push('/settings/passcode-way');
    } finally {
      asking.current = false;
    }
  };

  return (
    <Screen title={tl('設定')} withTabBar scroll backdrop={<GemBackdrop />}>

      <Group>
        <Row icon="wallet" pane={PANE.sky} label={tl('ウォレットの管理')} href="/manage/wallets" />
        <Row icon="coin" pane={PANE.blue} label={tl('トークンの管理')} href="/manage/tokens" />
        <Row icon="book" pane={PANE.violet} label={tl('アドレス帳の管理')} href="/manage/contacts" />
      </Group>

      <Segmented
        accessibilityLabel={tl('テーマ')}
        value={preference}
        // Written before it is shown: the provider shows it first, and on a full phone it was back at the next start (audit A4-J183).
        onChange={(v) =>
          void trySave(toast, () => {
            getSettingsStore().set('theme', v);
            setPreference(v);
          })
        }
        options={[
          { value: 'system', label: tl('端末') },
          { value: 'light', label: tl('ライト'), icon: 'sun' },
          { value: 'dark', label: tl('ダーク'), icon: 'moon' },
        ]}
      />

      <Group>
        {ownPasscode && bioLabel ? (
          <View style={styles.row}>
            <View style={[styles.icon, { backgroundColor: t.colors.raise }]}>
              <Icon name="faceId" size={24} color={t.colors.ink} strokeWidth={2.4} />
            </View>
            <Text style={[styles.label, { color: t.colors.ink }]}>{bioLabel}</Text>
            <Switch value={biometrics} onValueChange={(v) => void onBiometrics(v)} accessibilityLabel={bioLabel} />
          </View>
        ) : null}
        {/* On from the start, and the phone does not say whose finger it was (audit A4-I16). */}
        {ownPasscode && bioLabel ? (
          <Text testID="bio-note" style={[styles.bioNote, { color: t.colors.sub }]}>
            {tl('このスマホに登録した指紋や顔なら、だれのものでも、解除と確認ができます。')}
          </Text>
        ) : null}
        <Row icon="lock" label={tl('パスコードを変える')} onPress={() => void onPasscode()} />
        <Row icon="bell" label={tl('自動ロック')} value={tl(AUTO_LOCK.find((x) => x.value === autoLock)?.label ?? '')} onPress={() => setLockSheet(true)} />
        {autoLockReset ? (
          <Text style={[styles.lockReset, { color: autoLockReset === 'moved' ? t.colors.sub : t.colors.danger }]} accessibilityLiveRegion="polite">
            {autoLockReset === 'moved'
              ? tl('前の iPhone の設定は使わないので、『すぐ』にしました。')
              : tl('自動ロックの設定がアプリの外で書き換えられたので、『すぐ』に戻しました。')}
          </Text>
        ) : null}
        <Row icon="shield" label={authAmountName()} href="/manage/limits" />
        <Row icon="globe" label={tl('サイトの承認')} value={tl(SITE_AUTH.find((x) => x.value === siteAuth)?.short ?? '')} onPress={() => setSiteSheet(true)} />
      </Group>

      <Group>
        <Row icon="globe" label={tl('ネットワークと接続先')} href="/settings/networks" />
        <Row icon="coin" label={tl('表示する通貨')} value={tl(currencyLabel(currency))} onPress={() => setCurrencySheet(true)} />
        {/* The app's language (docs/I18N.md); "Language" is added for someone who chose one they cannot read. */}
        <Row icon="globe" label={tl('言語') === 'Language' ? 'Language' : `${tl('言語')} · Language`} value={languageLabel(language, phoneLanguage)} onPress={() => setLanguageSheet(true)} />
      </Group>

      {/* The sites allowed to notify, to stop without going back to their pages (audit L24). */}
      <Group>
        <Row icon="bell" label={tl('通知を許可したサイト')} href="/settings/notify-sites" />
      </Group>

      {/* The two options. お店のレジ: the switch makes the 「お店」 tab appear. AI拡張: the owner's own AI key makes its tab appear. Each is absent while its feature is switched off. */}
      {SHOP || AI_EXTENSIONS ? (
        <Group>
          {SHOP ? (
            <View style={styles.row}>
              <View style={[styles.icon, { backgroundColor: t.colors.raise }]}>
                <Icon name="shop" size={24} color={t.colors.ink} strokeWidth={2.4} />
              </View>
              <Text style={[styles.label, { color: t.colors.ink }]}>{tl('お店のレジ')}</Text>
              <Switch value={shopOn} onValueChange={(v) => void trySave(toast, () => setShopOn(v))} accessibilityLabel={tl('お店のレジ')} />
            </View>
          ) : null}
          {AI_EXTENSIONS ? <Row icon="spark" label={tl('AI拡張')} value={hasAiKey ? tl('設定済み') : ''} href="/settings/ai" /> : null}
        </Group>
      ) : null}

      {/* The customer's side of contract shops (docs/SHOP_CONTRACT.md): it needs no option, only the feature. */}
      {SHOP_CONTRACT ? (
        <Group>
          <Row icon="heart" label={tl('お店のクーポン')} href="/coupons" />
        </Group>
      ) : null}

      <Group>
        <Row icon="shield" leading={<BrandMark size={44} />} label={tl('アプリについて')} value={`v${Constants.expoConfig?.version ?? ''}`} href="/settings/about" />
        {__DEV__ ? (
          <>
            <Row icon="settings" label={tl('部品の見本（開発用）')} href="/dev" />
            <Row icon="settings" label={tl('暗号の速さ（開発用）')} href="/dev/crypto" />
            <Row icon="lock" label={tl('今すぐロック（開発用）')} href="/dev/lock" />
          </>
        ) : null}
      </Group>

      <BottomSheet visible={lockSheet} onClose={() => setLockSheet(false)} accessibilityLabel={tl('自動ロック')}>
        <View style={{ gap: 10 }}>
          {/* Broken after the comma, so that 「で」 is never left alone on a line (question 4 of the emulator check). */}
          <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('アプリを閉じてから、\nロックするまで')}</Text>
          {AUTO_LOCK.map((c) => (
            <Pressable
              key={c.value}
              role="radio"
              aria-checked={c.value === autoLock}
              onPress={async () => {
                // Longer asks for the PIN (audit L32), with this sheet gone first; shorter does not.
                setLockSheet(false);
                if (isLongerAutoLock(c.value) && !(await authorize(authPrompts.autoLock(tl(c.label)), 'autolock.longer'))) return;
                await trySave(toast, () => setAutoLockSeconds(c.value));
              }}
              style={[styles.choice, { backgroundColor: c.value === autoLock ? t.colors.accentSoft : t.colors.bg }]}
            >
              <Text style={[styles.label, { color: c.value === autoLock ? t.colors.accent : t.colors.ink }]}>{tl(c.label)}</Text>
              {c.value === autoLock ? (
                <Icon name="check" color={t.colors.accent} />
              ) : c.value > autoLock ? (
                <Icon name="lock" size={18} color={t.colors.sub} />
              ) : null}
            </Pressable>
          ))}
          <Text style={[styles.lockNote, { color: t.colors.sub }]}>{tl('長くするときは確かめます。')}</Text>
        </View>
      </BottomSheet>

      <CurrencySheet visible={currencySheet} onClose={() => setCurrencySheet(false)} />
      <LanguageSheet visible={languageSheet} onClose={() => setLanguageSheet(false)} />

      <BottomSheet visible={siteSheet} onClose={() => setSiteSheet(false)} accessibilityLabel={tl('サイトの承認')}>
        <View style={{ gap: 10 }}>
          <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('{auth}でたしかめる署名', { auth: authLabel })}</Text>
          {SITE_AUTH.map((c) => (
            <Pressable
              key={c.value}
              role="radio"
              aria-checked={c.value === siteAuth}
              onPress={async () => {
                // Close this sheet first: the confirmation draws up in its place.
                setSiteSheet(false);
                if (c.value === siteAuth) return;
                // Changing how much is asked is itself confirmed, like the limits.
                if (!(await authorize(authPrompts.siteAuth(tl(c.label)), undefined, { high: true }))) return;
                if (await trySave(toast, () => siteAuthStore.update(() => c.value))) toast.show(tl('変えました'));
              }}
              style={[styles.level, { backgroundColor: c.value === siteAuth ? t.colors.accentSoft : t.colors.bg }]}
            >
              <View style={{ flex: 1, gap: 3 }}>
                <View style={styles.levelHead}>
                  <Text style={[styles.levelLabel, { color: c.value === siteAuth ? t.colors.accent : t.colors.ink }]}>{tl(c.label)}</Text>
                  {c.recommended ? (
                    <View style={[styles.tag, { backgroundColor: t.colors.okSoft }]}>
                      <Text style={[styles.tagText, { color: t.colors.ok }]}>{tl('おすすめ')}</Text>
                    </View>
                  ) : null}
                </View>
                {c.sub ? <Text style={[styles.levelSub, { color: c.value === siteAuth ? t.colors.accent : t.colors.sub }]}>{tl(c.sub)}</Text> : null}
              </View>
              {c.value === siteAuth ? <Icon name="check" color={t.colors.accent} /> : null}
            </Pressable>
          ))}
          <View style={[styles.note, { backgroundColor: t.colors.dangerSoft }]}>
            <Icon name="warning" size={20} color={t.colors.danger} />
            <View style={styles.noteBody}>
              <Text style={[styles.noteText, { color: t.colors.danger }]}>{tl('どれを選んでも、次の 4 つは、いつもたしかめます。')}</Text>
              <Points items={ALWAYS_ASKED.map((x) => tl(x))} color={t.colors.danger} style={styles.noteText} />
            </View>
          </View>
        </View>
      </BottomSheet>
    </Screen>
  );
}

function Group({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  return <View style={[styles.group, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>{children}</View>;
}

const styles = StyleSheet.create({
  lockNote: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  bioNote: { fontSize: 13, lineHeight: 19, paddingHorizontal: 20, paddingBottom: 12, marginTop: -4 },
  lockReset: { fontSize: 14, fontWeight: '700', lineHeight: 21, paddingHorizontal: 20, paddingBottom: 14 },
  group: { borderRadius: 28, overflow: 'hidden' },
  row: { height: 68, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', gap: 14 },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  label: { flex: 1, fontSize: 18, fontWeight: '800' },
  choice: { height: 60, borderRadius: 20, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center' },
  level: { minHeight: 60, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  levelHead: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  levelLabel: { fontSize: 17, fontWeight: '800' },
  levelSub: { fontSize: 13, fontWeight: '700', lineHeight: 18 },
  tag: { height: 24, paddingHorizontal: 10, borderRadius: 12, justifyContent: 'center' },
  tagText: { fontSize: 12, fontWeight: '800' },
  note: { marginTop: 4, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  noteBody: { flex: 1 },
  noteText: { fontSize: 14, fontWeight: '800', lineHeight: 21 },
});
