package com.githotlens.documents

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.util.UUID
import java.util.zip.ZipFile

internal class SharedInput(val name: String?, val open: () -> InputStream?)

/**
 * App-private staging for content shared from other apps. One folder per share:
 * `copy-*` (being written) -> `pending-*` (waiting for a signed-in user) -> `claimed-*` (handed to JS once).
 * The caller's name and MIME type are untrusted: the type comes from the bytes, limits from bytes counted here.
 */
internal class SharedFiles(private val root: File, private val now: () -> Long = System::currentTimeMillis) {
  fun stage(inputs: List<SharedInput>, cancelled: () -> Boolean) {
    if (inputs.isEmpty()) throw LensDocumentsException("SOURCE_UNREADABLE")
    if (inputs.size > MAX_FILES) throw LensDocumentsException("TOO_MANY_FILES")
    synchronized(LOCK) { sweep() }
    val id = UUID.randomUUID().toString()
    val copy = File(root, "copy-$id")
    if (!copy.mkdirs()) throw LensDocumentsException("DISK_FULL")
    try {
      val names = inputs.mapIndexed { index, input ->
        val raw = File(copy, "$index.part")
        copy(input, raw, cancelled)
        val (kind, extension) = detect(raw) ?: throw LensDocumentsException("UNSUPPORTED_TYPE")
        // The review dialog processes several files only through the PDF/image importer.
        if (inputs.size > 1 && kind != "pdf" && kind != "image") throw LensDocumentsException("UNSUPPORTED_TYPE")
        if (!raw.renameTo(File(copy, "$index.$extension"))) throw LensDocumentsException("SOURCE_UNREADABLE")
        "$index.$extension\t$kind\t${displayName(input.name, extension)}"
      }
      File(copy, INDEX).writeText(names.joinToString("\n"))
      synchronized(LOCK) {
        if (cancelled()) throw LensDocumentsException("CANCELLED")
        val older = folders("pending-")
        if (!copy.renameTo(File(root, "pending-$id"))) throw LensDocumentsException("SOURCE_UNREADABLE")
        older.forEach { it.deleteRecursively() }
      }
    } catch (error: LensDocumentsException) {
      throw error
    } catch (error: SecurityException) {
      throw LensDocumentsException("PERMISSION_DENIED")
    } catch (error: Exception) {
      // Providers belong to other apps and may throw anything.
      throw LensDocumentsException("SOURCE_UNREADABLE")
    } finally { copy.deleteRecursively() }
  }

  /** Atomically claims the waiting share, so it can never be imported twice. */
  fun take(): List<Map<String, Any>> = synchronized(LOCK) {
    sweep()
    val pending = folders("pending-").maxByOrNull { it.lastModified() } ?: return@synchronized emptyList()
    val claimed = File(root, pending.name.replaceFirst("pending-", "claimed-"))
    if (!pending.renameTo(claimed)) return@synchronized emptyList()
    val index = File(claimed, INDEX)
    if (!index.isFile) { claimed.deleteRecursively(); return@synchronized emptyList() }
    index.readLines().map { line ->
      val (file, kind, name) = line.split('\t', limit = 3)
      val source = File(claimed, file)
      mapOf("path" to source.path, "kind" to kind, "name" to name, "sizeBytes" to source.length().toDouble())
    }
  }

  /** Claims live only as long as the JS runtime that reviewed them. */
  fun discardClaimed(): Unit = synchronized(LOCK) { folders("claimed-").forEach { it.deleteRecursively() } }

  private fun folders(prefix: String) = root.listFiles { file -> file.name.startsWith(prefix) }.orEmpty().toList()

  private fun sweep() {
    for (folder in folders("pending-") + folders("copy-")) if (now() - folder.lastModified() > EXPIRY_MS) folder.deleteRecursively()
    // JS deletes reviewed files one by one; drop the folder and its name index once none are left.
    for (folder in folders("claimed-")) if (folder.list().orEmpty().all { it == INDEX }) folder.deleteRecursively()
  }

  private fun copy(input: SharedInput, target: File, cancelled: () -> Boolean) {
    var size = 0L
    val stream = input.open() ?: throw LensDocumentsException("SOURCE_UNREADABLE")
    stream.use { source ->
      target.outputStream().use { output ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
          if (cancelled()) throw LensDocumentsException("CANCELLED")
          val read = source.read(buffer)
          if (read < 0) break
          size += read
          if (size > MAX_BYTES) throw LensDocumentsException("FILE_TOO_LARGE")
          if (target.parentFile!!.usableSpace < DISK_RESERVE_BYTES + read) throw LensDocumentsException("DISK_FULL")
          output.write(buffer, 0, read)
        }
      }
    }
    if (size == 0L) throw LensDocumentsException("EMPTY_FILE")
  }

  private fun detect(file: File): Pair<String, String>? {
    val header = ByteArray(16)
    val length = file.inputStream().use { it.read(header) }
    return when (LensDocumentsModule.detectKind(header, length)) {
      "pdf" -> "pdf" to "pdf"
      "image" -> "image" to when (header[0].toInt() and 0xff) { 0xff -> "jpg"; 0x89 -> "png"; else -> "webp" }
      else -> if (isWord(file)) "docx" to "docx" else if (isText(file)) "text" to "txt" else null
    }
  }

  private fun isWord(file: File) = try { ZipFile(file).use { it.getEntry("word/document.xml") != null } } catch (_: IOException) { false }

  private fun isText(file: File): Boolean {
    if (file.length() > MAX_TEXT_BYTES) return false
    return try { !Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(file.readBytes())).contains('\u0000') }
    catch (_: CharacterCodingException) { false }
  }

  companion object {
    const val MAX_FILES = 3
    const val MAX_BYTES = 25_000_000L
    /** Same bound as the JS text reader. */
    const val MAX_TEXT_BYTES = 200_003
    private const val DISK_RESERVE_BYTES = 64L * 1024 * 1024
    private const val EXPIRY_MS = 60L * 60 * 1000
    private const val INDEX = "index"
    /** The receiver and the module run in one process but hold separate instances. */
    private val LOCK = Any()

    fun directory(cacheDir: File) = File(cacheDir, "lens-shared")

    /** For display only (never a path): no separators, control or bidi characters, and the detected extension. */
    fun displayName(raw: String?, extension: String): String {
      var name = raw.orEmpty().substringAfterLast('/').substringAfterLast('\\').replace(Regex("[\\p{Cc}\\p{Cf}]"), "").trim()
      val same = if (extension == "jpg") listOf("jpg", "jpeg") else listOf(extension)
      val suffix = name.substringAfterLast('.', "").takeIf { it.lowercase() in same }
      if (suffix != null) name = name.dropLast(suffix.length + 1)
      name = name.take(120).trimEnd { it.isHighSurrogate() || it.isWhitespace() }
      return "${name.ifEmpty { "Lens" }}.${suffix ?: extension}"
    }

    /** Lens can open its own private providers, so another app must not be able to point it at them. */
    fun isForeign(scheme: String?, authority: String?, ownPackage: String, ownerOf: (String) -> String?): Boolean =
      scheme == "content" && !authority.isNullOrEmpty() && ownerOf(authority.substringAfterLast('@')) != ownPackage
  }
}
