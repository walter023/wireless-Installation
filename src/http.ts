import type { FastifyRequest } from 'fastify';
import type { AppConfig } from './config.js';
import { type BuildRecord, isBuildDownloadLimitReached, isBuildExpired } from './db.js';
import { buildItmsServicesUrl } from './ota.js';
import { verifyAdminSession, verifyAdminToken } from './security.js';

export const ADMIN_SESSION_COOKIE = 'appshare_admin';

export function isAdminRequest(req: FastifyRequest, config: AppConfig): boolean {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (verifyAdminToken(token, config.adminToken)) return true;
  }

  const tokenHeader = req.headers['x-admin-token'];
  if (typeof tokenHeader === 'string' && verifyAdminToken(tokenHeader, config.adminToken)) {
    return true;
  }

  const cookieVal = req.cookies?.[ADMIN_SESSION_COOKIE];
  if (verifyAdminSession(cookieVal, config.sessionSecret)) {
    return true;
  }

  return false;
}

export function isSecureRequest(req: FastifyRequest, config: AppConfig): boolean {
  if (config.publicUrl?.startsWith('https://')) return true;
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    const first = forwardedProto.split(',')[0]?.trim().toLowerCase();
    if (first === 'https') return true;
  }
  return req.protocol === 'https';
}

export function getBaseUrl(req: FastifyRequest, config: AppConfig): string {
  if (config.publicUrl) return config.publicUrl;

  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto =
    typeof forwardedProto === 'string'
      ? forwardedProto.split(',')[0]?.trim() || req.protocol || 'http'
      : req.protocol || 'http';

  const forwardedHost = req.headers['x-forwarded-host'];
  const host =
    typeof forwardedHost === 'string'
      ? forwardedHost.split(',')[0]?.trim() || req.headers.host || `localhost:${config.port}`
      : req.headers.host || `localhost:${config.port}`;

  return `${proto}://${host}`;
}

export interface SerializedBuild {
  id: string;
  platform: 'ios' | 'android';
  project: string | null;
  appName: string;
  bundleId: string;
  version: string;
  buildNumber: string | null;
  minOsVersion: string | null;
  targetSdk: string | null;
  deviceFamily: string | null;
  provisioning: {
    type: string | null;
    team: string | null;
    devicesCount: number | null;
    expiresAt: string | null;
  } | null;
  fileName: string;
  fileSize: number;
  sha256: string;
  notes: string | null;
  passwordProtected: boolean;
  maxDownloads: number | null;
  downloadCount: number;
  expiresAt: string | null;
  expired: boolean;
  downloadLimitReached: boolean;
  createdAt: string;
  urls: {
    share: string;
    qr: string;
    download: string;
    manifest: string | null;
    itmsServices: string | null;
  };
}

export function serializeBuild(build: BuildRecord, baseUrl: string): SerializedBuild {
  const shareUrl = `${baseUrl}/b/${build.id}`;
  const qrUrl = `${baseUrl}/b/${build.id}/qr.svg`;
  const downloadUrl = `${baseUrl}/b/${build.id}/download`;
  const manifestUrl = build.platform === 'ios' ? `${baseUrl}/b/${build.id}/manifest.plist` : null;
  const passwordProtected = Boolean(build.passwordHash);

  return {
    id: build.id,
    platform: build.platform,
    project: build.project,
    appName: build.appName,
    bundleId: build.bundleId,
    version: build.version,
    buildNumber: build.buildNumber,
    minOsVersion: build.minOsVersion,
    targetSdk: build.targetSdk,
    deviceFamily: build.deviceFamily,
    provisioning:
      build.platform === 'ios'
        ? {
            type: build.provisioningType,
            team: build.provisioningTeam,
            devicesCount: build.provisioningDevicesCount,
            expiresAt: build.provisioningExpiresAt,
          }
        : null,
    fileName: build.fileName,
    fileSize: build.fileSize,
    sha256: build.sha256,
    notes: build.notes,
    passwordProtected,
    maxDownloads: build.maxDownloads,
    downloadCount: build.downloadCount,
    expiresAt: build.expiresAt,
    expired: isBuildExpired(build),
    downloadLimitReached: isBuildDownloadLimitReached(build),
    createdAt: build.createdAt,
    urls: {
      share: shareUrl,
      qr: qrUrl,
      download: downloadUrl,
      manifest: manifestUrl,
      itmsServices: manifestUrl && !passwordProtected ? buildItmsServicesUrl(manifestUrl) : null,
    },
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
}
