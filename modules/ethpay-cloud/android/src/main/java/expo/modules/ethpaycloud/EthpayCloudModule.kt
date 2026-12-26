package expo.modules.ethpaycloud

import android.app.Activity
import android.content.Context
import android.content.IntentSender
import android.content.pm.ApplicationInfo
import android.util.Log
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.ClearTokenRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Scope
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The owner's Google Drive, for the encrypted backup (M1-7, screen 6-3).
 *
 * All this does is ask Google Play services for a short-lived access token for the Drive "application data folder":
 * a folder this app alone reads, not among the owner's files. The permission is fixed here, so nothing in JS can ask
 * for more of the Drive. When the owner has not allowed it yet, Google's own sheet (account chooser, consent) comes
 * up; the app never sees the Google password. The token goes back to JS and is kept in memory only.
 *
 * A refusal says what Google said: the rejection's code is one the JS side knows (EthpayCloud.types.ts) and its message
 * is `Google status <n>` (n: Google Play services' status code), so the screens can tell "the owner closed the sheet"
 * from "Google refused" (2026-12-17: a build with no OAuth client came back from the sheet without a word). In a
 * debuggable build the status is also written to logcat (tag EthpayCloud); never the token.
 */
class EthpayCloudModule : Module() {
  /** The call that is waiting for Google's sheet to close. One at a time. */
  private var waiting: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("EthpayCloud")

    Function("googleAvailable") {
      val context = appContext.reactContext ?: return@Function false
      GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS
    }

    // Google Play services' own answer (ConnectionResult: 0 there, 1 missing, 2 too old, 3 off, 9 not genuine, 18 updating).
    Function("googleStatus") {
      val context = appContext.reactContext ?: return@Function -1
      GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)
    }

    // `choose`: Google's account chooser comes up even when an account was allowed before (another account's backup).
    AsyncFunction("authorizeDrive") { choose: Boolean, promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null) {
        promise.reject("unavailable", "No screen to show Google's sheet on.", null)
        return@AsyncFunction
      }
      if (waiting != null) {
        promise.reject("busy", "Google's sheet is already up.", null)
        return@AsyncFunction
      }
      val request = AuthorizationRequest.builder()
        .setRequestedScopes(listOf(Scope(DRIVE_APPDATA)))
        .setPrompt(if (choose) AuthorizationRequest.Prompt.SELECT_ACCOUNT else AuthorizationRequest.Prompt.NOT_SET)
        .build()
      Identity.getAuthorizationClient(activity)
        .authorize(request)
        .addOnSuccessListener { result ->
          if (!result.hasResolution()) {
            settle(result, promise)
            return@addOnSuccessListener
          }
          val sender = result.pendingIntent?.intentSender
          if (sender == null || waiting != null) {
            devLog("authorize: no sheet to show (sender ${sender != null})")
            promise.reject(if (sender == null) "failed" else "busy", "Google's sheet could not be shown.", null)
            return@addOnSuccessListener
          }
          waiting = promise
          try {
            activity.startIntentSenderForResult(sender, REQUEST_AUTHORIZE, null, 0, 0, 0)
          } catch (e: IntentSender.SendIntentException) {
            waiting = null
            devLog("authorize: the sheet could not be started")
            promise.reject("failed", "Google's sheet could not be started.", null)
          }
        }
        .addOnFailureListener { e -> refuse(e, "authorize", promise) }
    }

    AsyncFunction("forgetToken") { token: String, promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.resolve(null)
        return@AsyncFunction
      }
      Identity.getAuthorizationClient(context)
        .clearToken(ClearTokenRequest.builder().setToken(token).build())
        // Whether or not it was in the cache, it is not handed out again by us: the caller asks for a new one.
        .addOnCompleteListener { promise.resolve(null) }
    }

    OnActivityResult { activity, payload ->
      if (payload.requestCode != REQUEST_AUTHORIZE) return@OnActivityResult
      val promise = waiting ?: return@OnActivityResult
      waiting = null
      val data = payload.data
      devLog("sheet closed: result ${payload.resultCode}, data ${data != null}")
      if (data == null) {
        promise.reject("cancelled", "Closed without allowing.", null)
        return@OnActivityResult
      }
      // Read whatever the result code: Google's sheet closes "cancelled" also when Google refused (DEVELOPER_ERROR when
      // no OAuth client matches this app id and signing key), and says which in the intent. The owner's own closing
      // comes back as status 16 (CANCELED), or with no status at all.
      try {
        settle(Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(data), promise)
      } catch (e: ApiException) {
        refuse(e, "sheet", promise)
      } catch (e: RuntimeException) {
        devLog("sheet: unreadable result")
        promise.reject(if (payload.resultCode == Activity.RESULT_OK) "failed" else "cancelled", "Google's answer could not be read.", null)
      }
    }

    OnDestroy {
      waiting?.reject("cancelled", "The app closed.", null)
      waiting = null
    }
  }

  /** A token only when the Drive app folder itself was allowed (the owner can untick it on Google's sheet). */
  private fun settle(result: AuthorizationResult, promise: Promise) {
    val token = result.accessToken
    if (token.isNullOrEmpty() || !result.grantedScopes.contains(DRIVE_APPDATA)) {
      devLog("settle: no token or no Drive app folder (scopes ${result.grantedScopes.size})")
      promise.reject("denied", "The Drive app folder was not allowed.", null)
      return
    }
    promise.resolve(token)
  }

  /** A refusal from Google Play services, by its status code; the message carries the number and nothing else. */
  private fun refuse(e: Exception, where: String, promise: Promise) {
    val status = (e as? ApiException)?.statusCode
    devLog("$where: status ${status ?: "none"}")
    if (status == null) {
      promise.reject("failed", "Google said no status.", null)
      return
    }
    promise.reject(codeOf(status), "Google status $status", null)
  }

  private fun codeOf(status: Int): String = when (status) {
    CommonStatusCodes.CANCELED -> "cancelled"
    CommonStatusCodes.NETWORK_ERROR, CommonStatusCodes.TIMEOUT -> "offline"
    // No OAuth client in the operator's Google Cloud project for this app id and signing key.
    CommonStatusCodes.DEVELOPER_ERROR -> "setup"
    CommonStatusCodes.SIGN_IN_REQUIRED, CommonStatusCodes.INVALID_ACCOUNT -> "no-account"
    ConnectionResult.SERVICE_VERSION_UPDATE_REQUIRED -> "outdated"
    CommonStatusCodes.API_NOT_CONNECTED, ConnectionResult.SERVICE_MISSING, ConnectionResult.SERVICE_DISABLED, ConnectionResult.SERVICE_INVALID -> "unavailable"
    else -> "failed"
  }

  /** Only in a debuggable build (the development client): a status code for logcat, never a token or an account. */
  private fun devLog(line: String) {
    val context: Context = appContext.reactContext ?: return
    if ((context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0) Log.w(TAG, line)
  }

  companion object {
    private const val DRIVE_APPDATA = "https://www.googleapis.com/auth/drive.appdata"
    private const val REQUEST_AUTHORIZE = 0x45C1
    private const val TAG = "EthpayCloud"
  }
}
