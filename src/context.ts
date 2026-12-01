import type { DatabaseSync } from 'node:sqlite';
import type { ButtonInteraction, ChatInputCommandInteraction, RESTPostAPIChatInputApplicationCommandsJSONBody } from 'discord.js';
import { GuildSettingsRepository } from './db/settings.js';
import { CaseRepository } from './features/moderation/cases.js';
import { PollRepository } from './features/polls/polls.js';
import { PollService } from './features/polls/service.js';
import type { DeliverReminder } from './features/reminders/reminders.js';
import { ReminderRepository, ReminderService } from './features/reminders/reminders.js';
import { RolePanelRepository } from './features/roles/panels.js';
import type { Logger } from './lib/logger.js';
import { TimerScheduler } from './lib/scheduler.js';

/** Everything a command or event handler needs. Built once at startup, faked in tests. */
export interface BotContext {
  settings: GuildSettingsRepository;
  cases: CaseRepository;
  panels: RolePanelRepository;
  polls: PollService;
  reminders: ReminderService;
  scheduler: TimerScheduler;
  logger: Logger;
  now: () => number;
  /** Download an avatar for the welcome card; resolves `null` on any failure. */
  fetchImage: (url: string) => Promise<Buffer | null>;
}

export interface SlashCommand {
  data: { name: string; toJSON(): RESTPostAPIChatInputApplicationCommandsJSONBody };
  execute(interaction: ChatInputCommandInteraction, ctx: BotContext): Promise<void>;
}

/** Buttons are routed by the part of `customId` before the first `:`. */
export interface ButtonHandler {
  prefix: string;
  handle(interaction: ButtonInteraction, ctx: BotContext): Promise<void>;
}

export async function fetchImage(url: string): Promise<Buffer | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    if (!response.ok) return null;
    return Buffer.from(await response.arrayBuffer());
  } catch {
    return null;
  }
}

export interface ContextOptions {
  logger: Logger;
  deliverReminder: DeliverReminder;
  now?: () => number;
  fetchImage?: (url: string) => Promise<Buffer | null>;
}

export function createContext(db: DatabaseSync, options: ContextOptions): BotContext {
  const now = options.now ?? Date.now;
  const scheduler = new TimerScheduler((key, error) => options.logger.error(`Scheduled task ${key} failed`, error), now);
  return {
    settings: new GuildSettingsRepository(db),
    cases: new CaseRepository(db),
    panels: new RolePanelRepository(db),
    polls: new PollService(new PollRepository(db, now), scheduler, options.logger),
    reminders: new ReminderService(new ReminderRepository(db), scheduler, options.deliverReminder, options.logger, now),
    scheduler,
    logger: options.logger,
    now,
    fetchImage: options.fetchImage ?? fetchImage,
  };
}
