import { describe, expect, it, vi } from 'vitest';
import { welcomeCommand, welcomeMember } from '../src/features/welcome/commands.js';
import { asAny, makeCommandInteraction, makeContext, makeGuild, makeMember, makeTextChannel, replyText } from './helpers.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function setup() {
  const env = makeContext();
  const channel = makeTextChannel('110000000000000011');
  const guild = makeGuild({ me: makeMember({ id: 'bot' }), channels: [channel] });
  const admin = makeMember({ id: 'admin', tag: 'Ada' });
  const run = async (subcommand: string, opts: Partial<Parameters<typeof makeCommandInteraction>[0]> = {}) => {
    const interaction = makeCommandInteraction({ guild, member: admin, subcommand, ...opts });
    await welcomeCommand.execute(asAny(interaction), env.ctx);
    return interaction;
  };
  const newcomer = (bot = false) => ({
    id: '120000000000000012',
    displayName: 'Grace',
    user: { bot, username: 'grace' },
    displayAvatarURL: vi.fn(() => 'https://cdn.example/a.png'),
    guild: { id: guild.id, name: 'Test Guild', memberCount: 128, channels: guild.channels },
  });
  return { env, channel, guild, admin, run, newcomer };
}

describe('/welcome', () => {
  it('setup stores channel, normalised colours and message', async () => {
    const { env, channel, guild, run } = setup();
    const reply = await run('setup', { channels: { channel }, strings: { color_from: '#0EA5E9', color_to: 'a855f7', message: 'Hey {user}!' } });
    expect(replyText(reply.reply)).toContain('Welcome cards enabled');
    expect(env.ctx.settings.get(guild.id)).toMatchObject({
      welcomeEnabled: true,
      welcomeChannelId: channel.id,
      welcomeColorFrom: '#0ea5e9',
      welcomeColorTo: '#a855f7',
      welcomeMessage: 'Hey {user}!',
    });
  });

  it('setup rejects invalid colours', async () => {
    const { env, channel, guild, run } = setup();
    const reply = await run('setup', { channels: { channel }, strings: { color_from: 'blue' } });
    expect(replyText(reply.reply)).toContain('hex codes');
    expect(env.ctx.settings.get(guild.id).welcomeEnabled).toBe(false);
  });

  it('test renders a PNG preview for the invoking member', async () => {
    const { run } = setup();
    const reply = await run('test');
    expect(reply.deferReply).toHaveBeenCalledOnce();
    const payload = reply.editReply.mock.calls[0]![0] as any;
    expect(payload.content).toContain('Preview');
    const file = payload.files[0];
    expect(file.name).toBe('welcome.png');
    expect(Buffer.from(file.attachment).subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
  });

  it('disable turns greetings off', async () => {
    const { env, channel, guild, run } = setup();
    await run('setup', { channels: { channel } });
    await run('disable');
    expect(env.ctx.settings.get(guild.id).welcomeEnabled).toBe(false);
  });
});

describe('welcomeMember (guildMemberAdd)', () => {
  it('posts the card and formatted message in the configured channel', async () => {
    const { env, channel, guild, newcomer } = setup();
    env.ctx.settings.setWelcome(guild.id, { channelId: channel.id, message: null, colorFrom: '#5865f2', colorTo: '#eb459e' });
    expect(await welcomeMember(newcomer(), env.ctx)).toBe(true);
    const payload = channel.send.mock.calls[0]![0] as any;
    expect(payload.content).toBe('Welcome to **Test Guild**, <@120000000000000012>! You are member #128.');
    expect(payload.allowedMentions).toEqual({ users: ['120000000000000012'] });
    expect(payload.files[0].name).toBe('welcome.png');
    expect(env.ctx.fetchImage).toHaveBeenCalledWith('https://cdn.example/a.png');
  });

  it('does nothing when disabled or for bots', async () => {
    const { env, channel, guild, newcomer } = setup();
    expect(await welcomeMember(newcomer(), env.ctx)).toBe(false);
    env.ctx.settings.setWelcome(guild.id, { channelId: channel.id, message: null, colorFrom: '#000', colorTo: '#fff' });
    expect(await welcomeMember(newcomer(true), env.ctx)).toBe(false);
    expect(channel.send).not.toHaveBeenCalled();
  });

  it('survives a deleted welcome channel', async () => {
    const { env, guild, newcomer } = setup();
    env.ctx.settings.setWelcome(guild.id, { channelId: '999999999999999999', message: null, colorFrom: '#000', colorTo: '#fff' });
    expect(await welcomeMember(newcomer(), env.ctx)).toBe(false);
  });
});
