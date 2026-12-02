import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config/env.js';
import { createLogger } from './logging/logger.js';

function main(): void {
  let config;
  try {
    const env = process.argv.includes('--production') ? { ...process.env, NODE_ENV: 'production' } : process.env;
    config = loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`\n[vini_scrobbler] Configuration error:\n${error.message}\n\n`);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger(config.logLevel);
  const server = createApp({ config, logger }).listen(config.port, () => {
    logger.info('server.started', {
      port: config.port,
      appBaseUrl: config.appBaseUrl,
      production: config.isProduction,
      spotify: config.spotify ? 'configured' : 'disabled',
      ...(config.spotify ? { spotifyRedirectUri: config.spotify.redirectUri } : {}),
    });
  });

  const shutdown = (signal: string): void => {
    logger.info('server.stopping', { signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();
