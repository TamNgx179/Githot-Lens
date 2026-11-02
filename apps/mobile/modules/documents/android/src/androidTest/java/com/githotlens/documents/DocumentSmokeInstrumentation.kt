package com.githotlens.documents

import android.app.Activity
import android.app.Instrumentation
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.os.Build
import android.os.Bundle
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.File
import java.util.concurrent.TimeUnit

/** Device-only synthetic smoke tests; no account, network, permissions or private files. */
class DocumentSmokeInstrumentation : Instrumentation() {
  override fun onCreate(arguments: Bundle?) { super.onCreate(arguments); start() }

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
      finish(Activity.RESULT_OK, results)
    } catch (error: Throwable) {
      results.putString("stream", "FAIL: ${error.javaClass.simpleName}: ${error.message}\n")
      finish(Activity.RESULT_CANCELED, results)
    } finally { file.delete() }
  }
}
