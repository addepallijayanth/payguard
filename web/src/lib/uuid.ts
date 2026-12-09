/**
 * RFC 4122 v4 UUID.
 *
 * `crypto.randomUUID()` only exists in secure contexts (HTTPS or localhost). PayGuard can also be
 * served over plain HTTP on hosts such as payguard.localtest.me, so fall back to
 * `crypto.getRandomValues()`, which is available everywhere.
 */
export function uuid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') {
    try {
      return c.randomUUID();
    } catch {
      // Insecure context in some browsers: fall through to the manual implementation.
    }
  }
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Short random identifier for demo device ids, e.g. `dev-7f3a9c`. */
export function randomDeviceId(): string {
  return `dev-${uuid().replace(/-/g, '').slice(0, 6)}`;
}
