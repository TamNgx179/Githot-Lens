package expo.modules.lenscalendar

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DeviceEventColorsTest {
  @Test fun chosenBlueResolvesWithoutRawColor() {
    assertEquals("#039BE5", DeviceEventColors.resolve("blue", null, mapOf("blue" to "#039be5")))
  }
  @Test fun sameKeyUsesOnlyTheProvidedSourcePalette() {
    assertEquals("#039BE5", DeviceEventColors.resolve("1", null, mapOf("1" to "#039BE5")))
    assertEquals("#D50000", DeviceEventColors.resolve("1", null, mapOf("1" to "#D50000")))
    assertNull(DeviceEventColors.resolve("1", null, emptyMap()))
  }
  @Test fun supportedKeyWinsOverStaleRawColor() {
    assertEquals("#039BE5", DeviceEventColors.resolve("blue", "-65536", mapOf("blue" to "#039BE5")))
  }
  @Test fun signedAndUnsignedArgbKeepTheActualRgb() {
    assertEquals("#FF0000", DeviceEventColors.resolve(null, "-65536", emptyMap()))
    assertEquals("#FF0000", DeviceEventColors.resolve(null, "4294901760", emptyMap()))
    assertEquals("#000000", DeviceEventColors.resolve(null, "0", emptyMap()))
  }
  @Test fun unavailableOrMalformedPaletteFallsBackToActualRawOnly() {
    assertEquals("#FF0000", DeviceEventColors.resolve("missing", "-65536", emptyMap()))
    assertEquals("#FF0000", DeviceEventColors.resolve("bad", "-65536", mapOf("bad" to "invalid")))
    assertNull(DeviceEventColors.resolve("missing", "not-a-color", emptyMap()))
    assertNull(DeviceEventColors.resolve("", null, mapOf("" to "#039BE5")))
  }
}
