package com.githotlens.documents

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BitmapBudgetTest {
  @Test fun initialDecodeFitsBothEdgeAndPixelBudgets() {
    for ((width, height) in listOf(10000 to 10000, 100000 to 1000, 1000 to 100000, 2400 to 2400, 1 to 1)) {
      for (edge in listOf(1600, 2400)) {
        val sample = LensDocumentsModule.decodeSampleSize(width, height, edge, 2000000)
        assertTrue(sample > 0 && sample and (sample - 1) == 0)
        val decodedWidth = (width.toLong() + sample - 1) / sample
        val decodedHeight = (height.toLong() + sample - 1) / sample
        assertTrue(decodedWidth <= edge && decodedHeight <= edge)
        assertTrue(decodedWidth * decodedHeight <= 2000000)
      }
    }
  }

  @Test fun smallImagesAreNotUnnecessarilyDownsampled() {
    assertEquals(1, LensDocumentsModule.decodeSampleSize(800, 600, 1600, 2000000))
  }

  @Test fun pdfRenderingFitsPixelBudgetForPortraitLandscapeAndPanorama() {
    for ((width, height) in listOf(595 to 842, 842 to 595, 100000 to 1, 1 to 100000, 1 to 1)) {
      for (edge in listOf(1600, 2400)) {
        val (outWidth, outHeight) = LensDocumentsModule.fit(width, height, edge, 2000000, true)
        assertTrue(outWidth > 0 && outHeight > 0)
        assertTrue(outWidth <= edge && outHeight <= edge)
        assertTrue(outWidth.toLong() * outHeight <= 2000000)
      }
    }
  }

  @Test(expected = IllegalArgumentException::class)
  fun invalidDimensionsAreRejected() {
    LensDocumentsModule.decodeSampleSize(0, 100, 1600, 2000000)
  }
}
