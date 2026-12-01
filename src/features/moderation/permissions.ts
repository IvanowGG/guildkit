import { PermissionFlagsBits } from 'discord.js';
import type { ModAction } from './cases.js';

/** The bits of a guild member a moderation check needs. Real `GuildMember`s are adapted with `toSubject`. */
export interface ModSubject {
  id: string;
  /** Position of the member's highest role (0 = @everyone). */
  highestRolePosition: number;
  permissions: { has(permission: bigint): boolean };
}

export interface ModerationCheckInput {
  action: ModAction;
  guildOwnerId: string;
  actor: ModSubject;
  bot: ModSubject;
  /** `null` when the user is not (or no longer) a member of the guild. */
  target: ModSubject | null;
  targetUserId: string;
}

export type CheckResult = { ok: true } | { ok: false; reason: string };

export const REQUIRED_PERMISSION: Record<ModAction, bigint> = {
  warn: PermissionFlagsBits.ModerateMembers,
  timeout: PermissionFlagsBits.ModerateMembers,
  kick: PermissionFlagsBits.KickMembers,
  ban: PermissionFlagsBits.BanMembers,
  untimeout: PermissionFlagsBits.ModerateMembers,
  unban: PermissionFlagsBits.BanMembers,
};

const PERMISSION_NAME: Record<ModAction, string> = {
  warn: 'Moderate Members',
  timeout: 'Moderate Members',
  kick: 'Kick Members',
  ban: 'Ban Members',
  untimeout: 'Moderate Members',
  unban: 'Ban Members',
};

const VERB: Record<ModAction, string> = {
  warn: 'warn',
  timeout: 'time out',
  kick: 'kick',
  ban: 'ban',
  untimeout: 'remove the timeout of',
  unban: 'unban',
};

const PAST: Record<ModAction, string> = {
  warn: 'warned',
  timeout: 'timed out',
  kick: 'kicked',
  ban: 'banned',
  untimeout: 'timed out',
  unban: 'banned',
};

const fail = (reason: string): CheckResult => ({ ok: false, reason });

/**
 * Decide whether `actor` may apply `action` to the target, enforcing Discord's role hierarchy for both
 * the moderator and the bot. Pure function: easy to test and identical for every command.
 */
export function checkModeration(input: ModerationCheckInput): CheckResult {
  const { action, actor, bot, target, targetUserId, guildOwnerId } = input;
  const verb = VERB[action];
  const required = REQUIRED_PERMISSION[action];

  if (!actor.permissions.has(required)) {
    return fail(`You need the **${PERMISSION_NAME[action]}** permission to ${verb} members.`);
  }
  // Warnings are only stored by the bot, so it needs no Discord permission for them.
  if (action !== 'warn' && !bot.permissions.has(required)) {
    return fail(`I need the **${PERMISSION_NAME[action]}** permission to ${verb} members.`);
  }
  if (targetUserId === actor.id) return fail(`You can't ${verb} yourself.`);
  if (targetUserId === bot.id) return fail(`I can't ${verb} myself.`);
  if (targetUserId === guildOwnerId) return fail(`The server owner can't be ${PAST[action]}.`);

  if (action === 'unban') {
    // Banned users are never members, and unbanning does not involve the role hierarchy.
    return target ? fail('That user is a member of this server, so they are not banned.') : { ok: true };
  }
  if (!target) {
    // Only bans work on users who already left (pre-emptive ban by ID).
    return action === 'ban' ? { ok: true } : fail('That user is not a member of this server.');
  }

  if (action === 'timeout' && target.permissions.has(PermissionFlagsBits.Administrator)) {
    return fail('Administrators can\'t be timed out.');
  }
  if (actor.id !== guildOwnerId && actor.highestRolePosition <= target.highestRolePosition) {
    return fail(`You can't ${verb} someone whose highest role is equal to or above yours.`);
  }
  if (bot.highestRolePosition <= target.highestRolePosition) {
    return fail(`My highest role must be above the target's highest role to ${verb} them. Move my role up in Server Settings -> Roles.`);
  }
  return { ok: true };
}

/** Adapt a discord.js `GuildMember` (or any compatible object) into a `ModSubject`. */
export function toSubject(member: {
  id: string;
  roles: { highest: { position: number } };
  permissions: { has(permission: bigint): boolean };
}): ModSubject {
  return { id: member.id, highestRolePosition: member.roles.highest.position, permissions: member.permissions };
}
