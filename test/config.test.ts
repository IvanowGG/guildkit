import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfigError, DEFAULT_DATABASE_PATH, loadDotEnv, parseConfig } from '../src/config.js';

// Shaped like a bot token, but not a real one.
const FAKE_TOKEN = `${'M'.repeat(24)}.${'G'.repeat(6)}.${'x'.repeat(27)}`;
const CLIENT_ID = '123456789012345678';

describe('parseConfig', () => {
  it('accepts a minimal valid environment and applies defaults', () => {
    const config = parseConfig({ DISCORD_TOKEN: FAKE_TOKEN, DISCORD_CLIENT_ID: CLIENT_ID });
    expect(config).toEqual({
      token: FAKE_TOKEN,
      clientId: CLIENT_ID,
      guildId: undefined,
      databasePath: DEFAULT_DATABASE_PATH,
      logLevel: 'info',
      registerOnStart: false,
    });
  });

  it('reads optional values and trims whitespace', () => {
    const config = parseConfig({
      DISCORD_TOKEN: ` ${FAKE_TOKEN} `,
      DISCORD_CLIENT_ID: CLIENT_ID,
      DISCORD_GUILD_ID: '987654321098765432',
      DATABASE_PATH: '/data/bot.db',
      LOG_LEVEL: 'DEBUG',
    });
    expect(config.token).toBe(FAKE_TOKEN);
    expect(config.guildId).toBe('987654321098765432');
    expect(config.databasePath).toBe('/data/bot.db');
    expect(config.logLevel).toBe('debug');
  });

  it('reports every problem at once', () => {
    try {
      parseConfig({ DISCORD_TOKEN: 'nope', DISCORD_CLIENT_ID: 'abc', DISCORD_GUILD_ID: '12', LOG_LEVEL: 'loud' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const { issues } = error as ConfigError;
      expect(issues).toHaveLength(4);
      expect(issues.join('\n')).toMatch(/DISCORD_TOKEN does not look like/);
      expect(issues.join('\n')).toMatch(/DISCORD_CLIENT_ID must be a numeric snowflake/);
      expect(issues.join('\n')).toMatch(/DISCORD_GUILD_ID/);
      expect(issues.join('\n')).toMatch(/LOG_LEVEL/);
    }
  });

  it('parses REGISTER_COMMANDS_ON_START as a boolean', () => {
    const env = { DISCORD_TOKEN: FAKE_TOKEN, DISCORD_CLIENT_ID: CLIENT_ID };
    expect(parseConfig({ ...env, REGISTER_COMMANDS_ON_START: 'true' }).registerOnStart).toBe(true);
    expect(parseConfig({ ...env, REGISTER_COMMANDS_ON_START: '0' }).registerOnStart).toBe(false);
    expect(() => parseConfig({ ...env, REGISTER_COMMANDS_ON_START: 'maybe' })).toThrow(/REGISTER_COMMANDS_ON_START/);
  });

  it('requires token and client id by default', () => {
    expect(() => parseConfig({})).toThrow(/DISCORD_TOKEN is required[\s\S]*DISCORD_CLIENT_ID is required/);
  });

  it('allows a missing token when not required (register --dry-run)', () => {
    const config = parseConfig({}, { requireToken: false, requireClientId: false });
    expect(config.token).toBe('');
    expect(config.clientId).toBe('');
  });
});

describe('loadDotEnv', () => {
  const touched: string[] = [];
  afterEach(() => {
    for (const key of touched) delete process.env[key];
  });

  it('loads a .env file without overriding real environment variables', () => {
    const dir = mkdtempSync(join(tmpdir(), 'guildkit-env-'));
    const file = join(dir, '.env');
    writeFileSync(file, 'GUILDKIT_TEST_A=from-file\nGUILDKIT_TEST_B=from-file\n');
    touched.push('GUILDKIT_TEST_A', 'GUILDKIT_TEST_B');
    process.env.GUILDKIT_TEST_B = 'from-env';

    expect(loadDotEnv(file)).toBe(true);
    expect(process.env.GUILDKIT_TEST_A).toBe('from-file');
    expect(process.env.GUILDKIT_TEST_B).toBe('from-env');
  });

  it('returns false when there is no .env file', () => {
    expect(loadDotEnv(join(tmpdir(), 'definitely-missing', '.env'))).toBe(false);
  });
});
