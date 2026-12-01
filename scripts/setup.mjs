#!/usr/bin/env node
/**
 * Interactive first-run setup: asks for the Discord credentials and writes `.env`.
 * Existing values are offered as defaults, so it is safe to run again.
 * Works with piped input too: `printf 'token\nid\n\n\n' | npm run setup`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseEnv } from 'node:util';

// Keep in sync with src/lib/invite.ts (asserted by test/setup.test.ts).
const INVITE_PERMISSIONS = '1099780443206';
const SNOWFLAKE = /^\d{17,20}$/;
const TOKEN = /^[\w-]{20,}\.[\w-]{4,}\.[\w-]{20,}$/;

const envPath = resolve(process.argv[2] ?? '.env');
const current = existsSync(envPath) ? parseEnv(readFileSync(envPath, 'utf8')) : {};

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();

async function ask(question, { fallback = '', validate, optional = false, secret = false } = {}) {
  for (;;) {
    const hint = fallback ? ` [${secret ? `${fallback.slice(0, 6)}…` : fallback}]` : optional ? ' (optional)' : '';
    process.stdout.write(`${question}${hint}: `);
    const next = await lines.next();
    if (!process.stdin.isTTY) process.stdout.write('\n');
    if (next.done) throw new Error('Input ended before setup finished.');
    const answer = next.value.trim() || fallback;
    if (!answer && optional) return '';
    if (!answer) {
      console.log('  This value is required.');
      continue;
    }
    const problem = validate?.(answer);
    if (problem) {
      console.log(`  ${problem}`);
      if (!process.stdin.isTTY) throw new Error(problem);
      continue;
    }
    return answer;
  }
}

console.log('\nguildkit setup: writes', envPath);
console.log('Get these from https://discord.com/developers/applications (see README "Create the Discord application").\n');

try {
  const token = await ask('Bot token (Bot -> Reset Token)', {
    fallback: current.DISCORD_TOKEN,
    secret: true,
    validate: (v) => (TOKEN.test(v) ? null : 'That does not look like a bot token.'),
  });
  const clientId = await ask('Application ID (General Information)', {
    fallback: current.DISCORD_CLIENT_ID,
    validate: (v) => (SNOWFLAKE.test(v) ? null : 'Application IDs are 17-20 digits.'),
  });
  const guildId = await ask('Dev server ID for instant command updates', {
    fallback: current.DISCORD_GUILD_ID,
    optional: true,
    validate: (v) => (SNOWFLAKE.test(v) ? null : 'Server IDs are 17-20 digits.'),
  });
  const databasePath = await ask('Database path', { fallback: current.DATABASE_PATH ?? './data/guildkit.db' });

  const content = [
    '# Written by `npm run setup`. Never commit this file.',
    `DISCORD_TOKEN=${token}`,
    `DISCORD_CLIENT_ID=${clientId}`,
    `DISCORD_GUILD_ID=${guildId}`,
    `DATABASE_PATH=${databasePath}`,
    `LOG_LEVEL=${current.LOG_LEVEL ?? 'info'}`,
    '',
  ].join('\n');
  writeFileSync(envPath, content, { mode: 0o600 });

  const invite = `https://discord.com/oauth2/authorize?client_id=${clientId}&scope=bot+applications.commands&permissions=${INVITE_PERMISSIONS}`;
  console.log(`\nSaved ${envPath}.`);
  console.log(`\nInvite the bot:\n  ${invite}\n`);
  console.log('Next: npm run build && npm run register && npm start');
} catch (error) {
  console.error(`\nSetup aborted: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  rl.close();
}
