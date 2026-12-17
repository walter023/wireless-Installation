import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const ADMIN_COOKIE_PREFIX = 'admin';

export function generateBuildId(length = 12): string {
  const bytes = randomBytes(length * 2);
  let id = '';
  for (let i = 0; i < bytes.length && id.length < length; i++) {
    const byte = bytes[i]!;
    // Reject values >= 232 to avoid modulo bias (58 * 4 = 232)
    if (byte < 232) {
      id += ALPHABET[byte % ALPHABET.length]!;
    }
  }
  while (id.length < length) {
    id += ALPHABET[randomBytes(1)[0]! % ALPHABET.length]!;
  }
  return id;
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = createHash('sha256').update(a, 'utf8').digest();
  const hashB = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(hashA, hashB);
}

export function verifyAdminToken(provided: string | undefined | null, expected: string): boolean {
  if (!provided || !expected) return false;
  return timingSafeStringEqual(provided.trim(), expected);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

function hmacSign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('base64url');
}

export function signAdminSession(secret: string, ttlSeconds = 7 * 24 * 60 * 60): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${ADMIN_COOKIE_PREFIX}.${exp}`;
  const sig = hmacSign(payload, secret);
  return `${payload}.${sig}`;
}

export function verifyAdminSession(cookieValue: string | undefined | null, secret: string): boolean {
  if (!cookieValue) return false;
  const parts = cookieValue.split('.');
  if (parts.length !== 3) return false;
  const [prefix, expStr, sig] = parts;
  if (prefix !== ADMIN_COOKIE_PREFIX || !expStr || !sig) return false;
  const exp = Number.parseInt(expStr, 10);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) return false;

  const expectedSig = hmacSign(`${prefix}.${expStr}`, secret);
  return timingSafeStringEqual(sig, expectedSig);
}

/**
 * Short-lived HMAC token bound to a specific build ID.
 * Required for password-protected iOS OTA installs because iOS's background
 * `itunesstored` daemon does NOT send Safari session cookies when fetching
 * manifest.plist or the .ipa binary.
 */
export function signDownloadToken(buildId: string, secret: string, ttlSeconds = 30 * 60): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `dl.${buildId}.${exp}`;
  const sig = hmacSign(payload, secret);
  return `${exp}.${sig}`;
}

export function verifyDownloadToken(
  token: string | undefined | null,
  buildId: string,
  secret: string,
): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [expStr, sig] = parts;
  if (!expStr || !sig) return false;
  const exp = Number.parseInt(expStr, 10);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) return false;

  const expectedSig = hmacSign(`dl.${buildId}.${expStr}`, secret);
  return timingSafeStringEqual(sig, expectedSig);
}
