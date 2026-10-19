package expo.modules.lenscalendar

import java.util.Locale

/** Display-only projection. Palette must belong to the already-validated source account. */
internal object DeviceEventColors {
  fun resolve(key: String?, raw: String?, palette: Map<String, String>): String? {
    val chosen = key?.takeIf { it.isNotEmpty() }?.let { palette[it] }
    if (chosen != null && Regex("#[a-fA-F0-9]{6}").matches(chosen)) return chosen.uppercase(Locale.ROOT)
    return raw?.toLongOrNull()?.let { String.format(Locale.ROOT, "#%06X", it and 0xFFFFFF) }
  }
}
