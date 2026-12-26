package expo.modules.ethpayguard

import android.os.Build
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ProtocolException
import java.net.Socket
import java.net.SocketAddress
import java.util.concurrent.atomic.AtomicLong
import java.util.function.BiFunction
import javax.net.ssl.HandshakeCompletedListener
import javax.net.ssl.SSLParameters
import javax.net.ssl.SSLSession
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * TLS sockets for one download that count every byte the server sends (audit A2-L16): the status line, the headers,
 * the chunk lines and the trailers as well as the body. The platform's connection reads all but the body with no limit
 * of its own, so a server that never ends a line could fill the app's memory. Once more than `limit` has come, reading
 * fails with a ProtocolException, which the connection does not try again at another address. All else is the
 * platform's own socket: the same trust, hostname check and SNI. What differs, none of it seen when a picture comes
 * over HTTP/1.1: Android 7 to 9 offer no ALPN (the platform sets it there through a method only its own socket class
 * has), TLS session tickets are never turned on, and a download never reuses the connection of the one before (each
 * has a factory of its own).
 */
internal class CountingSocketFactory(private val base: SSLSocketFactory, limit: Long) : SSLSocketFactory() {
  /** What may still come, shared by all the sockets of this one download. */
  private val left = AtomicLong(limit)

  private fun counted(s: Socket): Socket = CountingSslSocket(s as SSLSocket, left)

  /** A plain socket already connected, about to carry TLS: refused if it reached the home network (C5-4). */
  private fun outside(s: Socket?): Socket? {
    val a = s?.inetAddress
    if (a != null && HomeAddress.isHome(a)) {
      try {
        s?.close()
      } catch (_: Throwable) {
        // Refused either way.
      }
      throw ProtocolException("Not read from the home network.")
    }
    return s
  }

  override fun getDefaultCipherSuites(): Array<String> = base.defaultCipherSuites
  override fun getSupportedCipherSuites(): Array<String> = base.supportedCipherSuites

  // The one the platform's connection uses: TLS over the socket it has connected.
  override fun createSocket(s: Socket?, host: String?, port: Int, autoClose: Boolean): Socket =
    counted(base.createSocket(outside(s), host, port, autoClose))

  override fun createSocket(): Socket = counted(base.createSocket())
  override fun createSocket(host: String?, port: Int): Socket = counted(base.createSocket(host, port))
  override fun createSocket(host: String?, port: Int, localHost: InetAddress?, localPort: Int): Socket =
    counted(base.createSocket(host, port, localHost, localPort))
  override fun createSocket(host: InetAddress?, port: Int): Socket = counted(base.createSocket(host, port))
  override fun createSocket(address: InetAddress?, port: Int, localAddress: InetAddress?, localPort: Int): Socket =
    counted(base.createSocket(address, port, localAddress, localPort))
}

/** What the server sends, after TLS: each read takes from what may still come (audit A2-L16). */
private class CountingInput(private val input: InputStream, private val left: AtomicLong) : InputStream() {
  private fun spend(n: Int): Int {
    if (n > 0 && left.addAndGet(-n.toLong()) < 0) throw ProtocolException("More came than a picture may take")
    return n
  }

  override fun read(): Int {
    val b = input.read()
    if (b >= 0) spend(1)
    return b
  }

  override fun read(b: ByteArray, off: Int, len: Int): Int = spend(input.read(b, off, len))
  override fun available(): Int = input.available()
  override fun close() = input.close()
}

/**
 * The platform's TLS socket, with its reads counted (audit A2-L16). The SSLSocket and Socket methods that the
 * platform's connection calls are handed on to it (as read in AOSP's okhttp, Android 7 to 10 and main). A few Socket
 * methods it never calls are not: traffic class, out-of-band data, reuse address, performance preferences, the channel
 * and socket options. They act on this wrapper's own unconnected socket instead, as would any method left out: it
 * still compiles.
 */
private class CountingSslSocket(private val s: SSLSocket, private val left: AtomicLong) : SSLSocket() {
  private var input: InputStream? = null

  @Synchronized
  override fun getInputStream(): InputStream {
    outside()
    return input ?: CountingInput(s.inputStream, left).also { input = it }
  }
  override fun getOutputStream(): OutputStream {
    outside()
    return s.outputStream
  }

  /** The address reached, checked once before TLS says anything (C5-4). */
  @Volatile private var reached = false
  private fun outside() {
    if (reached) return
    val a = s.inetAddress
    if (a != null && HomeAddress.isHome(a)) {
      try {
        s.close()
      } catch (_: Throwable) {
        // Refused either way.
      }
      throw ProtocolException("Not read from the home network.")
    }
    if (a != null) reached = true
  }

  override fun startHandshake() {
    outside()
    s.startHandshake()
  }
  override fun getSession(): SSLSession = s.session
  override fun getHandshakeSession(): SSLSession? = s.handshakeSession
  // How the platform's connection sets SNI and ALPN on a socket that is not its own (Android 10 and later).
  override fun getSSLParameters(): SSLParameters = s.sslParameters
  override fun setSSLParameters(params: SSLParameters?) { s.sslParameters = params }
  override fun getSupportedCipherSuites(): Array<String> = s.supportedCipherSuites
  override fun getEnabledCipherSuites(): Array<String> = s.enabledCipherSuites
  override fun setEnabledCipherSuites(suites: Array<String>?) { s.enabledCipherSuites = suites }
  override fun getSupportedProtocols(): Array<String> = s.supportedProtocols
  override fun getEnabledProtocols(): Array<String> = s.enabledProtocols
  override fun setEnabledProtocols(protocols: Array<String>?) { s.enabledProtocols = protocols }
  override fun addHandshakeCompletedListener(l: HandshakeCompletedListener?) = s.addHandshakeCompletedListener(l)
  override fun removeHandshakeCompletedListener(l: HandshakeCompletedListener?) = s.removeHandshakeCompletedListener(l)
  override fun setUseClientMode(mode: Boolean) { s.useClientMode = mode }
  override fun getUseClientMode(): Boolean = s.useClientMode
  override fun setNeedClientAuth(need: Boolean) { s.needClientAuth = need }
  override fun getNeedClientAuth(): Boolean = s.needClientAuth
  override fun setWantClientAuth(want: Boolean) { s.wantClientAuth = want }
  override fun getWantClientAuth(): Boolean = s.wantClientAuth
  override fun setEnableSessionCreation(flag: Boolean) { s.enableSessionCreation = flag }
  override fun getEnableSessionCreation(): Boolean = s.enableSessionCreation

  // Android 10 (API 29) and later. Before, SSLSocket has no such methods and the platform never asks; this throws as
  // SSLSocket's own does.
  override fun getApplicationProtocol(): String? =
    if (Build.VERSION.SDK_INT >= 29) s.applicationProtocol else throw UnsupportedOperationException()
  override fun getHandshakeApplicationProtocol(): String? =
    if (Build.VERSION.SDK_INT >= 29) s.handshakeApplicationProtocol else throw UnsupportedOperationException()
  override fun setHandshakeApplicationProtocolSelector(selector: BiFunction<SSLSocket, MutableList<String>, String>?) {
    if (Build.VERSION.SDK_INT < 29) throw UnsupportedOperationException()
    s.handshakeApplicationProtocolSelector = selector
  }
  override fun getHandshakeApplicationProtocolSelector(): BiFunction<SSLSocket, MutableList<String>, String>? =
    if (Build.VERSION.SDK_INT >= 29) s.handshakeApplicationProtocolSelector else throw UnsupportedOperationException()

  override fun connect(endpoint: SocketAddress?) = s.connect(endpoint)
  override fun connect(endpoint: SocketAddress?, timeout: Int) = s.connect(endpoint, timeout)
  override fun bind(bindpoint: SocketAddress?) = s.bind(bindpoint)
  // The connection's read timeouts and its release close the real socket through here.
  override fun close() = s.close()
  override fun isClosed(): Boolean = s.isClosed
  override fun isConnected(): Boolean = s.isConnected
  override fun isBound(): Boolean = s.isBound
  override fun isInputShutdown(): Boolean = s.isInputShutdown
  override fun isOutputShutdown(): Boolean = s.isOutputShutdown
  override fun shutdownInput() = s.shutdownInput()
  override fun shutdownOutput() = s.shutdownOutput()
  override fun getInetAddress(): InetAddress? = s.inetAddress
  override fun getLocalAddress(): InetAddress? = s.localAddress
  override fun getPort(): Int = s.port
  override fun getLocalPort(): Int = s.localPort
  override fun getRemoteSocketAddress(): SocketAddress? = s.remoteSocketAddress
  override fun getLocalSocketAddress(): SocketAddress? = s.localSocketAddress
  override fun setSoTimeout(timeout: Int) { s.soTimeout = timeout }
  override fun getSoTimeout(): Int = s.soTimeout
  override fun setTcpNoDelay(on: Boolean) { s.tcpNoDelay = on }
  override fun getTcpNoDelay(): Boolean = s.tcpNoDelay
  override fun setKeepAlive(on: Boolean) { s.keepAlive = on }
  override fun getKeepAlive(): Boolean = s.keepAlive
  override fun setSoLinger(on: Boolean, linger: Int) = s.setSoLinger(on, linger)
  override fun getSoLinger(): Int = s.soLinger
  override fun setReceiveBufferSize(size: Int) { s.receiveBufferSize = size }
  override fun getReceiveBufferSize(): Int = s.receiveBufferSize
  override fun setSendBufferSize(size: Int) { s.sendBufferSize = size }
  override fun getSendBufferSize(): Int = s.sendBufferSize
  override fun toString(): String = "Counting($s)"
}
