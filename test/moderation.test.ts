import { PermissionFlagsBits } from 'discord.js';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  banCommand,
  kickCommand,
  modlogCommand,
  timeoutCommand,
  unbanCommand,
  untimeoutCommand,
  warnCommand,
  warningsCommand,
} from '../src/features/moderation/commands.js';
import { checkModeration } from '../src/features/moderation/permissions.js';
import type { ModerationCheckInput } from '../src/features/moderation/permissions.js';
import {
  NOW,
  asAny,
  makeCommandInteraction,
  makeContext,
  makeGuild,
  makeMember,
  makeTextChannel,
  perms,
  replyText,
} from './helpers.js';

const { ModerateMembers, KickMembers, BanMembers, Administrator, ManageGuild } = PermissionFlagsBits;
const OWNER = '900000000000000009';

describe('checkModeration', () => {
  const base = (): ModerationCheckInput => ({
    action: 'kick',
    guildOwnerId: OWNER,
    actor: { id: 'mod', highestRolePosition: 10, permissions: perms(KickMembers) },
    bot: { id: 'bot', highestRolePosition: 20, permissions: perms(KickMembers) },
    target: { id: 'target', highestRolePosition: 5, permissions: perms() },
    targetUserId: 'target',
  });

  it('allows a valid action', () => {
    expect(checkModeration(base())).toEqual({ ok: true });
  });

  it('requires the moderator to hold the matching permission', () => {
    const input = base();
    input.actor.permissions = perms(ModerateMembers);
    expect(checkModeration(input)).toMatchObject({ ok: false, reason: expect.stringContaining('Kick Members') });
  });

  it('requires the bot to hold the permission except for warnings', () => {
    const input = base();
    input.bot.permissions = perms();
    expect(checkModeration(input)).toMatchObject({ ok: false, reason: expect.stringContaining('I need') });
    input.action = 'warn';
    input.actor.permissions = perms(ModerateMembers);
    expect(checkModeration(input)).toEqual({ ok: true });
  });

  it('blocks self, bot and owner targets', () => {
    expect(checkModeration({ ...base(), targetUserId: 'mod' })).toMatchObject({ reason: "You can't kick yourself." });
    expect(checkModeration({ ...base(), targetUserId: 'bot' })).toMatchObject({ reason: "I can't kick myself." });
    expect(checkModeration({ ...base(), targetUserId: OWNER })).toMatchObject({ reason: "The server owner can't be kicked." });
    expect(checkModeration({ ...base(), action: 'timeout', actor: { ...base().actor, permissions: perms(ModerateMembers) }, bot: { ...base().bot, permissions: perms(ModerateMembers) }, targetUserId: OWNER })).toMatchObject({
      reason: "The server owner can't be timed out.",
    });
  });

  it('enforces the moderator role hierarchy (equal is not enough)', () => {
    const input = base();
    input.target!.highestRolePosition = 10;
    expect(checkModeration(input)).toMatchObject({ ok: false, reason: expect.stringContaining('equal to or above yours') });
  });

  it('lets the server owner bypass the moderator hierarchy but not the bot hierarchy', () => {
    const input = base();
    input.actor.id = OWNER;
    input.target!.highestRolePosition = 15;
    expect(checkModeration(input)).toEqual({ ok: true });
    input.target!.highestRolePosition = 25;
    expect(checkModeration(input)).toMatchObject({ ok: false, reason: expect.stringContaining('My highest role') });
  });

  it('enforces the bot role hierarchy', () => {
    const input = base();
    input.bot.highestRolePosition = 5;
    expect(checkModeration(input)).toMatchObject({ ok: false, reason: expect.stringContaining('My highest role') });
  });

  it('only allows bans for users who are not members', () => {
    expect(checkModeration({ ...base(), target: null })).toMatchObject({ ok: false, reason: expect.stringContaining('not a member') });
    const ban = base();
    ban.action = 'ban';
    ban.actor.permissions = perms(BanMembers);
    ban.bot.permissions = perms(BanMembers);
    expect(checkModeration({ ...ban, target: null })).toEqual({ ok: true });
  });

  it('treats unban as valid only for non-members and skips the role hierarchy', () => {
    const input = base();
    input.action = 'unban';
    input.actor.permissions = perms(BanMembers);
    input.bot.permissions = perms(BanMembers);
    expect(checkModeration({ ...input, target: null })).toEqual({ ok: true });
    expect(checkModeration(input)).toMatchObject({ ok: false, reason: expect.stringContaining('not banned') });
  });

  it('refuses to time out administrators', () => {
    const input = base();
    input.action = 'timeout';
    input.actor.permissions = perms(ModerateMembers);
    input.bot.permissions = perms(ModerateMembers);
    input.target!.permissions = perms(Administrator);
    expect(checkModeration(input)).toMatchObject({ ok: false, reason: "Administrators can't be timed out." });
  });
});

describe('moderation commands', () => {
  let env: ReturnType<typeof makeContext>;
  let me: ReturnType<typeof makeMember>;
  let mod: ReturnType<typeof makeMember>;
  let target: ReturnType<typeof makeMember>;
  let logChannel: ReturnType<typeof makeTextChannel>;
  let guild: ReturnType<typeof makeGuild>;

  beforeEach(() => {
    env = makeContext();
    me = makeMember({ id: '200000000000000002', position: 50, permissions: [Administrator], tag: 'guildkit' });
    mod = makeMember({ id: '300000000000000030', position: 20, permissions: [ModerateMembers, KickMembers, BanMembers, ManageGuild], tag: 'mod' });
    target = makeMember({ id: '400000000000000040', position: 5, tag: 'troublemaker' });
    logChannel = makeTextChannel('500000000000000050');
    guild = makeGuild({ me, channels: [logChannel] });
  });

  const run = async (command: typeof warnCommand, extra: Parameters<typeof makeCommandInteraction>[0] extends infer T ? Partial<T> : never = {}) => {
    const interaction = makeCommandInteraction({
      guild,
      member: mod,
      users: { user: target.user },
      members: { user: target },
      strings: { reason: 'spamming links' },
      ...extra,
    });
    await command.execute(asAny(interaction), env.ctx);
    return interaction;
  };

  it('/warn records a case, DMs the member and logs to the mod-log channel', async () => {
    env.ctx.settings.setModLogChannel(guild.id, logChannel.id);
    const interaction = await run(warnCommand);

    const [modCase] = env.ctx.cases.forTarget(guild.id, target.id);
    expect(modCase).toMatchObject({ caseNumber: 1, action: 'warn', reason: 'spamming links', moderatorId: mod.id, targetTag: 'troublemaker', createdAt: NOW });
    expect(target.user.send).toHaveBeenCalledOnce();
    expect(logChannel.send).toHaveBeenCalledOnce();
    const logged = (logChannel.send.mock.calls[0]![0] as any).embeds[0].data;
    expect(logged.title).toContain('Case #1');
    expect(interaction.deferReply).toHaveBeenCalledOnce();
    expect(replyText(interaction.editReply)).toContain('Active warnings: **1**');
  });

  it('numbers cases sequentially per guild', async () => {
    await run(warnCommand);
    await run(warnCommand);
    await run(kickCommand);
    const numbers = env.ctx.cases.forTarget(guild.id, target.id).map((c) => c.caseNumber);
    expect(numbers).toEqual([3, 2, 1]);
  });

  it('refuses and records nothing when the hierarchy check fails', async () => {
    target.roles.highest.position = 30;
    const interaction = await run(kickCommand);
    expect(target.kick).not.toHaveBeenCalled();
    expect(env.ctx.cases.forTarget(guild.id, target.id)).toHaveLength(0);
    expect(replyText(interaction.reply)).toContain('equal to or above yours');
    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect((interaction.reply.mock.calls[0]![0] as any).flags).toBeDefined();
  });

  it('/timeout parses the duration and calls member.timeout', async () => {
    await run(timeoutCommand, { strings: { duration: '1h30m', reason: 'cool down' } });
    expect(target.timeout).toHaveBeenCalledWith(5_400_000, 'mod: cool down');
    expect(env.ctx.cases.forTarget(guild.id, target.id)[0]).toMatchObject({ action: 'timeout', durationMs: 5_400_000 });
  });

  it('/timeout rejects bad and too-long durations', async () => {
    const bad = await run(timeoutCommand, { strings: { duration: 'soon' } });
    expect(replyText(bad.reply)).toContain('is not a duration');
    const long = await run(timeoutCommand, { strings: { duration: '30d' } });
    expect(replyText(long.reply)).toContain('at most 28 days');
    expect(target.timeout).not.toHaveBeenCalled();
  });

  it('/ban works for users who already left and passes delete_messages', async () => {
    await run(banCommand, { members: { user: null }, integers: { delete_messages: 86_400 } });
    expect(guild.members.ban).toHaveBeenCalledWith(target.id, { reason: 'mod: spamming links', deleteMessageSeconds: 86_400 });
    expect(env.ctx.cases.forTarget(guild.id, target.id)[0]!.action).toBe('ban');
  });

  it('does not record a case when Discord rejects the action', async () => {
    target.kick.mockRejectedValueOnce(new Error('Missing Permissions'));
    const interaction = await run(kickCommand);
    expect(env.ctx.cases.forTarget(guild.id, target.id)).toHaveLength(0);
    expect(replyText(interaction.editReply)).toContain('Discord rejected the kick');
  });

  it('still succeeds when the member has DMs closed', async () => {
    target.user.send.mockRejectedValueOnce(new Error('Cannot send messages to this user'));
    const interaction = await run(warnCommand);
    expect(replyText(interaction.editReply)).toContain('Could not DM');
  });

  it('/warnings list shows history and /warnings clear clears only warnings', async () => {
    await run(warnCommand);
    await run(warnCommand);
    await run(timeoutCommand, { strings: { duration: '10m' } });

    const list = await run(warningsCommand, { subcommand: 'list' });
    const embed = (list.reply.mock.calls[0]![0] as any).embeds[0].data;
    expect(embed.footer.text).toBe('2 active warnings · 3 cases');
    expect(embed.description).toContain('#3');

    const clear = await run(warningsCommand, { subcommand: 'clear' });
    expect(replyText(clear.reply)).toContain('Cleared **2** warnings');
    expect(env.ctx.cases.activeWarningCount(guild.id, target.id)).toBe(0);
    expect(env.ctx.cases.forTarget(guild.id, target.id)).toHaveLength(1);
    expect(env.ctx.cases.forTarget(guild.id, target.id, { includeCleared: true })).toHaveLength(3);
  });

  it('/untimeout lifts an active timeout and records a case', async () => {
    target.timedOutUntil = NOW + 3_600_000;
    const interaction = await run(untimeoutCommand, { strings: { reason: 'apologised' } });
    expect(target.timeout).toHaveBeenCalledWith(null, 'mod: apologised');
    expect(env.ctx.cases.forTarget(guild.id, target.id)[0]).toMatchObject({ action: 'untimeout', reason: 'apologised' });
    expect(replyText(interaction.editReply)).toContain('timeout removed');
  });

  it('/untimeout refuses members who are not timed out', async () => {
    const interaction = await run(untimeoutCommand);
    expect(replyText(interaction.reply)).toContain('is not timed out');
    expect(target.timeout).not.toHaveBeenCalled();
  });

  it('/unban lifts an existing ban without DMing', async () => {
    guild = makeGuild({ me, channels: [logChannel], bannedIds: [target.id] });
    const interaction = await run(unbanCommand, { members: { user: null } });
    expect(guild.members.unban).toHaveBeenCalledWith(target.id, 'mod: spamming links');
    expect(target.user.send).not.toHaveBeenCalled();
    expect(env.ctx.cases.forTarget(guild.id, target.id)[0]!.action).toBe('unban');
    expect(replyText(interaction.editReply)).toContain('unbanned');
  });

  it('/unban reports users who are not banned', async () => {
    const interaction = await run(unbanCommand, { members: { user: null } });
    expect(replyText(interaction.reply)).toContain('is not banned');
    expect(guild.members.unban).not.toHaveBeenCalled();
  });

  it('/modlog set and disable persist the channel', async () => {
    await run(modlogCommand, { subcommand: 'set', channels: { channel: { id: logChannel.id } } });
    expect(env.ctx.settings.get(guild.id).modLogChannelId).toBe(logChannel.id);
    await run(modlogCommand, { subcommand: 'disable' });
    expect(env.ctx.settings.get(guild.id).modLogChannelId).toBeNull();
  });
});
