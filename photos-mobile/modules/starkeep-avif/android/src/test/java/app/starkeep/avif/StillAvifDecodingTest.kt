package app.starkeep.avif

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.bumptech.glide.Glide
import com.github.penfeizhou.animation.glide.ByteBufferAnimationDecoder
import com.github.penfeizhou.animation.glide.StreamAnimationDecoder
import java.io.ByteArrayInputStream
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Glide as the app starts it, with `expo-image`'s own Glide class on the
 * classpath, asked about a file that is no image.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class StillAvifDecodingTest {
  /** A stream that remembers how far a reader went past any reset. */
  private class CountingStream(bytes: ByteArray) : ByteArrayInputStream(bytes) {
    var furthest = 0
      private set

    override fun read(): Int = super.read().also { furthest = maxOf(furthest, pos) }

    override fun read(b: ByteArray, off: Int, len: Int): Int =
      super.read(b, off, len).also { furthest = maxOf(furthest, pos) }
  }

  @Test
  fun `recognises a large video without reading it into memory`() {
    val application = ApplicationProvider.getApplicationContext<Application>()
    StarkeepAvifPackage().createApplicationLifecycleListeners(application).forEach {
      it.onCreate(application)
    }
    val options = Glide.with(application).asDrawable().options
    val video = CountingStream(ByteArray(VIDEO_BYTES))

    val animated = StreamAnimationDecoder(ByteBufferAnimationDecoder()).handles(video, options)

    assertFalse(animated)
    assertTrue("read ${video.furthest} bytes", video.furthest < HEADER_BYTES)
  }

  private companion object {
    const val VIDEO_BYTES = 8 * 1024 * 1024
    const val HEADER_BYTES = 64 * 1024
  }
}
