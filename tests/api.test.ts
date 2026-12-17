import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp, type AppContext } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import { deriveSessionSecret } from '../src/config.js';
import { buildFakeApkBuffer, buildFakeIpaBuffer } from './helpers.js';

function buildMultipartPayload(
  fields: Record<string, string>,
  file?: { fieldName: string; fileName: string; contentType: string; content: Buffer },
): { payload: Buffer; contentType: string } {
  const boundary = '----AppShareTestBoundary7MA4YWxkTrZu0gW';
  const chunks: Buffer[] = [];

  for (const [key, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    );
  }

  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldName}"; filename="${file.fileName}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
        'utf8',
      ),
    );
    chunks.push(file.content);
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }

  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return {
    payload: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

describe('HTTP API & OTA distribution end-to-end', () => {
  const ADMIN_TOKEN = randomBytes(16).toString('hex');
  let tmpDir: string;
  let ctx: AppContext;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'appshare-e2e-'));
    const config: AppConfig = {
      host: '127.0.0.1',
      port: 0,
      publicUrl: 'https://apps.example.com',
      adminToken: ADMIN_TOKEN,
      sessionSecret: deriveSessionSecret(ADMIN_TOKEN),
      dataDir: tmpDir,
      maxFileSizeBytes: 10 * 1024 * 1024,
      defaultExpiryDays: 30,
      appTitle: 'AppShare',
      cleanupIntervalMs: 60_000,
      isProduction: false,
    };
    ctx = await createApp(config, { logger: false });
  });

  after(async () => {
    await ctx.app.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('serves health endpoint and protects admin endpoints', async () => {
    const health = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(health.statusCode, 200);
    const body = health.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.buildsCount, 0);

    const unauth = await ctx.app.inject({ method: 'GET', url: '/api/builds' });
    assert.equal(unauth.statusCode, 401);

    const loginPage = await ctx.app.inject({ method: 'GET', url: '/' });
    assert.equal(loginPage.statusCode, 200);
    assert.match(loginPage.body, /Token de administrador/);
  });

  it('authenticates admin via cookie login and rejects bad tokens', async () => {
    const bad = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { token: 'wrong' },
    });
    assert.equal(bad.statusCode, 401);

    const ok = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { token: ADMIN_TOKEN },
    });
    assert.equal(ok.statusCode, 200);
    const setCookie = ok.headers['set-cookie'];
    assert.ok(setCookie);
    const cookieHeader = (Array.isArray(setCookie) ? setCookie[0]! : setCookie).split(';')[0]!;

    const dashboard = await ctx.app.inject({
      method: 'GET',
      url: '/',
      headers: { cookie: cookieHeader },
    });
    assert.equal(dashboard.statusCode, 200);
    assert.match(dashboard.body, /Subir compilación/);
  });

  it('uploads an .ipa, generates manifest.plist, QR, and handles HEAD + Range OTA downloads', async () => {
    const ipaBuffer = buildFakeIpaBuffer({ binaryPlist: true, provisioning: 'adhoc' });
    const mp = buildMultipartPayload(
      { project: 'mobile-suite', notes: 'Release candidate 1' },
      {
        fieldName: 'file',
        fileName: 'DemoApp.ipa',
        contentType: 'application/octet-stream',
        content: ipaBuffer,
      },
    );

    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/builds',
      headers: {
        authorization: `Bearer ${ADMIN_TOKEN}`,
        'content-type': mp.contentType,
      },
      payload: mp.payload,
    });

    assert.equal(uploadRes.statusCode, 201);
    const { build } = uploadRes.json();
    assert.equal(build.platform, 'ios');
    assert.equal(build.project, 'mobile-suite');
    assert.equal(build.bundleId, 'com.example.demo');
    assert.equal(build.provisioning.type, 'Ad-Hoc');
    assert.equal(build.provisioning.devicesCount, 2);
    assert.equal(build.urls.share, `https://apps.example.com/b/${build.id}`);
    assert.match(build.urls.itmsServices, /^itms-services:\/\/\?action=download-manifest&url=/);

    // Public install page
    const pageRes = await ctx.app.inject({ method: 'GET', url: `/b/${build.id}` });
    assert.equal(pageRes.statusCode, 200);
    assert.equal(pageRes.headers['x-robots-tag'], 'noindex, nofollow');
    assert.match(pageRes.body, /itms-services:\/\/\?action=download-manifest/);
    assert.match(pageRes.body, /Release candidate 1/);
    assert.match(pageRes.body, /<svg /);

    // QR SVG endpoint
    const qrRes = await ctx.app.inject({ method: 'GET', url: `/b/${build.id}/qr.svg` });
    assert.equal(qrRes.statusCode, 200);
    assert.match(String(qrRes.headers['content-type']), /image\/svg\+xml/);

    // iOS manifest.plist
    const manifestRes = await ctx.app.inject({
      method: 'GET',
      url: `/b/${build.id}/manifest.plist`,
    });
    assert.equal(manifestRes.statusCode, 200);
    assert.match(String(manifestRes.headers['content-type']), /application\/xml/);
    assert.match(manifestRes.body, /<string>com\.example\.demo<\/string>/);
    assert.match(
      manifestRes.body,
      new RegExp(`<string>https://apps\\.example\\.com/b/${build.id}/download</string>`),
    );

    // HEAD probe must NOT increment downloadCount
    const headRes = await ctx.app.inject({ method: 'HEAD', url: `/b/${build.id}/download` });
    assert.equal(headRes.statusCode, 200);
    assert.equal(headRes.headers['accept-ranges'], 'bytes');
    assert.equal(Number(headRes.headers['content-length']), ipaBuffer.length);
    assert.equal(ctx.repo.findById(build.id)?.downloadCount, 0);

    // First byte-0 Range chunk increments downloadCount once
    const range1 = await ctx.app.inject({
      method: 'GET',
      url: `/b/${build.id}/download`,
      headers: { range: 'bytes=0-31' },
    });
    assert.equal(range1.statusCode, 206);
    assert.equal(range1.headers['content-range'], `bytes 0-31/${ipaBuffer.length}`);
    assert.deepEqual(range1.rawPayload, ipaBuffer.subarray(0, 32));
    assert.equal(ctx.repo.findById(build.id)?.downloadCount, 1);

    // Continuation Range chunk (> 0) must NOT double-count
    const range2 = await ctx.app.inject({
      method: 'GET',
      url: `/b/${build.id}/download`,
      headers: { range: 'bytes=32-63' },
    });
    assert.equal(range2.statusCode, 206);
    assert.deepEqual(range2.rawPayload, ipaBuffer.subarray(32, 64));
    assert.equal(ctx.repo.findById(build.id)?.downloadCount, 1);
  });

  it('enforces password protection with signed iOS manifest tokens and maxDownloads', async () => {
    const ipaBuffer = buildFakeIpaBuffer({ binaryPlist: false, appName: 'Private Beta' });
    const mp = buildMultipartPayload(
      {
        password: 'qa-secret-pass',
        maxDownloads: '1',
        notes: 'CONFIDENTIAL_NOTE_ONLY_AFTER_UNLOCK',
      },
      {
        fieldName: 'file',
        fileName: 'PrivateBeta.ipa',
        contentType: 'application/octet-stream',
        content: ipaBuffer,
      },
    );

    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/builds',
      headers: {
        authorization: `Bearer ${ADMIN_TOKEN}`,
        'content-type': mp.contentType,
      },
      payload: mp.payload,
    });
    assert.equal(uploadRes.statusCode, 201);
    const { build } = uploadRes.json();
    assert.equal(build.passwordProtected, true);
    assert.equal(build.urls.itmsServices, null);

    // Locked page does not leak private notes
    const lockedPage = await ctx.app.inject({ method: 'GET', url: `/b/${build.id}` });
    assert.equal(lockedPage.statusCode, 200);
    assert.match(lockedPage.body, /Enlace protegido con contraseña/);
    assert.doesNotMatch(lockedPage.body, /CONFIDENTIAL_NOTE_ONLY_AFTER_UNLOCK/);

    // Direct manifest/download without token is forbidden
    const unauthManifest = await ctx.app.inject({
      method: 'GET',
      url: `/b/${build.id}/manifest.plist`,
    });
    assert.equal(unauthManifest.statusCode, 403);

    const unauthDl = await ctx.app.inject({ method: 'GET', url: `/b/${build.id}/download` });
    assert.equal(unauthDl.statusCode, 403);

    // Wrong password rejected
    const badUnlock = await ctx.app.inject({
      method: 'POST',
      url: `/b/${build.id}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'password=wrong',
    });
    assert.equal(badUnlock.statusCode, 403);

    // Correct password unlocks via form redirect with signed token
    const goodUnlock = await ctx.app.inject({
      method: 'POST',
      url: `/b/${build.id}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'password=qa-secret-pass',
    });
    assert.equal(goodUnlock.statusCode, 302);
    const redirectLocation = String(goodUnlock.headers.location);
    const token = new URL(`https://apps.example.com${redirectLocation}`).searchParams.get('t');
    assert.ok(token);

    // Unlocked page shows private notes & tokenized manifest URL
    const unlockedPage = await ctx.app.inject({ method: 'GET', url: redirectLocation });
    assert.equal(unlockedPage.statusCode, 200);
    assert.match(unlockedPage.body, /CONFIDENTIAL_NOTE_ONLY_AFTER_UNLOCK/);

    // Manifest with token embeds token in .ipa download URL for iOS itunesstored
    const authManifest = await ctx.app.inject({
      method: 'GET',
      url: `/b/${build.id}/manifest.plist?t=${encodeURIComponent(token)}`,
    });
    assert.equal(authManifest.statusCode, 200);
    assert.match(authManifest.body, /\/download\?t=/);

    // First full download succeeds (1/1)
    const firstDl = await ctx.app.inject({
      method: 'GET',
      url: `/b/${build.id}/download?t=${encodeURIComponent(token)}`,
    });
    assert.equal(firstDl.statusCode, 200);
    assert.deepEqual(firstDl.rawPayload, ipaBuffer);

    // Second full download hits maxDownloads limit (410 Gone)
    const secondDl = await ctx.app.inject({
      method: 'GET',
      url: `/b/${build.id}/download?t=${encodeURIComponent(token)}`,
    });
    assert.equal(secondDl.statusCode, 410);
  });

  it('uploads an .apk, deletes builds cleanly from DB + disk, and purges expired builds', async () => {
    const apkBuffer = buildFakeApkBuffer({ useResourceLabel: true });
    const mp = buildMultipartPayload(
      { project: 'android-app' },
      {
        fieldName: 'file',
        fileName: 'DemoAndroid.apk',
        contentType: 'application/vnd.android.package-archive',
        content: apkBuffer,
      },
    );

    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/builds',
      headers: {
        authorization: `Bearer ${ADMIN_TOKEN}`,
        'content-type': mp.contentType,
      },
      payload: mp.payload,
    });
    assert.equal(uploadRes.statusCode, 201);
    const { build } = uploadRes.json();
    assert.equal(build.platform, 'android');
    assert.equal(build.appName, 'Demo Android');
    assert.equal(build.urls.manifest, null);

    const dlRes = await ctx.app.inject({ method: 'GET', url: `/b/${build.id}/download` });
    assert.equal(dlRes.statusCode, 200);
    assert.equal(dlRes.headers['content-type'], 'application/vnd.android.package-archive');
    assert.deepEqual(dlRes.rawPayload, apkBuffer);

    const storedRecord = ctx.repo.findById(build.id)!;
    await fs.access(storedRecord.storedPath);

    // Delete removes DB row AND file on disk
    const delRes = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/builds/${build.id}`,
      headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
    });
    assert.equal(delRes.statusCode, 200);
    assert.equal(ctx.repo.findById(build.id), null);
    await assert.rejects(() => fs.access(storedRecord.storedPath));

    // Create an already-expired build and verify runCleanup purges both DB & file
    const expiredFile = path.join(ctx.storage.buildsDir, 'expired12345.apk');
    await fs.writeFile(expiredFile, apkBuffer);
    ctx.repo.create({
      id: 'expired12345',
      platform: 'android',
      project: null,
      appName: 'Old App',
      bundleId: 'com.example.old',
      version: '0.9.0',
      buildNumber: '9',
      minOsVersion: '24',
      targetSdk: '34',
      deviceFamily: null,
      provisioningType: null,
      provisioningTeam: null,
      provisioningDevicesCount: null,
      provisioningExpiresAt: null,
      fileName: 'old.apk',
      storedPath: expiredFile,
      fileSize: apkBuffer.length,
      sha256: 'abc',
      notes: null,
      passwordHash: null,
      maxDownloads: null,
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });

    const cleanupRes = await ctx.runCleanup();
    assert.equal(cleanupRes.expiredRemoved, 1);
    assert.equal(ctx.repo.findById('expired12345'), null);
    await assert.rejects(() => fs.access(expiredFile));
  });
});
