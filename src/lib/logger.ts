import type { LogLevel } from '../config.js';

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(message: string, ...extra: unknown[]): void;
  info(message: string, ...extra: unknown[]): void;
  warn(message: string, ...extra: unknown[]): void;
  error(message: string, ...extra: unknown[]): void;
}

/** Minimal timestamped logger. Writes plain lines so Docker/Pterodactyl consoles stay readable. */
export function createLogger(level: LogLevel = 'info', scope = 'guildkit'): Logger {
  const min = ORDER[level];
  const write = (lvl: LogLevel, message: string, extra: unknown[]) => {
    if (ORDER[lvl] < min) return;
    const line = `${new Date().toISOString()} ${lvl.toUpperCase().padEnd(5)} [${scope}] ${message}`;
    const sink = lvl === 'error' || lvl === 'warn' ? console.error : console.log;
    sink(line, ...extra);
  };
  return {
    debug: (m, ...e) => write('debug', m, e),
    info: (m, ...e) => write('info', m, e),
    warn: (m, ...e) => write('warn', m, e),
    error: (m, ...e) => write('error', m, e),
  };
}

export const silentLogger: Logger = { debug() {}, info() {}, warn() {}, error() {} };
