package expo.modules.ethpayguard

import android.content.Context
import android.os.Build
import android.view.View
import android.view.ViewTreeObserver
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/**
 * A view whose content is kept from accessibility services that do not declare themselves a tool (API 34+:
 * setAccessibilityDataSensitive; the views inside inherit it): they get no nodes and no events from it, and cannot
 * click or type into it. A service that declares itself a tool (its own say) still can, and gestures a service
 * injects (dispatchGesture) are not stopped by this view (audit A2-M1). Android 16 throws away a non-tool's gesture
 * at a data-sensitive view (in its first release only behind a bugfix flag, in QPR2 always), but React Native and
 * Gesture Handler take each touch at their root views, before any view inside sees it. Such a gesture is thrown away
 * only while the whole window is data-sensitive, as it is while other apps' windows are kept off it
 * (filterTouchesWhenObscured on its decor view; EthpayGuardModule.setProtection), not by this view's own setting.
 * Below API 34 it does nothing (the strict guard covers those phones).
 */
class SensitiveView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  init {
    // As a React Native View (overflow visible): a child's shadow drawn past its own box is not cut off. Needed since
    // D142 wraps the send confirmation's recipient card and amount, whose shadows reach outside them; the sheets had
    // worked round it with padding inside the guarded view.
    clipChildren = false
  }

  // ExpoView is a LinearLayout: left to itself it lines the React children up in a row (the PIN pad went off the
  // right edge, the rest lost its padding). React Native places them; as ReactViewGroup does, take the size given
  // and leave the children where they are put.
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(View.MeasureSpec.getSize(widthMeasureSpec), View.MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit

  private var secretInputs = false
  private val mendInputs = ViewTreeObserver.OnPreDrawListener {
    SecretInput.mend(this)
    true
  }

  /** The text fields inside are for something secret: the keyboard is told so, properly (SecretInput; audit A4-L9). */
  fun setSecretInputs(on: Boolean) {
    if (on == secretInputs) return
    secretInputs = on
    if (!isAttachedToWindow) return
    if (on) viewTreeObserver.addOnPreDrawListener(mendInputs) else viewTreeObserver.removeOnPreDrawListener(mendInputs)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (secretInputs) viewTreeObserver.addOnPreDrawListener(mendInputs)
  }

  override fun onDetachedFromWindow() {
    if (secretInputs) viewTreeObserver.removeOnPreDrawListener(mendInputs)
    super.onDetachedFromWindow()
  }

  fun setSensitive(on: Boolean) {
    if (Build.VERSION.SDK_INT >= 34) {
      setAccessibilityDataSensitive(if (on) View.ACCESSIBILITY_DATA_SENSITIVE_YES else View.ACCESSIBILITY_DATA_SENSITIVE_AUTO)
    }
  }

  /**
   * Asks floating windows to keep clear of this view's bounds (API 33+, View.setPreferKeepClear; D142, audit A2-L59):
   * another app's picture-in-picture window moves off the key rows and the swipe of a confirmation while it shows.
   * Whether it moves is the system's say (some phones may not), and makers' floating windows (Samsung's pop-up view and
   * the like) are not asked to. Below API 33 it does nothing.
   */
  fun setKeepClear(on: Boolean) {
    if (Build.VERSION.SDK_INT >= 33) {
      setPreferKeepClear(on)
    }
  }
}
