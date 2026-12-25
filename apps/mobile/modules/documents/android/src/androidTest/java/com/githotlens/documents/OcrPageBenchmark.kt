package com.githotlens.documents

import android.app.Instrumentation
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.os.SystemClock
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.File
import java.util.Random
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject

/** Ten synthetic A4 scans with different layouts, read through the production renderer at each image budget. */
internal class OcrPageBenchmark(private val test: Instrumentation, private val module: LensDocumentsModule) {
  private val width = 1654
  private val height = 2339
  private data class Budget(val name: String, val edge: Int, val pixels: Int)

  fun run(): JSONArray {
    val source = JSONObject(test.context.assets.open("ocr-pages.json").bufferedReader().use { it.readText() }).getJSONArray("pages")
    val budgets = listOf(Budget("standard", 2400, 2_000_000), Budget("saver", 1600, 2_000_000), Budget("saver-small", 1600, 1_300_000))
    val rows = JSONArray()
    val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    try {
      for (index in 0 until source.length()) {
        val page = source.getJSONObject(index)
        val file = File(test.targetContext.cacheDir, "lens-ocr-page.pdf")
        try {
          write(page, file)
          check(module.readPdfText(file, 1) == null) { "Page must be an image-only scan" }
          for (round in 0 until ROUNDS) for (budget in if (round % 2 == 0) budgets else budgets.reversed()) {
            val started = SystemClock.elapsedRealtimeNanos()
            val bitmap = module.renderPdfPage(file, 1, budget.edge, budget.pixels)
            try {
              val text = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0)), 30, TimeUnit.SECONDS).text
              rows.put(JSONObject().put("page", page.getString("id")).put("budget", budget.name).put("round", round)
                .put("elapsedMs", (SystemClock.elapsedRealtimeNanos() - started) / 1_000_000.0)
                .put("width", bitmap.width).put("height", bitmap.height).put("bitmapBytes", bitmap.allocationByteCount)
                .put("text", ascii(text)))
            } finally { bitmap.recycle() }
          }
        } finally { file.delete() }
      }
    } finally { recognizer.close() }
    return rows
  }

  /** The instrumentation output is not reliably UTF-8, so other characters are written as code units. */
  private fun ascii(text: String) = text.map { if (it.code in 32..126 && it != '~') it.toString() else "~%04x".format(it.code) }.joinToString("")

  private fun write(page: JSONObject, file: File) {
    val image = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val pdf = PdfDocument()
    try {
      image.eraseColor(Color.WHITE)
      draw(page, Canvas(image))
      if (page.getString("layout") == "noise") speckle(image)
      val target = pdf.startPage(PdfDocument.PageInfo.Builder(width, height, 1).create())
      target.canvas.drawBitmap(image, null, Rect(0, 0, width, height), null)
      pdf.finishPage(target)
      file.outputStream().use { pdf.writeTo(it) }
    } finally { pdf.close(); image.recycle() }
  }

  private fun draw(page: JSONObject, canvas: Canvas) {
    val layout = page.getString("layout")
    val size = when (layout) { "small" -> 26f; "receipt" -> 30f; else -> 38f }
    val face = when (layout) { "serif" -> Typeface.SERIF; "bold" -> Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD); "receipt" -> Typeface.MONOSPACE; else -> Typeface.SANS_SERIF }
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = if (layout == "faint") Color.rgb(140, 140, 140) else Color.BLACK; textSize = size; typeface = face }
    if (layout == "tilt") canvas.rotate(2f, width / 2f, height / 2f)
    canvas.drawText(page.getString("heading"), 140f, 200f, Paint(paint).apply { textSize = size * 1.5f })
    val events = page.getJSONArray("events")
    for (index in 0 until events.length()) {
      val event = events.getJSONObject(index)
      val title = event.getString("title"); val date = event.getString("date"); val time = event.getString("time"); val place = event.getString("place")
      if (layout == "table") {
        val top = 300f + index * 120f
        val line = Paint().apply { color = Color.BLACK; style = Paint.Style.STROKE; strokeWidth = 3f }
        val columns = listOf(120f, 380f, 540f, 1180f, 1534f)
        for (column in 0 until 4) canvas.drawRect(columns[column], top, columns[column + 1], top + 120f, line)
        listOf(date, time, title, place).forEachIndexed { column, text -> canvas.drawText(text, columns[column] + 20f, top + 75f, paint) }
      } else {
        val left = if (layout == "columns" && index % 2 == 1) 880f else 140f
        val top = 340f + (if (layout == "columns") index / 2 else index) * size * 6.5f
        canvas.drawText(title, left, top, paint)
        canvas.drawText("Thời gian: $time ngày $date", left, top + size * 1.6f, paint)
        canvas.drawText("Địa điểm: $place", left, top + size * 3.2f, paint)
      }
    }
    canvas.drawText(page.getString("note"), 140f, 1500f, paint)
  }

  /** Fixed seed: every run reads the same page. */
  private fun speckle(image: Bitmap) {
    val random = Random(7)
    repeat(60_000) { image.setPixel(random.nextInt(width), random.nextInt(height), Color.rgb(90, 90, 90)) }
  }

  private companion object { const val ROUNDS = 3 }
}
