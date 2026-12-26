/**
 * The native bounded read (modules/ethpay-guard, Android) cannot run here; this reads its source, as
 * webviewPatch.test.ts does for the WebView patch, so its limits cannot be taken out unnoticed.
 *
 * - A2-L7: the whole read ends at its deadline, but for what BoundedDownload.kt names (a DNS lookup, and on Android 7
 *   the older connection's retries), and the reads run on threads of their own, so a site that holds its answers back
 *   can never take the IO threads that the RPC's answers need.
 * - A2-L16: every byte the server sends counts against the limit (the status line, the headers, the chunk lines and
 *   the trailers as well as the body), and an error of any kind (OutOfMemoryError too) gives nothing.
 */
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };

// Jest runs from the project's root.
const DIR = 'modules/ethpay-guard/android/src/main/java/expo/modules/ethpayguard';
const read = (name: string) => readFileSync(`${DIR}/${name}`, 'utf8');

/** One top-level class of a Kotlin file, from its name to its closing brace. */
function classOf(src: string, name: string): string {
  const start = src.search(new RegExp(`^(?:private |internal )?class ${name}\\(`, 'm'));
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf('\n}\n', start);
  return src.slice(start, end < 0 ? undefined : end + 2);
}

describe('the native bounded read keeps to its limits', () => {
  it('A2-L7: a deadline stops the whole read, and the reads have threads of their own', () => {
    const get = read('BoundedDownload.kt');
    // Set before anything is sent: responseCode is where connecting, TLS, the status line and the headers happen.
    const watch = get.indexOf('scheduleWithFixedDelay({ hangUp(conn) }, timeoutMs.toLong(), 1000L, TimeUnit.MILLISECONDS)');
    expect(watch).toBeGreaterThan(-1);
    expect(watch).toBeLessThan(get.indexOf('conn.responseCode'));
    // A repeating task that throws is never run again.
    expect(get).toMatch(/fun hangUp\(conn: \w+\) \{\s*try \{\s*conn\.disconnect\(\)\s*\} catch \(_: Throwable\) \{/);
    expect(get).toMatch(/finally \{\s*stop\.cancel\(false\)\s*conn\.disconnect\(\)/);
    expect(get).toContain('removeOnCancelPolicy = true');
    expect(get).toMatch(/val dispatcher: CoroutineDispatcher = Dispatchers\.IO\.limitedParallelism\(6\b/);
    const mod = read('EthpayGuardModule.kt');
    expect(mod).toContain('withContext(BoundedDownload.dispatcher) { BoundedDownload.get(url, maxBytes, timeoutMs) }');
    expect(mod).not.toContain('withContext(Dispatchers.IO)');
  });

  it('A2-L16: the TLS socket counts all that comes, with room for the headers beside the body', () => {
    const get = read('BoundedDownload.kt');
    expect(get).toContain('target.openConnection() as? HttpsURLConnection');
    // Set before anything is sent: responseCode is where the status line and the headers are read.
    const counted = get.search(/conn\.sslSocketFactory = CountingSocketFactory\(\w+, maxBytes\.toLong\(\) \+ FRAMING_BYTES\)/);
    expect(counted).toBeGreaterThan(-1);
    expect(counted).toBeLessThan(get.indexOf('conn.responseCode'));
    const framing = Number(/FRAMING_BYTES = (\d+) \* 1024L/.exec(get)?.[1]);
    expect(framing).toBeGreaterThanOrEqual(32);
    expect(framing).toBeLessThanOrEqual(64);
    // The last catch, before the finally, takes every error (OutOfMemoryError too), not only Exception. It gives
    // nothing, but for one case: an IOException before the status line came (the site not reached: offline, a timeout)
    // is told to the JS side as UnreachableException, so the icon may be looked for again (2026-12-17).
    expect(get.slice(get.lastIndexOf('} catch ('))).toMatch(
      /^\} catch \(e: Throwable\) \{(?:\s*\/\/[^\n]*)*\s*if \(!answered && e is IOException && e !is ProtocolException\) \{\s*throw UnreachableException\(\)\s*\}(?:\s*\/\/[^\n]*)*\s*return null\s*\} finally \{/,
    );
    // `answered` is set only once the status line has come.
    expect(get).toMatch(/val status = conn\.responseCode\s*answered = true\s*if \(status !in 200\.\.299\) return null/);
    // Nothing else is thrown from the read, except a name not found.
    expect(get.match(/throw /g)).toHaveLength(2);
    expect(get).toMatch(/catch \(_: UnknownHostException\) \{(?:\s*\/\/[^\n]*)*\s*throw UnreachableException\(\)/);

    const ssl = read('CountingSsl.kt');
    // Every socket the factory makes is counted.
    expect(ssl.match(/override fun createSocket\(/g)).toHaveLength(6);
    expect(ssl.match(/override fun createSocket\([^)]*\): Socket =\s*counted\(base\.createSocket\(/g)).toHaveLength(6);
    // Its reads go through the count; past the limit they fail with a ProtocolException, which the connection does not
    // try again at another address.
    const socket = classOf(ssl, 'CountingSslSocket');
    expect(socket).toMatch(/override fun getInputStream\(\): InputStream \{\s*outside\(\)\s*return input \?: CountingInput\(s\.inputStream, left\)/);
    const input = classOf(ssl, 'CountingInput');
    expect(input).toMatch(/override fun read\(\): Int \{[^}]*spend\(1\)/);
    expect(input).toContain('override fun read(b: ByteArray, off: Int, len: Int): Int = spend(input.read(b, off, len))');
    expect(input).toContain('throw ProtocolException(');
    // What the platform's connection asks of the socket reaches the real one (SNI and ALPN, protocols, the read timeout,
    // the health checks), and closing it closes the real one. Only the socket's own class is read: CountingInput has a
    // close() too, and a Socket method left out would still compile.
    for (const f of [
      'getSSLParameters()',
      'setSSLParameters(',
      'getEnabledCipherSuites()',
      'setEnabledCipherSuites(',
      'getEnabledProtocols()',
      'setEnabledProtocols(',
      'startHandshake()',
      'getSession()',
      'getApplicationProtocol()',
      'getOutputStream()',
      'setSoTimeout(',
      'getSoTimeout()',
      'isClosed()',
      'isInputShutdown()',
      'isOutputShutdown()',
    ]) {
      expect(socket).toContain(`override fun ${f}`);
    }
    expect(socket).toContain('override fun close() = s.close()');
  });

  it('C5-4 (owner 2026-12-17): nothing is read from the phone or the home network, and the app does not name itself', () => {
    const get = read('BoundedDownload.kt');
    // The name is looked up before connecting; any home address refuses the read.
    const lookup = get.indexOf('InetAddress.getAllByName(target.host)');
    expect(lookup).toBeGreaterThan(0);
    expect(get).toContain('addresses.any { HomeAddress.isHome(it) }) return null');
    expect(lookup).toBeLessThan(get.indexOf('target.openConnection()'));
    expect(get).toContain('conn.setRequestProperty("User-Agent", "Mozilla/5.0")');
    expect(get).not.toMatch(/"User-Agent", "EthPay"/);
    // The address really reached is checked again before TLS says anything: on the plain socket the factory layers TLS
    // over, and in the socket's handshake and streams.
    const ssl = read('CountingSsl.kt');
    expect(ssl).toContain('counted(base.createSocket(outside(s), host, port, autoClose))');
    const socket = classOf(ssl, 'CountingSslSocket');
    expect(socket).toMatch(/override fun startHandshake\(\) \{\s*outside\(\)\s*s\.startHandshake\(\)/);
    expect(socket).toMatch(/override fun getOutputStream\(\): OutputStream \{\s*outside\(\)/);
    const home = read('HomeAddress.kt');
    for (const rule of ['isLoopbackAddress', 'isLinkLocalAddress', 'isSiteLocalAddress', 'isAnyLocalAddress', 'x == 100 && y in 64..127', '(x and 0xfe) == 0xfc', 'nat64']) {
      expect(home).toContain(rule);
    }
  });
});
