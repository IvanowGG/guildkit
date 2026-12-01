import type { ButtonHandler, SlashCommand } from '../context.js';
import { moderationCommands } from '../features/moderation/commands.js';
import { pollButtons, pollCommand } from '../features/polls/commands.js';
import { remindCommand } from '../features/reminders/commands.js';
import { roleButtons, rolesCommand } from '../features/roles/commands.js';
import { welcomeCommand } from '../features/welcome/commands.js';

export const commands: SlashCommand[] = [...moderationCommands, welcomeCommand, rolesCommand, pollCommand, remindCommand];

export const buttonHandlers: ButtonHandler[] = [pollButtons, roleButtons];

/** JSON bodies for the Discord "bulk overwrite application commands" endpoint. */
export function commandPayloads() {
  return commands.map((command) => command.data.toJSON());
}
