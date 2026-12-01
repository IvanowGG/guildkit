import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface BotConfig {
  token: string;
  clientId: string;
  /** When set, slash commands are registered to this guild only (instant updates, handy for development). */
  guildId: string | undefined;
  databasePath: string;
  logLevel: LogLevel;
  /** Register slash commands on every start (handy on Pterodactyl, where you can't run `npm run register`). */
  registerOnStart: boolean;
}

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

const SNOWFLAKE = /^\d{17,20}$/;
// Bot tokens are three base64url segments separated by dots.
const TOKEN = /^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/;
const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

export const DEFAULT_DATABASE_PATH = './data/guildkit.db';

export function isSnowflake(value: string): boolean {
  return SNOWFLAKE.test(value);
}

export interface ParseOptions {
  /** `npm run register -- --dry-run` does not need a token, the bot itself does. */
  requireToken?: boolean;
  requireClientId?: boolean;
}

type Env = Record<string, string | undefined>;

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** Validate environment variables and collect every problem at once, so users can fix them in one go. */
export function parseConfig(env: Env, options: ParseOptions = {}): BotConfig {
  const { requireToken = true, requireClientId = true } = options;
  const issues: string[] = [];

  const token = clean(env.DISCORD_TOKEN) ?? '';
  if (!token) {
    if (requireToken) issues.push('DISCORD_TOKEN is required (Developer Portal -> your app -> Bot -> Reset Token).');
  } else if (!TOKEN.test(token)) {
    issues.push('DISCORD_TOKEN does not look like a bot token (expected three dot-separated segments).');
  }

  const clientId = clean(env.DISCORD_CLIENT_ID) ?? '';
  if (!clientId) {
    if (requireClientId) issues.push('DISCORD_CLIENT_ID is required (Developer Portal -> General Information -> Application ID).');
  } else if (!isSnowflake(clientId)) {
    issues.push(`DISCORD_CLIENT_ID must be a numeric snowflake ID, got "${clientId}".`);
  }

  const guildId = clean(env.DISCORD_GUILD_ID);
  if (guildId && !isSnowflake(guildId)) {
    issues.push(`DISCORD_GUILD_ID must be a numeric snowflake ID, got "${guildId}".`);
  }

  const databasePath = clean(env.DATABASE_PATH) ?? DEFAULT_DATABASE_PATH;

  const rawLevel = (clean(env.LOG_LEVEL) ?? 'info').toLowerCase();
  if (!LOG_LEVELS.includes(rawLevel as LogLevel)) {
    issues.push(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}, got "${rawLevel}".`);
  }

  const rawRegister = (clean(env.REGISTER_COMMANDS_ON_START) ?? 'false').toLowerCase();
  if (!['true', 'false', '1', '0', 'yes', 'no'].includes(rawRegister)) {
    issues.push(`REGISTER_COMMANDS_ON_START must be true or false, got "${rawRegister}".`);
  }
  const registerOnStart = ['true', '1', 'yes'].includes(rawRegister);

  if (issues.length > 0) throw new ConfigError(issues);

  return { token, clientId, guildId, databasePath, logLevel: rawLevel as LogLevel, registerOnStart };
}

/** Load `.env` from the working directory if present. Real environment variables always win. */
export function loadDotEnv(path = resolve(process.cwd(), '.env')): boolean {
  if (!existsSync(path)) return false;
  process.loadEnvFile(path);
  return true;
}
