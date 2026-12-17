import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppConfig } from '../config.js';
import {
  type BuildRepository,
  isBuildDownloadLimitReached,
  isBuildExpired,
  type Platform,
} from '../db.js';
import {
  ADMIN_SESSION_COOKIE,
  getBaseUrl,
  isAdminRequest,
  isSecureRequest,
  serializeBuild,
} from '../http.js';
import { buildItmsServicesUrl } from '../ota.js';
import { detectAppExtension, InvalidAppPackageError, parseAppPackage } from '../parsers/index.js';
import {
  generateBuildId,
  hashPassword,
  signAdminSession,
  signDownloadToken,
  verifyAdminToken,
  verifyPassword,
} from '../security.js';
import {
  commitTempFile,
  FileTooLargeError,
  getDirectorySizeBytes,
  safeUnlink,
  type StorageDirs,
  streamToTempFile,
} from '../storage.js';

export interface ApiRouteDeps {
  config: AppConfig;
  repo: BuildRepository;
  storage: StorageDirs;
}

function parseOptionalInt(raw: string | undefined): number | null {
  if (!raw || !raw.trim()) return null;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) ? n : null;
}

export async function registerApiRoutes(
  app: FastifyInstance,
  deps: ApiRouteDeps,
): Promise<void> {
  const { config, repo, storage } = deps;

  const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!isAdminRequest(req, config)) {
      return reply.code(401).send({ error: 'Unauthorized. Provide a valid admin token.' });
    }
  };

  app.get('/api/health', async () => {
    const diskUsageBytes = await getDirectorySizeBytes(storage.buildsDir);
    return {
      status: 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
      buildsCount: repo.count(),
      diskUsageBytes,
      maxFileSizeBytes: config.maxFileSizeBytes,
    };
  });

  app.get('/api/auth/me', async (req) => {
    return { authenticated: isAdminRequest(req, config) };
  });

  app.post<{ Body: { token?: string } }>('/api/auth/login', async (req, reply) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    if (!verifyAdminToken(token, config.adminToken)) {
      return reply.code(401).send({ error: 'Invalid admin token.' });
    }

    const sessionValue = signAdminSession(config.sessionSecret);
    reply.setCookie(ADMIN_SESSION_COOKIE, sessionValue, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
      secure: isSecureRequest(req, config),
    });

    return { authenticated: true };
  });

  app.post('/api/auth/logout', async (_req, reply) => {
    reply.clearCookie(ADMIN_SESSION_COOKIE, { path: '/' });
    return { authenticated: false };
  });

  app.get<{
    Querystring: { platform?: string; project?: string; q?: string; limit?: string; offset?: string };
  }>('/api/builds', { preHandler: requireAdmin }, async (req) => {
    const platform =
      req.query.platform === 'ios' || req.query.platform === 'android'
        ? (req.query.platform as Platform)
        : undefined;
    const project = req.query.project?.trim() || undefined;
    const search = req.query.q?.trim() || undefined;
    const limit = parseOptionalInt(req.query.limit) ?? 100;
    const offset = parseOptionalInt(req.query.offset) ?? 0;

    const baseUrl = getBaseUrl(req, config);
    const builds = repo
      .list({ platform, project, search, limit, offset })
      .map((b) => serializeBuild(b, baseUrl));

    return {
      builds,
      projects: repo.listProjects(),
      total: repo.count(),
    };
  });

  app.get<{ Params: { id: string } }>(
    '/api/builds/:id',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const build = repo.findById(req.params.id);
      if (!build) {
        return reply.code(404).send({ error: 'Build not found.' });
      }
      return { build: serializeBuild(build, getBaseUrl(req, config)) };
    },
  );

  app.post('/api/builds', { preHandler: requireAdmin }, async (req, reply) => {
    if (!req.isMultipart()) {
      return reply.code(400).send({ error: 'Expected multipart/form-data upload.' });
    }

    const fields: Record<string, string> = {};
    let tmpPath: string | null = null;
    let fileSize = 0;
    let sha256 = '';
    let originalFileName = '';

    try {
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (part.fieldname !== 'file' || tmpPath !== null) {
            part.file.resume();
            continue;
          }

          originalFileName = path.basename(part.filename || '').trim();
          if (!originalFileName) {
            part.file.resume();
            throw new InvalidAppPackageError('Uploaded file has no filename.');
          }

          // Validate extension early before writing large non-app payloads
          try {
            detectAppExtension(originalFileName);
          } catch (err) {
            part.file.resume();
            throw err;
          }

          const streamed = await streamToTempFile(
            part.file,
            storage.tmpDir,
            config.maxFileSizeBytes,
          );
          tmpPath = streamed.tmpPath;
          fileSize = streamed.size;
          sha256 = streamed.sha256;
        } else {
          const val = typeof part.value === 'string' ? part.value : String(part.value ?? '');
          fields[part.fieldname] = val.trim();
        }
      }

      if (!tmpPath || fileSize === 0) {
        await safeUnlink(tmpPath);
        return reply.code(400).send({ error: 'Missing or empty "file" field (.ipa or .apk).' });
      }

      const metadata = await parseAppPackage(tmpPath, originalFileName);

      const project = fields.project ? fields.project.slice(0, 80) : null;
      const notes = fields.notes ? fields.notes.slice(0, 4000) : null;
      const passwordHash = fields.password ? hashPassword(fields.password) : null;

      const rawExpiry = fields.expiresInDays;
      let expiryDays = config.defaultExpiryDays;
      if (rawExpiry !== undefined && rawExpiry !== '') {
        const parsed = parseOptionalInt(rawExpiry);
        if (parsed === null || parsed < 0 || parsed > 3650) {
          throw new InvalidAppPackageError('expiresInDays must be an integer between 0 and 3650.');
        }
        expiryDays = parsed;
      }

      const expiresAt =
        expiryDays > 0
          ? new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000).toISOString()
          : null;

      let maxDownloads: number | null = null;
      if (fields.maxDownloads !== undefined && fields.maxDownloads !== '') {
        const parsed = parseOptionalInt(fields.maxDownloads);
        if (parsed === null || parsed < 0) {
          throw new InvalidAppPackageError('maxDownloads must be a positive integer (or empty for unlimited).');
        }
        maxDownloads = parsed > 0 ? parsed : null;
      }

      const id = generateBuildId(12);
      const storedPath = await commitTempFile(tmpPath, storage.buildsDir, id, metadata.ext);
      tmpPath = null;

      const created = repo.create({
        id,
        platform: metadata.platform,
        project,
        appName: metadata.appName,
        bundleId: metadata.bundleId,
        version: metadata.version,
        buildNumber: metadata.buildNumber,
        minOsVersion: metadata.minOsVersion,
        targetSdk: metadata.targetSdk,
        deviceFamily: metadata.deviceFamily,
        provisioningType: metadata.provisioningType,
        provisioningTeam: metadata.provisioningTeam,
        provisioningDevicesCount: metadata.provisioningDevicesCount,
        provisioningExpiresAt: metadata.provisioningExpiresAt,
        fileName: originalFileName,
        storedPath,
        fileSize,
        sha256,
        notes,
        passwordHash,
        maxDownloads,
        expiresAt,
      });

      return reply.code(201).send({
        build: serializeBuild(created, getBaseUrl(req, config)),
      });
    } catch (err) {
      await safeUnlink(tmpPath);

      if (err instanceof FileTooLargeError) {
        return reply.code(413).send({ error: err.message });
      }
      if (err instanceof InvalidAppPackageError) {
        return reply.code(400).send({ error: err.message });
      }

      const fastifyErr = err as { code?: string; statusCode?: number; message?: string };
      if (fastifyErr.code === 'FST_REQ_FILE_TOO_LARGE') {
        return reply.code(413).send({
          error: `File exceeds maximum allowed size of ${Math.round(config.maxFileSizeBytes / (1024 * 1024))} MB.`,
        });
      }

      req.log.error(err, 'Failed to upload build');
      return reply.code(500).send({ error: 'Unexpected error while processing uploaded build.' });
    }
  });

  app.delete<{ Params: { id: string } }>(
    '/api/builds/:id',
    { preHandler: requireAdmin },
    async (req, reply) => {
      const deleted = repo.delete(req.params.id);
      if (!deleted) {
        return reply.code(404).send({ error: 'Build not found.' });
      }
      await safeUnlink(deleted.storedPath);
      return { deleted: true, id: deleted.id };
    },
  );

  app.post<{ Params: { id: string }; Body: { password?: string } }>(
    '/api/builds/:id/unlock',
    async (req, reply) => {
      const build = repo.findById(req.params.id);
      if (!build) {
        return reply.code(404).send({ error: 'Build not found.' });
      }
      if (isBuildExpired(build)) {
        return reply.code(410).send({ error: 'This build link has expired.' });
      }
      if (isBuildDownloadLimitReached(build)) {
        return reply.code(410).send({ error: 'Download limit reached for this build.' });
      }

      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (build.passwordHash && !verifyPassword(password, build.passwordHash)) {
        return reply.code(403).send({ error: 'Incorrect password.' });
      }

      const token = build.passwordHash ? signDownloadToken(build.id, config.sessionSecret) : null;
      const baseUrl = getBaseUrl(req, config);
      const query = token ? `?t=${encodeURIComponent(token)}` : '';
      const downloadUrl = `${baseUrl}/b/${build.id}/download${query}`;
      const manifestUrl =
        build.platform === 'ios' ? `${baseUrl}/b/${build.id}/manifest.plist${query}` : null;

      return {
        unlocked: true,
        token,
        downloadUrl,
        manifestUrl,
        itmsServicesUrl: manifestUrl ? buildItmsServicesUrl(manifestUrl) : null,
      };
    },
  );
}
