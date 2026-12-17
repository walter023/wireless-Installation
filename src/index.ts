import { createApp } from './app.js';
import { loadConfig } from './config.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const { app, runCleanup } = await createApp(config, { logger: true });

  const initialCleanup = await runCleanup();
  if (initialCleanup.expiredRemoved > 0 || initialCleanup.tempRemoved > 0) {
    app.log.info(initialCleanup, 'Initial storage cleanup completed');
  }

  const cleanupTimer = setInterval(async () => {
    try {
      const res = await runCleanup();
      if (res.expiredRemoved > 0 || res.tempRemoved > 0) {
        app.log.info(res, 'Scheduled storage cleanup completed');
      }
    } catch (err) {
      app.log.error(err, 'Scheduled cleanup failed');
    }
  }, config.cleanupIntervalMs);
  cleanupTimer.unref();

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down gracefully');
    clearInterval(cleanupTimer);
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error(err, 'Error during shutdown');
      process.exit(1);
    }
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: config.host, port: config.port });
  app.log.info(
    {
      host: config.host,
      port: config.port,
      publicUrl: config.publicUrl ?? '(auto from headers)',
      dataDir: config.dataDir,
      maxFileSizeMb: Math.round(config.maxFileSizeBytes / (1024 * 1024)),
    },
    'AppShare server ready',
  );
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
