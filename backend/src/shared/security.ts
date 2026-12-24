// Kiểm tra an toàn dùng chung: giới hạn tần suất, so sánh bí mật và xác thực URL bên ngoài.
import { createHash, timingSafeEqual } from 'node:crypto';
import dns from 'node:dns/promises';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import net from 'node:net';

// Giới hạn số lần trong một khoảng thời gian cho mỗi khoá (mã khách, IP). Trả false khi vượt mức.
export function rateLimiter(max: number, windowMs: number, maxKeys = 10_000) {
  if (!Number.isFinite(max) || max < 0) throw new RangeError('max must be a finite non-negative number');
  if (!Number.isFinite(windowMs) || windowMs <= 0)
    throw new RangeError('windowMs must be a finite positive number');
  if (!Number.isSafeInteger(maxKeys) || maxKeys < 1)
    throw new RangeError('maxKeys must be a positive safe integer');

  const hits = new Map<string, { n: number; until: number }>();
  const cleanupInterval = Math.min(windowMs, 30_000);
  let lastCleanup = Number.NEGATIVE_INFINITY;
  return (key: string, now = Date.now()) => {
    // Dọn định kỳ thay vì quét toàn bộ Map trên mọi request khi số key vượt ngưỡng.
    if (now - lastCleanup >= cleanupInterval) {
      for (const [k, v] of hits) if (v.until <= now) hits.delete(k);
      lastCleanup = now;
    }
    const h = hits.get(key);
    if (!h || h.until <= now) {
      if (h) hits.delete(key);
      // Chặn tăng bộ nhớ vô hạn khi client tạo vô số ID/IP khác nhau.
      if (hits.size >= maxKeys) return false;
      hits.set(key, { n: 1, until: now + windowMs });
      return max >= 1;
    }
    return ++h.n <= max;
  };
}

// Băm về độ dài cố định trước khi so sánh để không trả sớm theo độ dài token đầu vào.
export function safeEqual(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = createHash('sha256').update(a, 'utf8').digest();
  const y = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(x, y);
}

// YYYY-MM-DD và là ngày có thật (chặn 2026-02-31).
export function isIsoDate(value: unknown): value is string {
  const m = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!m) return false;
  const y = +m[1],
    mo = +m[2],
    d = +m[3],
    dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

const ipv4Reserved = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const;

const ipv6Reserved = [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const;

function ipv4ToNumber(ip: string): number | null {
  if (net.isIP(ip) !== 4) return null;
  const parts = ip.split('.').map(Number);
  return (((parts[0] * 256 + parts[1]) * 256 + parts[2]) * 256 + parts[3]) >>> 0;
}

function inIpv4Subnet(ip: number, subnet: string, prefix: number): boolean {
  const base = ipv4ToNumber(subnet);
  if (base === null) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ip & mask) === (base & mask);
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const value = ipv4ToNumber(ip);
  return value === null || ipv4Reserved.some(([subnet, prefix]) => inIpv4Subnet(value, subnet, prefix));
}

function ipv6ToBigInt(ip: string): bigint | null {
  let value = ip.toLowerCase().split('%')[0];
  if (value.includes('.')) {
    const lastColon = value.lastIndexOf(':');
    const ipv4 = ipv4ToNumber(value.slice(lastColon + 1));
    if (ipv4 === null) return null;
    const high = ((ipv4 >>> 16) & 0xffff).toString(16);
    const low = (ipv4 & 0xffff).toString(16);
    value = `${value.slice(0, lastColon)}:${high}:${low}`;
  }

  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;

  const groups = [...left, ...Array(missing).fill('0'), ...right];
  if (groups.length !== 8 || groups.some((part) => !/^[\da-f]{1,4}$/.test(part))) return null;
  return groups.reduce((result, part) => (result << 16n) | BigInt(`0x${part}`), 0n);
}

function inIpv6Subnet(ip: bigint, subnet: string, prefix: number): boolean {
  const base = ipv6ToBigInt(subnet);
  if (base === null) return false;
  const shift = 128n - BigInt(prefix);
  return (ip >> shift) === (base >> shift);
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, '');
  const version = net.isIP(clean);
  if (version === 4) return isPrivateOrReservedIpv4(clean);
  if (version !== 6) return true;

  const value = ipv6ToBigInt(clean);
  if (value === null) return true;

  // IPv4-mapped IPv6 phải chịu cùng quy tắc với IPv4 (ví dụ ::ffff:127.0.0.1).
  if ((value >> 32n) === 0xffffn) {
    const mapped = Number(value & 0xffffffffn);
    const mappedIp = [24, 16, 8, 0].map((shift) => (mapped >>> shift) & 255).join('.');
    return isPrivateOrReservedIpv4(mappedIp);
  }
  // IPv4-compatible IPv6 (::/96) đã lỗi thời và không phải địa chỉ đích công khai hợp lệ.
  if ((value >> 32n) === 0n) return true;

  return ipv6Reserved.some(([subnet, prefix]) => inIpv6Subnet(value, subnet, prefix));
}

// Chỉ tải file từ URL HTTPS công khai: chặn localhost, mạng nội bộ và mọi địa chỉ IP dành riêng (chống SSRF).
async function resolveSafeExternalUrl(rawUrl: string): Promise<{ url: URL; addresses: Array<{ address: string; family: number }> }> {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:') throw new Error('Only HTTPS attachment URLs are allowed');
  if (url.username || url.password) throw new Error('URLs with embedded credentials are not allowed');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host || host === 'localhost' || /\.(localhost|local|internal)$/.test(host))
    throw new Error('Local or internal hostnames are not allowed');

  const addresses = net.isIP(host)
    ? [{ address: host, family: net.isIP(host) }]
    : await dns.lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some((record) => isPrivateOrReservedIp(record.address)))
    throw new Error('Attachment URL resolved to a non-public IP address');
  return { url, addresses };
}

export async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  return (await resolveSafeExternalUrl(rawUrl)).url;
}

// Resolve one HTTP redirect without following it, pinning the socket to the public IP that was
// validated above. This is used for user-supplied Google Maps short links; fetch(url) would do a
// second DNS lookup and re-open a DNS-rebinding window.
export async function fetchSafeExternalRedirect(
  rawUrl: string,
  options: { maxBytes?: number; timeoutMs?: number; headers?: Record<string, string> } = {},
): Promise<{ statusCode: number; location: string | null; body: Buffer }> {
  const { url, addresses } = await resolveSafeExternalUrl(rawUrl);
  const pinned = addresses[0];
  const requestedMaxBytes = Number(options.maxBytes ?? 1024 * 1024);
  const requestedTimeoutMs = Number(options.timeoutMs ?? 8_000);
  const maxBytes = Number.isFinite(requestedMaxBytes)
    ? Math.max(1, Math.min(2 * 1024 * 1024, Math.floor(requestedMaxBytes)))
    : 1024 * 1024;
  const timeoutMs = Number.isFinite(requestedTimeoutMs)
    ? Math.max(1_000, Math.min(15_000, Math.floor(requestedTimeoutMs)))
    : 8_000;
  const agent = new https.Agent({
    keepAlive: false,
    lookup: (_hostname: string, lookupOptions: any, callback: any) => {
      if (lookupOptions?.all) callback(null, [{ address: pinned.address, family: pinned.family }]);
      else callback(null, pinned.address, pinned.family);
    },
  });

  try {
    return await new Promise<{ statusCode: number; location: string | null; body: Buffer }>((resolve, reject) => {
      const request = https.get(url, {
        agent,
        timeout: timeoutMs,
        headers: options.headers,
      }, (response) => {
        const chunks: Buffer[] = [];
        let total = 0;
        const statusCode = response.statusCode || 0;
        const location = typeof response.headers.location === 'string' ? response.headers.location : null;
        const declaredLength = Number(response.headers['content-length'] || 0);
        if (declaredLength > maxBytes) {
          response.destroy(new Error('External redirect response exceeds the allowed size'));
          reject(new Error('External redirect response exceeds the allowed size'));
          return;
        }
        response.on('data', (chunk: Buffer | string) => {
          const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += bytes.length;
          if (total > maxBytes) {
            response.destroy(new Error('External redirect response exceeds the allowed size'));
            reject(new Error('External redirect response exceeds the allowed size'));
            return;
          }
          chunks.push(bytes);
        });
        response.once('end', () => resolve({ statusCode, location, body: Buffer.concat(chunks, total) }));
        response.once('error', reject);
        response.resume();
      });
      request.once('timeout', () => request.destroy(new Error('External redirect request timed out')));
      request.once('error', reject);
    });
  } finally {
    agent.destroy();
  }
}

// Download using the exact public IP that was validated above. Ordinary fetch(url) performs a
// second DNS lookup and is vulnerable to DNS rebinding between validation and connection.
export async function fetchSafeExternalUrl(
  rawUrl: string,
  options: { maxBytes?: number; timeoutMs?: number } = {},
): Promise<{ data: Buffer; mime: string }> {
  const { url, addresses } = await resolveSafeExternalUrl(rawUrl);
  const pinned = addresses[0];
  const requestedMaxBytes = Number(options.maxBytes ?? 25 * 1024 * 1024);
  const requestedTimeoutMs = Number(options.timeoutMs ?? 30_000);
  const maxBytes = Number.isFinite(requestedMaxBytes)
    ? Math.max(1, Math.min(50 * 1024 * 1024, Math.floor(requestedMaxBytes)))
    : 25 * 1024 * 1024;
  const timeoutMs = Number.isFinite(requestedTimeoutMs)
    ? Math.max(1_000, Math.min(60_000, Math.floor(requestedTimeoutMs)))
    : 30_000;
  const agent = new https.Agent({
    keepAlive: false,
    lookup: (_hostname: string, lookupOptions: any, callback: any) => {
      if (lookupOptions?.all) callback(null, [{ address: pinned.address, family: pinned.family }]);
      else callback(null, pinned.address, pinned.family);
    },
  });

  try {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const request = https.get(url, { agent, timeout: timeoutMs }, resolve);
      request.once('timeout', () => request.destroy(new Error('External download timed out')));
      request.once('error', reject);
    });
    const statusCode = response.statusCode || 0;
    if (statusCode < 200 || statusCode >= 300) {
      response.resume();
      throw new Error(`External download returned HTTP ${statusCode}`);
    }
    const declaredLength = Number(response.headers['content-length'] || 0);
    if (declaredLength > maxBytes) {
      response.destroy();
      throw new Error('External download exceeds the allowed file size');
    }

    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of response) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += bytes.length;
      if (total > maxBytes) {
        response.destroy();
        throw new Error('External download exceeds the allowed file size');
      }
      chunks.push(bytes);
    }
    return {
      data: Buffer.concat(chunks, total),
      mime: String(response.headers['content-type'] || 'application/octet-stream').split(';')[0],
    };
  } finally {
    agent.destroy();
  }
}
