package com.githotlens.documents

import java.io.ByteArrayInputStream
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class SharedFilesTest {
  @get:Rule val temp = TemporaryFolder()
  private val png = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2)
  private val pdf = "%PDF-1.7 synthetic".toByteArray()

  private fun shared() = SharedFiles(temp.root)
  private fun input(bytes: ByteArray, name: String? = "a.png") = SharedInput(name) { ByteArrayInputStream(bytes) }
  private fun docx(entry: String): ByteArray = java.io.ByteArrayOutputStream().also { out ->
    ZipOutputStream(out).use { it.putNextEntry(ZipEntry(entry)); it.write(1); it.closeEntry() }
  }.toByteArray()
  private fun code(block: () -> Unit) = assertThrows(LensDocumentsException::class.java) { block() }.code
  private fun leftovers() = temp.root.listFiles().orEmpty().size

  @Test fun detectsTheRealTypeAndIgnoresTheClaimedName() {
    shared().stage(listOf(input(pdf, "photo.png"))) { false }
    val file = shared().take().single()
    assertEquals("pdf", file["kind"]); assertEquals("photo.png.pdf", file["name"])
    assertEquals(pdf.size.toDouble(), file["sizeBytes"])
  }

  @Test fun acceptsWordAndPlainTextButNotOtherZipOrBinary() {
    shared().stage(listOf(input(docx("word/document.xml"), "plan.docx"))) { false }
    assertEquals("docx", shared().take().single()["kind"])
    shared().stage(listOf(input("Họp 9h thứ Hai".toByteArray(), null))) { false }
    assertEquals("text", shared().take().single()["kind"])
    assertEquals("UNSUPPORTED_TYPE", code { shared().stage(listOf(input(docx("classes.dex"), "app.docx"))) { false } })
    assertEquals("UNSUPPORTED_TYPE", code { shared().stage(listOf(input(byteArrayOf(0, 1, 2), "a.txt"))) { false } })
    assertEquals("UNSUPPORTED_TYPE", code { shared().stage(listOf(input(byteArrayOf(0xc3.toByte(), 0x28), "a.txt"))) { false } })
    shared().discardClaimed()
    assertEquals(0, leftovers())
  }

  @Test fun rejectsTheWholeShareAndKeepsNothingWhenAnyLimitBreaks() {
    assertEquals("TOO_MANY_FILES", code { shared().stage(List(4) { input(png) }) { false } })
    assertEquals("SOURCE_UNREADABLE", code { shared().stage(emptyList()) { false } })
    assertEquals("EMPTY_FILE", code { shared().stage(listOf(input(png), input(ByteArray(0)))) { false } })
    assertEquals("UNSUPPORTED_TYPE", code { shared().stage(listOf(input(png), input("text".toByteArray()))) { false } })
    val endless = object : java.io.InputStream() {
      override fun read() = 0x25
      override fun read(b: ByteArray, off: Int, len: Int) = len
    }
    assertEquals("FILE_TOO_LARGE", code { shared().stage(listOf(SharedInput("big.pdf") { endless })) { false } })
    assertEquals("CANCELLED", code { shared().stage(listOf(input(png))) { true } })
    assertEquals("PERMISSION_DENIED", code { shared().stage(listOf(SharedInput("a.png") { throw SecurityException() })) { false } })
    assertEquals(0, leftovers())
  }

  @Test fun handsABatchOverOnceInOrderAndANewerShareReplacesAnUnclaimedOne() {
    shared().stage(listOf(input(png, "old.png"))) { false }
    shared().stage(listOf(input(png, "one.png"), input(pdf, "two.pdf"), input(png, "three.png"))) { false }
    val files = shared().take()
    assertEquals(listOf("one.png", "two.pdf", "three.png"), files.map { it["name"] })
    assertTrue(files.all { File(it["path"] as String).isFile })
    assertTrue(shared().take().isEmpty())
    // A share arriving while the first is under review must not delete the reviewed files.
    shared().stage(listOf(input(png))) { false }
    assertTrue(files.all { File(it["path"] as String).isFile })
  }

  @Test fun expiresUnclaimedFilesAfterOneHourAndSweepsClaimsOfADeadProcess() {
    shared().stage(listOf(input(png))) { false }
    assertTrue(SharedFiles(temp.root) { System.currentTimeMillis() + 3_700_000 }.take().isEmpty())
    assertEquals(0, leftovers())
    shared().stage(listOf(input(png))) { false }
    val reviewed = File(shared().take().single()["path"] as String)
    assertTrue(reviewed.delete()); shared().take()
    assertEquals(0, leftovers())
    shared().stage(listOf(input(png))) { false }
    assertEquals(1, shared().take().size)
    shared().discardClaimed()
    assertEquals(0, leftovers())
  }

  @Test fun namesCannotEscapeTheFolderOrSpoofTheExtension() {
    assertEquals("passwd.pdf", SharedFiles.displayName("../../etc/passwd", "pdf"))
    assertEquals("evilfdp.exe.pdf", SharedFiles.displayName("evil\u202Efdp.exe\n", "pdf"))
    assertEquals("Lens.txt", SharedFiles.displayName(" \u0000 ", "txt"))
    assertEquals("Ảnh lịch.JPEG", SharedFiles.displayName("Ảnh lịch.JPEG", "jpg"))
    assertTrue(SharedFiles.displayName("a".repeat(5000), "pdf").length <= 125)
  }

  @Test fun neverReadsFilesOrProvidersOwnedByLens() {
    val owner = { authority: String -> if (authority == "com.githotlens.app.files") "com.githotlens.app" else "com.zing.zalo" }
    fun allowed(scheme: String?, authority: String?) = SharedFiles.isForeign(scheme, authority, "com.githotlens.app", owner)
    assertTrue(allowed("content", "com.zing.zalo.provider"))
    assertFalse(allowed("content", "com.githotlens.app.files"))
    assertFalse(allowed("content", "0@com.githotlens.app.files"))
    assertFalse(allowed("file", "")); assertFalse(allowed("https", "example.invalid")); assertFalse(allowed("content", null))
  }
}
