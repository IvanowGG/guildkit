import { ChannelType, EmbedBuilder, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import type {
  ChatInputCommandInteraction,
  Guild,
  GuildMember,
  SlashCommandStringOption,
  SlashCommandUserOption,
  User,
} from 'discord.js';
import type { BotContext, SlashCommand } from '../../context.js';
import { MAX_TIMEOUT_MS, formatDuration, parseDuration } from '../../lib/duration.js';
import { COLORS, errorReply, successReply, timestamp, truncate } from '../../lib/ui.js';
import type { ModAction, ModCase } from './cases.js';
import { checkModeration, toSubject } from './permissions.js';

const ACTION_STYLE: Record<ModAction, { color: number; title: string; emoji: string }> = {
  warn: { color: COLORS.warning, title: 'Warned', emoji: '⚠️' },
  timeout: { color: COLORS.info, title: 'Timed out', emoji: '⏱️' },
  kick: { color: 0xe67e22, title: 'Kicked', emoji: '👢' },
  ban: { color: COLORS.danger, title: 'Banned', emoji: '🔨' },
  untimeout: { color: COLORS.success, title: 'Timeout removed', emoji: '🔊' },
  unban: { color: COLORS.success, title: 'Unbanned', emoji: '🕊️' },
};

export function caseEmbed(modCase: ModCase): EmbedBuilder {
  const style = ACTION_STYLE[modCase.action];
  const embed = new EmbedBuilder()
    .setColor(style.color)
    .setTitle(`${style.emoji} Case #${modCase.caseNumber} · ${style.title}`)
    .addFields(
      { name: 'Member', value: `<@${modCase.targetId}> (${modCase.targetTag})`, inline: true },
      { name: 'Moderator', value: `<@${modCase.moderatorId}>`, inline: true },
    )
    .setTimestamp(modCase.createdAt)
    .setFooter({ text: `User ID: ${modCase.targetId}` });
  if (modCase.durationMs) embed.addFields({ name: 'Duration', value: formatDuration(modCase.durationMs), inline: true });
  embed.addFields({ name: 'Reason', value: truncate(modCase.reason, 1000) });
  return embed;
}

/** Post the case to the configured mod-log channel. Silently skips if unset or unreachable. */
export async function sendModLog(guild: Guild, ctx: BotContext, modCase: ModCase): Promise<boolean> {
  const { modLogChannelId } = ctx.settings.get(guild.id);
  if (!modLogChannelId) return false;
  try {
    const channel = await guild.channels.fetch(modLogChannelId);
    if (!channel?.isTextBased()) return false;
    await channel.send({ embeds: [caseEmbed(modCase)] });
    return true;
  } catch (error) {
    ctx.logger.warn(`Mod-log channel ${modLogChannelId} in guild ${guild.id} is unreachable`, error);
    return false;
  }
}

async function notifyTarget(
  user: User,
  guildName: string,
  action: ModAction,
  reason: string,
  durationMs: number | undefined,
): Promise<boolean> {
  const style = ACTION_STYLE[action];
  const embed = new EmbedBuilder()
    .setColor(style.color)
    .setTitle(`${style.emoji} ${style.title} in ${guildName}`)
    .addFields({ name: 'Reason', value: truncate(reason, 1000) });
  if (durationMs) embed.addFields({ name: 'Duration', value: formatDuration(durationMs) });
  try {
    await user.send({ embeds: [embed] });
    return true;
  } catch {
    return false; // DMs closed; not an error.
  }
}

interface ModerateOptions {
  durationMs?: number;
  deleteMessageSeconds?: number;
}

/** Shared flow for /warn, /timeout, /kick and /ban: check -> act -> record -> log -> confirm. */
export async function moderate(
  interaction: ChatInputCommandInteraction,
  ctx: BotContext,
  action: ModAction,
  options: ModerateOptions = {},
): Promise<ModCase | null> {
  if (!interaction.inCachedGuild()) {
    await interaction.reply(errorReply('This command only works inside a server.'));
    return null;
  }
  const { guild } = interaction;
  const user = interaction.options.getUser('user', true);
  const target = interaction.options.getMember('user') as GuildMember | null;
  const reason = interaction.options.getString('reason')?.trim() || 'No reason provided';
  const me = guild.members.me;
  if (!me) {
    await interaction.reply(errorReply('I could not resolve my own member in this server. Try again in a moment.'));
    return null;
  }

  const check = checkModeration({
    action,
    guildOwnerId: guild.ownerId,
    actor: toSubject(interaction.member),
    bot: toSubject(me),
    target: target ? toSubject(target) : null,
    targetUserId: user.id,
  });
  if (!check.ok) {
    await interaction.reply(errorReply(check.reason));
    return null;
  }

  if (action === 'untimeout' && !target?.isCommunicationDisabled()) {
    await interaction.reply(errorReply(`**${user.tag}** is not timed out.`));
    return null;
  }
  if (action === 'unban') {
    const banned = await guild.bans.fetch(user.id).then(
      () => true,
      () => false,
    );
    if (!banned) {
      await interaction.reply(errorReply(`**${user.tag}** is not banned.`));
      return null;
    }
  }

  // DM + action + mod log can take longer than Discord's 3-second reply window.
  await interaction.deferReply();
  const auditReason = `${interaction.user.tag}: ${reason}`.slice(0, 512);

  // DM before kicking/banning: afterwards we may no longer share a server with them.
  // Unbanned users usually share no server with the bot, so don't even try.
  const dmSent = action === 'unban' ? true : await notifyTarget(user, guild.name, action, reason, options.durationMs);

  try {
    if (action === 'timeout') await target!.timeout(options.durationMs!, auditReason);
    else if (action === 'kick') await target!.kick(auditReason);
    else if (action === 'ban') {
      await guild.members.ban(user.id, { reason: auditReason, deleteMessageSeconds: options.deleteMessageSeconds ?? 0 });
    } else if (action === 'untimeout') await target!.timeout(null, auditReason);
    else if (action === 'unban') await guild.members.unban(user.id, auditReason);
  } catch (error) {
    ctx.logger.error(`Failed to ${action} ${user.id} in ${guild.id}`, error);
    await interaction.editReply({ embeds: errorReply(`Discord rejected the ${action}. Check my permissions and role position.`).embeds });
    return null;
  }

  // Only record the case once Discord accepted the action.
  const modCase = ctx.cases.create({
    guildId: guild.id,
    action,
    targetId: user.id,
    targetTag: user.tag,
    moderatorId: interaction.user.id,
    reason,
    durationMs: options.durationMs ?? null,
    createdAt: ctx.now(),
  });

  await sendModLog(guild, ctx, modCase);

  const lines = [`**${user.tag}** ${ACTION_STYLE[action].title.toLowerCase()} · Case #${modCase.caseNumber}`, `Reason: ${reason}`];
  if (options.durationMs) lines.push(`Until ${timestamp(ctx.now() + options.durationMs, 'f')}`);
  if (action === 'warn') lines.push(`Active warnings: **${ctx.cases.activeWarningCount(guild.id, user.id)}**`);
  if (!dmSent) lines.push('-# Could not DM the member (DMs closed).');
  await interaction.editReply({
    embeds: [new EmbedBuilder().setColor(ACTION_STYLE[action].color).setDescription(`${ACTION_STYLE[action].emoji} ${lines.join('\n')}`)],
  });
  return modCase;
}

const userOption = (verb: string) => (o: SlashCommandUserOption) =>
  o.setName('user').setDescription(`Member to ${verb}`).setRequired(true);
const reasonOption = (o: SlashCommandStringOption) =>
  o.setName('reason').setDescription('Reason (shown in the mod log and DM)').setMaxLength(500);

export const warnCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Warn a member and record it in their history')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setContexts(InteractionContextType.Guild)
    .addUserOption(userOption('warn'))
    .addStringOption(reasonOption),
  async execute(interaction, ctx) {
    await moderate(interaction, ctx, 'warn');
  },
};

export const timeoutCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Time a member out (they cannot talk or join voice)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setContexts(InteractionContextType.Guild)
    .addUserOption(userOption('time out'))
    .addStringOption((o) => o.setName('duration').setDescription('e.g. 10m, 2h, 1d (max 28d)').setRequired(true))
    .addStringOption(reasonOption),
  async execute(interaction, ctx) {
    const raw = interaction.options.getString('duration', true);
    const durationMs = parseDuration(raw);
    if (!durationMs) {
      await interaction.reply(errorReply(`\`${raw}\` is not a duration. Try \`10m\`, \`2h\` or \`1d 12h\`.`));
      return;
    }
    if (durationMs > MAX_TIMEOUT_MS) {
      await interaction.reply(errorReply('Discord timeouts can be at most 28 days.'));
      return;
    }
    await moderate(interaction, ctx, 'timeout', { durationMs });
  },
};

export const kickCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Kick a member from the server')
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .setContexts(InteractionContextType.Guild)
    .addUserOption(userOption('kick'))
    .addStringOption(reasonOption),
  async execute(interaction, ctx) {
    await moderate(interaction, ctx, 'kick');
  },
};

export const banCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Ban a user (works for users who already left, too)')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .setContexts(InteractionContextType.Guild)
    .addUserOption(userOption('ban'))
    .addStringOption(reasonOption)
    .addIntegerOption((o) =>
      o
        .setName('delete_messages')
        .setDescription('Delete their recent messages')
        .addChoices(
          { name: "Don't delete any", value: 0 },
          { name: 'Previous hour', value: 3_600 },
          { name: 'Previous 24 hours', value: 86_400 },
          { name: 'Previous 7 days', value: 604_800 },
        ),
    ),
  async execute(interaction, ctx) {
    await moderate(interaction, ctx, 'ban', { deleteMessageSeconds: interaction.options.getInteger('delete_messages') ?? 0 });
  },
};

export const untimeoutCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('untimeout')
    .setDescription("Remove a member's timeout early")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setContexts(InteractionContextType.Guild)
    .addUserOption(userOption('remove the timeout of'))
    .addStringOption(reasonOption),
  async execute(interaction, ctx) {
    await moderate(interaction, ctx, 'untimeout');
  },
};

export const unbanCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Lift a ban (pass the user ID if they are not in your member list)')
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('user').setDescription('User (or user ID) to unban').setRequired(true))
    .addStringOption(reasonOption),
  async execute(interaction, ctx) {
    await moderate(interaction, ctx, 'unban');
  },
};

export const warningsCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('warnings')
    .setDescription("View or clear a member's moderation history")
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('list')
        .setDescription('Show warnings and other cases for a member')
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('clear')
        .setDescription('Clear all active warnings for a member (history is kept)')
        .addUserOption((o) => o.setName('user').setDescription('Member').setRequired(true)),
    ),
  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) {
      await interaction.reply(errorReply('This command only works inside a server.'));
      return;
    }
    const user = interaction.options.getUser('user', true);
    const sub = interaction.options.getSubcommand();

    if (sub === 'clear') {
      const cleared = ctx.cases.clearWarnings(interaction.guildId, user.id);
      await interaction.reply(
        cleared > 0
          ? successReply(`Cleared **${cleared}** warning${cleared === 1 ? '' : 's'} for **${user.tag}**.`, false)
          : errorReply(`**${user.tag}** has no active warnings.`),
      );
      return;
    }

    const cases = ctx.cases.forTarget(interaction.guildId, user.id);
    const warnings = cases.filter((c) => c.action === 'warn').length;
    const embed = new EmbedBuilder()
      .setColor(COLORS.brand)
      .setAuthor({ name: `History for ${user.tag}`, iconURL: user.displayAvatarURL() })
      .setFooter({ text: `${warnings} active warning${warnings === 1 ? '' : 's'} · ${cases.length} case${cases.length === 1 ? '' : 's'}` });
    embed.setDescription(
      cases.length === 0
        ? 'Clean record. ✨'
        : cases
            .slice(0, 15)
            .map((c) => {
              const style = ACTION_STYLE[c.action];
              const extra = c.durationMs ? ` (${formatDuration(c.durationMs)})` : '';
              return `${style.emoji} **#${c.caseNumber}** ${style.title}${extra} · ${timestamp(c.createdAt, 'R')} by <@${c.moderatorId}>\n> ${truncate(c.reason, 120)}`;
            })
            .join('\n'),
    );
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};

export const modlogCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('modlog')
    .setDescription('Configure where moderation cases are logged')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('set')
        .setDescription('Log every case to a channel')
        .addChannelOption((o) =>
          o.setName('channel').setDescription('Log channel').addChannelTypes(ChannelType.GuildText).setRequired(true),
        ),
    )
    .addSubcommand((s) => s.setName('disable').setDescription('Stop logging cases')),
  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) {
      await interaction.reply(errorReply('This command only works inside a server.'));
      return;
    }
    if (interaction.options.getSubcommand() === 'disable') {
      ctx.settings.setModLogChannel(interaction.guildId, null);
      await interaction.reply(successReply('Mod log disabled.'));
      return;
    }
    const channel = interaction.options.getChannel('channel', true);
    ctx.settings.setModLogChannel(interaction.guildId, channel.id);
    await interaction.reply(successReply(`Moderation cases will be logged in <#${channel.id}>.`));
  },
};

export const moderationCommands = [
  warnCommand,
  timeoutCommand,
  untimeoutCommand,
  kickCommand,
  banCommand,
  unbanCommand,
  warningsCommand,
  modlogCommand,
];
