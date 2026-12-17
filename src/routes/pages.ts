import fs from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import QRCode from 'qrcode';
import type { AppConfig } from '../config.js';
import {
  type BuildRecord,
  type BuildRepository,
  isBuildDownloadLimitReached,
  isBuildExpired,
} from '../db.js';
import { getBaseUrl, isAdminRequest, isSecureRequest } from '../http.js';
import { buildIosManifestPlist, buildItmsServicesUrl } from '../ota.js';
import { signDownloadToken, verifyDownloadToken, verifyPassword } from '../security.js';
import {
  getDirectorySizeBytes,
  parseByteRange,
  sanitizeDownloadFilename,
  sendBinaryFileWithRange,
  type StorageDirs,
} from '../storage.js';
import { renderDashboardPage, renderLoginPage } from '../views/dashboard.js';
import {
  renderInstallPage,
  renderPasswordGatePage,
  renderStatusPage,
} from '../views/install.js';

export interface PageRouteDeps {
  config: AppConfig;
  repo: BuildRepository;
  storage: StorageDirs;
}

function setPrivateHtmlHeaders(reply: FastifyReply): void {
  reply.header('Content-Type', 'text/html; charset=utf-8');
  reply.header('Cache-Control', 'private, no-store');
  reply.header('X-Robots-Tag', 'noindex, nofollow');
}

function hasValidBuildAccess(
  build: BuildRecord,
  token: string | undefined,
  secret: string,
): boolean {
  if (!build.passwordHash) return true;
  return verifyDownloadToken(token, build.id, secret);
}

export async function registerPageRoutes(
  app: FastifyInstance,
  deps: PageRouteDeps,
): Promise<void> {
  const { config, repo, storage } = deps;

  app.get('/', async (req, reply) => {
    setPrivateHtmlHeaders(reply);

    if (!isAdminRequest(req, config)) {
      return reply.send(renderLoginPage({ appTitle: config.appTitle }));
    }

    const diskUsageBytes = await getDirectorySizeBytes(storage.buildsDir);
    const html = renderDashboardPage({
      appTitle: config.appTitle,
      baseUrl: getBaseUrl(req, config),
      maxFileSizeBytes: config.maxFileSizeBytes,
      defaultExpiryDays: config.defaultExpiryDays,
      buildsCount: repo.count(),
      diskUsageBytes,
      projects: repo.listProjects(),
    });
    return reply.send(html);
  });

  app.get<{ Params: { id: string }; Querystring: { t?: string } }>(
    '/b/:id',
    async (req, reply) => {
      setPrivateHtmlHeaders(reply);
      const build = repo.findById(req.params.id);

      if (!build || !fs.existsSync(build.storedPath)) {
        return reply.code(404).send(
          renderStatusPage({
            appTitle: config.appTitle,
            code: 404,
            heading: 'Compilación no encontrada',
            message: 'Este enlace no existe o la compilación fue eliminada.',
          }),
        );
      }

      if (isBuildExpired(build)) {
        return reply.code(410).send(
          renderStatusPage({
            appTitle: config.appTitle,
            code: 410,
            heading: 'Enlace expirado',
            message: 'Esta compilación superó su fecha de expiración y ya no está disponible.',
          }),
        );
      }

      if (isBuildDownloadLimitReached(build)) {
        return reply.code(410).send(
          renderStatusPage({
            appTitle: config.appTitle,
            code: 410,
            heading: 'Límite de descargas alcanzado',
            message: 'Esta compilación alcanzó el número máximo de instalaciones permitidas.',
          }),
        );
      }

      const token = typeof req.query.t === 'string' ? req.query.t : undefined;
      if (!hasValidBuildAccess(build, token, config.sessionSecret)) {
        return reply.send(
          renderPasswordGatePage({
            appTitle: config.appTitle,
            build,
          }),
        );
      }

      const baseUrl = getBaseUrl(req, config);
      const shareUrl = `${baseUrl}/b/${build.id}`;
      const tokenQuery = build.passwordHash && token ? `?t=${encodeURIComponent(token)}` : '';
      const downloadUrl = `${baseUrl}/b/${build.id}/download${tokenQuery}`;
      const manifestUrl =
        build.platform === 'ios' ? `${baseUrl}/b/${build.id}/manifest.plist${tokenQuery}` : null;
      const itmsServicesUrl = manifestUrl ? buildItmsServicesUrl(manifestUrl) : null;

      const qrSvg = await QRCode.toString(shareUrl, {
        type: 'svg',
        margin: 1,
        width: 180,
        color: { dark: '#0f172a', light: '#ffffff' },
      });

      const html = renderInstallPage({
        appTitle: config.appTitle,
        build,
        shareUrl,
        downloadUrl,
        itmsServicesUrl,
        qrSvg,
        isHttps: isSecureRequest(req, config) || baseUrl.startsWith('https://'),
      });
      return reply.send(html);
    },
  );

  app.post<{ Params: { id: string }; Body: { password?: string } }>(
    '/b/:id',
    async (req, reply) => {
      setPrivateHtmlHeaders(reply);
      const build = repo.findById(req.params.id);

      if (!build || !fs.existsSync(build.storedPath)) {
        return reply.code(404).send(
          renderStatusPage({
            appTitle: config.appTitle,
            code: 404,
            heading: 'Compilación no encontrada',
            message: 'Este enlace no existe o la compilación fue eliminada.',
          }),
        );
      }

      if (isBuildExpired(build)) {
        return reply.code(410).send(
          renderStatusPage({
            appTitle: config.appTitle,
            code: 410,
            heading: 'Enlace expirado',
            message: 'Esta compilación superó su fecha de expiración.',
          }),
        );
      }

      if (isBuildDownloadLimitReached(build)) {
        return reply.code(410).send(
          renderStatusPage({
            appTitle: config.appTitle,
            code: 410,
            heading: 'Límite de descargas alcanzado',
            message: 'Esta compilación alcanzó el límite máximo de instalaciones.',
          }),
        );
      }

      if (!build.passwordHash) {
        return reply.redirect(`/b/${encodeURIComponent(build.id)}`);
      }

      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!verifyPassword(password, build.passwordHash)) {
        return reply.code(403).send(
          renderPasswordGatePage({
            appTitle: config.appTitle,
            build,
            errorMessage: 'Contraseña incorrecta. Inténtalo nuevamente.',
          }),
        );
      }

      const token = signDownloadToken(build.id, config.sessionSecret);
      return reply.redirect(`/b/${encodeURIComponent(build.id)}?t=${encodeURIComponent(token)}`);
    },
  );

  app.get<{ Params: { id: string } }>('/b/:id/qr.svg', async (req, reply) => {
    const build = repo.findById(req.params.id);
    if (!build) {
      return reply.code(404).send({ error: 'Build not found.' });
    }

    const shareUrl = `${getBaseUrl(req, config)}/b/${build.id}`;
    const svg = await QRCode.toString(shareUrl, {
      type: 'svg',
      margin: 1,
      width: 240,
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    reply.header('Content-Type', 'image/svg+xml; charset=utf-8');
    reply.header('Cache-Control', 'public, max-age=300');
    reply.header('X-Robots-Tag', 'noindex, nofollow');
    return reply.send(svg);
  });

  app.get<{ Params: { id: string }; Querystring: { t?: string } }>(
    '/b/:id/manifest.plist',
    async (req, reply) => {
      const build = repo.findById(req.params.id);
      if (!build || build.platform !== 'ios' || !fs.existsSync(build.storedPath)) {
        return reply.code(404).send({ error: 'iOS build not found.' });
      }
      if (isBuildExpired(build)) {
        return reply.code(410).send({ error: 'Build expired.' });
      }
      if (isBuildDownloadLimitReached(build)) {
        return reply.code(410).send({ error: 'Download limit reached.' });
      }

      const token = typeof req.query.t === 'string' ? req.query.t : undefined;
      if (!hasValidBuildAccess(build, token, config.sessionSecret)) {
        return reply.code(403).send({ error: 'Password token required or expired.' });
      }

      const baseUrl = getBaseUrl(req, config);
      const tokenQuery = build.passwordHash && token ? `?t=${encodeURIComponent(token)}` : '';
      const plistXml = buildIosManifestPlist(build, {
        ipaUrl: `${baseUrl}/b/${build.id}/download${tokenQuery}`,
        displayImageUrl: `${baseUrl}/public/icon-57.png`,
        fullSizeImageUrl: `${baseUrl}/public/icon-512.png`,
      });

      reply.header('Content-Type', 'application/xml; charset=utf-8');
      reply.header('Cache-Control', 'private, no-store');
      reply.header('X-Robots-Tag', 'noindex, nofollow');
      return reply.send(plistXml);
    },
  );

  app.route<{ Params: { id: string }; Querystring: { t?: string } }>({
    method: ['GET', 'HEAD'],
    url: '/b/:id/download',
    handler: async (
      req: FastifyRequest<{ Params: { id: string }; Querystring: { t?: string } }>,
      reply,
    ) => {
      const build = repo.findById(req.params.id);
      if (!build || !fs.existsSync(build.storedPath)) {
        return reply.code(404).send({ error: 'Build file not found.' });
      }
      if (isBuildExpired(build)) {
        return reply.code(410).send({ error: 'Build expired.' });
      }

      const token = typeof req.query.t === 'string' ? req.query.t : undefined;
      if (!hasValidBuildAccess(build, token, config.sessionSecret)) {
        return reply.code(403).send({ error: 'Password token required or expired.' });
      }

      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      const rangeCheck = parseByteRange(rangeHeader, build.fileSize);
      const isRangeContinuation =
        rangeCheck.isRangeRequest && rangeCheck.valid && rangeCheck.start > 0;

      // Only count GET downloads starting at byte 0 (never HEAD probes or mid-file iOS Range chunks)
      if (req.method === 'GET' && !isRangeContinuation) {
        if (isBuildDownloadLimitReached(build)) {
          return reply.code(410).send({ error: 'Download limit reached.' });
        }
        const incremented = repo.incrementDownloadCount(build.id);
        if (!incremented) {
          return reply.code(410).send({ error: 'Download limit reached.' });
        }
      }

      const ext = build.platform === 'ios' ? '.ipa' : '.apk';
      const contentType =
        build.platform === 'ios'
          ? 'application/octet-stream'
          : 'application/vnd.android.package-archive';
      const filename = sanitizeDownloadFilename(build.fileName, ext);

      return sendBinaryFileWithRange(req, reply, build.storedPath, contentType, filename);
    },
  });
}
