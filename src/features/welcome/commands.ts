import { AttachmentBuilder, ChannelType, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import type { BaseMessageOptions } from 'discord.js';
import type { BotContext, SlashCommand } from '../../context.js';
import { DEFAULT_WELCOME_MESSAGE } from '../../db/settings.js';
import type { GuildSettings } from '../../db/settings.js';
import { errorReply, successReply } from '../../lib/ui.js';
import { formatWelcomeMessage, parseHexColor, renderWelcomeCard } from './card.js';

/** The parts of a `GuildMember` the welcome flow needs. */
export interface WelcomeMember {
  id: string;
  displayName: string;
  user: { bot: boolean; username: string };
  displayAvatarURL(options: { extension: 'png'; size: 256 }): string;
  guild: { id: string; name: string; memberCount: number; channels: { fetch(id: string): Promise<unknown> } };
}

export async function buildWelcomePayload(member: WelcomeMember, settings: GuildSettings, ctx: BotContext): Promise<BaseMessageOptions> {
  const avatar = await ctx.fetchImage(member.displayAvatarURL({ extension: 'png', size: 256 }));
  const png = await renderWelcomeCard({
    username: member.displayName,
    serverName: member.guild.name,
    memberCount: member.guild.memberCount,
    avatar,
    colorFrom: settings.welcomeColorFrom,
    colorTo: settings.welcomeColorTo,
  });
  return {
    content: formatWelcomeMessage(settings.welcomeMessage ?? DEFAULT_WELCOME_MESSAGE, {
      userMention: `<@${member.id}>`,
      username: member.displayName,
      serverName: member.guild.name,
      memberCount: member.guild.memberCount,
    }),
    files: [new AttachmentBuilder(png, { name: 'welcome.png', description: `Welcome card for ${member.displayName}` })],
    allowedMentions: { users: [member.id] },
  };
}

/** `guildMemberAdd` handler. Returns true when a welcome message was sent. */
export async function welcomeMember(member: WelcomeMember, ctx: BotContext): Promise<boolean> {
  if (member.user.bot) return false;
  const settings = ctx.settings.get(member.guild.id);
  if (!settings.welcomeEnabled || !settings.welcomeChannelId) return false;
  try {
    const channel = (await member.guild.channels.fetch(settings.welcomeChannelId)) as {
      isTextBased(): boolean;
      send(payload: BaseMessageOptions): Promise<unknown>;
    } | null;
    if (!channel?.isTextBased()) return false;
    await channel.send(await buildWelcomePayload(member, settings, ctx));
    return true;
  } catch (error) {
    ctx.logger.warn(`Welcome message failed in guild ${member.guild.id}`, error);
    return false;
  }
}

export const welcomeCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('welcome')
    .setDescription('Greet new members with a generated image card')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('setup')
        .setDescription('Enable welcome cards in a channel')
        .addChannelOption((o) => o.setName('channel').setDescription('Where to greet people').addChannelTypes(ChannelType.GuildText).setRequired(true))
        .addStringOption((o) => o.setName('color_from').setDescription('Gradient start colour, e.g. #5865F2'))
        .addStringOption((o) => o.setName('color_to').setDescription('Gradient end colour, e.g. #EB459E (same as start = solid)'))
        .addStringOption((o) =>
          o.setName('message').setDescription('Text above the card. Placeholders: {user} {username} {server} {count}').setMaxLength(500),
        ),
    )
    .addSubcommand((s) => s.setName('test').setDescription('Preview the welcome card using yourself'))
    .addSubcommand((s) => s.setName('disable').setDescription('Stop sending welcome cards')),
  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) {
      await interaction.reply(errorReply('This command only works inside a server.'));
      return;
    }
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;

    if (sub === 'disable') {
      ctx.settings.disableWelcome(guildId);
      await interaction.reply(successReply('Welcome cards disabled.'));
      return;
    }

    if (sub === 'test') {
      const settings = ctx.settings.get(guildId);
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const payload = await buildWelcomePayload(interaction.member, settings, ctx);
      const where = settings.welcomeEnabled && settings.welcomeChannelId ? `<#${settings.welcomeChannelId}>` : 'nowhere yet (run `/welcome setup`)';
      await interaction.editReply({ ...payload, content: `-# Preview · new members are greeted in ${where}\n${payload.content}` });
      return;
    }

    const channel = interaction.options.getChannel('channel', true);
    const current = ctx.settings.get(guildId);
    const rawFrom = interaction.options.getString('color_from');
    const rawTo = interaction.options.getString('color_to');
    const colorFrom = rawFrom ? parseHexColor(rawFrom) : current.welcomeColorFrom;
    const colorTo = rawTo ? parseHexColor(rawTo) : current.welcomeColorTo;
    if (!colorFrom || !colorTo) {
      await interaction.reply(errorReply('Colours must be hex codes like `#5865F2` or `#abc`.'));
      return;
    }
    const message = interaction.options.getString('message') ?? current.welcomeMessage;
    ctx.settings.setWelcome(guildId, { channelId: channel.id, message, colorFrom, colorTo });
    await interaction.reply(successReply(`Welcome cards enabled in <#${channel.id}> (${colorFrom} → ${colorTo}). Try \`/welcome test\`.`));
  },
};
