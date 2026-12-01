import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { SlashCommand } from '../../context.js';
import { MAX_REMINDER_MS, formatDuration, parseDuration } from '../../lib/duration.js';
import { COLORS, errorReply, successReply, timestamp, truncate } from '../../lib/ui.js';
import { MAX_PENDING_PER_USER } from './reminders.js';
import type { Reminder } from './reminders.js';

/** The message posted when a reminder fires. */
export function reminderMessage(reminder: Reminder) {
  return {
    content: `⏰ <@${reminder.userId}>, you asked me to remind you:`,
    embeds: [
      new EmbedBuilder()
        .setColor(COLORS.brand)
        .setDescription(truncate(reminder.text, 2000))
        .setFooter({ text: `Reminder #${reminder.id}` })
        .setTimestamp(reminder.createdAt),
    ],
    allowedMentions: { users: [reminder.userId] },
  };
}

export const remindCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('remind')
    .setDescription('Personal reminders that survive bot restarts')
    .addSubcommand((s) =>
      s
        .setName('set')
        .setDescription('Remind me about something later')
        .addStringOption((o) => o.setName('in').setDescription('When, e.g. 10m, 2h30m, 3d, 1w').setRequired(true))
        .addStringOption((o) => o.setName('text').setDescription('What to remind you about').setRequired(true).setMaxLength(1000)),
    )
    .addSubcommand((s) => s.setName('list').setDescription('Show your pending reminders'))
    .addSubcommand((s) =>
      s
        .setName('cancel')
        .setDescription('Cancel one of your reminders')
        .addIntegerOption((o) => o.setName('id').setDescription('Reminder number from /remind list').setRequired(true).setMinValue(1)),
    ),
  async execute(interaction, ctx) {
    const sub = interaction.options.getSubcommand();
    const userId = interaction.user.id;

    if (sub === 'list') {
      const pending = ctx.reminders.list(userId);
      const embed = new EmbedBuilder()
        .setColor(COLORS.brand)
        .setTitle('⏰ Your reminders')
        .setDescription(
          pending.length === 0
            ? 'Nothing pending. Use `/remind set` to add one.'
            : pending.map((r) => `**#${r.id}** · ${timestamp(r.dueAt, 'R')} · ${truncate(r.text, 80)}`).join('\n'),
        );
      await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
      return;
    }

    if (sub === 'cancel') {
      const id = interaction.options.getInteger('id', true);
      await interaction.reply(
        ctx.reminders.cancel(id, userId) ? successReply(`Reminder #${id} cancelled.`) : errorReply(`You have no pending reminder #${id}.`),
      );
      return;
    }

    const raw = interaction.options.getString('in', true);
    const text = interaction.options.getString('text', true).trim();
    const delayMs = parseDuration(raw);
    if (!delayMs) {
      await interaction.reply(errorReply(`\`${raw}\` is not a duration. Try \`10m\`, \`2h30m\` or \`3d\`.`));
      return;
    }
    if (delayMs < 10_000) {
      await interaction.reply(errorReply('Reminders must be at least 10 seconds away.'));
      return;
    }
    if (delayMs > MAX_REMINDER_MS) {
      await interaction.reply(errorReply(`Reminders can be at most ${formatDuration(MAX_REMINDER_MS)} away.`));
      return;
    }
    if (ctx.reminders.list(userId).length >= MAX_PENDING_PER_USER) {
      await interaction.reply(errorReply(`You already have ${MAX_PENDING_PER_USER} pending reminders. Cancel some first.`));
      return;
    }
    if (!interaction.channelId) {
      await interaction.reply(errorReply('I could not tell which channel to remind you in.'));
      return;
    }

    const reminder = ctx.reminders.create({ userId, guildId: interaction.guildId, channelId: interaction.channelId, text, delayMs });
    await interaction.reply(successReply(`Reminder **#${reminder.id}** set for ${timestamp(reminder.dueAt, 'f')} (${timestamp(reminder.dueAt, 'R')}).`));
  },
};
