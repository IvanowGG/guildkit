import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type { BaseMessageOptions } from 'discord.js';
import type { ButtonHandler, SlashCommand } from '../../context.js';
import { formatDuration, parseDuration } from '../../lib/duration.js';
import { COLORS, errorReply, timestamp, truncate } from '../../lib/ui.js';
import { MAX_POLL_OPTIONS, normalizeOptions, progressBar, winners } from './polls.js';
import type { Poll } from './polls.js';

export const MAX_POLL_DURATION_MS = 30 * 86_400_000;
const LETTERS = ['🇦', '🇧', '🇨', '🇩', '🇪'];

/** Embed + buttons for a poll; shows live counts while open and final results when closed. */
export function buildPollMessage(poll: Poll, counts: number[]): Pick<BaseMessageOptions, 'embeds' | 'components'> {
  const total = counts.reduce((a, b) => a + b, 0);
  const top = poll.closed ? new Set(winners(counts)) : new Set<number>();

  const lines = poll.options.map((option, i) => {
    const n = counts[i] ?? 0;
    const pct = total === 0 ? 0 : Math.round((n / total) * 100);
    const crown = top.has(i) ? ' 🏆' : '';
    return `${LETTERS[i]} **${option}**${crown}\n\`${progressBar(total === 0 ? 0 : n / total)}\` ${n} vote${n === 1 ? '' : 's'} · ${pct}%`;
  });

  const embed = new EmbedBuilder()
    .setColor(poll.closed ? COLORS.muted : COLORS.brand)
    .setTitle(`📊 ${truncate(poll.question, 240)}`)
    .setDescription(lines.join('\n\n'))
    .addFields({
      name: poll.closed ? 'Poll closed' : 'Ends',
      value: poll.closed ? `Final results · ${total} vote${total === 1 ? '' : 's'}` : `${timestamp(poll.endsAt, 'R')} · ${total} vote${total === 1 ? '' : 's'}`,
    })
    .setFooter({ text: poll.closed ? `Poll #${poll.id}` : `Poll #${poll.id} · one vote per person · click again to withdraw` });

  const optionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    poll.options.map((option, i) =>
      new ButtonBuilder()
        .setCustomId(`poll:${poll.id}:${i}`)
        .setLabel(truncate(`${option} (${counts[i] ?? 0})`, 80))
        .setEmoji(LETTERS[i]!)
        .setStyle(top.has(i) ? ButtonStyle.Success : ButtonStyle.Secondary)
        .setDisabled(poll.closed),
    ),
  );
  const components = [optionRow];
  if (!poll.closed) {
    components.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`poll:${poll.id}:end`).setLabel('End poll').setStyle(ButtonStyle.Danger),
      ),
    );
  }
  return { embeds: [embed], components };
}

const builder = new SlashCommandBuilder()
  .setName('poll')
  .setDescription('Start a button poll with live results')
  .setContexts(InteractionContextType.Guild)
  .addStringOption((o) => o.setName('question').setDescription('What are you asking?').setRequired(true).setMaxLength(240))
  .addStringOption((o) => o.setName('option1').setDescription('Choice 1').setRequired(true).setMaxLength(80))
  .addStringOption((o) => o.setName('option2').setDescription('Choice 2').setRequired(true).setMaxLength(80));
for (let i = 3; i <= MAX_POLL_OPTIONS; i += 1) {
  builder.addStringOption((o) => o.setName(`option${i}`).setDescription(`Choice ${i}`).setMaxLength(80));
}
builder.addStringOption((o) => o.setName('duration').setDescription('How long it runs, e.g. 30m, 2h, 3d (default 1d, max 30d)'));

export const pollCommand: SlashCommand = {
  data: builder,
  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) {
      await interaction.reply(errorReply('Polls only work inside a server.'));
      return;
    }
    const question = interaction.options.getString('question', true).trim();
    const options = normalizeOptions(
      Array.from({ length: MAX_POLL_OPTIONS }, (_, i) => interaction.options.getString(`option${i + 1}`)),
    );
    if (typeof options === 'string') {
      await interaction.reply(errorReply(options));
      return;
    }
    const rawDuration = interaction.options.getString('duration') ?? '1d';
    const durationMs = parseDuration(rawDuration);
    if (!durationMs) {
      await interaction.reply(errorReply(`\`${rawDuration}\` is not a duration. Try \`30m\`, \`2h\` or \`3d\`.`));
      return;
    }
    if (durationMs > MAX_POLL_DURATION_MS) {
      await interaction.reply(errorReply(`Polls can run for at most ${formatDuration(MAX_POLL_DURATION_MS)}.`));
      return;
    }

    const poll = ctx.polls.repo.create({
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      creatorId: interaction.user.id,
      question,
      options,
      endsAt: ctx.now() + durationMs,
    });
    const response = await interaction.reply({ ...buildPollMessage(poll, ctx.polls.repo.tally(poll)), withResponse: true });
    const messageId = response.resource?.message?.id;
    if (messageId) ctx.polls.repo.setMessageId(poll.id, messageId);
    ctx.polls.schedule(poll);
  },
};

const VOTE_FEEDBACK = {
  added: (option: string) => `Vote recorded for **${option}**.`,
  changed: (option: string) => `Vote changed to **${option}**.`,
  removed: (option: string) => `Vote for **${option}** withdrawn.`,
};

export const pollButtons: ButtonHandler = {
  prefix: 'poll',
  async handle(interaction, ctx) {
    const [, rawId, action] = interaction.customId.split(':');
    const pollId = Number(rawId);
    const poll = ctx.polls.repo.get(pollId);
    if (!poll) {
      await interaction.reply(errorReply('This poll no longer exists.'));
      return;
    }

    if (action === 'end') {
      const canManage =
        interaction.user.id === poll.creatorId ||
        (interaction.inCachedGuild() && interaction.member.permissions.has(PermissionFlagsBits.ManageMessages));
      if (!canManage) {
        await interaction.reply(errorReply('Only the poll creator or moderators with Manage Messages can end this poll.'));
        return;
      }
      await interaction.deferUpdate();
      await ctx.polls.close(pollId);
      return;
    }

    const outcome = ctx.polls.repo.vote(pollId, interaction.user.id, Number(action));
    if (outcome.status === 'closed') {
      await interaction.reply(errorReply('This poll has ended.'));
      return;
    }
    if (outcome.status === 'not-found' || outcome.status === 'invalid-option') {
      await interaction.reply(errorReply('That option is not part of this poll.'));
      return;
    }
    await interaction.update(buildPollMessage(poll, ctx.polls.repo.tally(poll)));
    await interaction.followUp({
      content: VOTE_FEEDBACK[outcome.status](poll.options[outcome.optionIndex]!),
      flags: MessageFlags.Ephemeral,
    });
  },
};
