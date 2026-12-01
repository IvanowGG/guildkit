/**
 * Register slash commands with Discord.
 *
 *   npm run register               # global (or to DISCORD_GUILD_ID if set: instant updates)
 *   npm run register -- --global   # force global even if DISCORD_GUILD_ID is set
 *   npm run register -- --dry-run  # print the JSON payload, no token needed
 */
import { parseArgs } from 'node:util';
import { REST, Routes } from 'discord.js';
import { commandPayloads } from '../commands/index.js';
import { ConfigError, loadDotEnv, parseConfig } from '../config.js';

const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    global: { type: 'boolean', default: false },
  },
});

loadDotEnv();
const dryRun = values['dry-run'];
const payloads = commandPayloads();

let config;
try {
  config = parseConfig(process.env, { requireToken: !dryRun, requireClientId: !dryRun });
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}

const guildId = values.global ? undefined : config.guildId;
const scope = guildId ? `guild ${guildId}` : 'global';

if (dryRun) {
  console.log(JSON.stringify(payloads, null, 2));
  console.error(`\n[dry run] ${payloads.length} commands would be registered (${scope}): ${payloads.map((p) => `/${p.name}`).join(' ')}`);
  process.exit(0);
}

const rest = new REST().setToken(config.token);
const route = guildId ? Routes.applicationGuildCommands(config.clientId, guildId) : Routes.applicationCommands(config.clientId);
const result = (await rest.put(route, { body: payloads })) as unknown[];
console.log(`Registered ${result.length} commands (${scope}).${guildId ? '' : ' Global command updates can take a few minutes to show up in clients.'}`);
