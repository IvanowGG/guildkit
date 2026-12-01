import { PermissionFlagsBits } from 'discord.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyReactionRole, buildPanelMessage, parseEmoji, roleButtons, rolesCommand } from '../src/features/roles/commands.js';
import type { RoleEntry } from '../src/features/roles/panels.js';
import {
  asAny,
  makeButtonInteraction,
  makeCommandInteraction,
  makeContext,
  makeGuild,
  makeMember,
  makeTextChannel,
  replyText,
} from './helpers.js';

const { ManageRoles, Administrator } = PermissionFlagsBits;
const GAMERS = { id: '700000000000000071', position: 5, managed: false, name: 'Gamers' };
const ARTISTS = { id: '700000000000000072', position: 6, managed: false, name: 'Artists' };
const ADMINS = { id: '700000000000000073', position: 60, managed: false, name: 'Admins' };
const BOOSTER = { id: '700000000000000074', position: 2, managed: true, name: 'Server Booster' };

describe('parseEmoji', () => {
  it('accepts unicode and custom emoji', () => {
    expect(parseEmoji('🎮')).toEqual({ key: '🎮', display: '🎮' });
    expect(parseEmoji(' \u2764\uFE0F ')).toEqual({ key: '\u2764', display: '\u2764\uFE0F' });
    expect(parseEmoji('1\uFE0F\u20E3')?.display).toBe('1\uFE0F\u20E3');
    expect(parseEmoji('\u{1F1E7}\u{1F1EC}')).not.toBeNull(); // flag
    expect(parseEmoji('<:pepe:123456789012345678>')).toEqual({ key: '123456789012345678', display: '<:pepe:123456789012345678>' });
    expect(parseEmoji('<a:dance:123456789012345678>')?.key).toBe('123456789012345678');
  });

  it('rejects plain text', () => {
    expect(parseEmoji('gamer')).toBeNull();
    expect(parseEmoji(':smile:')).toBeNull();
  });
});

describe('buildPanelMessage', () => {
  it('lays out up to five buttons per row and lists reaction roles', () => {
    const entries: RoleEntry[] = Array.from({ length: 7 }, (_, i) => ({ id: i, panelId: 1, kind: 'button' as const, roleId: `r${i}`, label: `Role ${i}`, emoji: null }));
    entries.push({ id: 99, panelId: 1, kind: 'reaction', roleId: 'rx', label: 'X', emoji: '🎨' });
    const message = buildPanelMessage({ title: 'Pick roles', description: null }, entries);
    const rows = (message.components as any[]).map((r) => r.toJSON());
    expect(rows.map((r) => r.components.length)).toEqual([5, 2]);
    expect(rows[0].components[0].custom_id).toBe('role:r0');
    expect((message.embeds as any[])[0].data.description).toContain('🎨 → <@&rx>');
  });
});

describe('/roles command', () => {
  let env: ReturnType<typeof makeContext>;
  let me: ReturnType<typeof makeMember>;
  let admin: ReturnType<typeof makeMember>;
  let channel: ReturnType<typeof makeTextChannel>;
  let guild: ReturnType<typeof makeGuild>;

  beforeEach(() => {
    env = makeContext();
    me = makeMember({ id: 'bot', position: 50, permissions: [ManageRoles] });
    admin = makeMember({ id: 'admin', position: 40, permissions: [ManageRoles] });
    channel = makeTextChannel('800000000000000080');
    guild = makeGuild({ me, channels: [channel], roles: { [GAMERS.id]: GAMERS, [ARTISTS.id]: ARTISTS, [ADMINS.id]: ADMINS, [BOOSTER.id]: BOOSTER } });
  });

  const run = async (group: string | undefined, subcommand: string, opts: Partial<Parameters<typeof makeCommandInteraction>[0]> = {}) => {
    const interaction = makeCommandInteraction({ guild, member: admin, subcommandGroup: group, subcommand, ...opts });
    await rolesCommand.execute(asAny(interaction), env.ctx);
    return interaction;
  };

  const createPanel = async () => {
    await run('panel', 'create', { channels: { channel }, strings: { title: 'Pick your roles', description: null } });
    return env.ctx.panels.panelsForGuild(guild.id)[0]!;
  };

  it('creates a panel message and persists it', async () => {
    const panel = await createPanel();
    expect(channel.send).toHaveBeenCalledOnce();
    expect(panel).toMatchObject({ title: 'Pick your roles', channelId: channel.id, messageId: `msg-in-${channel.id}` });
  });

  it('explains missing channel permissions when the panel cannot be posted', async () => {
    channel.send.mockRejectedValueOnce(new Error('Missing Access'));
    const interaction = await run('panel', 'create', { channels: { channel }, strings: { title: 'Roles' } });
    expect(replyText(interaction.reply)).toContain("can't post in");
    expect(env.ctx.panels.panelsForGuild(guild.id)).toHaveLength(0);
  });

  it('adds a button role and re-renders the panel', async () => {
    const panel = await createPanel();
    const added = await run('add', 'button', { integers: { panel: panel.id }, roles: { role: GAMERS }, strings: { emoji: '🎮' } });
    expect(replyText(added.reply)).toContain('as a button role');
    expect(env.ctx.panels.entries(panel.id)).toEqual([expect.objectContaining({ kind: 'button', roleId: GAMERS.id, label: 'Gamers', emoji: '🎮' })]);
    const edited = channel.message.edit.mock.calls[0]![0] as any;
    expect(edited.components[0].toJSON().components[0]).toMatchObject({ custom_id: `role:${GAMERS.id}`, label: 'Gamers' });
  });

  it('adds a reaction role and reacts to the panel', async () => {
    const panel = await createPanel();
    await run('add', 'reaction', { integers: { panel: panel.id }, roles: { role: ARTISTS }, strings: { emoji: '🎨' } });
    expect(channel.message.react).toHaveBeenCalledWith('🎨');
    expect(env.ctx.panels.reactionEntry(panel.messageId, '🎨')?.roleId).toBe(ARTISTS.id);
  });

  it('refuses roles the bot or the moderator cannot manage', async () => {
    const panel = await createPanel();
    const above = await run('add', 'button', { integers: { panel: panel.id }, roles: { role: ADMINS } });
    expect(replyText(above.reply)).toContain('above (or equal to) my highest role');
    const managed = await run('add', 'button', { integers: { panel: panel.id }, roles: { role: BOOSTER } });
    expect(replyText(managed.reply)).toContain('managed by an integration');
    admin.roles.highest.position = 4;
    const tooHigh = await run('add', 'button', { integers: { panel: panel.id }, roles: { role: GAMERS } });
    expect(replyText(tooHigh.reply)).toContain('below your own highest role');
    expect(env.ctx.panels.entries(panel.id)).toHaveLength(0);
  });

  it('rejects unknown panels, bad emoji and duplicate reaction emoji', async () => {
    const missing = await run('add', 'button', { integers: { panel: 42 }, roles: { role: GAMERS } });
    expect(replyText(missing.reply)).toContain('no panel #42');
    const panel = await createPanel();
    const bad = await run('add', 'reaction', { integers: { panel: panel.id }, roles: { role: GAMERS }, strings: { emoji: 'gamer' } });
    expect(replyText(bad.reply)).toContain('is not an emoji');
    await run('add', 'reaction', { integers: { panel: panel.id }, roles: { role: GAMERS }, strings: { emoji: '🎮' } });
    const dup = await run('add', 'reaction', { integers: { panel: panel.id }, roles: { role: ARTISTS }, strings: { emoji: '🎮' } });
    expect(replyText(dup.reply)).toContain('already used');
  });

  it('removes roles and deletes panels', async () => {
    const panel = await createPanel();
    await run('add', 'button', { integers: { panel: panel.id }, roles: { role: GAMERS } });
    await run(undefined, 'remove', { integers: { panel: panel.id }, roles: { role: GAMERS } });
    expect(env.ctx.panels.entries(panel.id)).toHaveLength(0);
    await run('panel', 'delete', { integers: { panel: panel.id } });
    expect(env.ctx.panels.panel(panel.id)).toBeUndefined();
    expect(channel.message.delete).toHaveBeenCalledOnce();
  });
});

describe('role panel buttons', () => {
  const setup = () => {
    const env = makeContext();
    const me = makeMember({ id: 'bot', position: 50, permissions: [Administrator] });
    const guild = makeGuild({ me, roles: { [GAMERS.id]: GAMERS, [ADMINS.id]: ADMINS } });
    const panel = env.ctx.panels.createPanel({ guildId: guild.id, channelId: 'c', messageId: 'panel-msg', title: 'Roles', description: null });
    env.ctx.panels.addEntry({ panelId: panel.id, kind: 'button', roleId: GAMERS.id, label: 'Gamers', emoji: null });
    const member = makeMember({ id: 'member' });
    const click = (roleId: string, messageId = 'panel-msg') =>
      makeButtonInteraction({ customId: `role:${roleId}`, member, guild, message: { id: messageId } });
    return { env, member, click };
  };

  it('toggles the role on and off', async () => {
    const { env, member, click } = setup();
    const first = click(GAMERS.id);
    await roleButtons.handle(asAny(first), env.ctx);
    expect(member.roles.add).toHaveBeenCalledWith(GAMERS.id, 'Role panel');
    expect(replyText(first.reply)).toContain('You now have');

    const second = click(GAMERS.id);
    await roleButtons.handle(asAny(second), env.ctx);
    expect(member.roles.remove).toHaveBeenCalledWith(GAMERS.id, 'Role panel');
    expect(replyText(second.reply)).toContain('Removed');
  });

  it('ignores buttons whose role is not on the panel', async () => {
    const { env, member, click } = setup();
    const stale = click(ADMINS.id);
    await roleButtons.handle(asAny(stale), env.ctx);
    expect(member.roles.add).not.toHaveBeenCalled();
    expect(replyText(stale.reply)).toContain('no longer linked');
  });

  it('reports Discord errors without crashing', async () => {
    const { env, member, click } = setup();
    member.roles.add.mockRejectedValueOnce(new Error('Missing Permissions'));
    const interaction = click(GAMERS.id);
    await roleButtons.handle(asAny(interaction), env.ctx);
    expect(replyText(interaction.reply)).toContain('refused');
  });
});

describe('reaction roles', () => {
  it('adds and removes the mapped role, ignoring bots and unmapped emoji', async () => {
    const env = makeContext();
    const me = makeMember({ id: 'bot', position: 50, permissions: [ManageRoles] });
    const member = makeMember({ id: 'member' });
    const guild = makeGuild({ me, members: [member], roles: { [ARTISTS.id]: ARTISTS } });
    const panel = env.ctx.panels.createPanel({ guildId: guild.id, channelId: 'c', messageId: 'panel-msg', title: 'Roles', description: null });
    env.ctx.panels.addEntry({ panelId: panel.id, kind: 'reaction', roleId: ARTISTS.id, label: 'Artists', emoji: '🎨' });

    const event = { messageId: 'panel-msg', emoji: { id: null, name: '🎨' }, userId: 'member', isBot: false, guild: asAny(guild) };
    expect(await applyReactionRole(event, true, env.ctx)).toBe('added');
    expect(member.roles.add).toHaveBeenCalledWith(ARTISTS.id, 'Reaction role');
    expect(await applyReactionRole(event, false, env.ctx)).toBe('removed');
    expect(await applyReactionRole({ ...event, isBot: true }, true, env.ctx)).toBe('ignored');
    expect(await applyReactionRole({ ...event, emoji: { id: null, name: '🍕' } }, true, env.ctx)).toBe('ignored');
    expect(await applyReactionRole({ ...event, messageId: 'other' }, true, env.ctx)).toBe('ignored');
  });

  it('matches emoji with and without the variation selector', async () => {
    const env = makeContext();
    const me = makeMember({ id: 'bot', position: 50, permissions: [ManageRoles] });
    const member = makeMember({ id: 'member' });
    const guild = makeGuild({ me, members: [member], roles: { [ARTISTS.id]: ARTISTS } });
    const panel = env.ctx.panels.createPanel({ guildId: guild.id, channelId: 'c', messageId: 'panel-msg', title: 'Roles', description: null });
    env.ctx.panels.addEntry({ panelId: panel.id, kind: 'reaction', roleId: ARTISTS.id, label: 'Artists', emoji: parseEmoji('\u2764\uFE0F')!.key });
    const event = { messageId: 'panel-msg', emoji: { id: null, name: '\u2764' }, userId: 'member', isBot: false, guild: asAny(guild) };
    expect(await applyReactionRole(event, true, env.ctx)).toBe('added');
  });
});
