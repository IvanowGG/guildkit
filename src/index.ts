/**
 * guildkit entry point: `npm start` / `node dist/index.js`.
 * Non-interactive by design (Docker, Pterodactyl, systemd): everything comes from the environment.
 */
import { createClient, deliverReminder, registerEvents } from './bot.js';
import { buttonHandlers, commands } from './commands/index.js';
import { registerCommands } from './commands/register.js';
import { ConfigError, loadDotEnv, parseConfig } from './config.js';
import { createContext } from './context.js';
import { openDatabase } from './db/database.js';
import { createLogger } from './lib/logger.js';
import { createShutdown } from './lib/shutdown.js';

async function main(): Promise<void> {
  loadDotEnv();
  let config;
  try {
    config = parseConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`${error.message}\n\nRun \`npm run setup\` or copy .env.example to .env and fill it in.`);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger(config.logLevel);
  const db = openDatabase(config.databasePath);
  logger.info(`Database ready at ${config.databasePath}`);

  const client = createClient();
  const ctx = createContext(db, { logger, deliverReminder: (reminder) => deliverReminder(client, reminder) });
  registerEvents(client, ctx, commands, buttonHandlers);

  const shutdown = createShutdown({
    logger,
    stopTimers: () => ctx.scheduler.clear(),
    disconnect: () => client.destroy(),
    closeDatabase: () => db.close(),
    exit: (code) => process.exit(code),
  });
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => logger.error('Unhandled promise rejection', reason));

  if (config.registerOnStart) {
    try {
      const count = await registerCommands(config);
      logger.info(`Registered ${count} slash commands (${config.guildId ? `guild ${config.guildId}` : 'global'})`);
    } catch (error) {
      logger.error('Slash command registration failed; continuing with the existing commands', error);
    }
  }

  await client.login(config.token);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  if (/disallowed intents/i.test(message)) {
    console.error(
      'Discord rejected the gateway intents. Enable "Server Members Intent" in the Developer Portal ' +
        '(your application -> Bot -> Privileged Gateway Intents) and restart.',
    );
  } else if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ETIMEDOUT'].includes((error as { code?: string }).code ?? '')) {
    console.error(`Could not reach Discord (${(error as { code: string }).code}). Check the host's network/DNS; the bot will exit so your supervisor can restart it.`);
  } else if (/token/i.test(message) && /invalid/i.test(message)) {
    console.error('Discord rejected the bot token. Reset it in the Developer Portal and update DISCORD_TOKEN.');
  } else {
    console.error('Fatal error during startup:', error);
  }
  process.exit(1);
});
