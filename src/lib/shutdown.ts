import type { Logger } from './logger.js';

export interface ShutdownDeps {
  logger: Logger;
  /** Stop timers first so nothing fires while we disconnect. */
  stopTimers: () => void;
  /** Close the gateway connection. */
  disconnect: () => Promise<void>;
  /** Close the database last, after every write has finished. */
  closeDatabase: () => void;
  exit: (code: number) => void;
}

/**
 * Build an idempotent shutdown handler for SIGTERM (docker stop, Pterodactyl) and SIGINT (Ctrl+C).
 * The database is always closed, even if disconnecting fails.
 */
export function createShutdown(deps: ShutdownDeps): (signal: string) => Promise<void> {
  let started = false;
  return async (signal: string) => {
    if (started) return;
    started = true;
    deps.logger.info(`${signal} received, shutting down`);
    deps.stopTimers();
    let code = 0;
    try {
      await deps.disconnect();
    } catch (error) {
      deps.logger.error('Error while disconnecting from Discord', error);
      code = 1;
    } finally {
      deps.closeDatabase();
      deps.logger.info('Bye');
      deps.exit(code);
    }
  };
}
