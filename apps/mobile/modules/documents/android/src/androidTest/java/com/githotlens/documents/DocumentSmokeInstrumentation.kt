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
  override fun onCreate(arguments: Bundle?) { benchmark = arguments?.getString("benchmark") == "true"; super.onCreate(arguments); start() }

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
      val started = System.nanoTime()
      val text = module.readPdfText(file, 1)
      check(text?.get("method") == "text" && (text["text"] as String).contains("invoice 12345")) { "Original PDF text not preserved" }
      check(module.readPdfText(file, 2) == null) { "Blank PDF must request OCR fallback" }
      results.putLong("pdfMilliseconds", (System.nanoTime() - started) / 1_000_000)
      // Reopening after repeated calls checks real platform page/renderer handle cleanup.
      repeat(5) { check(module.readPdfText(file, 1)?.get("page") == 1) }
      val bitmap = Bitmap.createBitmap(1000, 300, Bitmap.Config.ARGB_8888)
      try {
        bitmap.eraseColor(Color.WHITE)
        Canvas(bitmap).drawText("Lens local scan 67890", 40f, 120f, Paint(paint).apply { textSize = 52f })
        val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
        try {
          val ocrStarted = System.nanoTime()
          val recognized = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0)), 30, TimeUnit.SECONDS).text
          check(recognized.contains("67890")) { "Bundled on-device OCR failed" }
          results.putLong("ocrMilliseconds", (System.nanoTime() - ocrStarted) / 1_000_000)
        } finally { recognizer.close() }
      } finally { bitmap.recycle() }
      results.putString("stream", "PASS: PDF original text, blank-page fallback, repeated renderer release, local OCR\n")
      results.putInt("checksPassed", 4)
      results.putInt("sdkInt", Build.VERSION.SDK_INT)
      if (benchmark) results.putString("benchmark", benchmarkScan(module, file).toString())
      finish(Activity.RESULT_OK, results)
    } catch (error: Throwable) {
      results.putString("stream", "FAIL: ${error.javaClass.simpleName}: ${error.message}\n")
      finish(Activity.RESULT_CANCELED, results)
    } finally { file.delete() }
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
    repeat(3) { round ->
      for ((profile, edge) in if (round % 2 == 0) profiles else profiles.reversed()) {
        val started = System.nanoTime()
        val beforePss = Debug.getPss()
        val bitmap = module.renderPdfPage(file, 1, edge, 2_000_000)
        try {
          val renderPss = Debug.getPss()
          val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
          try {
            val text = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0)), 30, TimeUnit.SECONDS).text
            check(text.contains("67890")) { "Benchmark OCR accuracy check failed" }
            rows.put(JSONObject().put("profile", profile).put("round", round + 1)
              .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
              .put("width", bitmap.width).put("height", bitmap.height)
              .put("bitmapBytes", bitmap.allocationByteCount)
              .put("sampledMaxPssKb", maxOf(beforePss, renderPss, Debug.getPss()))
              .put("digitsCorrect", true))
          } finally { recognizer.close() }
        } finally { bitmap.recycle() }
      }
    }
    return rows
  }
}
