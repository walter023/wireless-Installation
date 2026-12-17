import path from 'node:path';
import type { Platform } from '../db.js';
import { parseApkFile } from './apk.js';
import { parseIpaFile } from './ipa.js';
import { InvalidAppPackageError } from './zip.js';

export { InvalidAppPackageError };

export interface ParsedAppMetadata {
  platform: Platform;
  ext: '.ipa' | '.apk';
  appName: string;
  bundleId: string;
  version: string;
  buildNumber: string | null;
  minOsVersion: string | null;
  targetSdk: string | null;
  deviceFamily: string | null;
  provisioningType: string | null;
  provisioningTeam: string | null;
  provisioningDevicesCount: number | null;
  provisioningExpiresAt: string | null;
}

export function detectAppExtension(fileName: string): '.ipa' | '.apk' {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.ipa' || ext === '.apk') return ext;
  throw new InvalidAppPackageError('Unsupported file type. Only .ipa (iOS) and .apk (Android) files are allowed.');
}

export async function parseAppPackage(
  filePath: string,
  originalFileName: string,
): Promise<ParsedAppMetadata> {
  const ext = detectAppExtension(originalFileName);

  if (ext === '.ipa') {
    const ipa = await parseIpaFile(filePath, originalFileName);
    return {
      ...ipa,
      ext: '.ipa',
      targetSdk: null,
    };
  }

  const apk = await parseApkFile(filePath, originalFileName);
  return {
    ...apk,
    ext: '.apk',
    deviceFamily: null,
    provisioningType: null,
    provisioningTeam: null,
    provisioningDevicesCount: null,
    provisioningExpiresAt: null,
  };
}
