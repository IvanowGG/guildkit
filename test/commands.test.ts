import { describe, expect, it, vi } from 'vitest';
import { routeInteraction } from '../src/bot.js';
import { buttonHandlers, commandPayloads, commands } from '../src/commands/index.js';
import { registerCommands } from '../src/commands/register.js';
import type { ButtonHandler, SlashCommand } from '../src/context.js';
import { asAny, makeContext } from './helpers.js';

type Option = { name: string; description: string; options?: Option[]; choices?: unknown[] };

function walk(options: Option[] | undefined, visit: (o: Option) => void) {
  for (const option of options ?? []) {
    visit(option);
    walk(option.options, visit);
  }
}

describe('command registry', () => {
  it('registers the expected commands with unique names', () => {
    const names = commandPayloads().map((p) => p.name);
    expect(names).toEqual(['warn', 'timeout', 'untimeout', 'kick', 'ban', 'unban', 'warnings', 'modlog', 'welcome', 'roles', 'poll', 'remind']);
    expect(new Set(names).size).toBe(names.length);
  });

  it('stays within Discord limits for names, descriptions and option counts', () => {
    for (const payload of commandPayloads()) {
      expect(payload.name).toMatch(/^[-_a-z0-9]{1,32}$/);
      expect(payload.description.length).toBeLessThanOrEqual(100);
      expect(payload.options?.length ?? 0).toBeLessThanOrEqual(25);
      walk(payload.options as Option[], (option) => {
        expect(option.name).toMatch(/^[-_a-z0-9]{1,32}$/);
        expect(option.description.length).toBeGreaterThan(0);
        expect(option.description.length).toBeLessThanOrEqual(100);
        expect(option.options?.length ?? 0).toBeLessThanOrEqual(25);
      });
    }
  });

  it('locks moderation commands to members with the right permission by default', () => {
    const byName = Object.fromEntries(commandPayloads().map((p) => [p.name, p]));
    expect(byName.ban!.default_member_permissions).toBe('4');
    expect(byName.kick!.default_member_permissions).toBe('2');
    expect(byName.warn!.default_member_permissions).toBe(String(1n << 40n));
    expect(byName.poll!.default_member_permissions).toBeUndefined();
  });

  it('has a button handler for every customId prefix the bot emits', () => {
    expect(buttonHandlers.map((b) => b.prefix).sort()).toEqual(['poll', 'role']);
  });
});

describe('routeInteraction', () => {
  const chatInput = (commandName: string) => ({
    commandName,
    replied: false,
    deferred: false,
    isChatInputCommand: () => true,
    isButton: () => false,
    isRepliable: () => true,
    reply: vi.fn(async (..._args: any[]) => ({})),
    followUp: vi.fn(async (..._args: any[]) => ({})),
  });

  it('dispatches slash commands by name', async () => {
    const { ctx } = makeContext();
    const execute = vi.fn(async () => {});
    const command = { data: { name: 'ping', toJSON: () => ({}) as any }, execute } as SlashCommand;
    const interaction = chatInput('ping');
    await routeInteraction(asAny(interaction), ctx, new Map([['ping', command]]), new Map());
    expect(execute).toHaveBeenCalledWith(interaction, ctx);
  });

  it('answers unknown commands with a hint to re-register', async () => {
    const { ctx } = makeContext();
    const interaction = chatInput('ghost');
    await routeInteraction(asAny(interaction), ctx, new Map(), new Map());
    expect(JSON.stringify(interaction.reply.mock.calls[0]![0])).toContain('npm run register');
  });

  it('turns handler crashes into an ephemeral error (followUp if already replied)', async () => {
    const { ctx } = makeContext();
    const command = {
      data: { name: 'boom', toJSON: () => ({}) as any },
      execute: vi.fn(async (interaction: any) => {
        interaction.replied = true;
        throw new Error('kaboom');
      }),
    } as unknown as SlashCommand;
    const interaction = chatInput('boom');
    await routeInteraction(asAny(interaction), ctx, new Map([['boom', command]]), new Map());
    expect(interaction.reply).not.toHaveBeenCalled();
    expect(JSON.stringify(interaction.followUp.mock.calls[0]![0])).toContain('Something went wrong');
  });

  it('routes buttons by customId prefix', async () => {
    const { ctx } = makeContext();
    const handle = vi.fn(async () => {});
    const handler: ButtonHandler = { prefix: 'poll', handle };
    const button = { customId: 'poll:1:0', isChatInputCommand: () => false, isButton: () => true, isRepliable: () => true };
    await routeInteraction(asAny(button), ctx, new Map(), new Map([['poll', handler]]));
    expect(handle).toHaveBeenCalledWith(button, ctx);
  });

  it('exports every command module', () => {
    expect(commands).toHaveLength(12);
  });
});

describe('registerCommands', () => {
  it('PUTs every command to the global route', async () => {
    const put = vi.fn(async (_route: string, options: { body: unknown }) => options.body);
    const count = await registerCommands({ token: 't', clientId: '123456789012345678' }, { put });
    expect(count).toBe(12);
    expect(put).toHaveBeenCalledWith('/applications/123456789012345678/commands', { body: commandPayloads() });
  });

  it('uses the guild route when a guild is given', async () => {
    const put = vi.fn(async (..._args: any[]) => []);
    await registerCommands({ token: 't', clientId: '123456789012345678', guildId: '876543210987654321' }, { put });
    expect(put.mock.calls[0]![0]).toBe('/applications/123456789012345678/guilds/876543210987654321/commands');
  });
});
