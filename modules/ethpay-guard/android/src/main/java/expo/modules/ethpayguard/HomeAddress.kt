package expo.modules.ethpayguard

import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress

/**
 * Addresses inside the phone or the home and carrier networks (audit A4-WD-7, review of the fixes C5-4, the owner's
 * decision of 2026-12-17): a picture, an icon or a logo is never read from them. A page or a site can name a host
 * that resolves there (rbndr.us, 1u.ms, its own name pointed at 192.168.1.1), and the phone would knock on a
 * router or a printer for it.
 */
internal object HomeAddress {
  fun isHome(a: InetAddress): Boolean {
    if (a.isAnyLocalAddress || a.isLoopbackAddress || a.isLinkLocalAddress || a.isSiteLocalAddress || a.isMulticastAddress) return true
    val b = a.address
    if (a is Inet4Address) {
      val x = b[0].toInt() and 0xff
      val y = b[1].toInt() and 0xff
      return x == 0 || // "this network"
        (x == 100 && y in 64..127) || // carrier-grade NAT
        (x == 192 && y == 0 && (b[2].toInt() and 0xff) == 0) || // IETF protocol assignments
        (x == 198 && (y == 18 || y == 19)) || // benchmarking
        x >= 240 // reserved and broadcast
    }
    if (a is Inet6Address) {
      val x = b[0].toInt() and 0xff
      if ((x and 0xfe) == 0xfc) return true // unique local fc00::/7
      // An IPv4 address carried in IPv6 (::ffff:a.b.c.d, ::a.b.c.d, 64:ff9b::a.b.c.d): judged as that IPv4 address.
      val mapped = b.copyOfRange(0, 10).all { it.toInt() == 0 } && ((b[10].toInt() and 0xff) == 0xff && (b[11].toInt() and 0xff) == 0xff || (b[10].toInt() == 0 && b[11].toInt() == 0))
      val nat64 = (b[0].toInt() and 0xff) == 0x00 && (b[1].toInt() and 0xff) == 0x64 && (b[2].toInt() and 0xff) == 0xff && (b[3].toInt() and 0xff) == 0x9b &&
        b.copyOfRange(4, 12).all { it.toInt() == 0 }
      if (mapped || nat64) return isHome(InetAddress.getByAddress(b.copyOfRange(12, 16)))
    }
    return false
  }
}
