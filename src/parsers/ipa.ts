import path from 'node:path';
import bplistParser from 'bplist-parser';
import plist from 'plist';
import { extractZipEntries, InvalidAppPackageError } from './zip.js';

export interface ParsedIpaMetadata {
  platform: 'ios';
  appName: string;
  bundleId: string;
  version: string;
  buildNumber: string | null;
  minOsVersion: string | null;
  deviceFamily: string | null;
  provisioningType: string | null;
  provisioningTeam: string | null;
  provisioningDevicesCount: number | null;
  provisioningExpiresAt: string | null;
}

type PlistDict = Record<string, unknown>;

function parsePlistBuffer(buffer: Buffer): PlistDict {
  const isBinary = buffer.length >= 6 && buffer.subarray(0, 6).toString('ascii') === 'bplist';
  let parsed: unknown;

  if (isBinary) {
    const items = bplistParser.parseBuffer(buffer);
    parsed = items[0];
  } else {
    parsed = plist.parse(buffer.toString('utf8'));
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new InvalidAppPackageError('Info.plist does not contain a valid property list dictionary.');
  }
  return parsed as PlistDict;
}

function asNonEmptyString(val: unknown): string | null {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return String(val);
  }
  return null;
}

function formatDeviceFamily(raw: unknown): string | null {
  if (!Array.isArray(raw)) return null;
  const set = new Set(raw.map((v) => Number(v)));
  const hasIphone = set.has(1);
  const hasIpad = set.has(2);
  if (hasIphone && hasIpad) return 'iPhone & iPad';
  if (hasIphone) return 'iPhone';
  if (hasIpad) return 'iPad';
  return null;
}

interface ProvisioningInfo {
  provisioningType: string | null;
  provisioningTeam: string | null;
  provisioningDevicesCount: number | null;
  provisioningExpiresAt: string | null;
}

function parseMobileProvision(buffer: Buffer | undefined): ProvisioningInfo {
  const empty: ProvisioningInfo = {
    provisioningType: null,
    provisioningTeam: null,
    provisioningDevicesCount: null,
    provisioningExpiresAt: null,
  };
  if (!buffer) return empty;

  try {
    const latin = buffer.toString('latin1');
    const startIdx = latin.indexOf('<?xml');
    const plistStart = startIdx !== -1 ? startIdx : latin.indexOf('<plist');
    const endTag = '</plist>';
    const endIdx = latin.indexOf(endTag, Math.max(0, plistStart));
    if (plistStart === -1 || endIdx === -1) return empty;

    const xmlChunk = buffer.subarray(plistStart, endIdx + endTag.length).toString('utf8');
    const dict = plist.parse(xmlChunk) as PlistDict;
    if (!dict || typeof dict !== 'object') return empty;

    const entitlements =
      dict.Entitlements && typeof dict.Entitlements === 'object'
        ? (dict.Entitlements as PlistDict)
        : {};
    const provisionedDevices = Array.isArray(dict.ProvisionedDevices)
      ? dict.ProvisionedDevices
      : null;

    let provisioningType: string;
    if (dict.ProvisionsAllDevices === true) {
      provisioningType = 'Enterprise';
    } else if (provisionedDevices) {
      provisioningType = entitlements['get-task-allow'] === true ? 'Development' : 'Ad-Hoc';
    } else {
      provisioningType = 'App Store';
    }

    const exp = dict.ExpirationDate;
    const provisioningExpiresAt =
      exp instanceof Date && !Number.isNaN(exp.getTime()) ? exp.toISOString() : null;

    return {
      provisioningType,
      provisioningTeam: asNonEmptyString(dict.TeamName),
      provisioningDevicesCount: provisionedDevices ? provisionedDevices.length : null,
      provisioningExpiresAt,
    };
  } catch {
    return empty;
  }
}

export async function parseIpaFile(
  filePath: string,
  originalFileName: string,
): Promise<ParsedIpaMetadata> {
  const entries = await extractZipEntries(filePath, [
    {
      key: 'infoPlist',
      test: (name) => /^Payload\/[^/]+\.app\/Info\.plist$/i.test(name),
      maxBytes: 8 * 1024 * 1024,
    },
    {
      key: 'mobileprovision',
      test: (name) => /^Payload\/[^/]+\.app\/embedded\.mobileprovision$/i.test(name),
      maxBytes: 8 * 1024 * 1024,
    },
  ]);

  const infoBuf = entries.get('infoPlist');
  if (!infoBuf) {
    throw new InvalidAppPackageError(
      'Invalid .ipa file: could not find Payload/<App>.app/Info.plist.',
    );
  }

  const info = parsePlistBuffer(infoBuf);
  const bundleId = asNonEmptyString(info.CFBundleIdentifier);
  if (!bundleId) {
    throw new InvalidAppPackageError('Invalid .ipa file: Info.plist is missing CFBundleIdentifier.');
  }

  const fallbackName = path.basename(originalFileName, path.extname(originalFileName)) || bundleId;
  const appName =
    asNonEmptyString(info.CFBundleDisplayName) ??
    asNonEmptyString(info.CFBundleName) ??
    fallbackName;

  const shortVersion = asNonEmptyString(info.CFBundleShortVersionString);
  const bundleVersion = asNonEmptyString(info.CFBundleVersion);
  const version = shortVersion ?? bundleVersion ?? '1.0';
  const buildNumber = bundleVersion && bundleVersion !== version ? bundleVersion : bundleVersion;

  const provisioning = parseMobileProvision(entries.get('mobileprovision'));

  return {
    platform: 'ios',
    appName,
    bundleId,
    version,
    buildNumber,
    minOsVersion: asNonEmptyString(info.MinimumOSVersion),
    deviceFamily: formatDeviceFamily(info.UIDeviceFamily),
    ...provisioning,
  };
}
