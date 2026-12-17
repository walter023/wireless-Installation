import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  generateBuildId,
  hashPassword,
  signAdminSession,
  signDownloadToken,
  verifyAdminSession,
  verifyAdminToken,
  verifyDownloadToken,
  verifyPassword,
} from '../src/security.js';

describe('Security helpers', () => {
  it('generates URL-safe unique build IDs', () => {
    const ids = new Set(Array.from({ length: 100 }, () => generateBuildId(12)));
    assert.equal(ids.size, 100);
    for (const id of ids) {
      assert.match(id, /^[A-Za-z0-9]{12}$/);
    }
  });

  it('verifies admin tokens safely', () => {
    const token = randomBytes(16).toString('hex');
    assert.equal(verifyAdminToken(token, token), true);
    assert.equal(verifyAdminToken(`${token.slice(0, -1)}x`, token), false);
    assert.equal(verifyAdminToken('short', token), false);
    assert.equal(verifyAdminToken('', token), false);
  });

  it('hashes and verifies build passwords with scrypt', () => {
    const sample = randomBytes(8).toString('hex');
    const hash1 = hashPassword(sample);
    const hash2 = hashPassword(sample);
    assert.notEqual(hash1, hash2); // unique random salt per hash
    assert.equal(verifyPassword(sample, hash1), true);
    assert.equal(verifyPassword('other-value', hash1), false);
    assert.equal(verifyPassword(sample, 'corrupted'), false);
  });

  it('signs and verifies admin session cookies with expiration', () => {
    const secret = randomBytes(24).toString('hex');
    const otherSecret = randomBytes(24).toString('hex');
    const validCookie = signAdminSession(secret, 60);
    assert.equal(verifyAdminSession(validCookie, secret), true);
    assert.equal(verifyAdminSession(validCookie, otherSecret), false);
    assert.equal(verifyAdminSession(`${validCookie}x`, secret), false);

    const expiredCookie = signAdminSession(secret, -5);
    assert.equal(verifyAdminSession(expiredCookie, secret), false);
  });

  it('scopes HMAC download tokens strictly to a single buildId', () => {
    const secret = randomBytes(24).toString('hex');
    const otherSecret = randomBytes(24).toString('hex');
    const token = signDownloadToken('buildA123456', secret, 60);
    assert.equal(verifyDownloadToken(token, 'buildA123456', secret), true);
    assert.equal(verifyDownloadToken(token, 'buildB999999', secret), false);
    assert.equal(verifyDownloadToken(token, 'buildA123456', otherSecret), false);

    const expired = signDownloadToken('buildA123456', secret, -10);
    assert.equal(verifyDownloadToken(expired, 'buildA123456', secret), false);
  });
});
