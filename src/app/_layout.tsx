// Must come first: backs crypto.getRandomValues with the OS CSPRNG for key generation.
import 'react-native-get-random-values';

import { Outfit_600SemiBold, Outfit_700Bold, Outfit_800ExtraBold, useFonts } from '@expo-google-fonts/outfit';
import { useLocales } from 'expo-localization';
import { router, Stack, useNavigationContainerRef, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Fragment, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { DevBand } from '@/components/dev/DevBand';
import { ToastProvider } from '@/components/motion/Toast';
import { OfflineArea } from '@/components/ui/OfflineBand';
import { ObscuredTouchNotice } from '@/components/wallet/ObscuredTouchNotice';
import { OpeningCover } from '@/components/wallet/OpeningCover';
import { isDevelopmentBuild } from '@/core/guard/devBuild';
import { RPC_GUIDES, rpcStepsAgain, rpcStepsPath } from '@/core/guide/rpcGuides';
import { languageForPhone, setLanguage, useLanguage, type Language } from '@/i18n';
import { useAppSwitcherCover } from '@/core/guard/protect';
import { prepareDatabase } from '@/store/db/database';
import { getSettingsStore, useSetting } from '@/store/settings';
import { provideLogoColours, ThemeProvider, useTheme, type ThemePreference } from '@/theme';
import { AfterStart } from '@/wallet/AfterStart';
import { appDriver } from '@/wallet/appDriver';
import { AuthProvider } from '@/wallet/AuthProvider';
import { provideRootState } from '@/wallet/browserScreen';
import { openingCover, useOpeningCover } from '@/wallet/openingCover';
import { deletePictureCopies } from '@/wallet/pictureCopies';
import { provideRegisterIconStorage } from '@/wallet/registerIconState';
import { AI_EXTENSIONS, SHOP, SHOP_CONTRACT } from '@/wallet/features';
import { shopSession, useShopOption } from '@/wallet/shopState';
import { provideTokenIconStorage } from '@/wallet/tokenIconState';
import { tokenLogoColour } from '@/wallet/tokenPicture';
import { provideTokenSiteStorage } from '@/wallet/tokenSiteState';
import { TxNoticeHost } from '@/wallet/TxNoticeHost';
import { StartProblemScreen } from '@/wallet/screens/StartProblemScreen';
import { TxRunner } from '@/wallet/TxRunner';
import { useWallet, WalletProvider } from '@/wallet/WalletProvider';

// Token pictures are kept in the app's database; the parts that show them do not reach for it themselves.
provideTokenIconStorage(appDriver);
provideTokenSiteStorage(appDriver);
// So are the icons of the owner's レジ (docs/SHOP.md).
provideRegisterIconStorage(appDriver);
// Copies of a photo chosen for one, left by a run that was closed meanwhile or by an earlier build (audit A4-I42).
void deletePictureCopies();
// A token in black takes its hairline from its logo's colour; the theme is told where the logos are.
provideLogoColours(tokenLogoColour);

function RootStack() {
  const theme = useTheme();
  const { status } = useWallet();
  const shop = useShopOption();
  // iOS: the app switcher's picture is blurred while the wallet is unlocked (D139, audit A2-L46).
  useAppSwitcherCover(status === 'unlocked');
  useRegisterReturn(status === 'unlocked', shop);
  useGuideReturn(status);
  const covering = useOpeningCover();
  useCoverOnlyForHome(status === 'unlocked', covering);
  useOneBrowser();
  if (status === 'loading') return <View style={{ flex: 1, backgroundColor: theme.colors.bg }} />;
  // The wallet's key could not be read: neither the welcome screen nor the lock screen (audit A4-M9).
  if (status === 'unreadable') return <StartProblemScreen />;
  const unlocked = status === 'unlocked';
  return (
    <>
      <StatusBar style={theme.scheme === 'dark' ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.bg },
          // Deeper screens slide in from the side, with the screen behind sliding away a little.
          animation: 'ios_from_right',
        }}
      >
        {/* The wallet itself: only while unlocked. */}
        <Stack.Protected guard={unlocked} redirectTo={status === 'locked' ? '/lock' : '/welcome'}>
          <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
          {/* Things you do (send, receive, open a site) come up from the bottom and close with ×. */}
          <Stack.Screen name="send" options={{ animation: 'slide_from_bottom' }} />
          <Stack.Screen name="receive" options={{ animation: 'slide_from_bottom' }} />
          <Stack.Screen name="web" options={{ animation: 'slide_from_bottom' }} />
          <Stack.Screen name="link-check" options={{ presentation: 'modal' }} />
          {/* The camera fades in over whatever opened it. */}
          <Stack.Screen name="scan" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
          {/* Places you go into (management, settings) slide in from the side. */}
          <Stack.Screen name="manage" />
          <Stack.Screen name="settings" />
          {/* The transactions' history: from the home screen, or from a notice of one that has ended. */}
          <Stack.Screen name="history" />
          {/* AI拡張 (running an extension, talking with the AI): only with the feature switched on. */}
          <Stack.Protected guard={AI_EXTENSIONS}>
            <Stack.Screen name="extension" options={{ animation: 'slide_from_bottom' }} />
          </Stack.Protected>
          {/* Paying a register whose fee the shop pays (docs/EIP7702.md §8): the customer's side, which needs no option turned on. */}
          <Stack.Protected guard={SHOP}>
            <Stack.Screen name="sponsored-pay" options={{ animation: 'slide_from_bottom' }} />
            <Stack.Screen name="sponsored-answer" options={{ animation: 'slide_from_bottom' }} />
          </Stack.Protected>
          {/* Paying a contract shop and the coupons it gave (docs/SHOP_CONTRACT.md): the customer's side, which needs no option turned on. */}
          <Stack.Protected guard={SHOP_CONTRACT}>
            <Stack.Screen name="shop-pay" options={{ animation: 'slide_from_bottom' }} />
            <Stack.Screen name="coupons" />
          </Stack.Protected>
          {/* お店のレジ (docs/SHOP.md): only with the option turned on. While the register is held, it is only left after Face ID or the PIN (register/_layout). */}
          <Stack.Protected guard={shop}>
            <Stack.Screen name="register" options={{ animation: 'slide_from_bottom' }} />
          </Stack.Protected>
        </Stack.Protected>
        <Stack.Protected guard={status === 'locked'}>
          <Stack.Screen name="lock" options={{ gestureEnabled: false, animation: 'fade' }} />
        </Stack.Protected>
        {/* First run (no wallet yet) and the backup steps (unlocked). (onboarding)/_layout splits them. */}
        <Stack.Protected guard={status === 'new' || unlocked}>
          <Stack.Screen name="(onboarding)" options={{ animation: 'fade' }} />
        </Stack.Protected>
        {/* The parts showcase only exists in development builds. */}
        <Stack.Protected guard={__DEV__}>
          <Stack.Screen name="dev" />
        </Stack.Protected>
      </Stack>
      {/* From the lock screen to the home screen's first frame: the lock screen's ground, never a black screen while
          the home screen is drawn (wallet/openingCover; the owner's report of 2026-12-17). */}
      {unlocked && covering ? <OpeningCover /> : null}
    </>
  );
}

/**
 * The opening cover waits for the home screen only: if the wallet opens onto another screen of it (a register the
 * lock dropped, a link), the cover goes as that screen comes.
 */
function useCoverOnlyForHome(unlocked: boolean, covering: boolean) {
  const path = usePathname();
  useEffect(() => {
    if (unlocked && covering && path !== '/' && path !== '/lock') openingCover.drop();
  }, [unlocked, covering, path]);
}

/** What opens the browser reads here whether its screen is open already: there is one, never two (audit A4-L3). */
function useOneBrowser() {
  const root = useNavigationContainerRef();
  useEffect(() => provideRootState(() => root.current?.getRootState()), [root]);
}

/**
 * The register the app's lock dropped is gone back to once the wallet is unlocked (shopState: the register through
 * the lock). Nothing of it is drawn before: the lock drops every screen of the wallet. With the option turned off
 * meanwhile, it is closed instead.
 */
function useRegisterReturn(unlocked: boolean, shopOn: boolean) {
  useEffect(() => {
    if (!unlocked) return;
    const shopId = shopSession.comeBack();
    if (!shopId) return;
    if (!shopOn) return shopSession.close();
    router.push({ pathname: '/register', params: { id: shopId } });
    // Only as the wallet is unlocked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlocked]);
}

/**
 * The steps to an API key (docs/SCREENS.md 3-2) are read beside the phone's browser, mostly for longer than the
 * auto-lock time, and the lock drops every screen of the wallet: once it is unlocked they are gone back to. Kept in
 * memory only, and nothing of the owner's is on that screen.
 */
function useGuideReturn(status: string) {
  const path = usePathname();
  const at = useRef<string | null>(null);
  useEffect(() => {
    if (status === 'locked') return;
    const back = at.current;
    at.current = null;
    const guide = RPC_GUIDES.find((g) => back === rpcStepsPath(g.id));
    if (status === 'unlocked' && guide) router.push(rpcStepsAgain(guide.id));
  }, [status]);
  // After the one above: what it reads is where the owner was before the lock.
  useEffect(() => {
    if (status === 'unlocked') at.current = path;
  }, [status, path]);
}

const saveTheme = (next: ThemePreference) => getSettingsStore().set('theme', next);

/**
 * The language the app is shown in: the one chosen in Settings, or the phone's (docs/I18N.md). Set before the first
 * frame, so nothing is drawn in another language first; a later change (the setting, or the phone's on Android)
 * is passed on after the render that saw it.
 */
function useAppLanguage(): Language {
  const [choice] = useSetting('language');
  const phone = useLocales();
  const wanted = choice === 'system' ? languageForPhone(phone) : choice;
  useState(() => setLanguage(wanted));
  useEffect(() => setLanguage(wanted), [wanted]);
  return useLanguage();
}

/** Rendered once fonts and storage are ready, so the saved theme applies from the first frame. */
function App() {
  const [initialTheme] = useState(() => getSettingsStore().get('theme'));
  const language = useAppLanguage();
  return (
    <ThemeProvider initialPreference={initialTheme} onPreferenceChange={saveTheme}>
      {/* While the phone is offline, 「ネットに接続できていません」 right under the status bar over every screen; all below move down under it. */}
      <OfflineArea>
        <ToastProvider>
          <WalletProvider>
            <AfterStart>
              <TxRunner />
            </AfterStart>
            <AuthProvider>
              {/* Drawn anew in a new language; the wallet, its runner and the auth sheet's state above are kept. */}
              <RootStack key={language} />
            </AuthProvider>
            <Fragment key={language}>
              {/* Over every screen: the notices of transactions that have ended. */}
              <AfterStart>
                <TxNoticeHost />
              </AfterStart>
              {/* A touch thrown away under another app's window (audit L34). */}
              <ObscuredTouchNotice />
              {/* Development builds only (the bundle's __DEV__, or a debuggable native build): no real money in this build (audit L35, A2-L70). Under the offline strip when both show. */}
              {isDevelopmentBuild() ? <DevBand /> : null}
            </Fragment>
          </WalletProvider>
        </ToastProvider>
      </OfflineArea>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ Outfit_600SemiBold, Outfit_700Bold, Outfit_800ExtraBold });
  const [dbReady, setDbReady] = useState(false);

  useEffect(() => {
    // If storage fails to open, the settings store falls back to memory.
    prepareDatabase()
      .catch(() => {})
      .finally(() => setDbReady(true));
  }, []);

  if (!fontsLoaded || !dbReady) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <App />
    </GestureHandlerRootView>
  );
}
