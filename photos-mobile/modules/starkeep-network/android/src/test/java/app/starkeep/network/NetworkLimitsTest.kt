package app.starkeep.network

import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.IOException
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val SILENCE_MS = 500L

/** Far above every limit here, so a request without a limit fails its test instead of hanging. */
private const val STUCK_MS = 15_000L

class NetworkLimitsTest {
  @get:Rule
  val folder = TemporaryFolder()

  private val closers = CopyOnWriteArrayList<() -> Unit>()

  @After
  fun close() = closers.forEach { it() }

  @Test
  fun `gives a request a minute without a byte, and 20 seconds to connect`() {
    val client = NetworkLimits.applyTo(OkHttpClient.Builder()).build()
    assertEquals(20_000, client.connectTimeoutMillis)
    assertEquals(60_000, client.readTimeoutMillis)
    assertEquals(60_000, client.writeTimeoutMillis)
    assertEquals("a limit on the whole transfer", 0, client.callTimeoutMillis)
  }

  @Test
  fun `reaches the clients that React Native and Expo build`() {
    NetworkLimits.install { folder.root }
    assertEquals(60_000, NetworkLimits.readLimitMs())
    // `ExpoFetchModule` builds the client behind `fetch` this way.
    assertEquals(60_000, OkHttpClientProvider.createClient().readTimeoutMillis)
  }

  @Test(timeout = STUCK_MS)
  fun `ends a request that gets no answer`() {
    val url = server { }
    assertThrows(IOException::class.java) { get(client(), url) }
  }

  @Test(timeout = STUCK_MS)
  fun `ends a download that stops halfway`() {
    val url = server { out ->
      out.head(contentLength = 100_000)
      out.send(ByteArray(50_000))
    }
    assertThrows(IOException::class.java) { get(client(), url) }
  }

  @Test(timeout = STUCK_MS)
  fun `ends an upload that the connection stops taking`() {
    val url = server(readsRequest = false) { }
    val body = ByteArray(40_000_000).toRequestBody()
    assertThrows(IOException::class.java) { put(client(), url, body) }
  }

  @Test(timeout = STUCK_MS)
  fun `brings a slow download that lasts several limits whole`() {
    val bytes = ByteArray(8_000) { (it % 239).toByte() }
    val url = server { out ->
      out.head(contentLength = bytes.size)
      for (start in bytes.indices step 1_000) {
        Thread.sleep(SILENCE_MS / 2)
        out.send(bytes.copyOfRange(start, start + 1_000))
      }
    }
    val startedAt = System.nanoTime()
    assertArrayEquals(bytes, get(client(), url))
    val tookMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt)
    assertTrue("took $tookMs ms", tookMs > 3 * SILENCE_MS)
  }

  @Test(timeout = STUCK_MS)
  fun `uses a new connection after a request on a forgotten one ended`() {
    val router = ForgetfulRouter(http2Server())
    val client = client(http2 = true)
    get(client, router.url)
    router.forgetConnections()
    assertThrows(IOException::class.java) { get(client, router.url) }
    // OkHttp gives the connection one more second to answer a ping
    // (`DEGRADED_PONG_TIMEOUT_NS` in `Http2Connection.kt`).
    Thread.sleep(1_500)
    assertArrayEquals("ok".toByteArray(), get(client, router.url))
  }

  @Test(timeout = STUCK_MS)
  fun `ends the request that follows an aborted one on a forgotten connection, and then uses a new one`() {
    val router = ForgetfulRouter(http2Server())
    val client = client(http2 = true)
    get(client, router.url)
    router.forgetConnections()
    val aborted = client.newCall(Request.Builder().url(router.url).build())
    thread(isDaemon = true) {
      Thread.sleep(SILENCE_MS / 5)
      aborted.cancel()
    }
    assertThrows(IOException::class.java) { aborted.execute() }
    // An abort sends no ping (`cancel` in `Http2ExchangeCodec.kt`), so the next request
    // meets the connection too.
    assertThrows(IOException::class.java) { get(client, router.url) }
    Thread.sleep(1_500)
    assertArrayEquals("ok".toByteArray(), get(client, router.url))
  }

  @Test(timeout = STUCK_MS)
  fun `leaves a WebSocket open that stays silent for several limits`() {
    val server = MockWebServer()
    val message = ArrayBlockingQueue<String>(1)
    server.enqueue(
      MockResponse().withWebSocketUpgrade(
        object : WebSocketListener() {
          override fun onOpen(webSocket: WebSocket, response: Response) {
            thread(isDaemon = true) {
              Thread.sleep(4 * SILENCE_MS)
              webSocket.send("a photo changed")
            }
          }
        },
      ),
    )
    server.start(InetAddress.getLoopbackAddress(), 0)
    closers += { server.shutdown() }
    // As `connect` in `WebSocketModule.kt` builds its client from the one with the limits.
    val sockets = client().newBuilder()
      .connectTimeout(10, TimeUnit.SECONDS)
      .writeTimeout(10, TimeUnit.SECONDS)
      .readTimeout(0, TimeUnit.MINUTES)
      .build()
    sockets.newWebSocket(
      Request.Builder().url(server.url("/")).build(),
      object : WebSocketListener() {
        override fun onMessage(webSocket: WebSocket, text: String) {
          message.put(text)
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
          message.offer("failed: $t")
        }
      },
    )
    assertEquals("a photo changed", message.poll(STUCK_MS, TimeUnit.MILLISECONDS))
  }

  private fun client(http2: Boolean = false): OkHttpClient {
    // React Native's own settings, `createClientBuilder` in `OkHttpClientProvider.kt`.
    val unlimited = OkHttpClient.Builder()
      .connectTimeout(0, TimeUnit.MILLISECONDS)
      .readTimeout(0, TimeUnit.MILLISECONDS)
      .writeTimeout(0, TimeUnit.MILLISECONDS)
    if (http2) unlimited.protocols(listOf(Protocol.H2_PRIOR_KNOWLEDGE))
    return NetworkLimits.applyTo(unlimited, NetworkLimits.Limits(connectMs = 2_000, silenceMs = SILENCE_MS)).build()
  }

  private fun get(client: OkHttpClient, url: String): ByteArray =
    client.newCall(Request.Builder().url(url).build()).execute().use { it.body!!.bytes() }

  private fun put(client: OkHttpClient, url: String, body: RequestBody) =
    client.newCall(Request.Builder().url(url).put(body).build()).execute().close()

  /** An HTTP/1.1 server that answers with `answer` and then stays silent, its connection open. */
  private fun server(readsRequest: Boolean = true, answer: (OutputStream) -> Unit): String {
    val listener = ServerSocket(0, 1, InetAddress.getLoopbackAddress())
    closers += { listener.close() }
    thread(isDaemon = true) {
      val socket = listener.accept()
      closers += { socket.close() }
      if (readsRequest) {
        val lines = socket.getInputStream().bufferedReader()
        while (!lines.readLine().isNullOrEmpty()) Unit
      }
      answer(socket.getOutputStream())
    }
    return "http://127.0.0.1:${listener.localPort}/"
  }

  private fun OutputStream.head(contentLength: Int) =
    send("HTTP/1.1 200 OK\r\nContent-Length: $contentLength\r\n\r\n".toByteArray())

  private fun OutputStream.send(bytes: ByteArray) {
    write(bytes)
    flush()
  }

  private fun http2Server(): MockWebServer {
    val server = MockWebServer()
    server.protocols = listOf(Protocol.H2_PRIOR_KNOWLEDGE)
    repeat(3) { server.enqueue(MockResponse().setBody("ok")) }
    server.start(InetAddress.getLoopbackAddress(), 0)
    closers += { server.shutdown() }
    return server
  }

  /** Passes connections on to `target` until it forgets them: they stay open, and nothing passes. */
  private inner class ForgetfulRouter(private val target: MockWebServer) {
    private inner class Link {
      @Volatile
      var forgotten = false
    }

    private val listener = ServerSocket(0, 10, InetAddress.getLoopbackAddress())
    private val links = CopyOnWriteArrayList<Link>()
    val url = "http://127.0.0.1:${listener.localPort}/"

    init {
      closers += { listener.close() }
      thread(isDaemon = true) {
        while (!listener.isClosed) {
          val phone = runCatching { listener.accept() }.getOrNull() ?: break
          val cloud = Socket(InetAddress.getLoopbackAddress(), target.port)
          closers += { phone.close(); cloud.close() }
          val link = Link().also { links += it }
          pass(phone, cloud, link)
          pass(cloud, phone, link)
        }
      }
    }

    fun forgetConnections() = links.forEach { it.forgotten = true }

    private fun pass(from: Socket, to: Socket, link: Link) = thread(isDaemon = true) {
      runCatching {
        val buffer = ByteArray(8_192)
        while (true) {
          val read = from.getInputStream().read(buffer)
          if (read < 0) break
          if (!link.forgotten) to.getOutputStream().write(buffer, 0, read)
        }
      }
    }
  }
}
