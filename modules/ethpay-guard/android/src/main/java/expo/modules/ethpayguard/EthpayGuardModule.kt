package expo.modules.ethpayguard

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.KeyguardManager
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.hardware.biometrics.BiometricManager
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.view.Window
import android.view.WindowManager
import android.view.accessibility.AccessibilityManager
import android.webkit.WebSettings
import android.webkit.WebView
import com.facebook.react.bridge.ReactContext
import com.facebook.react.interfaces.ExtraWindowEventListener
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.MessageDigest
import java.util.Collections
import java.util.WeakHashMap
import kotlinx.coroutines.withContext

/**
 * The app's own native guard (docs/security/fixes, D93, accessibility-secrets.md §1).
 *
 * The clock the PIN wait, the auto-lock and the 24-hour window share: `monotonicNow` is milliseconds since the
 * phone started, deep sleep included (elapsedRealtime), which setting the date or time does not move; `boot` names
 * that start (Settings.Global.BOOT_COUNT), so a reading from before a restart is never compared with one after it.
 * `onClockSet`: the date or time was set (ACTION_TIME_CHANGED), also from the settings app beside this one in split
 * screen. `lastLeave`: the moment the app last left the screen, taken on the main thread as it went and numbered, so
 * a JS thread kept busy then does not make the auto-lock count from later (audit A2-L58).
 *
 * The accessibility services that are on (`getA11yState`, `onA11yChange`): the facts about each (a system app or
 * not, who installed it and which app asked for that, whether it declares itself an accessibility tool, and the
 * SHA-256 of the certificates it is signed with) for the JS side to tell real assistive tools from services it does
 * not know (src/wallet/a11yGuard.ts: a known tool by its package and certificate, D104). Read again right before
 * every decision.
 *
 * 最近使ったアプリ: no picture of the app's last screen, on Android 13 and later (`keepOutOfRecents`; D139, audit A2-L46).
 *
 * Window protection (`setProtection`): FLAG_SECURE, and hiding other apps' overlays / dropping touches under them,
 * on the activity's window and on every extra window (an RN Modal's dialog), as long as one key asks for it.
 * `onObscuredTouch`: a touch was dropped because another app's window lay over the app's (audit L34; below
 * Android 12 nothing hides such windows). `reportsObscuredTouches` says a build sends it.
 *
 * `SensitiveView`: content kept from accessibility services that do not declare themselves a tool (API 34+). Not
 * from one that does, nor from gestures a service injects (audit A2-M1): Android 16 throws away a non-tool's gesture
 * at a data-sensitive view (in its first release only behind a bugfix flag, in QPR2 always), but React Native and
 * Gesture Handler take touches at their root views, so it is thrown away only while the whole window is
 * data-sensitive, as it is while `setProtection` keeps other apps' windows off it (filterTouchesWhenObscured on its
 * decor view), not because of SensitiveView.
 *
 * `downloadImage`: a site's icon or a token's logo, read with a hard limit and nothing inflated (audit R2-L6,
 * BoundedDownload).
 *
 * `webViewInfo`: the WebView the app's pages are drawn with (WebView.getCurrentWebViewPackage, API 26+), and the
 * user agent it sends by default, for the browser's notice that it is too old (src/core/browser/webViewAge.ts).
 */
class EthpayGuardModule : Module() {
  private var clockReceiver: BroadcastReceiver? = null
  // The last leave: written on the main thread, read by lastLeave on the JS thread (audit A2-L58). Empty, not null,
  // before the first: expo-modules-core converts a returned map to JS without checking for null.
  @Volatile private var lastLeave: Map<String, Any> = emptyMap()
  // Main thread only.
  private var leaves = 0

  private var a11yWatching = false
  private val stateListener = AccessibilityManager.AccessibilityStateChangeListener { emitA11y() }
  private val touchListener = AccessibilityManager.TouchExplorationStateChangeListener { emitA11y() }
  // An AccessibilityServicesStateChangeListener (API 33+); kept untyped so older phones never load the type.
  private var servicesListener: Any? = null

  // Main thread only (setProtection runs there, and RN reports its windows there).
  private val protections = mutableMapOf<String, Pair<Boolean, Boolean>>()
  private val extraWindows: MutableSet<Window> = Collections.newSetFromMap(WeakHashMap())
  private var windowsWatched = false
  private var appliedSecure = false
  private var appliedOverlays = false
  // Told by ObscuredTouchWatch while overlays are kept off; this module's own, so OnDestroy takes back only its own.
  private val obscuredHook: () -> Unit = {
    try {
      sendEvent("onObscuredTouch", emptyMap<String, Any>())
    } catch (_: Throwable) {
      // No JS to tell.
    }
  }
  private val windowListener = object : ExtraWindowEventListener {
    override fun onExtraWindowCreate(window: Window) {
      extraWindows.add(window)
      if (appliedSecure) setSecure(window, true)
      if (appliedOverlays) setOverlays(window, true)
    }

    override fun onExtraWindowDestroy(window: Window) {
      extraWindows.remove(window)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("EthpayGuard")

    Events("onClockSet", "onA11yChange", "onObscuredTouch")

    Function("monotonicNow") {
      val resolver = appContext.reactContext?.contentResolver
      val boot = resolver?.let { Settings.Global.getInt(it, Settings.Global.BOOT_COUNT, -1) } ?: -1
      mapOf("boot" to (if (boot >= 0) "a$boot" else ""), "ms" to SystemClock.elapsedRealtime().toDouble())
    }

    // An empty map before the first leave in this run (audit A2-L58).
    Function("lastLeave") { lastLeave }

    Function("getA11yState") { readA11y() }

    AsyncFunction("openAccessibilitySettings") {
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      activity.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
      true
    }.runOnQueue(Queues.MAIN)

    // Whether the phone has a screen lock that asks for something (docs/DEVICE_LOCK.md 1.4): "set" or "none" only when
    // two answers agree. isDeviceSecure() alone says no also when the system could not be asked (AOSP,
    // KeyguardManager.isDeviceSecure), and on "none" the app may open the wallet's spare key.
    Function("getScreenLock") { screenLock() }

    // The phone's settings for a screen lock. False when no such screen could be opened.
    AsyncFunction("openScreenLockSettings") {
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      val enroll = Intent(Settings.ACTION_BIOMETRIC_ENROLL)
        .putExtra(Settings.EXTRA_BIOMETRIC_AUTHENTICATORS_ALLOWED, BiometricManager.Authenticators.DEVICE_CREDENTIAL)
      listOf(enroll, Intent(Settings.ACTION_SECURITY_SETTINGS)).any {
        try {
          activity.startActivity(it)
          true
        } catch (_: ActivityNotFoundException) {
          false
        }
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setProtection") { key: String, secure: Boolean, overlays: Boolean ->
      watchWindows()
      if (secure || overlays) protections[key] = Pair(secure, overlays) else protections.remove(key)
      applyAll()
    }.runOnQueue(Queues.MAIN)

    // Lets the JS side know this build sends onObscuredTouch (older builds have no such function).
    Function("reportsObscuredTouches") { true }

    // A debuggable build is the development client: its JavaScript can come from wherever a link says, even a bundle
    // made with --no-dev (__DEV__ false). The development band follows this too (audit L35, A2-L70).
    Function("isDebuggableBuild") {
      ((appContext.reactContext?.applicationInfo?.flags ?: 0) and ApplicationInfo.FLAG_DEBUGGABLE) != 0
    }

    // On the download's own threads, not Dispatchers.IO's 64 that expo/fetch needs (audit A2-L7): the read blocks, for
    // up to its time limit.
    AsyncFunction("downloadImage") Coroutine { url: String, maxBytes: Int, timeoutMs: Int ->
      return@Coroutine withContext(BoundedDownload.dispatcher) { BoundedDownload.get(url, maxBytes, timeoutMs) }
    }

    // The WebView provider (its package, to open its page in the Play Store, and its version name) and the user agent
    // it sends by default (its "Chrome/NN": the engine's version, what decides which sites work). Each part empty when
    // it cannot be read: no WebView installed or enabled makes both calls throw. Off the main thread: Chromium starts
    // itself on the main thread and waits for that when it is asked from another (the browser loads it anyway).
    AsyncFunction("webViewInfo") {
      val pkg = try {
        WebView.getCurrentWebViewPackage()
      } catch (_: Throwable) {
        null
      }
      val ua = try {
        appContext.reactContext?.let { WebSettings.getDefaultUserAgent(it) }
      } catch (_: Throwable) {
        null
      }
      mapOf(
        "packageName" to (pkg?.packageName ?: ""),
        "versionName" to (pkg?.versionName ?: ""),
        "userAgent" to (ua ?: ""),
      )
    }

    OnCreate {
      watchWindows()
      keepOutOfRecents()
    }

    OnStartObserving("onClockSet") {
      val context = appContext.reactContext?.applicationContext
      if (context != null && clockReceiver == null) {
        val receiver = object : BroadcastReceiver() {
          override fun onReceive(c: Context, intent: Intent) {
            sendEvent("onClockSet", emptyMap<String, Any>())
          }
        }
        // A broadcast only the system sends: nothing else can raise it.
        val filter = IntentFilter(Intent.ACTION_TIME_CHANGED)
        if (Build.VERSION.SDK_INT >= 33) {
          context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
          context.registerReceiver(receiver, filter)
        }
        clockReceiver = receiver
      }
    }

    OnStopObserving("onClockSet") { stopClock() }

    OnStartObserving("onA11yChange") { startA11y() }

    OnStopObserving("onA11yChange") { stopA11y() }

    OnActivityEntersForeground {
      // Before the app can be left again (D139): the activity may not have been there at OnCreate, or be a new one.
      keepOutOfRecents()
      // A service may have been turned on while the app was away.
      if (a11yWatching) emitA11y()
    }

    // onHostPause, on the main thread: the same moment React Native sends 'background', which the JS thread may get
    // to only much later (audit A2-L58).
    OnActivityEntersBackground {
      try {
        val n = leaves + 1
        lastLeave = mapOf(
          "n" to n,
          "boot" to bootName(),
          "ms" to SystemClock.elapsedRealtime().toDouble(),
          "wall" to System.currentTimeMillis().toDouble(),
        )
        leaves = n
      } catch (_: Throwable) {
        // Not taken: the JS side counts from its own moment, as before.
      }
    }

    OnDestroy {
      stopClock()
      stopA11y()
      if (ObscuredTouchWatch.onObscured === obscuredHook) ObscuredTouchWatch.onObscured = null
      if (windowsWatched) {
        (appContext.reactContext as? ReactContext)?.removeExtraWindowEventListener(windowListener)
        windowsWatched = false
      }
    }

    View(SensitiveView::class) {
      Prop("sensitive") { view: SensitiveView, on: Boolean -> view.setSensitive(on) }
      // Other apps' picture-in-picture windows asked to keep clear of it (API 33+; D142, audit A2-L59).
      Prop("keepClear") { view: SensitiveView, on: Boolean -> view.setKeepClear(on) }
      // The fields inside are for something secret: nothing to be learned by the keyboard (audit A4-L9).
      Prop("secretInputs") { view: SensitiveView, on: Boolean -> view.setSecretInputs(on) }
    }
  }

  /**
   * 最近使ったアプリ shows a plain card for the app, never a picture of its last screen (the balance, the receive QR, a
   * site; D139, audit A2-L46), on Android 13 and later (Activity.setRecentsScreenshotEnabled, API 33), at all times.
   * Screenshots and screen recordings are not affected (D56). Android 12 and below keep the picture: FLAG_SECURE, the
   * only way there, would stop screenshots too.
   */
  private fun keepOutOfRecents() {
    if (Build.VERSION.SDK_INT < 33) return
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      try {
        activity.setRecentsScreenshotEnabled(false)
      } catch (_: Throwable) {
        // The picture stays as before.
      }
    }
  }

  /** Names the phone's start as monotonicNow does: "a" and the boot count, or "" when it cannot be read. */
  private fun bootName(): String {
    val resolver = appContext.reactContext?.contentResolver
    val boot = resolver?.let { Settings.Global.getInt(it, Settings.Global.BOOT_COUNT, -1) } ?: -1
    return if (boot >= 0) "a$boot" else ""
  }

  private fun stopClock() {
    val receiver = clockReceiver ?: return
    clockReceiver = null
    try {
      appContext.reactContext?.applicationContext?.unregisterReceiver(receiver)
    } catch (_: IllegalArgumentException) {
      // Already gone with its context.
    }
  }

  // --- Accessibility services -------------------------------------------------------------------------------

  private fun screenLock(): String {
    // The app runs from Android 11 (API 30), where canAuthenticate can be asked about the screen lock by itself.
    val context = appContext.reactContext
    if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return "unknown"
    return try {
      val secure = context.getSystemService(KeyguardManager::class.java)?.isDeviceSecure
      val credential = context.getSystemService(BiometricManager::class.java)
        ?.canAuthenticate(BiometricManager.Authenticators.DEVICE_CREDENTIAL)
      when {
        secure == true && credential == BiometricManager.BIOMETRIC_SUCCESS -> "set"
        secure == false && credential == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> "none"
        else -> "unknown"
      }
    } catch (_: Exception) {
      "unknown"
    }
  }

  private fun manager(): AccessibilityManager? =
    appContext.reactContext?.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager

  /** What is on. `checked: false` when it could not be read: the JS side then takes the strict guard. */
  private fun readA11y(): Map<String, Any?> {
    return try {
      val context = appContext.reactContext ?: return mapOf("checked" to false)
      val am = manager() ?: return mapOf("checked" to false)
      val pm = context.packageManager
      val seen = mutableSetOf<String>()
      val services = mutableListOf<Map<String, Any?>>()
      for (info in am.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)) {
        val resolve = info.resolveInfo ?: continue
        val si = resolve.serviceInfo ?: continue
        val id = ComponentName(si.packageName, si.name).flattenToString()
        if (!seen.add(id)) continue
        val tool = Build.VERSION.SDK_INT >= 34 && info.isAccessibilityTool
        services.add(describe(pm, id, si.packageName, resolve.loadLabel(pm).toString(), si.applicationInfo, tool))
      }
      // What the setting says is on, in case the list left one out (an app this one cannot see): such a service
      // is described from what can be read of its app, and is never taken for a tool.
      val resolver = context.contentResolver
      if (Settings.Secure.getInt(resolver, Settings.Secure.ACCESSIBILITY_ENABLED, 0) == 1) {
        val setting = Settings.Secure.getString(resolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
        for (entry in setting.split(':')) {
          val component = ComponentName.unflattenFromString(entry.trim()) ?: continue
          val id = component.flattenToString()
          if (!seen.add(id)) continue
          val app = try {
            pm.getApplicationInfo(component.packageName, 0)
          } catch (_: PackageManager.NameNotFoundException) {
            null
          }
          val label = app?.let { pm.getApplicationLabel(it).toString() } ?: component.packageName
          services.add(describe(pm, id, component.packageName, label, app, false))
        }
      }
      mapOf(
        "checked" to true,
        "sdk" to Build.VERSION.SDK_INT,
        "screenReader" to am.isTouchExplorationEnabled,
        "services" to services,
      )
    } catch (_: Throwable) {
      mapOf("checked" to false)
    }
  }

  private fun describe(
    pm: PackageManager,
    id: String,
    packageName: String,
    label: String,
    app: ApplicationInfo?,
    declaresTool: Boolean,
  ): Map<String, Any?> {
    val system = app != null && (app.flags and (ApplicationInfo.FLAG_SYSTEM or ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)) != 0
    val (installer, initiator) = installSourceOf(pm, packageName)
    return mapOf(
      "id" to id,
      "label" to label,
      "packageName" to packageName,
      "system" to system,
      "installer" to installer,
      "initiator" to initiator,
      "declaresTool" to declaresTool,
      "certs" to signingDigests(pm, packageName),
    )
  }

  /**
   * The SHA-256 of each certificate the app is signed with, lowercase hex (D104, audit A2-L9). With several signers,
   * each of them (apkContentsSigners); otherwise the current one and, after a key rotation, the ones before it that
   * the app has proven it may use (signingCertificateHistory). Empty when it cannot be read (an app this one cannot
   * see): the JS side then never takes it for a tool. API 28+ (the app's minSdk is 30, D141).
   */
  @Suppress("DEPRECATION")
  private fun signingDigests(pm: PackageManager, packageName: String): List<String> =
    try {
      val signing = pm.getPackageInfo(packageName, PackageManager.GET_SIGNING_CERTIFICATES).signingInfo
      val certs: Array<Signature>? = when {
        signing == null -> null
        signing.hasMultipleSigners() -> signing.apkContentsSigners
        else -> signing.signingCertificateHistory
      }
      (certs ?: emptyArray()).map { cert ->
        MessageDigest.getInstance("SHA-256").digest(cert.toByteArray()).joinToString("") { b -> "%02x".format(b.toInt() and 0xff) }
      }
    } catch (_: Exception) {
      emptyList()
    }

  /**
   * The store (or app) that installed it, and (API 30+) the app that asked for the install, read together; each null
   * when it cannot be read. adb or root can name any app as the installer (`install -i`). Android 14+ then records
   * com.android.shell as the app that asked; Android 11-13 record none (audit A2-L9; AOSP PackageInstallerService,
   * android-14.0.0_r1 against android-11.0.0_r1 to android-13.0.0_r1).
   */
  @Suppress("DEPRECATION")
  private fun installSourceOf(pm: PackageManager, packageName: String): Pair<String?, String?> =
    try {
      if (Build.VERSION.SDK_INT >= 30) {
        val source = pm.getInstallSourceInfo(packageName)
        Pair(source.installingPackageName, source.initiatingPackageName)
      } else {
        Pair(pm.getInstallerPackageName(packageName), null)
      }
    } catch (_: Exception) {
      Pair(null, null)
    }

  private fun startA11y() {
    if (a11yWatching) return
    val context = appContext.reactContext ?: return
    val am = manager() ?: return
    am.addAccessibilityStateChangeListener(stateListener)
    am.addTouchExplorationStateChangeListener(touchListener)
    if (Build.VERSION.SDK_INT >= 33) {
      val listener = AccessibilityManager.AccessibilityServicesStateChangeListener { emitA11y() }
      am.addAccessibilityServicesStateChangeListener(context.mainExecutor, listener)
      servicesListener = listener
    }
    a11yWatching = true
  }

  private fun stopA11y() {
    if (!a11yWatching) return
    a11yWatching = false
    val am = manager() ?: return
    am.removeAccessibilityStateChangeListener(stateListener)
    am.removeTouchExplorationStateChangeListener(touchListener)
    if (Build.VERSION.SDK_INT >= 33) {
      val listener = servicesListener as? AccessibilityManager.AccessibilityServicesStateChangeListener
      if (listener != null) am.removeAccessibilityServicesStateChangeListener(listener)
    }
    servicesListener = null
  }

  private fun emitA11y() {
    try {
      sendEvent("onA11yChange", readA11y())
    } catch (_: Throwable) {
      // No JS to tell; it reads again before every decision anyway.
    }
  }

  // --- Window protection ------------------------------------------------------------------------------------

  private fun watchWindows() {
    if (windowsWatched) return
    val react = appContext.reactContext as? ReactContext ?: return
    react.addExtraWindowEventListener(windowListener)
    windowsWatched = true
  }

  /**
   * Puts the flags every key together asks for on all the app's windows. A flag this module did not set is left as
   * it is, so turning protection off never takes away one set elsewhere.
   */
  private fun applyAll() {
    val secure = protections.values.any { it.first }
    val overlays = protections.values.any { it.second }
    val windows = listOfNotNull(appContext.currentActivity?.window) + extraWindows.toList()
    if (secure || appliedSecure) windows.forEach { setSecure(it, secure) }
    if (overlays || appliedOverlays) windows.forEach { setOverlays(it, overlays) }
    appliedSecure = secure
    appliedOverlays = overlays
    if (overlays) {
      ObscuredTouchWatch.onObscured = obscuredHook
    } else if (ObscuredTouchWatch.onObscured === obscuredHook) {
      ObscuredTouchWatch.onObscured = null
    }
  }

  private fun setSecure(window: Window, on: Boolean) {
    if (on) {
      window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    } else {
      window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
  }

  private fun setOverlays(window: Window, on: Boolean) {
    if (Build.VERSION.SDK_INT >= 31) window.setHideOverlayWindows(on)
    window.decorView.filterTouchesWhenObscured = on
    // Left on the window once put there: with overlays allowed again it only hands each touch on.
    if (on) ObscuredTouchWatch.install(window)
  }
}
