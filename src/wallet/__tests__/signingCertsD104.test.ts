/**
 * D104 (audit A2-L9): modules/ethpay-guard sends, for each accessibility service that is on, the SHA-256 of the
 * certificates its app is signed with, which src/wallet/a11yGuard.ts compares with KNOWN_TOOLS. The Kotlin cannot run
 * here: its lines are checked. What a phone reads is checked on the test emulator with a new development build.
 */
const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };

const KOTLIN = 'modules/ethpay-guard/android/src/main/java/expo/modules/ethpayguard/EthpayGuardModule.kt';

describe('D104: the native guard reads the signing certificates', () => {
  const src = readFileSync(KOTLIN, 'utf8');
  const fn = src.slice(src.indexOf('private fun signingDigests('), src.indexOf('private fun installSourceOf('));

  it('sends them with every service it describes', () => {
    const describe = src.slice(src.indexOf('private fun describe('), src.indexOf('private fun signingDigests('));
    expect(describe).toContain('"certs" to signingDigests(pm, packageName)');
  });

  it('reads every signer, and a rotated key\'s history, as SHA-256 in lowercase hex', () => {
    expect(fn).toContain('PackageManager.GET_SIGNING_CERTIFICATES');
    expect(fn).toContain('signing.hasMultipleSigners() -> signing.apkContentsSigners');
    expect(fn).toContain('else -> signing.signingCertificateHistory');
    expect(fn).toContain('MessageDigest.getInstance("SHA-256").digest(cert.toByteArray())');
    expect(fn).toContain('"%02x".format(b.toInt() and 0xff)');
    // Nothing read is never a match (the JS side takes it for unknown).
    expect(fn).toMatch(/catch \(_: Exception\) \{\s*emptyList\(\)/);
  });
});
