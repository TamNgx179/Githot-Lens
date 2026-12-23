package com.githotlens.documents

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import java.io.ByteArrayInputStream
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Share target. Copies shared content into private cache while this activity still holds the sender's
 * temporary read grant, then opens Lens. It never uploads, fetches links or starts processing.
 */
class ShareReceiverActivity : Activity() {
  private val cancelled = AtomicBoolean(false)

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // Restored after process death: the read grant may be gone and the share may already be staged.
    if (savedInstanceState != null) { openLens(); return }
    setFinishOnTouchOutside(false)
    setContentView(progress())
    val request = intent
    val app = applicationContext
    Thread({
      val error = try {
        SharedFiles(SharedFiles.directory(app.cacheDir)).stage(inputs(request)) { cancelled.get() }
        null
      } catch (failure: LensDocumentsException) { failure.code }
      catch (_: Throwable) { "SOURCE_UNREADABLE" } // Extras and providers are controlled by another app.
      runOnUiThread {
        if (isFinishing || isDestroyed) return@runOnUiThread
        if (error == null) openLens()
        else { Toast.makeText(app, message(error), Toast.LENGTH_LONG).show(); finish() }
      }
    }, "lens-share").start()
  }

  override fun onDestroy() {
    if (isFinishing) cancelled.set(true)
    super.onDestroy()
  }

  private fun openLens() {
    packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it) }
    finish()
  }

  @Suppress("DEPRECATION")
  private fun inputs(request: Intent): List<SharedInput> {
    val streams: List<Any?> = if (request.action == Intent.ACTION_SEND_MULTIPLE) request.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
      else listOfNotNull(request.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
    if (streams.isNotEmpty()) {
      if (streams.size > SharedFiles.MAX_FILES) throw LensDocumentsException("TOO_MANY_FILES")
      return streams.map { item ->
        val uri = item as? Uri ?: throw LensDocumentsException("INVALID_URI")
        val foreign = SharedFiles.isForeign(uri.scheme, uri.authority, packageName) { packageManager.resolveContentProvider(it, 0)?.packageName }
        if (!foreign) throw LensDocumentsException("INVALID_URI")
        SharedInput(nameOf(uri)) { contentResolver.openInputStream(uri) }
      }
    }
    val text = request.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().orEmpty()
    if (text.isBlank()) throw LensDocumentsException("EMPTY_FILE")
    val bytes = text.toByteArray()
    if (bytes.size > SharedFiles.MAX_TEXT_BYTES) throw LensDocumentsException("TEXT_TOO_LONG")
    val subject = request.getStringExtra(Intent.EXTRA_SUBJECT)?.takeIf { it.isNotBlank() }
      ?: if (vietnamese()) "Nội dung chia sẻ" else "Shared text"
    // A subject is a sentence, not a path: keep the words around any slash.
    return listOf(SharedInput(subject.replace('/', '-').replace('\\', '-')) { ByteArrayInputStream(bytes) })
  }

  private fun nameOf(uri: Uri): String? = try {
    contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
  } catch (_: Exception) { null }

  private fun vietnamese() = resources.configuration.locales[0].language == "vi"

  private fun progress() = LinearLayout(this).apply {
    val space = (24 * resources.displayMetrics.density).toInt()
    orientation = LinearLayout.VERTICAL
    gravity = Gravity.CENTER_HORIZONTAL
    setPadding(space, space, space, space / 2)
    addView(ProgressBar(context))
    addView(TextView(context).apply {
      text = if (vietnamese()) "Đang mở trong Lens…" else "Opening in Lens…"
      gravity = Gravity.CENTER
      setPadding(0, space / 2, 0, space / 2)
    })
    addView(Button(context, null, android.R.attr.buttonBarButtonStyle).apply {
      text = if (vietnamese()) "Hủy" else "Cancel"
      setOnClickListener { cancelled.set(true); finish() }
    })
  }

  private fun message(code: String): String {
    val vi = vietnamese()
    return when (code) {
      "TOO_MANY_FILES" -> if (vi) "Lens nhận tối đa 3 tệp mỗi lần." else "Lens accepts up to 3 files at a time."
      "FILE_TOO_LARGE" -> if (vi) "Mỗi tệp tối đa 25 MB." else "Each file can be up to 25 MB."
      "TEXT_TOO_LONG" -> if (vi) "Văn bản quá dài." else "The text is too long."
      "EMPTY_FILE" -> if (vi) "Nội dung chia sẻ trống." else "The shared content is empty."
      "DISK_FULL" -> if (vi) "Máy không đủ bộ nhớ." else "Not enough storage."
      "UNSUPPORTED_TYPE" -> if (vi) "Lens chỉ nhận ảnh JPG, PNG, WebP, PDF, DOCX và văn bản." else "Lens accepts JPG, PNG, WebP, PDF, DOCX and text."
      else -> if (vi) "Không đọc được nội dung. Hãy lưu về máy rồi chia sẻ lại." else "Could not read this content. Save it to the device and share again."
    }
  }
}
