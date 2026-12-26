package expo.modules.ethpayguard

import android.os.Build
import android.view.KeyboardShortcutGroup
import android.view.Menu
import android.view.MotionEvent
import android.view.Window

/**
 * Sees each touch of a window before the window's own filter (`filterTouchesWhenObscured` on its decor view) throws
 * away one that went through another app's window (audit L34). The window's callback (the activity, or an RN
 * Modal's dialog) gets every touch first and hands it on unchanged: this only notices, it never keeps one.
 *
 * Only FLAG_WINDOW_IS_OBSCURED is noticed, the one the filter throws away. A touch beside another app's window
 * (FLAG_WINDOW_IS_PARTIALLY_OBSCURED, Android 10+) goes through: some phones keep a window of their own maker's on
 * the screen edge, and throwing those away would leave the app's sheets unusable there.
 *
 * The callback's methods with a body in Window.Callback itself are handed on by hand below: Kotlin's `by` may leave
 * a Java interface's default methods out.
 */
internal class ObscuredTouchWatch(private val inner: Window.Callback) : Window.Callback by inner {
  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN && (event.flags and MotionEvent.FLAG_WINDOW_IS_OBSCURED) != 0) {
      onObscured?.invoke()
    }
    return inner.dispatchTouchEvent(event)
  }

  override fun onProvideKeyboardShortcuts(data: MutableList<KeyboardShortcutGroup>?, menu: Menu?, deviceId: Int) {
    inner.onProvideKeyboardShortcuts(data, menu, deviceId)
  }

  override fun onPointerCaptureChanged(hasCapture: Boolean) {
    if (Build.VERSION.SDK_INT >= 26) inner.onPointerCaptureChanged(hasCapture)
  }

  companion object {
    /** Called (on the main thread) on a thrown-away touch while protection against overlays is on; null otherwise. */
    @Volatile var onObscured: (() -> Unit)? = null

    /** Puts the watch on a window once (a window it is already on keeps the one it has). */
    fun install(window: Window) {
      val current = window.callback ?: return
      if (current is ObscuredTouchWatch) return
      window.callback = ObscuredTouchWatch(current)
    }
  }
}
