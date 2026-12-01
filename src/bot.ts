import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import type { Interaction, MessageReaction, PartialMessageReaction, PartialUser, User } from 'discord.js';
import type { BotContext, ButtonHandler, SlashCommand } from './context.js';
import { buildPollMessage } from './features/polls/commands.js';
import { reminderMessage } from './features/reminders/commands.js';
import type { Reminder } from './features/reminders/reminders.js';
import { applyReactionRole } from './features/roles/commands.js';
import { welcomeMember } from './features/welcome/commands.js';
import { errorReply } from './lib/ui.js';

/**
 * Gateway intents. GuildMembers is privileged: enable "Server Members Intent" in the Developer Portal.
 * Partials let reaction roles work on panel messages posted before the last restart.
 */
export function createClient(): Client {
  return new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessageReactions],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.User, Partials.GuildMember],
    allowedMentions: { parse: [] },
  });
}

/** Route one interaction to its command or button handler, turning crashes into a friendly reply. */
export async function routeInteraction(
  interaction: Interaction,
  ctx: BotContext,
  commands: ReadonlyMap<string, SlashCommand>,
  buttons: ReadonlyMap<string, ButtonHandler>,
): Promise<void> {
  let label = 'interaction';
  try {
    if (interaction.isChatInputCommand()) {
      label = `/${interaction.commandName}`;
      const command = commands.get(interaction.commandName);
      if (!command) {
        await interaction.reply(errorReply('Unknown command. The command list may be outdated: run `npm run register`.'));
        return;
      }
      await command.execute(interaction, ctx);
    } else if (interaction.isButton()) {
      const prefix = interaction.customId.split(':')[0]!;
      label = `button ${prefix}`;
      const handler = buttons.get(prefix);
      if (handler) await handler.handle(interaction, ctx);
    }
  } catch (error) {
    ctx.logger.error(`Error handling ${label}`, error);
    if (!interaction.isRepliable()) return;
    const payload = errorReply('Something went wrong while running that. The error has been logged.');
    try {
      if (interaction.replied || interaction.deferred) await interaction.followUp(payload);
      else await interaction.reply(payload);
    } catch {
      // Interaction expired; nothing else we can do.
    }
  }
}

/** Post a due reminder in its channel, falling back to a DM. */
export async function deliverReminder(client: Client, reminder: Reminder): Promise<void> {
  const payload = reminderMessage(reminder);
  try {
    const channel = await client.channels.fetch(reminder.channelId);
    if (channel?.isSendable()) {
      await channel.send(payload);
      return;
    }
  } catch {
    // Channel gone or no access: try DMs below.
  }
  const user = await client.users.fetch(reminder.userId);
  await user.send(payload);
}

async function onReaction(
  reaction: MessageReaction | PartialMessageReaction,
  user: User | PartialUser,
  added: boolean,
  ctx: BotContext,
): Promise<void> {
  try {
    const full = reaction.partial ? await reaction.fetch() : reaction;
    await applyReactionRole(
      {
        messageId: full.message.id,
        emoji: { id: full.emoji.id, name: full.emoji.name },
        userId: user.id,
        // Skip bots, including our own reactions that seed a panel.
        isBot: Boolean(user.bot) || user.id === reaction.client.user.id,
        guild: full.message.guild,
      },
      added,
      ctx,
    );
  } catch (error) {
    ctx.logger.warn('Reaction role update failed', error);
  }
}

export function registerEvents(client: Client, ctx: BotContext, commands: SlashCommand[], buttons: ButtonHandler[]): void {
  const commandMap = new Map(commands.map((c) => [c.data.name, c]));
  const buttonMap = new Map(buttons.map((b) => [b.prefix, b]));

  client.once(Events.ClientReady, (ready) => {
    const reminders = ctx.reminders.restore();
    const polls = ctx.polls.restore();
    ctx.logger.info(`Logged in as ${ready.user.tag} · ${ready.guilds.cache.size} server(s) · restored ${reminders} reminder(s) and ${polls} poll(s)`);
  });

  ctx.polls.setClosedHook(async (poll, counts) => {
    if (!poll.messageId) return;
    const channel = await client.channels.fetch(poll.channelId);
    if (!channel?.isTextBased()) return;
    const message = await channel.messages.fetch(poll.messageId);
    await message.edit(buildPollMessage(poll, counts));
  });

  client.on(Events.InteractionCreate, (interaction) => void routeInteraction(interaction, ctx, commandMap, buttonMap));
  client.on(Events.GuildMemberAdd, (member) => void welcomeMember(member, ctx));
  client.on(Events.MessageReactionAdd, (reaction, user) => void onReaction(reaction, user, true, ctx));
  client.on(Events.MessageReactionRemove, (reaction, user) => void onReaction(reaction, user, false, ctx));
  client.on(Events.Error, (error) => ctx.logger.error('Discord client error', error));
  client.on(Events.Warn, (message) => ctx.logger.warn(message));
}
