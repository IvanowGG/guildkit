import { REST, Routes } from 'discord.js';
import { commandPayloads } from './index.js';

export interface RegisterTarget {
  token: string;
  clientId: string;
  /** Register to one guild (instant) instead of globally. */
  guildId?: string | undefined;
}

/** Minimal REST surface, so tests can pass a fake instead of hitting Discord. */
export interface CommandRest {
  put(route: `/${string}`, options: { body: unknown }): Promise<unknown>;
}

/** Bulk-overwrite the application's slash commands. Returns how many Discord accepted. */
export async function registerCommands(target: RegisterTarget, rest: CommandRest = new REST().setToken(target.token)): Promise<number> {
  const route = target.guildId
    ? Routes.applicationGuildCommands(target.clientId, target.guildId)
    : Routes.applicationCommands(target.clientId);
  const result = await rest.put(route, { body: commandPayloads() });
  return Array.isArray(result) ? result.length : 0;
}
