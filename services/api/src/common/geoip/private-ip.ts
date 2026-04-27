/**
 * Returns true for private/loopback IPs (RFC 1918, link-local, loopback, IPv6 ::1).
 * GeoIP lookups skip these to avoid wasted external calls and quota spend.
 */
export function isPrivateIp(ip: string): boolean {
  if (!ip) return true;
  // Strip IPv6-mapped IPv4 prefix
  const normalized = ip.startsWith('::ffff:') ? ip.slice('::ffff:'.length) : ip;
  if (normalized === '::1' || normalized === '127.0.0.1') return true;
  const parts = normalized.split('.');
  if (parts.length !== 4) return false; // IPv6 non-loopback — treat as public
  const [a, b] = parts.map(Number);
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
  return false;
}
