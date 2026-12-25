package com.githotlens.documents

import android.app.Activity
import android.app.Instrumentation
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.pdf.PdfDocument
import android.os.Build
import android.os.Bundle
import android.os.Debug
import android.os.SystemClock
import android.app.ActivityManager
import android.content.Context
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONArray
import org.json.JSONObject
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.File
import java.util.concurrent.TimeUnit

/** Device-only synthetic smoke tests; no account, network, permissions or private files. */
class DocumentSmokeInstrumentation : Instrumentation() {
  private var benchmark = false
  private var pages = false
  private var buildId = "unknown"
  override fun onCreate(arguments: Bundle?) {
    benchmark = arguments?.getString("benchmark") == "true"
    pages = arguments?.getString("pages") == "true"
    buildId = arguments?.getString("buildId")?.takeIf { Regex("^[a-f0-9]{64}$").matches(it) } ?: "unknown"
    super.onCreate(arguments); start()
  }

  override fun onStart() {
    val results = Bundle()
    val file = File(targetContext.cacheDir, "lens-synthetic-smoke.pdf")
    try {
      check(Build.VERSION.SDK_INT >= 35) { "Text-layer smoke requires API 35+" }
      val paint = Paint().apply { color = Color.BLACK; textSize = 32f }
      val pdf = PdfDocument()
      try {
        val first = pdf.startPage(PdfDocument.PageInfo.Builder(800, 1000, 1).create())
        first.canvas.drawText("Lens synthetic invoice 12345", 40f, 100f, paint)
        pdf.finishPage(first)
        val blank = pdf.startPage(PdfDocument.PageInfo.Builder(800, 1000, 2).create())
        pdf.finishPage(blank)
        file.outputStream().use { pdf.writeTo(it) }
      } finally { pdf.close() }
      val module = LensDocumentsModule()
      val started = SystemClock.elapsedRealtimeNanos()
      val text = module.readPdfText(file, 1)
      check(text?.get("method") == "text" && (text["text"] as String).contains("invoice 12345")) { "Original PDF text not preserved" }
      check(module.readPdfText(file, 2) == null) { "Blank PDF must request OCR fallback" }
      results.putLong("pdfMilliseconds", (SystemClock.elapsedRealtimeNanos() - started) / 1_000_000)
      // Reopening after repeated calls checks real platform page/renderer handle cleanup.
      repeat(5) { check(module.readPdfText(file, 1)?.get("page") == 1) }
      val bitmap = Bitmap.createBitmap(1000, 300, Bitmap.Config.ARGB_8888)
      try {
        bitmap.eraseColor(Color.WHITE)
        Canvas(bitmap).drawText("Lens local scan 67890", 40f, 120f, Paint(paint).apply { textSize = 52f })
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        try {
          val ocrStarted = SystemClock.elapsedRealtimeNanos()
          val recognized = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0)), 30, TimeUnit.SECONDS).text
          check(recognized.contains("67890")) { "Bundled on-device OCR failed" }
          results.putLong("ocrMilliseconds", (SystemClock.elapsedRealtimeNanos() - ocrStarted) / 1_000_000)
        } finally { recognizer.close() }
      } finally { bitmap.recycle() }
      results.putString("stream", "PASS: PDF original text, blank-page fallback, repeated renderer release, local OCR\n")
      results.putInt("checksPassed", 4)
      results.putInt("sdkInt", Build.VERSION.SDK_INT)
      val report = JSONObject().put("version", 1).put("emulator", isEmulator())
        .put("sdkInt", Build.VERSION.SDK_INT).put("deviceModel", Build.MODEL)
        .put("buildVersion", buildId)
        .put("totalRamBytes", memoryBytes()).put("batterySavings", JSONObject.NULL).put("thermalSavings", JSONObject.NULL)
        .put("physicalTierAcceptance", "not-run").put("cases", corpus(module))
      if (pages) report.put("pageRows", OcrPageBenchmark(this, module).run())
      if (benchmark) report.put("rows", benchmarkScan(module, file)) else report.put("rows", JSONArray())
      results.putString("lensReport", report.toString())
      val cases = report.getJSONArray("cases")
      val rows = report.getJSONArray("rows")
      val passed = (0 until cases.length()).all { cases.getJSONObject(it).getString("status") == "passed" } &&
        (0 until rows.length()).all { rows.getJSONObject(it).getString("status") == "passed" }
      finish(if (passed) Activity.RESULT_OK else Activity.RESULT_CANCELED, results)
    } catch (error: Throwable) {
      results.putString("stream", "FAIL: ${error.javaClass.simpleName}: ${error.message}\n")
      finish(Activity.RESULT_CANCELED, results)
    } finally { file.delete() }
  }

  private fun isEmulator() = Build.FINGERPRINT.startsWith("generic") || Build.FINGERPRINT.contains("emulator") || Build.MODEL.contains("sdk_gphone")
  private fun memoryBytes(): Any {
    val service = targetContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return JSONObject.NULL
    return ActivityManager.MemoryInfo().also { service.getMemoryInfo(it) }.totalMem
  }
  private fun checksum(file: File) = MessageDigest.getInstance("SHA-256").digest(file.readBytes()).joinToString("") { "%02x".format(it.toInt() and 255) }

  /** Only generated/public synthetic files. Each native inspect/extract uses the production implementation. */
  private fun corpus(module: LensDocumentsModule): JSONArray {
    val root = File(targetContext.cacheDir, "lens-acceptance-${SystemClock.elapsedRealtimeNanos()}").apply { mkdirs() }
    val rows = JSONArray()
    try {
      fun runCase(name: String, expected: String, file: File, operation: (String) -> String) {
        val task = "acceptance_${name.replace('-', '_')}"
        var actual = "UNEXPECTED_ERROR"
        try { actual = operation(task) } catch (error: LensDocumentsException) { actual = error.code }
        catch (_: Exception) { actual = "UNEXPECTED_ERROR" }
        finally { module.releaseTask(task) }
        val clean = !File(targetContext.cacheDir, "lens-documents/$task.bin").exists()
        rows.put(JSONObject().put("name", name).put("fixtureSha256", checksum(file)).put("expected", expected)
          .put("actual", actual).put("released", clean).put("status", if (actual == expected && clean) "passed" else "failed"))
      }
      fun pdf(name: String, kinds: List<String>): File {
        val output = File(root, "$name.pdf")
        val pdf = PdfDocument()
        try {
          for ((index, kind) in kinds.withIndex()) {
            val page = pdf.startPage(PdfDocument.PageInfo.Builder(800, 1000, index + 1).create())
            val paint = Paint().apply { color = Color.BLACK; textSize = 40f }
            if (kind == "text") page.canvas.drawText("Lens synthetic 12345", 40f, 150f, paint)
            if (kind == "scan") {
              val image = Bitmap.createBitmap(800, 200, Bitmap.Config.ARGB_8888)
              try { image.eraseColor(Color.WHITE); Canvas(image).drawText("Lens scan 67890", 40f, 120f, paint)
                page.canvas.drawBitmap(image, 0f, 0f, null) } finally { image.recycle() }
            }
            pdf.finishPage(page)
          }
          output.outputStream().use { pdf.writeTo(it) }
        } finally { pdf.close() }
        return output
      }
      for ((name, kinds) in listOf("text" to listOf("text"), "scan" to listOf("scan"), "mixed" to listOf("text", "scan"), "blank" to listOf("blank"))) {
        val file = pdf(name, kinds)
        runCase(name, "EXTRACTED", file) { task ->
          val info = module.inspect(file.toURI().toString(), task, targetContext)
          check(info["checksum"] == checksum(file))
          kinds.forEachIndexed { index, kind ->
            val page = module.extractPage(task, index + 1, 1600, 2_000_000, targetContext)
            val text = page["text"] as String
            check(when (kind) { "text" -> text.contains("12345"); "scan" -> text.contains("67890"); else -> text.isBlank() })
          }
          "EXTRACTED"
        }
      }
      val corrupt = File(root, "corrupt.pdf").apply { writeText("%PDF-1.7 invalid synthetic") }
      runCase("corrupt", "PDF_INVALID", corrupt) { task -> module.inspect(corrupt.toURI().toString(), task, targetContext); "ACCEPTED" }
      val empty = File(root, "empty.pdf").apply { writeBytes(byteArrayOf()) }
      runCase("empty", "EMPTY_FILE", empty) { task -> module.inspect(empty.toURI().toString(), task, targetContext); "ACCEPTED" }
      val oversized = File(root, "oversized.pdf")
      java.io.RandomAccessFile(oversized, "rw").use { it.writeBytes("%PDF-1.7"); it.setLength(25_000_001) }
      runCase("byte-limit", "FILE_TOO_LARGE", oversized) { task -> module.inspect(oversized.toURI().toString(), task, targetContext); "ACCEPTED" }
      val locked = File(root, "locked.pdf")
      context.assets.open("locked-synthetic.pdf").use { input -> locked.outputStream().use { input.copyTo(it) } }
      runCase("locked", "PDF_LOCKED", locked) { task -> module.inspect(locked.toURI().toString(), task, targetContext); "ACCEPTED" }
      val limit = pdf("page-limit", List(51) { "blank" })
      runCase("page-limit", "INVALID_PAGE_COUNT", limit) { task -> module.inspect(limit.toURI().toString(), task, targetContext); "ACCEPTED" }
      val valid = pdf("cancel", listOf("text"))
      runCase("cancel", "CANCELLED", valid) { task ->
        module.inspect(valid.toURI().toString(), task, targetContext); module.cancelTask(task)
        module.extractPage(task, 1, 1600, 2_000_000, targetContext); "EXTRACTED"
      }
      runCase("invalid-page", "INVALID_PAGE", valid) { task ->
        module.inspect(valid.toURI().toString(), task, targetContext)
        module.extractPage(task, 2, 1600, 2_000_000, targetContext); "EXTRACTED"
      }
      runCase("invalid-policy", "INVALID_POLICY", valid) { task ->
        module.inspect(valid.toURI().toString(), task, targetContext)
        module.extractPage(task, 1, 10000, 2_000_000, targetContext); "EXTRACTED"
      }
      runCase("unreadable", "SOURCE_UNREADABLE", valid) { task ->
        module.inspect(File(root, "missing.pdf").toURI().toString(), task, targetContext); "ACCEPTED"
      }
      return rows
    } finally { root.listFiles()?.forEach { it.delete() }; root.delete() }
  }

  /** Same emulator/input; profiles are policy budgets, never physical-device RAM tiers. */
  private fun benchmarkScan(module: LensDocumentsModule, file: File): JSONArray {
    val image = Bitmap.createBitmap(1000, 250, Bitmap.Config.ARGB_8888)
    image.eraseColor(Color.WHITE)
    Canvas(image).drawText("Lens benchmark invoice 67890", 30f, 120f, Paint().apply { color = Color.BLACK; textSize = 44f })
    val pdf = PdfDocument()
    try {
      val page = pdf.startPage(PdfDocument.PageInfo.Builder(4000, 1000, 1).create())
      page.canvas.drawBitmap(image, null, Rect(0, 0, 4000, 1000), null)
      pdf.finishPage(page)
      file.outputStream().use { pdf.writeTo(it) }
    } finally { pdf.close(); image.recycle() }
    check(module.readPdfText(file, 1) == null) { "Benchmark must be an image-only scan" }
    val rows = JSONArray()
    val profiles = listOf("fixed" to 2400, "adaptive-low" to 1600, "adaptive-medium" to 2400, "adaptive-high" to 2400)
    repeat(6) { round ->
      for ((profile, edge) in if (round % 2 == 0) profiles else profiles.reversed()) {
        val started = SystemClock.elapsedRealtimeNanos()
        val samples = java.util.Collections.synchronizedList(mutableListOf<Long>())
        val sampling = AtomicBoolean(true)
        samples.add(Debug.getPss())
        val sampler = Thread {
          while (sampling.get()) {
            samples.add(Debug.getPss())
            try { Thread.sleep(20) } catch (_: InterruptedException) { break }
          }
        }.apply { start() }
        var bitmap: Bitmap? = null
        try {
          bitmap = module.renderPdfPage(file, 1, edge, 2_000_000)
          val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
          try {
            val text = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0)), 30, TimeUnit.SECONDS).text
            check(text.contains("67890")) { "Benchmark OCR accuracy check failed" }
            rows.put(JSONObject().put("profile", profile).put("round", round + 1)
              .put("warmup", round == 0).put("elapsedMs", (SystemClock.elapsedRealtimeNanos() - started) / 1_000_000.0)
              .put("width", bitmap.width).put("height", bitmap.height)
              .put("bitmapBytes", bitmap.allocationByteCount)
              .put("sampledMaxPssKb", synchronized(samples) { samples.maxOrNull() ?: 0 })
              .put("pssSampleCount", samples.size).put("pssSamplingIntervalMs", 20)
              .put("fixtureSha256", checksum(file)).put("status", "passed")
              .put("digitsCorrect", true))
          } finally { recognizer.close() }
        } catch (_: Exception) {
          rows.put(JSONObject().put("profile", profile).put("round", round + 1).put("warmup", round == 0)
            .put("fixtureSha256", checksum(file)).put("status", "failed"))
        } finally { sampling.set(false); sampler.interrupt(); sampler.join(1000); bitmap?.recycle() }
      }
    }
    return rows
  }
}
