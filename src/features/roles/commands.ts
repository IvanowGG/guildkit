import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type { BaseMessageOptions, Guild, GuildMember, Role } from 'discord.js';
import type { BotContext, ButtonHandler, SlashCommand } from '../../context.js';
import { COLORS, errorReply, successReply, truncate } from '../../lib/ui.js';
import type { RoleEntry, RolePanel } from './panels.js';

const CUSTOM_EMOJI = /^<a?:(\w{2,32}):(\d{17,20})>$/;

/** Discord is inconsistent about variation selectors (❤ vs ❤️), so compare without them. */
export function emojiKey(name: string): string {
  return name.replace(/\uFE0F/g, '');
}

/**
 * Turn user input into the key we store and compare against reaction events:
 * custom emoji -> its ID, unicode emoji -> the emoji itself. Returns null for plain text.
 */
export function parseEmoji(input: string): { key: string; display: string } | null {
  const text = input.trim();
  const custom = CUSTOM_EMOJI.exec(text);
  if (custom) return { key: custom[2]!, display: text };
  if (/^\p{Extended_Pictographic}/u.test(text) || /^\p{Regional_Indicator}{2}$/u.test(text) || /^[0-9#*]\uFE0F?\u20E3$/u.test(text)) {
    return { key: emojiKey(text), display: text };
  }
  return null;
}

/** Emoji string for display/buttons from a stored key (custom emoji IDs render as `<:_:id>`). */
function emojiDisplay(key: string): string {
  return /^\d{17,20}$/.test(key) ? `<:e:${key}>` : key;
}

export function buildPanelMessage(panel: Pick<RolePanel, 'title' | 'description'>, entries: RoleEntry[]): Pick<BaseMessageOptions, 'embeds' | 'components'> {
  const buttons = entries.filter((e) => e.kind === 'button');
  const reactions = entries.filter((e) => e.kind === 'reaction');

  const parts = [panel.description ?? 'Pick the roles you want. Click again to remove a role.'];
  if (reactions.length > 0) {
    parts.push(reactions.map((e) => `${emojiDisplay(e.emoji!)} → <@&${e.roleId}>`).join('\n'));
  }
  const embed = new EmbedBuilder().setColor(COLORS.brand).setTitle(panel.title).setDescription(parts.join('\n\n'));

  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < buttons.length; i += 5) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        buttons.slice(i, i + 5).map((entry) => {
          const button = new ButtonBuilder().setCustomId(`role:${entry.roleId}`).setLabel(truncate(entry.label, 80)).setStyle(ButtonStyle.Secondary);
          if (entry.emoji) button.setEmoji(emojiDisplay(entry.emoji));
          return button;
        }),
      ),
    );
  }
  return { embeds: [embed], components: rows };
}

/** Why the bot can't hand out a role, or null if it can. */
export function roleAssignProblem(role: Pick<Role, 'id' | 'position' | 'managed'>, guild: Pick<Guild, 'id'>, me: Pick<GuildMember, 'roles' | 'permissions'>): string | null {
  if (role.id === guild.id) return 'The @everyone role cannot be self-assigned.';
  if (role.managed) return 'That role is managed by an integration (bot or booster role) and cannot be assigned.';
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) return 'I need the **Manage Roles** permission.';
  if (role.position >= me.roles.highest.position) {
    return 'That role is above (or equal to) my highest role. Move my role higher in Server Settings -> Roles.';
  }
  return null;
}

/** Re-render a panel's message after its roles change. */
async function refreshPanel(guild: Guild, ctx: BotContext, panel: RolePanel) {
  const channel = await guild.channels.fetch(panel.channelId);
  if (!channel?.isTextBased()) throw new Error('Panel channel is gone');
  const message = await channel.messages.fetch(panel.messageId);
  await message.edit(buildPanelMessage(panel, ctx.panels.entries(panel.id)));
  return message;
}

export const rolesCommand: SlashCommand = {
  data: new SlashCommandBuilder()
    .setName('roles')
    .setDescription('Self-assignable role panels (buttons or reactions)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .setContexts(InteractionContextType.Guild)
    .addSubcommandGroup((g) =>
      g
        .setName('panel')
        .setDescription('Create and manage role panels')
        .addSubcommand((s) =>
          s
            .setName('create')
            .setDescription('Post a new role panel')
            .addChannelOption((o) => o.setName('channel').setDescription('Where to post it').addChannelTypes(ChannelType.GuildText).setRequired(true))
            .addStringOption((o) => o.setName('title').setDescription('Panel title').setRequired(true).setMaxLength(200))
            .addStringOption((o) => o.setName('description').setDescription('Text under the title').setMaxLength(1000)),
        )
        .addSubcommand((s) => s.setName('list').setDescription('List role panels in this server'))
        .addSubcommand((s) =>
          s
            .setName('delete')
            .setDescription('Delete a panel and its message')
            .addIntegerOption((o) => o.setName('panel').setDescription('Panel ID').setRequired(true).setMinValue(1)),
        ),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('add')
        .setDescription('Add a role to a panel')
        .addSubcommand((s) =>
          s
            .setName('button')
            .setDescription('Add a toggle button for a role')
            .addIntegerOption((o) => o.setName('panel').setDescription('Panel ID').setRequired(true).setMinValue(1))
            .addRoleOption((o) => o.setName('role').setDescription('Role to give').setRequired(true))
            .addStringOption((o) => o.setName('label').setDescription('Button text (defaults to the role name)').setMaxLength(80))
            .addStringOption((o) => o.setName('emoji').setDescription('Optional emoji')),
        )
        .addSubcommand((s) =>
          s
            .setName('reaction')
            .setDescription('Give a role when members react with an emoji')
            .addIntegerOption((o) => o.setName('panel').setDescription('Panel ID').setRequired(true).setMinValue(1))
            .addRoleOption((o) => o.setName('role').setDescription('Role to give').setRequired(true))
            .addStringOption((o) => o.setName('emoji').setDescription('Emoji to react with').setRequired(true)),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('remove')
        .setDescription('Remove a role from a panel')
        .addIntegerOption((o) => o.setName('panel').setDescription('Panel ID').setRequired(true).setMinValue(1))
        .addRoleOption((o) => o.setName('role').setDescription('Role to remove').setRequired(true)),
    ),
  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) {
      await interaction.reply(errorReply('Role panels only work inside a server.'));
      return;
    }
    const { guild } = interaction;
    const group = interaction.options.getSubcommandGroup();
    const sub = interaction.options.getSubcommand();

    if (group === 'panel' && sub === 'create') {
      const channel = interaction.options.getChannel('channel', true, [ChannelType.GuildText]);
      const title = interaction.options.getString('title', true);
      const description = interaction.options.getString('description');
      let message;
      try {
        message = await channel.send(buildPanelMessage({ title, description }, []));
      } catch {
        await interaction.reply(errorReply(`I can't post in <#${channel.id}>. Give me **View Channel**, **Send Messages** and **Embed Links** there.`));
        return;
      }
      const panel = ctx.panels.createPanel({ guildId: guild.id, channelId: channel.id, messageId: message.id, title, description });
      await interaction.reply(
        successReply(`Panel **#${panel.id}** posted in <#${channel.id}>. Add roles with \`/roles add button panel:${panel.id}\` or \`/roles add reaction panel:${panel.id}\`.`),
      );
      return;
    }

    if (group === 'panel' && sub === 'list') {
      const panels = ctx.panels.panelsForGuild(guild.id);
      const lines = panels.map((p) => {
        const entries = ctx.panels.entries(p.id);
        return `**#${p.id}** ${truncate(p.title, 60)} · <#${p.channelId}> · ${entries.length} role${entries.length === 1 ? '' : 's'}`;
      });
      await interaction.reply({
        embeds: [new EmbedBuilder().setColor(COLORS.brand).setTitle('Role panels').setDescription(lines.join('\n') || 'No panels yet. Create one with `/roles panel create`.')],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const panelId = interaction.options.getInteger('panel', true);
    const panel = ctx.panels.panel(panelId);
    if (!panel || panel.guildId !== guild.id) {
      await interaction.reply(errorReply(`There is no panel #${panelId} in this server. See \`/roles panel list\`.`));
      return;
    }

    if (group === 'panel' && sub === 'delete') {
      ctx.panels.deletePanel(panel.id);
      try {
        const channel = await guild.channels.fetch(panel.channelId);
        if (channel?.isTextBased()) await (await channel.messages.fetch(panel.messageId)).delete();
      } catch {
        // Message already gone; the database row is what matters.
      }
      await interaction.reply(successReply(`Panel #${panel.id} deleted.`));
      return;
    }

    const role = interaction.options.getRole('role', true);

    if (sub === 'remove') {
      const removed = ctx.panels.removeEntry(panel.id, role.id);
      if (removed) await refreshPanel(guild, ctx, panel).catch(() => null);
      await interaction.reply(removed ? successReply(`Removed <@&${role.id}> from panel #${panel.id}.`) : errorReply('That role is not on this panel.'));
      return;
    }

    const problem = roleAssignProblem(role, guild, guild.members.me!);
    if (problem) {
      await interaction.reply(errorReply(problem));
      return;
    }
    if (interaction.user.id !== guild.ownerId && role.position >= interaction.member.roles.highest.position) {
      await interaction.reply(errorReply('You can only add roles below your own highest role.'));
      return;
    }

    const rawEmoji = interaction.options.getString('emoji');
    const emoji = rawEmoji ? parseEmoji(rawEmoji) : null;
    if (rawEmoji && !emoji) {
      await interaction.reply(errorReply(`\`${rawEmoji}\` is not an emoji. Use a unicode emoji like 🎮 or a custom one from this server.`));
      return;
    }

    const kind = sub === 'reaction' ? 'reaction' : 'button';
    const result = ctx.panels.addEntry({
      panelId: panel.id,
      kind,
      roleId: role.id,
      label: interaction.options.getString('label') ?? role.name,
      emoji: emoji?.key ?? null,
    });
    if (typeof result === 'string') {
      await interaction.reply(errorReply(result));
      return;
    }

    try {
      const message = await refreshPanel(guild, ctx, panel);
      if (kind === 'reaction') await message.react(emoji!.display);
    } catch (error) {
      ctx.logger.warn(`Could not update role panel #${panel.id}`, error);
      await interaction.reply(errorReply('Saved, but I could not update the panel message (was it deleted, or can I not react there?).'));
      return;
    }
    await interaction.reply(successReply(`Added <@&${role.id}> as a ${kind} role on panel #${panel.id}.`));
  },
};

/** Toggle a role when a member clicks a panel button. */
export const roleButtons: ButtonHandler = {
  prefix: 'role',
  async handle(interaction, ctx) {
    if (!interaction.inCachedGuild()) return;
    const roleId = interaction.customId.split(':')[1]!;
    const panel = ctx.panels.panelByMessage(interaction.message.id);
    if (!panel || !ctx.panels.entries(panel.id, 'button').some((e) => e.roleId === roleId)) {
      await interaction.reply(errorReply('This button is no longer linked to a role.'));
      return;
    }
    const role = interaction.guild.roles.cache.get(roleId);
    if (!role) {
      await interaction.reply(errorReply('That role was deleted. Ask a moderator to update the panel.'));
      return;
    }
    const problem = roleAssignProblem(role, interaction.guild, interaction.guild.members.me!);
    if (problem) {
      await interaction.reply(errorReply(problem));
      return;
    }

    const member = interaction.member;
    const has = member.roles.cache.has(roleId);
    try {
      if (has) await member.roles.remove(roleId, 'Role panel');
      else await member.roles.add(roleId, 'Role panel');
    } catch (error) {
      ctx.logger.warn(`Role toggle failed for ${member.id}`, error);
      await interaction.reply(errorReply('Discord refused to change your roles. Ask a moderator to check my permissions.'));
      return;
    }
    await interaction.reply(successReply(has ? `Removed <@&${roleId}>.` : `You now have <@&${roleId}>.`));
  },
};

/** Minimal shapes so the reaction logic can be tested without real discord.js objects. */
export interface ReactionEvent {
  messageId: string;
  emoji: { id: string | null; name: string | null };
  userId: string;
  isBot: boolean;
  guild: Pick<Guild, 'id' | 'members' | 'roles'> | null;
}

/** Add/remove the mapped role for a reaction on a panel message. Returns what happened, for logs/tests. */
export async function applyReactionRole(event: ReactionEvent, added: boolean, ctx: BotContext): Promise<'added' | 'removed' | 'ignored'> {
  if (event.isBot || !event.guild) return 'ignored';
  const key = event.emoji.id ?? (event.emoji.name ? emojiKey(event.emoji.name) : null);
  if (!key) return 'ignored';
  const entry = ctx.panels.reactionEntry(event.messageId, key);
  if (!entry) return 'ignored';

  const role = event.guild.roles.cache.get(entry.roleId);
  const me = event.guild.members.me;
  if (!role || !me || roleAssignProblem(role, event.guild, me)) return 'ignored';

  const member = await event.guild.members.fetch(event.userId);
  if (added) {
    if (member.roles.cache.has(role.id)) return 'ignored';
    await member.roles.add(role.id, 'Reaction role');
    return 'added';
  }
  if (!member.roles.cache.has(role.id)) return 'ignored';
  await member.roles.remove(role.id, 'Reaction role');
  return 'removed';
}
