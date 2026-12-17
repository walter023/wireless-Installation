import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppConfig } from './config.js';
import { BuildRepository } from './db.js';
import { registerApiRoutes } from './routes/api.js';
import { registerPageRoutes } from './routes/pages.js';
import {
  cleanupOrphanTempFiles,
  initStorage,
  safeUnlink,
  type StorageDirs,
} from './storage.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface AppContext {
  app: FastifyInstance;
  repo: BuildRepository;
  storage: StorageDirs;
  runCleanup: () => Promise<{ expiredRemoved: number; tempRemoved: number }>;
}

export async function createApp(
  config: AppConfig,
  options: { logger?: boolean } = {},
): Promise<AppContext> {
  const storage = initStorage(config.dataDir);
  const repo = new BuildRepository(storage.dbPath);

  const app = Fastify({
    trustProxy: true,
    logger: options.logger ?? true,
    bodyLimit: 2 * 1024 * 1024, // JSON/form bodies only; file uploads stream via multipart
    requestTimeout: 0, // Allow slow/large mobile binary uploads behind Caddy
  });

  // Parse simple HTML <form method="POST"> submissions without extra dependencies
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_req, body, done) => {
      try {
        const params = new URLSearchParams(typeof body === 'string' ? body : body.toString('utf8'));
        const obj: Record<string, string> = {};
        for (const [k, v] of params.entries()) {
          obj[k] = v;
        }
        done(null, obj);
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  // Baseline security headers
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    return payload;
  });

  await app.register(fastifyCookie);
  await app.register(fastifyMultipart, {
    limits: {
      files: 1,
      fields: 20,
      fieldSize: 16 * 1024,
      fileSize: config.maxFileSizeBytes,
    },
  });

  const publicDir = path.resolve(__dirname, '..', 'public');
  await app.register(fastifyStatic, {
    root: publicDir,
    prefix: '/public/',
    maxAge: '1d',
  });

  await registerApiRoutes(app, { config, repo, storage });
  await registerPageRoutes(app, { config, repo, storage });

  const runCleanup = async () => {
    const expired = repo.findExpired();
    let expiredRemoved = 0;
    for (const build of expired) {
      repo.delete(build.id);
      await safeUnlink(build.storedPath);
      expiredRemoved++;
    }
    const tempRemoved = await cleanupOrphanTempFiles(storage.tmpDir);
    return { expiredRemoved, tempRemoved };
  };

  app.addHook('onClose', async () => {
    repo.close();
  });

  return { app, repo, storage, runCleanup };
}
