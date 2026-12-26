package expo.modules.ethpayguard

import android.content.Context
import android.os.Build
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText

/**
 * What the phone's keyboard is told of a field for something secret: the password of a cloud backup (audit A4-L9). The
 * words and a private key are not typed on it, but on EthPay's own keys (D9).
 *
 * React Native 0.88 asks for a shown password without saying that the field is one of text: 0x80090 reaches the
 * keyboard, whose class is empty, and Android's rule for a class nobody knows is an ordinary text field, where a
 * keyboard may learn what is typed (mended in React Native 0.89). And it cannot ask at all for nothing to be learned.
 * Both are put right here: the class is added, and IME_FLAG_NO_PERSONALIZED_LEARNING (API 26). They are requests: a
 * keyboard app that does not keep to them still sees every letter.
 *
 * ReactEditText.setInputType keeps React Native's own copy in step, so this stands until a prop of the field that
 * makes the keyboard changes; SensitiveView looks again before each drawing, which such a change brings.
 */
internal object SecretInput {
  /** Every field under `view`; one that is right already is left alone. */
  fun mend(view: View) {
    if (view is EditText) {
      mendField(view)
    } else if (view is ViewGroup) {
      for (i in 0 until view.childCount) mend(view.getChildAt(i))
    }
  }

  private fun mendField(field: EditText) {
    val before = field.inputType
    val type = if (before and InputType.TYPE_MASK_CLASS == 0) before or InputType.TYPE_CLASS_TEXT else before
    val options = field.imeOptions or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
    if (options != field.imeOptions) {
      field.imeOptions = options
      // Told again with the type below, else here.
      if (type == before) {
        (field.context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager)?.restartInput(field)
      }
    }
    if (type != before) {
      val from = field.selectionStart
      val to = field.selectionEnd
      // Setting the type puts the font's own variation (its weight) back to none.
      val variation = if (Build.VERSION.SDK_INT >= 26) field.fontVariationSettings else null
      field.setInputType(type)
      if (Build.VERSION.SDK_INT >= 26 && variation != null) field.setFontVariationSettings(variation)
      if (from >= 0 && to >= from && to <= field.length()) field.setSelection(from, to)
    }
  }
}
