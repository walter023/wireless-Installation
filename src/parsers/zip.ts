import yauzl from 'yauzl';

export class InvalidAppPackageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAppPackageError';
  }
}

export interface ZipEntryMatcher {
  key: string;
  test: (fileName: string) => boolean;
  maxBytes: number;
}

export async function extractZipEntries(
  filePath: string,
  matchers: ZipEntryMatcher[],
): Promise<Map<string, Buffer>> {
  const results = new Map<string, Buffer>();
  const remainingKeys = new Set(matchers.map((m) => m.key));

  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        reject(new InvalidAppPackageError('Uploaded file is not a valid ZIP/IPA/APK archive.'));
        return;
      }

      let settled = false;
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        try {
          zipfile.close();
        } catch {
          // ignore close errors
        }
        if (err) reject(err);
        else resolve(results);
      };

      zipfile.on('error', () => {
        done(new InvalidAppPackageError('Corrupted or invalid archive file.'));
      });

      zipfile.on('end', () => {
        done();
      });

      zipfile.on('entry', (entry: yauzl.Entry) => {
        if (settled) return;

        if (entry.fileName.endsWith('/')) {
          zipfile.readEntry();
          return;
        }

        const matcher = matchers.find(
          (m) => remainingKeys.has(m.key) && m.test(entry.fileName),
        );

        if (!matcher) {
          zipfile.readEntry();
          return;
        }

        if (entry.uncompressedSize > matcher.maxBytes) {
          done(
            new InvalidAppPackageError(
              `Archive entry "${entry.fileName}" exceeds maximum safe parse size.`,
            ),
          );
          return;
        }

        zipfile.openReadStream(entry, (streamErr, readStream) => {
          if (streamErr || !readStream) {
            done(new InvalidAppPackageError(`Unable to read "${entry.fileName}" from archive.`));
            return;
          }

          const chunks: Buffer[] = [];
          let totalBytes = 0;

          readStream.on('data', (chunk: Buffer) => {
            totalBytes += chunk.length;
            if (totalBytes > matcher.maxBytes) {
              readStream.destroy();
              done(
                new InvalidAppPackageError(
                  `Archive entry "${entry.fileName}" exceeded safe uncompressed limit.`,
                ),
              );
              return;
            }
            chunks.push(chunk);
          });

          readStream.on('error', () => {
            done(new InvalidAppPackageError(`Failed decompressing "${entry.fileName}".`));
          });

          readStream.on('end', () => {
            if (settled) return;
            results.set(matcher.key, Buffer.concat(chunks));
            remainingKeys.delete(matcher.key);

            if (remainingKeys.size === 0) {
              done();
            } else {
              zipfile.readEntry();
            }
          });
        });
      });

      zipfile.readEntry();
    });
  });
}
