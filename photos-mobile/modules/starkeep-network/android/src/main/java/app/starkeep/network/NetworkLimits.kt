package app.starkeep.network

import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import java.io.File
import java.util.concurrent.TimeUnit
import okhttp3.Cache
import okhttp3.OkHttpClient

/**
 * Ends a request that goes silent.
 *
 * React Native's client waits without limit to connect, to read and to write
 * (`createClientBuilder` in `OkHttpClientProvider.kt`). An answer can get lost
 * while the phone's network holds, such as when a router restarts and forgets
 * the phone's connections, and the request then waits until Photos restarts.
 *
 * The limits sit in the client and not in JavaScript, because an abort from
 * JavaScript leaves a dead HTTP/2 connection in use (`cancel` in OkHttp's
 * `Http2ExchangeCodec.kt`), and the next request meets it as well. After a read
 * limit, OkHttp pings the connection (`StreamTimeout` in `Http2Stream.kt`). When
 * no reply comes within a second, the next request opens a new one (`isHealthy`
 * in `Http2Connection.kt`).
 *
 * Not every request gets the limits. A WebSocket builds on this client and
 * switches the read limit off (`WebSocketModule.kt`), so the connection for
 * change notices may stay silent for as long as it likes. `expo-file-system`
 * builds a client of its own for uploads (`FileSystemUploadTask.kt`).
 */
object NetworkLimits {
  data class Limits(
    /** To reach one address. The phone repeats a lost connection request within this time. */
    val connectMs: Long = 20_000,
    /**
     * Without one byte in or out. Each read and each write has the whole time,
     * so a slow transfer that still moves is never cut off.
     */
    val silenceMs: Long = 60_000,
  )

  /** React Native's own size, `createClientBuilder` in `OkHttpClientProvider.kt`. */
  private const val CACHE_BYTES = 10L * 1024 * 1024

  fun applyTo(builder: OkHttpClient.Builder, limits: Limits = Limits()): OkHttpClient.Builder =
    builder
      .connectTimeout(limits.connectMs, TimeUnit.MILLISECONDS)
      .readTimeout(limits.silenceMs, TimeUnit.MILLISECONDS)
      .writeTimeout(limits.silenceMs, TimeUnit.MILLISECONDS)

  /**
   * The read limit that React Native's shared client really has, 0 for none. The
   * client keeps the settings of its first use, so a client from before [install]
   * reports 0 as well.
   */
  fun readLimitMs(): Int = OkHttpClientProvider.getOkHttpClient().readTimeoutMillis

  /** Give every client that React Native and Expo build from now on the limits. */
  fun install(cacheDir: () -> File) {
    // The factory also serves clients that had no cache of their own. A cache
    // needs its folder for itself (OkHttp's `DiskLruCache.kt`), so all clients
    // share this one.
    val cache by lazy { Cache(File(cacheDir(), "http-cache"), CACHE_BYTES) }
    OkHttpClientProvider.setOkHttpClientFactory(
      object : OkHttpClientFactory {
        override fun createNewNetworkModuleClient(): OkHttpClient =
          applyTo(OkHttpClientProvider.createClientBuilder()).cache(cache).build()
      },
    )
  }
}
