import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INVITE_PERMISSIONS, inviteUrl } from '../src/lib/invite.js';

const FAKE_TOKEN = `${'M'.repeat(24)}.${'G'.repeat(6)}.${'x'.repeat(27)}`;

function runSetup(input: string) {
  const dir = mkdtempSync(join(tmpdir(), 'guildkit-setup-'));
  const envPath = join(dir, '.env');
  const result = spawnSync(process.execPath, ['scripts/setup.mjs', envPath], { input, encoding: 'utf8' });
  return { ...result, envPath };
}

describe('npm run setup', () => {
  it('writes a .env from piped answers and prints the invite URL', () => {
    const { status, stdout, envPath } = runSetup(`${FAKE_TOKEN}\n123456789012345678\n\n/data/guildkit.db\n`);
    expect(status).toBe(0);
    const env = readFileSync(envPath, 'utf8');
    expect(env).toContain(`DISCORD_TOKEN=${FAKE_TOKEN}`);
    expect(env).toContain('DISCORD_CLIENT_ID=123456789012345678');
    expect(env).toContain('DISCORD_GUILD_ID=\n');
    expect(env).toContain('DATABASE_PATH=/data/guildkit.db');
    expect(stdout).toContain(inviteUrl('123456789012345678'));
  });

  it('aborts on invalid input when not interactive', () => {
    const { status, stderr } = runSetup('not-a-token\n');
    expect(status).toBe(1);
    expect(stderr).toContain('does not look like a bot token');
  });
});

describe('invite URL', () => {
  it('requests bot + applications.commands with the minimal permission set', () => {
    const url = new URL(inviteUrl('123456789012345678'));
    expect(url.searchParams.get('scope')).toBe('bot applications.commands');
    expect(url.searchParams.get('permissions')).toBe('1099780443206');
    expect(INVITE_PERMISSIONS & (1n << 3n)).toBe(0n); // never Administrator
  });
});
