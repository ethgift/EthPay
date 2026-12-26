package expo.modules.ethpayguard

import android.os.SystemClock
import expo.modules.kotlin.exception.CodedException
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ProtocolException
import java.net.URL
import java.net.UnknownHostException
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.ThreadFactory
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers

/**
 * No answer came from the site at all: its name was not found, no connection could be made, or nothing came back in
 * time. The phone may simply have been offline, so the app may try again later (the JS side reads the code).
 */
internal class UnreachableException : CodedException("ERR_UNREACHABLE", "No answer came from the site.", null)

/**
 * One picture for the app to keep (a site's icon, a token's logo), read with a hard limit (audit R2-L6).
 *
 * expo/fetch inflates br, gzip and zstd without limit, even when asked not to, and keeps everything that arrives
 * until the JS side reads its first piece: a small compressed file could grow to gigabytes in memory. Here nothing
 * is inflated (`Accept-Encoding: identity`; an answer compressed anyway is refused), no redirect is followed, no
 * cookie is sent, and reading stops as soon as more than `maxBytes` has come. Null when there is nothing to keep;
 * [UnreachableException] when no answer came at all, the only thing it throws.
 * Blocks: call it off the main thread and off the modules' queue.
 */
internal object BoundedDownload {
  /**
   * Where the reads run (audit A2-L7): six at a time, on a view of Dispatchers.IO that does not count against its 64
   * threads, so reads a site holds back can never keep expo/fetch from reading the RPC's answers there.
   */
  val dispatcher: CoroutineDispatcher = Dispatchers.IO.limitedParallelism(6)

  /**
   * What may come besides the body (audit A2-L16): the status line, the headers, the chunk lines and the trailers. A
   * normal answer's are a few KiB.
   */
  private const val FRAMING_BYTES = 64 * 1024L

  /**
   * Ends each read at its deadline while it connects, does TLS, or reads the status line, the headers or the body
   * (audit A2-L7; the read and connect timeouts count each wait on its own, so a server could go on for minutes).
   * Not cut: a slow DNS lookup (the cut takes hold once it is back). On Android 7 (API 24-25) the platform's older
   * connection also goes on after a cut: it tries the host's next address (cut again within a second), and it can open
   * a new socket to try TLS again with an older version, which the later cuts no longer reach (the body's own check
   * below still does). Such a read keeps one of [dispatcher]'s places, not a thread the RPC's answers need: at worst a
   * site holds up other pictures.
   */
  private val deadlines = ScheduledThreadPoolExecutor(1, ThreadFactory { r ->
    Thread(r, "ethpay-download-deadline").apply { isDaemon = true }
  }).apply {
    // A read that ended in time takes its deadline out of the queue at once.
    removeOnCancelPolicy = true
  }

  /** Never throws: a repeating task that throws is never run again. */
  private fun hangUp(conn: HttpURLConnection) {
    try {
      conn.disconnect()
    } catch (_: Throwable) {
      // Said again in a second.
    }
  }

  fun get(url: String, maxBytes: Int, timeoutMs: Int): ByteArray? {
    if (maxBytes <= 0 || timeoutMs <= 0) return null
    val target = try {
      URL(url)
    } catch (_: Exception) {
      return null
    }
    if (target.protocol != "https") return null
    // Not from the phone itself or the home network (C5-4): the name is looked up first, and every address it gives
    // must be outside. The socket checks the address it really reached again, before TLS says anything (a name can
    // answer differently the second time).
    val addresses = try {
      InetAddress.getAllByName(target.host)
    } catch (_: UnknownHostException) {
      // Offline, or no such name.
      throw UnreachableException()
    } catch (_: Throwable) {
      return null
    }
    if (addresses.isEmpty() || addresses.any { HomeAddress.isHome(it) }) return null
    val deadline = SystemClock.elapsedRealtime() + timeoutMs
    val conn = try {
      target.openConnection() as? HttpsURLConnection
    } catch (_: Exception) {
      null
    } ?: return null
    // disconnect() from another thread closes the socket under a blocked read. Until there is a socket it has nothing
    // to close, so it is said again every second until the read has ended (audit A2-L7).
    val stop = deadlines.scheduleWithFixedDelay({ hangUp(conn) }, timeoutMs.toLong(), 1000L, TimeUnit.MILLISECONDS)
    // Set once the status line has come: from then on, whatever happens, the site answered.
    var answered = false
    try {
      // Every byte the server sends is counted, not only the body's: the status line, the headers, the chunk lines and
      // the trailers were read with no limit at all (audit A2-L16).
      val tls = conn.sslSocketFactory ?: HttpsURLConnection.getDefaultSSLSocketFactory()
      conn.sslSocketFactory = CountingSocketFactory(tls, maxBytes.toLong() + FRAMING_BYTES)
      conn.instanceFollowRedirects = false
      conn.useCaches = false
      conn.connectTimeout = timeoutMs
      conn.readTimeout = timeoutMs
      conn.setRequestProperty("Accept", "image/*")
      // Set by the app, so the connection does not ask for gzip itself, and does not inflate what comes.
      conn.setRequestProperty("Accept-Encoding", "identity")
      // Not the phone's model and build (the default names them), and not the app's name either (the owner's decision
      // of 2026-12-17, A4-WD-7): the most common token there is, so the site cannot tell an EthPay user by it.
      conn.setRequestProperty("User-Agent", "Mozilla/5.0")
      val status = conn.responseCode
      answered = true
      if (status !in 200..299) return null
      val encoding = conn.getHeaderField("Content-Encoding")
      if (encoding != null && !encoding.trim().equals("identity", ignoreCase = true)) return null
      if (conn.contentLengthLong > maxBytes) return null
      conn.inputStream.use { input ->
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        while (true) {
          val n = input.read(buffer)
          if (n < 0) break
          if (out.size() + n > maxBytes) return null
          out.write(buffer, 0, n)
          // The read timeout counts each read; this counts them all together.
          if (SystemClock.elapsedRealtime() > deadline) return null
        }
        return if (out.size() > 0) out.toByteArray() else null
      }
    } catch (e: Throwable) {
      // No connection, a connection cut at the deadline (during TLS too), or a timeout before the status line: not
      // reached. A ProtocolException is the app's own refusal (CountingSsl: the home network, too much): the site was
      // reached, and is not asked again.
      if (!answered && e is IOException && e !is ProtocolException) {
        throw UnreachableException()
      }
      // An OutOfMemoryError too: the read gives nothing, it never throws (audit A2-L16).
      return null
    } finally {
      stop.cancel(false)
      conn.disconnect()
    }
  }
}
