import { isIP, isIPv4 } from 'node:net';

function cleanAddress(value: string | undefined): string {
  const address = value?.trim().replace(/%.*$/, '').replace(/^::ffff:(?=\d+\.)/i, '') ?? '';
  return isIP(address) ? address : '';
}

function isPrivateAddress(address: string): boolean {
  if (isIPv4(address)) {
    const [first = 0, second = 0] = address.split('.').map(Number);
    return (
      first === 10 ||
      first === 127 ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168)
    );
  }
  return address === '::1' || /^f[cd]/i.test(address) || /^fe[89ab]/i.test(address);
}

/**
 * The address a request really came from.
 *
 * Anyone can send an X-Forwarded-For header, and a proxy appends to what it was
 * given, so only the entries our own proxies added can be believed. Those are
 * the last ones. A request that reaches this server straight from the internet
 * went through no proxy of ours, so its header is ignored altogether.
 */
export function resolveClientIp(
  socketAddress: string | undefined,
  forwardedFor: string | undefined,
  trustedProxyHops: number,
): string {
  const peer = cleanAddress(socketAddress);
  if (!forwardedFor || trustedProxyHops < 1 || (peer && !isPrivateAddress(peer))) {
    return peer || 'unknown';
  }

  const hops = forwardedFor.split(',');
  const entry = hops[Math.max(0, hops.length - trustedProxyHops)];
  return cleanAddress(entry) || peer || 'unknown';
}

/** One home connection owns a whole IPv6 /64, so limits count the /64. */
export function clientKey(address: string): string {
  if (isIP(address) !== 6) return address;

  const [head = '', tail = ''] = address.toLowerCase().split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const groups = address.includes('::')
    ? [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end]
    : start;
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}
