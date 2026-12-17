import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface AppConfig {
  host: string;
  port: number;
  publicUrl: string | null;
  adminToken: string;
  sessionSecret: string;
  dataDir: string;
  maxFileSizeBytes: number;
  defaultExpiryDays: number;
  appTitle: string;
  cleanupIntervalMs: number;
  isProduction: boolean;
}

function loadDotEnvIfPresent(): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    process.loadEnvFile(envPath);
  } catch {
    // Fallback parser if Node version lacks loadEnvFile
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function normalizePublicUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    throw new Error(`Invalid PUBLIC_URL: "${raw}". Expected a full URL like https://apps.example.com`);
  }
}

export function deriveSessionSecret(adminToken: string, explicitSecret?: string): string {
  if (explicitSecret && explicitSecret.trim().length >= 16) {
    return explicitSecret.trim();
  }
  return createHash('sha256')
    .update(`sharing-app-session-v1:${adminToken}`)
    .digest('hex');
}

export function loadConfig(): AppConfig {
  loadDotEnvIfPresent();

  const isProduction = process.env.NODE_ENV === 'production';
  const adminToken = (process.env.ADMIN_TOKEN ?? '').trim();

  if (!adminToken) {
    throw new Error(
      'ADMIN_TOKEN environment variable is required. Set it in .env or your environment (e.g. `openssl rand -hex 32`).',
    );
  }

  const maxFileSizeMb = parsePositiveInt(process.env.MAX_FILE_SIZE_MB, 512);

  return {
    host: process.env.HOST?.trim() || '0.0.0.0',
    port: parsePositiveInt(process.env.PORT, 3000),
    publicUrl: normalizePublicUrl(process.env.PUBLIC_URL),
    adminToken,
    sessionSecret: deriveSessionSecret(adminToken, process.env.SESSION_SECRET),
    dataDir: path.resolve(process.cwd(), process.env.DATA_DIR?.trim() || './data'),
    maxFileSizeBytes: maxFileSizeMb * 1024 * 1024,
    defaultExpiryDays: parseNonNegativeInt(process.env.DEFAULT_EXPIRY_DAYS, 30),
    appTitle: process.env.APP_TITLE?.trim() || 'AppShare',
    cleanupIntervalMs: 60 * 60 * 1000,
    isProduction,
  };
}
