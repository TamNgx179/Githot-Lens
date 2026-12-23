package com.githotlens.documents

import android.app.ActivityManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.PowerManager
import android.os.StatFs
import android.util.Xml
import androidx.exifinterface.media.ExifInterface
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.zip.ZipFile
import org.xmlpull.v1.XmlPullParser
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import kotlin.math.max
import kotlin.math.sqrt

/** Stable, content-free error codes surfaced to JS as `error.code`. */
class LensDocumentsException(code: String) : CodedException(code, code, null)

private data class SourceTask(val file: File, val kind: String, val pageCount: Int)

/**
 * Local document extraction and device readings (owner: Thanh).
 *
 * - inspect() copies the picked file into app-private cache while hashing it, so every later
 *   page read uses the exact bytes that were checksummed (no TOCTOU on the picker URI).
 * - extractPage() reads PDF text on API 35+, otherwise renders a page or decodes an image
 *   within DevicePolicy's pixel budget, runs local OCR and recycles every bitmap.
 * - Nothing here sends data over the network; device and connectivity readings stay local and are
 *   never sent to AI or used as identity.
 */
class LensDocumentsModule : Module() {
  private val tasks = ConcurrentHashMap<String, SourceTask>()
  private val cancelled: MutableSet<String> = ConcurrentHashMap.newKeySet()

  private val context: Context
    get() = appContext.reactContext ?: throw LensDocumentsException("NATIVE_UNAVAILABLE")

  override fun definition() = ModuleDefinition {
    Name("LensDocuments")

    Function("getCapabilities") {
      mapOf(
        "sdkInt" to Build.VERSION.SDK_INT,
        "pdfRender" to true,
        "pdfTextLayer" to (Build.VERSION.SDK_INT >= 35),
        "ocr" to true,
        "thermalStatus" to (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q),
      )
    }

    Function("getDeviceState") { deviceState() }

    Function("getNetworkState") { networkState() }

    Function("getAvailableStorageBytes") { StatFs(context.cacheDir.path).availableBytes.toDouble() }

    AsyncFunction("inspect") { uri: String, taskId: String -> inspect(uri, taskId) }

    AsyncFunction("readWordText") { uri: String -> readWordText(uri) }

    AsyncFunction("extractPage") { taskId: String, page: Int, maxLongEdge: Int, maxPixels: Int ->
      extractPage(taskId, page, maxLongEdge, maxPixels)
    }

    Function("cancel") { taskId: String ->
      cancelTask(taskId)
      Unit
    }

    AsyncFunction("release") { taskId: String ->
      releaseTask(taskId)
      Unit
    }

    AsyncFunction("takeSharedFiles") {
      sharedFiles().take().map { file ->
        mapOf("uri" to Uri.fromFile(File(file["path"] as String)).toString(),
          "name" to file["name"], "kind" to file["kind"], "sizeBytes" to file["sizeBytes"])
      }
    }

    // A new JS runtime cannot still be reviewing files claimed by the previous one.
    OnCreate { runCatching { sharedFiles().discardClaimed() } }

    OnDestroy {
      for (task in tasks.values) task.file.delete()
      tasks.clear()
      cancelled.clear()
    }
  }

  private fun sharedFiles() = SharedFiles(SharedFiles.directory(context.cacheDir))

  private fun readWordText(uri: String): String {
    val parsed = Uri.parse(uri)
    if (parsed.scheme != "file") throw LensDocumentsException("INVALID_URI")
    val source = File(parsed.path ?: throw LensDocumentsException("INVALID_URI")).canonicalFile
    if (!source.toPath().startsWith(context.cacheDir.canonicalFile.toPath())) throw LensDocumentsException("INVALID_URI")
    if (!source.isFile || source.length() > MAX_SOURCE_BYTES) throw LensDocumentsException("FILE_TOO_LARGE")
    return ZipFile(source).use { zip ->
      val entry = zip.getEntry("word/document.xml") ?: throw LensDocumentsException("UNSUPPORTED_TYPE")
      val maxXmlBytes = 2_000_000
      val xml = zip.getInputStream(entry).use { input ->
        val output = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        while (true) {
          val count = input.read(buffer)
          if (count < 0) break
          if (output.size() + count > maxXmlBytes) throw LensDocumentsException("TEXT_TOO_LONG")
          output.write(buffer, 0, count)
        }
        output.toByteArray()
      }
      val parser = Xml.newPullParser()
      parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, true)
      parser.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL, false)
      parser.setInput(xml.inputStream(), null)
      val text = StringBuilder()
      val wordNamespace = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
      val strictNamespace = "http://purl.oclc.org/ooxml/wordprocessingml/main"
      while (parser.eventType != XmlPullParser.END_DOCUMENT) {
        if (parser.namespace == wordNamespace || parser.namespace == strictNamespace) {
          if (parser.eventType == XmlPullParser.START_TAG) when (parser.name) {
            "t" -> text.append(parser.nextText())
            "tab" -> text.append('\t')
            "br" -> text.append('\n')
          }
          if (parser.eventType == XmlPullParser.END_TAG && parser.name == "p") text.append('\n')
          if (text.length > 50_000) throw LensDocumentsException("TEXT_TOO_LONG")
        }
        parser.next()
      }
      text.toString().trim()
    }
  }

  // --- Device readings -----------------------------------------------------------------------

  private fun deviceState(): Map<String, Any?> {
    val activity = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager?
    val memory = ActivityManager.MemoryInfo().also { info -> activity?.getMemoryInfo(info) }
    val battery = context.getSystemService(Context.BATTERY_SERVICE) as BatteryManager?
    val capacity = battery?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
    val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager?
    val thermal = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && power != null) thermalName(power.currentThermalStatus) else null
    return mapOf(
      // Total RAM only: it is a tier hint, never treated as free memory.
      "totalRamBytes" to if (activity != null && memory.totalMem > 0) memory.totalMem.toDouble() else null,
      "lowMemory" to if (activity != null) memory.lowMemory else null,
      "batteryPercent" to if (capacity == null || capacity == Int.MIN_VALUE || capacity !in 0..100) null else capacity,
      "batterySaver" to power?.isPowerSaveMode,
      "thermal" to thermal,
    )
  }

  /** Connectivity class only: no SSID, operator, IP or other identifying details. */
  private fun networkState(): Map<String, Any?> {
    val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager?
      ?: return mapOf("connected" to null, "transport" to null, "metered" to null)
    val capabilities = try {
      connectivity.activeNetwork?.let { connectivity.getNetworkCapabilities(it) }
    } catch (_: SecurityException) {
      return mapOf("connected" to null, "transport" to null, "metered" to null)
    }
    if (capabilities == null) return mapOf("connected" to false, "transport" to "none", "metered" to null)
    val transport = when {
      capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
      capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
      capabilities.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
      else -> "other"
    }
    return mapOf(
      // VALIDATED means Android reached the internet, not merely joined a captive portal.
      "connected" to capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED),
      "transport" to transport,
      "metered" to !capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED),
    )
  }

  private fun thermalName(status: Int): String? = when (status) {
    PowerManager.THERMAL_STATUS_NONE -> "none"
    PowerManager.THERMAL_STATUS_LIGHT -> "light"
    PowerManager.THERMAL_STATUS_MODERATE -> "moderate"
    PowerManager.THERMAL_STATUS_SEVERE -> "severe"
    PowerManager.THERMAL_STATUS_CRITICAL -> "critical"
    PowerManager.THERMAL_STATUS_EMERGENCY -> "emergency"
    PowerManager.THERMAL_STATUS_SHUTDOWN -> "shutdown"
    else -> null
  }

  // --- Inspect ---------------------------------------------------------------------------------

  internal fun cancelTask(taskId: String) { if (isValidTaskId(taskId)) cancelled.add(taskId) }

  internal fun releaseTask(taskId: String) {
    tasks.remove(taskId)?.file?.delete()
    cancelled.remove(taskId)
  }

  internal fun inspect(uri: String, taskId: String, sourceContext: Context = context): Map<String, Any> {
    if (!isValidTaskId(taskId)) throw LensDocumentsException("INVALID_TASK")
    if (tasks.containsKey(taskId)) throw LensDocumentsException("TASK_EXISTS")
    val parsed = Uri.parse(uri)
    if (parsed.scheme != "content" && parsed.scheme != "file") throw LensDocumentsException("INVALID_URI")
    val dir = File(sourceContext.cacheDir, "lens-documents").apply { mkdirs() }
    // Refuse before copying when the copy itself could fill the device (E-13/E-66).
    if (StatFs(dir.path).availableBytes < MAX_SOURCE_BYTES + DISK_RESERVE_BYTES) throw LensDocumentsException("DISK_FULL")
    val target = File(dir, "$taskId.bin")
    val digest = MessageDigest.getInstance("SHA-256")
    val header = ByteArray(HEADER_BYTES)
    var headerLength = 0
    var size = 0L
    try {
      val input = sourceContext.contentResolver.openInputStream(parsed) ?: throw LensDocumentsException("SOURCE_UNREADABLE")
      input.use { stream ->
        target.outputStream().use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            checkCancelled(taskId)
            val read = stream.read(buffer)
            if (read < 0) break
            if (headerLength < HEADER_BYTES) {
              val take = minOf(HEADER_BYTES - headerLength, read)
              System.arraycopy(buffer, 0, header, headerLength, take)
              headerLength += take
            }
            size += read
            // Count real bytes; picker size metadata is never trusted (BR-42).
            if (size > MAX_SOURCE_BYTES) throw LensDocumentsException("FILE_TOO_LARGE")
            if (dir.usableSpace < DISK_RESERVE_BYTES + read) throw LensDocumentsException("DISK_FULL")
            digest.update(buffer, 0, read)
            output.write(buffer, 0, read)
          }
        }
      }
      if (size == 0L) throw LensDocumentsException("EMPTY_FILE")
      val kind = detectKind(header, headerLength) ?: throw LensDocumentsException("UNSUPPORTED_TYPE")
      val pageCount = if (kind == "pdf") pdfPageCount(target) else { checkImageBounds(target); 1 }
      if (pageCount < 1 || pageCount > MAX_PAGES) throw LensDocumentsException("INVALID_PAGE_COUNT")
      tasks[taskId] = SourceTask(target, kind, pageCount)
      return mapOf("kind" to kind, "sizeBytes" to size.toDouble(), "pageCount" to pageCount, "checksum" to hex(digest.digest()))
    } catch (error: LensDocumentsException) {
      target.delete()
      throw error
    } catch (error: SecurityException) {
      target.delete()
      throw LensDocumentsException("PERMISSION_DENIED")
    } catch (error: IOException) {
      target.delete()
      throw LensDocumentsException(if (dir.usableSpace < DISK_RESERVE_BYTES) "DISK_FULL" else "SOURCE_UNREADABLE")
    } catch (error: OutOfMemoryError) {
      target.delete()
      throw LensDocumentsException("OUT_OF_MEMORY")
    } catch (error: Throwable) {
      // Some OEM PdfRenderer builds throw IllegalStateException/RuntimeException on malformed
      // files; the copy is not in `tasks` yet, so nothing else would ever delete it.
      target.delete()
      throw LensDocumentsException("SOURCE_UNREADABLE")
    }
  }

  private fun openRenderer(file: File): PdfRenderer {
    val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    return try {
      PdfRenderer(descriptor)
    } catch (error: SecurityException) {
      descriptor.close()
      throw LensDocumentsException("PDF_LOCKED")
    } catch (error: IOException) {
      descriptor.close()
      throw LensDocumentsException("PDF_INVALID")
    }
  }

  private fun pdfPageCount(file: File): Int = openRenderer(file).use { it.pageCount }

  private fun checkImageBounds(file: File) {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, options)
    if (options.outWidth <= 0 || options.outHeight <= 0) throw LensDocumentsException("IMAGE_INVALID")
    // Decompression-bomb guard: refuse absurd dimensions even though decoding is downsampled.
    if (options.outWidth.toLong() * options.outHeight.toLong() > MAX_SOURCE_PIXELS) throw LensDocumentsException("IMAGE_TOO_LARGE")
  }

  // --- Extract ---------------------------------------------------------------------------------

  internal fun extractPage(taskId: String, page: Int, maxLongEdge: Int, maxPixels: Int, sourceContext: Context = context): Map<String, Any> {
    val task = tasks[taskId] ?: throw LensDocumentsException("TASK_NOT_FOUND")
    if (page < 1 || page > task.pageCount) throw LensDocumentsException("INVALID_PAGE")
    if (maxLongEdge !in 256..4096 || maxPixels !in 65_536..MAX_RENDER_PIXELS) throw LensDocumentsException("INVALID_POLICY")
    checkCancelled(taskId)
    if (sourceContext.cacheDir.usableSpace < DISK_RESERVE_BYTES) throw LensDocumentsException("DISK_FULL")
    // API 35 reads original text without allocating a page bitmap. Older devices and scans
    // retain the existing bounded OCR path. Never merge OCR with text from the same page.
    if (task.kind == "pdf" && Build.VERSION.SDK_INT >= 35) {
      try {
        val result = readPdfText(task.file, page)
        checkCancelled(taskId)
        if (result != null) return result
      } catch (_: OutOfMemoryError) {
        throw LensDocumentsException("OUT_OF_MEMORY")
      }
    }
    val bitmap = try {
      if (task.kind == "pdf") renderPdfPage(task.file, page, maxLongEdge, maxPixels) else decodeImage(task.file, maxLongEdge, maxPixels)
    } catch (error: OutOfMemoryError) {
      throw LensDocumentsException("OUT_OF_MEMORY")
    }
    val width = bitmap.width
    val height = bitmap.height
    try {
      checkCancelled(taskId)
    } catch (error: Throwable) {
      bitmap.recycle()
      throw error
    }
    // recognize() owns the bitmap from here and recycles it only once ML Kit is done with it.
    val text = recognize(bitmap)
    checkCancelled(taskId)
    return mapOf("page" to page, "text" to text, "method" to "ocr", "width" to width, "height" to height)
  }

  @android.annotation.TargetApi(35)
  internal fun readPdfText(file: File, page: Int): Map<String, Any>? =
    openRenderer(file).use { renderer ->
      renderer.openPage(page - 1).use { pdfPage ->
        val text = StringBuilder()
        for (content in pdfPage.textContents) {
          val part = content.text
          val separator = if (text.isEmpty()) 0 else 1
          if (text.length + separator + part.length > 50_000) throw LensDocumentsException("TEXT_TOO_LONG")
          if (separator > 0) text.append('\n')
          text.append(part)
        }
        if (text.isBlank()) null else mapOf(
          "page" to page, "text" to text.toString(), "method" to "text",
          "width" to pdfPage.width, "height" to pdfPage.height,
        )
      }
    }

  internal fun renderPdfPage(file: File, page: Int, maxLongEdge: Int, maxPixels: Int): Bitmap =
    openRenderer(file).use { renderer ->
      if (page > renderer.pageCount) throw LensDocumentsException("INVALID_PAGE")
      renderer.openPage(page - 1).use { pdfPage ->
        val (width, height) = fit(pdfPage.width, pdfPage.height, maxLongEdge, maxPixels, allowUpscale = true)
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        // Transparent PDF backgrounds would OCR as black; paint white first.
        try {
          bitmap.eraseColor(Color.WHITE)
          pdfPage.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
          bitmap
        } catch (error: Throwable) {
          bitmap.recycle()
          throw error
        }
      }
    }

  private fun decodeImage(file: File, maxLongEdge: Int, maxPixels: Int): Bitmap {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.path, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw LensDocumentsException("IMAGE_INVALID")
    val sample = decodeSampleSize(bounds.outWidth, bounds.outHeight, maxLongEdge, maxPixels)
    val decoded = BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply { inSampleSize = sample })
      ?: throw LensDocumentsException("IMAGE_INVALID")
    try {
      val (width, height) = fit(decoded.width, decoded.height, maxLongEdge, maxPixels, allowUpscale = false)
      val matrix = Matrix().apply {
        postScale(width.toFloat() / decoded.width, height.toFloat() / decoded.height)
        postRotate(exifRotation(file))
      }
      val oriented = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
      if (oriented !== decoded) decoded.recycle()
      return oriented
    } catch (error: Throwable) {
      decoded.recycle()
      throw error
    }
  }

  private fun exifRotation(file: File): Float = try {
    when (ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
      ExifInterface.ORIENTATION_ROTATE_90 -> 90f
      ExifInterface.ORIENTATION_ROTATE_180 -> 180f
      ExifInterface.ORIENTATION_ROTATE_270 -> 270f
      else -> 0f
    }
  } catch (error: IOException) {
    0f
  }

  /**
   * Runs OCR and recycles [bitmap]. After a timeout or interrupt the ML Kit task may still be
   * reading the bitmap on its own executor, so recycling and closing wait for it to finish.
   */
  private fun recognize(bitmap: Bitmap): String {
    val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    val task = try {
      recognizer.process(InputImage.fromBitmap(bitmap, 0))
    } catch (error: Throwable) {
      recognizer.close()
      bitmap.recycle()
      throw LensDocumentsException("OCR_FAILED")
    }
    var inFlight = false
    try {
      return Tasks.await(task, OCR_TIMEOUT_SECONDS, TimeUnit.SECONDS).text
    } catch (error: TimeoutException) {
      inFlight = true
      throw LensDocumentsException("OCR_TIMEOUT")
    } catch (error: ExecutionException) {
      throw LensDocumentsException("OCR_FAILED")
    } catch (error: InterruptedException) {
      inFlight = true
      Thread.currentThread().interrupt()
      throw LensDocumentsException("CANCELLED")
    } finally {
      if (inFlight) {
        // Fires immediately if the task completed in the meantime.
        task.addOnCompleteListener { recognizer.close(); bitmap.recycle() }
      } else {
        recognizer.close()
        bitmap.recycle()
      }
    }
  }

  // --- Helpers ---------------------------------------------------------------------------------

  private fun checkCancelled(taskId: String) {
    if (cancelled.contains(taskId)) throw LensDocumentsException("CANCELLED")
  }

  private fun isValidTaskId(taskId: String) = TASK_ID.matches(taskId)

  private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it.toInt() and 0xff) }

  companion object {
    private const val MAX_SOURCE_BYTES = 25_000_000L
    private const val DISK_RESERVE_BYTES = 64L * 1024 * 1024
    private const val MAX_PAGES = 50
    private const val MAX_SOURCE_PIXELS = 100_000_000L
    private const val MAX_RENDER_PIXELS = 4_000_000
    private const val HEADER_BYTES = 16
    private const val OCR_TIMEOUT_SECONDS = 30L
    private val TASK_ID = Regex("^[A-Za-z0-9_-]{8,80}$")

    internal fun detectKind(header: ByteArray, length: Int): String? {
      fun starts(vararg bytes: Int) = length >= bytes.size && bytes.indices.all { header[it].toInt() and 0xff == bytes[it] }
      return when {
        starts(0x25, 0x50, 0x44, 0x46, 0x2d) -> "pdf" // %PDF-
        starts(0xff, 0xd8, 0xff) -> "image" // JPEG
        starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) -> "image" // PNG
        length >= 12 && starts(0x52, 0x49, 0x46, 0x46) &&
          header[8].toInt() == 0x57 && header[9].toInt() == 0x45 && header[10].toInt() == 0x42 && header[11].toInt() == 0x50 -> "image" // WEBP
        else -> null
      }
    }

    /** Bound the initial decode too; scaling an oversized bitmap afterwards is too late. */
    fun decodeSampleSize(width: Int, height: Int, maxLongEdge: Int, maxPixels: Int): Int {
      require(width > 0 && height > 0 && maxLongEdge > 0 && maxPixels > 0)
      var sample = 1L
      while ((width.toLong() + sample - 1) / sample > maxLongEdge ||
        (height.toLong() + sample - 1) / sample > maxLongEdge ||
        ((width.toLong() + sample - 1) / sample) *
          ((height.toLong() + sample - 1) / sample) > maxPixels) sample *= 2
      require(sample <= Int.MAX_VALUE)
      return sample.toInt()
    }

    /** Scales to the long-edge budget, then shrinks further if the pixel budget is exceeded. */
    fun fit(sourceWidth: Int, sourceHeight: Int, maxLongEdge: Int, maxPixels: Int, allowUpscale: Boolean): Pair<Int, Int> {
      val long = max(sourceWidth, sourceHeight).toDouble()
      var scale = maxLongEdge / long
      if (!allowUpscale && scale > 1.0) scale = 1.0
      var width = sourceWidth * scale
      var height = sourceHeight * scale
      if (width * height > maxPixels) {
        val shrink = sqrt(maxPixels / (width * height))
        width *= shrink
        height *= shrink
      }
      // Floor so rounding can never push the result past the pixel budget.
      return Pair(max(1, width.toInt()), max(1, height.toInt()))
    }
  }
}
