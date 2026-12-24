package app.starkeep.mediahash

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** Stands for the minute that the phone waits for an answer. */
private const val LIMIT_MS = 2_000

class RangeUploadTest {
  private val bytes = ByteArray(5_000_000) { (it % 239).toByte() }

  @Test
  fun `copies exactly the range, across buffers`() {
    val out = ByteArrayOutputStream()
    RangeUpload.copyRange(ByteArrayInputStream(bytes), 1_234_567, 2_500_000, out)
    assertArrayEquals(bytes.copyOfRange(1_234_567, 1_234_567 + 2_500_000), out.toByteArray())
  }

  @Test
  fun `skips through a stream whose skip returns nothing`() {
    // Some content providers' streams return 0 from skip without being at the
    // end; the copier must read past the offset instead of looping forever.
    val stubborn = object : InputStream() {
      private val inner = ByteArrayInputStream(bytes)

      override fun read(): Int = inner.read()

      override fun read(b: ByteArray, off: Int, len: Int): Int = inner.read(b, off, len)

      override fun skip(n: Long): Long = 0
    }
    val out = ByteArrayOutputStream()
    RangeUpload.copyRange(stubborn, 10_000, 100, out)
    assertArrayEquals(bytes.copyOfRange(10_000, 10_100), out.toByteArray())
  }

  @Test
  fun `refuses a file shorter than the range`() {
    assertThrows(IOException::class.java) {
      RangeUpload.copyRange(ByteArrayInputStream(bytes), 4_999_000, 2_000, ByteArrayOutputStream())
    }
    assertThrows(IOException::class.java) {
      RangeUpload.copyRange(ByteArrayInputStream(bytes), 6_000_000, 1, ByteArrayOutputStream())
    }
  }

  @Test(timeout = 60_000)
  fun `sends the whole range to a receiver that pauses for longer than the limit on the answer`() {
    // Far more than the sockets hold, so each pause blocks the sender in the middle of the range.
    val file = ByteArray(42_000_000) { (it % 239).toByte() }
    val offset = 1_000_000
    val length = 40_000_000
    val received = CompletableFuture<ByteArray>()
    ServerSocket(0, 1, InetAddress.getLoopbackAddress()).use { listener ->
      thread(isDaemon = true) {
        try {
          listener.accept().use { socket ->
            val input = socket.getInputStream()
            var head = ""
            while (!head.endsWith("\r\n\r\n")) head += input.read().toChar()
            val range = ByteArray(length)
            var total = 0
            while (total < length) {
              // Twice: before the first byte, and halfway.
              if (total == 0 || total == length / 2) Thread.sleep(LIMIT_MS * 5L / 4)
              val until = if (total < length / 2) length / 2 else length
              val read = input.read(range, total, until - total)
              if (read < 0) throw IOException("the upload ended after $total bytes")
              total += read
            }
            socket.getOutputStream().write("HTTP/1.1 200 OK\r\nETag: \"part\"\r\nContent-Length: 0\r\n\r\n".toByteArray())
            received.complete(range)
          }
        } catch (e: Throwable) {
          received.completeExceptionally(e)
        }
      }
      val url = "http://127.0.0.1:${listener.localPort}/"
      val result = RangeUpload.send(ByteArrayInputStream(file), offset.toLong(), length.toLong(), url, emptyMap()) {
        it.readTimeout = LIMIT_MS
      }
      assertEquals(RangeUpload.Result(200, "", "\"part\""), result)
    }
    assertArrayEquals(file.copyOfRange(offset, offset + length), received.get(10, TimeUnit.SECONDS))
  }
}
