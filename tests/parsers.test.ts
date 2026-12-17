import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { InvalidAppPackageError, parseAppPackage } from '../src/parsers/index.js';
import { buildFakeApkBuffer, buildFakeIpaBuffer, buildZipBuffer } from './helpers.js';

describe('App package parsers (.ipa & .apk)', () => {
  let tmpDir: string;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'appshare-parsers-'));
  });

  after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('parses an .ipa with XML Info.plist and Ad-Hoc mobileprovision', async () => {
    const ipaPath = path.join(tmpDir, 'xml.ipa');
    await fs.writeFile(ipaPath, buildFakeIpaBuffer({ binaryPlist: false, provisioning: 'adhoc' }));

    const meta = await parseAppPackage(ipaPath, 'Demo.ipa');
    assert.equal(meta.platform, 'ios');
    assert.equal(meta.ext, '.ipa');
    assert.equal(meta.appName, 'Demo iOS');
    assert.equal(meta.bundleId, 'com.example.demo');
    assert.equal(meta.version, '2.1.0');
    assert.equal(meta.buildNumber, '84');
    assert.equal(meta.minOsVersion, '15.0');
    assert.equal(meta.deviceFamily, 'iPhone & iPad');
    assert.equal(meta.provisioningType, 'Ad-Hoc');
    assert.equal(meta.provisioningTeam, 'Example Studio');
    assert.equal(meta.provisioningDevicesCount, 2);
    assert.equal(meta.provisioningExpiresAt, '2028-06-01T00:00:00.000Z');
  });

  it('parses an .ipa with binary bplist00 Info.plist and Enterprise profile', async () => {
    const ipaPath = path.join(tmpDir, 'binary.ipa');
    await fs.writeFile(
      ipaPath,
      buildFakeIpaBuffer({
        binaryPlist: true,
        provisioning: 'enterprise',
        appName: 'Enterprise Beta',
        bundleId: 'com.acme.enterprise',
        version: '3.0.0',
        buildNumber: '120',
      }),
    );

    const meta = await parseAppPackage(ipaPath, 'Enterprise.ipa');
    assert.equal(meta.platform, 'ios');
    assert.equal(meta.appName, 'Enterprise Beta');
    assert.equal(meta.bundleId, 'com.acme.enterprise');
    assert.equal(meta.version, '3.0.0');
    assert.equal(meta.buildNumber, '120');
    assert.equal(meta.minOsVersion, '16.0');
    assert.equal(meta.deviceFamily, 'iPhone & iPad');
    assert.equal(meta.provisioningType, 'Enterprise');
    assert.equal(meta.provisioningDevicesCount, null);
  });

  it('parses an .apk with inline AndroidManifest.xml binary attributes', async () => {
    const apkPath = path.join(tmpDir, 'inline.apk');
    await fs.writeFile(apkPath, buildFakeApkBuffer({ useResourceLabel: false }));

    const meta = await parseAppPackage(apkPath, 'app-release.apk');
    assert.equal(meta.platform, 'android');
    assert.equal(meta.ext, '.apk');
    assert.equal(meta.appName, 'Demo Android');
    assert.equal(meta.bundleId, 'com.example.android');
    assert.equal(meta.version, '1.4.2');
    assert.equal(meta.buildNumber, '42');
    assert.equal(meta.minOsVersion, '24');
    assert.equal(meta.targetSdk, '35');
  });

  it('parses an .apk resolving @string/app_name from resources.arsc', async () => {
    const apkPath = path.join(tmpDir, 'arsc.apk');
    await fs.writeFile(
      apkPath,
      buildFakeApkBuffer({
        appName: 'Resolved Demo App',
        packageName: 'com.example.arsc',
        versionName: '2.5.1',
        versionCode: 99,
        useResourceLabel: true,
      }),
    );

    const meta = await parseAppPackage(apkPath, 'release.apk');
    assert.equal(meta.platform, 'android');
    assert.equal(meta.appName, 'Resolved Demo App');
    assert.equal(meta.bundleId, 'com.example.arsc');
    assert.equal(meta.version, '2.5.1');
    assert.equal(meta.buildNumber, '99');
  });

  it('rejects unsupported extensions and malformed packages', async () => {
    const fakePath = path.join(tmpDir, 'bad.ipa');
    await fs.writeFile(fakePath, buildZipBuffer([{ name: 'README.txt', content: 'not an app' }]));

    await assert.rejects(
      () => parseAppPackage(fakePath, 'malware.exe'),
      InvalidAppPackageError,
    );

    await assert.rejects(
      () => parseAppPackage(fakePath, 'broken.ipa'),
      InvalidAppPackageError,
    );

    await assert.rejects(
      () => parseAppPackage(fakePath, 'broken.apk'),
      InvalidAppPackageError,
    );
  });
});
