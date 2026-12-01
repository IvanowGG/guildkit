/**
 * Hand-rolled discord.js fakes: plain objects with `vi.fn()` methods, shaped like the
 * small slice of the API each handler touches. Nothing here opens a connection.
 */
import { PermissionFlagsBits } from 'discord.js';
import { vi } from 'vitest';
import { createContext } from '../src/context.js';
import type { DeliverReminder } from '../src/features/reminders/reminders.js';
import { openDatabase } from '../src/db/database.js';
import { silentLogger } from '../src/lib/logger.js';

export const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);

export function makeContext(overrides: { deliverReminder?: DeliverReminder; now?: () => number } = {}) {
  const db = openDatabase(':memory:');
  const deliverReminder = overrides.deliverReminder ?? vi.fn(async (..._args: any[]) => {});
  const ctx = createContext(db, {
    logger: silentLogger,
    deliverReminder,
    now: overrides.now ?? (() => NOW),
    fetchImage: vi.fn(async (..._args: any[]) => null),
  });
  return { db, ctx, deliverReminder };
}

export function perms(...bits: bigint[]) {
  return {
    has: (permission: bigint) => bits.includes(PermissionFlagsBits.Administrator) || bits.includes(permission),
  };
}

export interface FakeMemberInit {
  id: string;
  position?: number;
  permissions?: bigint[];
  roleIds?: string[];
  tag?: string;
}

export function makeUser(id: string, tag = `user${id}`) {
  return {
    id,
    tag,
    username: tag,
    bot: false,
    send: vi.fn(async (..._args: any[]) => ({})),
    toString: () => `<@${id}>`,
    displayAvatarURL: () => `https://cdn.example/avatars/${id}.png`,
  };
}

export function makeMember(init: FakeMemberInit) {
  const roleIds = new Set(init.roleIds ?? []);
  const user = makeUser(init.id, init.tag);
  return {
    id: init.id,
    user,
    displayName: user.username,
    roles: {
      highest: { position: init.position ?? 0 },
      cache: { has: (roleId: string) => roleIds.has(roleId) },
      add: vi.fn(async (roleId: string) => void roleIds.add(roleId)),
      remove: vi.fn(async (roleId: string) => void roleIds.delete(roleId)),
    },
    permissions: perms(...(init.permissions ?? [])),
    timedOutUntil: null as number | null,
    isCommunicationDisabled(): boolean {
      return this.timedOutUntil !== null && this.timedOutUntil > Date.now();
    },
    timeout: vi.fn(async (..._args: any[]) => ({})),
    kick: vi.fn(async (..._args: any[]) => ({})),
    displayAvatarURL: user.displayAvatarURL,
  };
}

export type FakeMember = ReturnType<typeof makeMember>;

export function makeTextChannel(id: string) {
  const channel = {
    id,
    isTextBased: () => true,
    send: vi.fn(async (payload: unknown) => ({ id: `msg-in-${id}`, payload })),
    message: {
      id: `msg-in-${id}`,
      edit: vi.fn(async (..._args: any[]) => ({})),
      react: vi.fn(async (..._args: any[]) => ({})),
      delete: vi.fn(async (..._args: any[]) => ({})),
    },
    messages: { fetch: vi.fn() as any },
  };
  channel.messages.fetch = vi.fn(async () => channel.message);
  return channel;
}

export function makeGuild(init: { id?: string; ownerId?: string; me: FakeMember; members?: FakeMember[]; bannedIds?: string[]; channels?: ReturnType<typeof makeTextChannel>[]; roles?: Record<string, { id: string; position: number; managed?: boolean; name?: string }> }) {
  const channels = new Map((init.channels ?? []).map((c) => [c.id, c]));
  const roles = new Map(Object.entries(init.roles ?? {}));
  return {
    id: init.id ?? '100000000000000001',
    name: 'Test Guild',
    ownerId: init.ownerId ?? '900000000000000009',
    memberCount: 42,
    members: {
      me: init.me,
      ban: vi.fn(async (..._args: any[]) => ({})),
      unban: vi.fn(async (..._args: any[]) => ({})),
      fetch: vi.fn(async (id: string) => {
        const found = (init.members ?? []).find((m) => m.id === id);
        if (!found) throw new Error('Unknown Member');
        return found;
      }),
    },
    channels: { fetch: vi.fn(async (id: string) => channels.get(id) ?? null) },
    bans: {
      fetch: vi.fn(async (userId: string) => {
        if (!(init.bannedIds ?? []).includes(userId)) throw new Error('Unknown Ban');
        return { user: { id: userId } };
      }),
    },
    roles: { cache: { get: (id: string) => roles.get(id) }, fetch: vi.fn(async (id: string) => roles.get(id) ?? null) },
  };
}

export type FakeGuild = ReturnType<typeof makeGuild>;

interface InteractionInit {
  guild: FakeGuild;
  member: FakeMember;
  subcommand?: string;
  subcommandGroup?: string;
  strings?: Record<string, string | null>;
  integers?: Record<string, number | null>;
  users?: Record<string, ReturnType<typeof makeUser>>;
  members?: Record<string, FakeMember | null>;
  channels?: Record<string, { id: string }>;
  roles?: Record<string, { id: string; position: number; managed?: boolean; name?: string }>;
  channelId?: string;
}

/** A fake `ChatInputCommandInteraction` in a cached guild. */
export function makeCommandInteraction(init: InteractionInit) {
  const required = <T>(map: Record<string, T> | undefined, name: string, req?: boolean): T | null => {
    const value = map?.[name] ?? null;
    if (req && value === null) throw new Error(`missing required option ${name}`);
    return value;
  };
  // Real GuildMembers know their guild.
  (init.member as FakeMember & { guild?: FakeGuild }).guild = init.guild;
  const interaction = {
    guild: init.guild,
    guildId: init.guild.id,
    channelId: init.channelId ?? '300000000000000003',
    channel: makeTextChannel(init.channelId ?? '300000000000000003'),
    member: init.member,
    user: init.member.user,
    replied: false,
    deferred: false,
    inCachedGuild: () => true,
    inGuild: () => true,
    reply: vi.fn(async (..._args: any[]) => ({ resource: { message: { id: '777000000000000777' } } })),
    followUp: vi.fn(async (..._args: any[]) => ({})),
    deferReply: vi.fn(async (..._args: any[]) => ({})),
    editReply: vi.fn(async (..._args: any[]) => ({})),
    options: {
      getSubcommand: () => init.subcommand ?? null,
      getSubcommandGroup: () => init.subcommandGroup ?? null,
      getString: (name: string, req?: boolean) => required(init.strings, name, req),
      getInteger: (name: string, req?: boolean) => required(init.integers, name, req),
      getUser: (name: string, req?: boolean) => required(init.users, name, req),
      getMember: (name: string) => init.members?.[name] ?? null,
      getChannel: (name: string, req?: boolean) => required(init.channels, name, req),
      getRole: (name: string, req?: boolean) => required(init.roles, name, req),
    },
  };
  return interaction;
}

/** A fake `ButtonInteraction`. */
export function makeButtonInteraction(init: { customId: string; member: FakeMember; guild?: FakeGuild; message?: unknown }) {
  return {
    customId: init.customId,
    guild: init.guild,
    guildId: init.guild?.id ?? null,
    member: init.member,
    user: init.member.user,
    message: init.message ?? { id: '555000000000000555' },
    inCachedGuild: () => Boolean(init.guild),
    reply: vi.fn(async (..._args: any[]) => ({})),
    update: vi.fn(async (..._args: any[]) => ({})),
    followUp: vi.fn(async (..._args: any[]) => ({})),
    deferUpdate: vi.fn(async (..._args: any[]) => ({})),
  };
}

/** Pull the first embed's description out of a reply payload. */
export function replyText(mock: { mock: { calls: unknown[][] } }, call = 0): string {
  const payload = mock.mock.calls[call]?.[0] as { content?: string; embeds?: { data: { description?: string; title?: string } }[] };
  return [payload?.content, payload?.embeds?.[0]?.data.title, payload?.embeds?.[0]?.data.description].filter(Boolean).join('\n');
}

export function asAny<T>(value: T): any {
  return value;
}
