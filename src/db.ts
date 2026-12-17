import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Platform = 'ios' | 'android';

export interface BuildRecord {
  id: string;
  platform: Platform;
  project: string | null;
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
  fileName: string;
  storedPath: string;
  fileSize: number;
  sha256: string;
  notes: string | null;
  passwordHash: string | null;
  maxDownloads: number | null;
  downloadCount: number;
  expiresAt: string | null;
  createdAt: string;
}

export interface CreateBuildInput {
  id: string;
  platform: Platform;
  project: string | null;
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
  fileName: string;
  storedPath: string;
  fileSize: number;
  sha256: string;
  notes: string | null;
  passwordHash: string | null;
  maxDownloads: number | null;
  expiresAt: string | null;
  createdAt?: string;
}

export interface ListBuildsFilter {
  platform?: Platform;
  project?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

interface BuildRow {
  id: string;
  platform: string;
  project: string | null;
  app_name: string;
  bundle_id: string;
  version: string;
  build_number: string | null;
  min_os_version: string | null;
  target_sdk: string | null;
  device_family: string | null;
  provisioning_type: string | null;
  provisioning_team: string | null;
  provisioning_devices_count: number | null;
  provisioning_expires_at: string | null;
  file_name: string;
  stored_path: string;
  file_size: number;
  sha256: string;
  notes: string | null;
  password_hash: string | null;
  max_downloads: number | null;
  download_count: number;
  expires_at: string | null;
  created_at: string;
}

function mapRow(row: BuildRow): BuildRecord {
  return {
    id: row.id,
    platform: row.platform as Platform,
    project: row.project,
    appName: row.app_name,
    bundleId: row.bundle_id,
    version: row.version,
    buildNumber: row.build_number,
    minOsVersion: row.min_os_version,
    targetSdk: row.target_sdk,
    deviceFamily: row.device_family,
    provisioningType: row.provisioning_type,
    provisioningTeam: row.provisioning_team,
    provisioningDevicesCount: row.provisioning_devices_count,
    provisioningExpiresAt: row.provisioning_expires_at,
    fileName: row.file_name,
    storedPath: row.stored_path,
    fileSize: row.file_size,
    sha256: row.sha256,
    notes: row.notes,
    passwordHash: row.password_hash,
    maxDownloads: row.max_downloads,
    downloadCount: row.download_count,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

export class BuildRepository {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS builds (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL CHECK (platform IN ('ios', 'android')),
        project TEXT,
        app_name TEXT NOT NULL,
        bundle_id TEXT NOT NULL,
        version TEXT NOT NULL,
        build_number TEXT,
        min_os_version TEXT,
        target_sdk TEXT,
        device_family TEXT,
        provisioning_type TEXT,
        provisioning_team TEXT,
        provisioning_devices_count INTEGER,
        provisioning_expires_at TEXT,
        file_name TEXT NOT NULL,
        stored_path TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        notes TEXT,
        password_hash TEXT,
        max_downloads INTEGER,
        download_count INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_builds_created_at ON builds(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_builds_project ON builds(project);
      CREATE INDEX IF NOT EXISTS idx_builds_expires_at ON builds(expires_at);
    `);
  }

  create(input: CreateBuildInput): BuildRecord {
    const createdAt = input.createdAt ?? new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO builds (
        id, platform, project, app_name, bundle_id, version, build_number,
        min_os_version, target_sdk, device_family,
        provisioning_type, provisioning_team, provisioning_devices_count, provisioning_expires_at,
        file_name, stored_path, file_size, sha256,
        notes, password_hash, max_downloads, download_count, expires_at, created_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, 0, ?, ?
      )
    `);

    stmt.run(
      input.id,
      input.platform,
      input.project,
      input.appName,
      input.bundleId,
      input.version,
      input.buildNumber,
      input.minOsVersion,
      input.targetSdk,
      input.deviceFamily,
      input.provisioningType,
      input.provisioningTeam,
      input.provisioningDevicesCount,
      input.provisioningExpiresAt,
      input.fileName,
      input.storedPath,
      input.fileSize,
      input.sha256,
      input.notes,
      input.passwordHash,
      input.maxDownloads,
      input.expiresAt,
      createdAt,
    );

    return this.findById(input.id)!;
  }

  findById(id: string): BuildRecord | null {
    const row = this.db
      .prepare('SELECT * FROM builds WHERE id = ?')
      .get(id) as BuildRow | undefined;
    return row ? mapRow(row) : null;
  }

  list(filter: ListBuildsFilter = {}): BuildRecord[] {
    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (filter.platform) {
      conditions.push('platform = ?');
      params.push(filter.platform);
    }

    if (filter.project) {
      conditions.push('project = ?');
      params.push(filter.project);
    }

    if (filter.search) {
      const pattern = `%${filter.search}%`;
      conditions.push('(app_name LIKE ? OR bundle_id LIKE ? OR project LIKE ? OR version LIKE ? OR notes LIKE ?)');
      params.push(pattern, pattern, pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(filter.limit ?? 100, 1), 500);
    const offset = Math.max(filter.offset ?? 0, 0);

    const rows = this.db
      .prepare(`SELECT * FROM builds ${whereClause} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as unknown as BuildRow[];

    return rows.map(mapRow);
  }

  listProjects(): string[] {
    const rows = this.db
      .prepare("SELECT DISTINCT project FROM builds WHERE project IS NOT NULL AND project != '' ORDER BY project ASC")
      .all() as unknown as Array<{ project: string }>;
    return rows.map((r) => r.project);
  }

  count(): number {
    const row = this.db.prepare('SELECT COUNT(*) as total FROM builds').get() as { total: number };
    return Number(row.total);
  }

  incrementDownloadCount(id: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE builds
         SET download_count = download_count + 1
         WHERE id = ?
           AND (max_downloads IS NULL OR download_count < max_downloads)`,
      )
      .run(id);
    return Number(result.changes) > 0;
  }

  delete(id: string): BuildRecord | null {
    const existing = this.findById(id);
    if (!existing) return null;
    this.db.prepare('DELETE FROM builds WHERE id = ?').run(id);
    return existing;
  }

  findExpired(nowIso = new Date().toISOString()): BuildRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM builds WHERE expires_at IS NOT NULL AND expires_at <= ?')
      .all(nowIso) as unknown as BuildRow[];
    return rows.map(mapRow);
  }

  close(): void {
    this.db.close();
  }
}

export function isBuildExpired(build: BuildRecord, now = new Date()): boolean {
  if (!build.expiresAt) return false;
  return new Date(build.expiresAt).getTime() <= now.getTime();
}

export function isBuildDownloadLimitReached(build: BuildRecord): boolean {
  return build.maxDownloads !== null && build.downloadCount >= build.maxDownloads;
}
