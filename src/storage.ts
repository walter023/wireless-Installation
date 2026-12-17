import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';

export interface StorageDirs {
  root: string;
  buildsDir: string;
  tmpDir: string;
  dbPath: string;
}

export interface StreamedFileResult {
  tmpPath: string;
  size: number;
  sha256: string;
}

export class FileTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`File exceeds maximum allowed size of ${Math.round(maxBytes / (1024 * 1024))} MB.`);
    this.name = 'FileTooLargeError';
  }
}

export function initStorage(dataDir: string): StorageDirs {
  const root = path.resolve(dataDir);
  const buildsDir = path.join(root, 'builds');
  const tmpDir = path.join(root, 'tmp');
  const dbPath = path.join(root, 'appshare.db');

  fs.mkdirSync(buildsDir, { recursive: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  return { root, buildsDir, tmpDir, dbPath };
}

export async function streamToTempFile(
  stream: Readable & { truncated?: boolean },
  tmpDir: string,
  maxBytes: number,
): Promise<StreamedFileResult> {
  const tmpName = `upload-${Date.now()}-${randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = path.join(tmpDir, tmpName);
  const hash = createHash('sha256');
  let size = 0;

  const writeStream = fs.createWriteStream(tmpPath, { flags: 'wx' });

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        stream.destroy();
        writeStream.destroy();
        reject(err);
      };

      writeStream.on('error', fail);
      stream.on('error', fail);

      stream.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          fail(new FileTooLargeError(maxBytes));
          return;
        }
        hash.update(chunk);
        if (!writeStream.write(chunk)) {
          stream.pause();
          writeStream.once('drain', () => {
            if (!settled) stream.resume();
          });
        }
      });

      stream.on('limit', () => {
        fail(new FileTooLargeError(maxBytes));
      });

      stream.on('end', () => {
        if (settled) return;
        if (stream.truncated) {
          fail(new FileTooLargeError(maxBytes));
          return;
        }
        writeStream.end(() => {
          if (!settled) {
            settled = true;
            resolve();
          }
        });
      });
    });

    return {
      tmpPath,
      size,
      sha256: hash.digest('hex'),
    };
  } catch (err) {
    await safeUnlink(tmpPath);
    throw err;
  }
}

export async function commitTempFile(
  tmpPath: string,
  buildsDir: string,
  buildId: string,
  ext: '.ipa' | '.apk',
): Promise<string> {
  const destPath = path.join(buildsDir, `${buildId}${ext}`);
  try {
    await fsp.rename(tmpPath, destPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EXDEV') {
      await fsp.copyFile(tmpPath, destPath);
      await safeUnlink(tmpPath);
    } else {
      throw err;
    }
  }
  return destPath;
}

export async function safeUnlink(filePath: string | null | undefined): Promise<void> {
  if (!filePath) return;
  try {
    await fsp.unlink(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }
}

export async function getDirectorySizeBytes(dirPath: string): Promise<number> {
  try {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const stat = await fsp.stat(path.join(dirPath, entry.name));
      total += stat.size;
    }
    return total;
  } catch {
    return 0;
  }
}

export async function cleanupOrphanTempFiles(
  tmpDir: string,
  olderThanMs = 2 * 60 * 60 * 1000,
): Promise<number> {
  let removed = 0;
  const cutoff = Date.now() - olderThanMs;
  try {
    const entries = await fsp.readdir(tmpDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const fullPath = path.join(tmpDir, entry.name);
      const stat = await fsp.stat(fullPath);
      if (stat.mtimeMs < cutoff) {
        await safeUnlink(fullPath);
        removed++;
      }
    }
  } catch {
    // Ignore cleanup errors
  }
  return removed;
}

export function sanitizeDownloadFilename(name: string, fallbackExt: string): string {
  const base = path.basename(name).replace(/[\r\n"\\]/g, '_').trim();
  if (!base) return `app${fallbackExt}`;
  return base;
}

export interface RangeCheckResult {
  isRangeRequest: boolean;
  start: number;
  end: number;
  valid: boolean;
}

export function parseByteRange(rangeHeader: string | undefined, fileSize: number): RangeCheckResult {
  if (!rangeHeader) {
    return { isRangeRequest: false, start: 0, end: Math.max(0, fileSize - 1), valid: true };
  }

  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) {
    return { isRangeRequest: true, start: 0, end: 0, valid: false };
  }

  const [, startStr, endStr] = match;
  if (!startStr && !endStr) {
    return { isRangeRequest: true, start: 0, end: 0, valid: false };
  }

  let start: number;
  let end: number;

  if (!startStr && endStr) {
    // Suffix byte range: bytes=-500
    const suffix = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) {
      return { isRangeRequest: true, start: 0, end: 0, valid: false };
    }
    start = Math.max(0, fileSize - suffix);
    end = fileSize - 1;
  } else {
    start = Number.parseInt(startStr!, 10);
    end = endStr ? Number.parseInt(endStr, 10) : fileSize - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= fileSize || end < start) {
      return { isRangeRequest: true, start: 0, end: 0, valid: false };
    }
    end = Math.min(end, fileSize - 1);
  }

  return { isRangeRequest: true, start, end, valid: true };
}

export async function sendBinaryFileWithRange(
  req: FastifyRequest,
  reply: FastifyReply,
  filePath: string,
  contentType: string,
  downloadFilename: string,
): Promise<FastifyReply> {
  const stat = await fsp.stat(filePath);
  const fileSize = stat.size;
  const safeAscii = downloadFilename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const encodedUtf8 = encodeURIComponent(downloadFilename);

  reply.header('Accept-Ranges', 'bytes');
  reply.header('Content-Type', contentType);
  reply.header(
    'Content-Disposition',
    `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodedUtf8}`,
  );
  reply.header('Cache-Control', 'private, no-store');
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('X-Robots-Tag', 'noindex, nofollow');

  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
  const range = parseByteRange(rangeHeader, fileSize);

  if (!range.valid) {
    return reply
      .code(416)
      .header('Content-Range', `bytes */${fileSize}`)
      .send();
  }

  const chunkSize = fileSize === 0 ? 0 : range.end - range.start + 1;

  if (range.isRangeRequest) {
    reply.code(206);
    reply.header('Content-Range', `bytes ${range.start}-${range.end}/${fileSize}`);
    reply.header('Content-Length', chunkSize);
  } else {
    reply.code(200);
    reply.header('Content-Length', fileSize);
  }

  if (req.method === 'HEAD') {
    return reply.send(null);
  }

  if (fileSize === 0) {
    return reply.send(Buffer.alloc(0));
  }

  const stream = fs.createReadStream(filePath, { start: range.start, end: range.end });
  return reply.send(stream);
}
