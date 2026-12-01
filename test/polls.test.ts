import { PermissionFlagsBits } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildPollMessage, pollButtons, pollCommand } from '../src/features/polls/commands.js';
import { normalizeOptions, progressBar, winners } from '../src/features/polls/polls.js';
import { NOW, asAny, makeButtonInteraction, makeCommandInteraction, makeContext, makeGuild, makeMember, replyText } from './helpers.js';

describe('poll helpers', () => {
  it('normalizes and validates options', () => {
    expect(normalizeOptions([' Pizza ', 'Sushi', null, '', undefined])).toEqual(['Pizza', 'Sushi']);
    expect(normalizeOptions(['Only one'])).toMatch(/at least 2/);
    expect(normalizeOptions(['a', 'b', 'c', 'd', 'e', 'f'])).toMatch(/at most 5/);
    expect(normalizeOptions(['Yes', 'yes'])).toMatch(/different/);
  });

  it('draws progress bars and finds winners (including ties)', () => {
    expect(progressBar(0.5, 10)).toBe('█████░░░░░');
    expect(progressBar(2, 4)).toBe('████');
    expect(winners([1, 3, 3])).toEqual([1, 2]);
    expect(winners([0, 0])).toEqual([]);
  });
});

describe('poll voting', () => {
  let env: ReturnType<typeof makeContext>;
  let clock: number;

  beforeEach(() => {
    clock = NOW;
    env = makeContext({ now: () => clock });
  });

  const createPoll = () =>
    env.ctx.polls.repo.create({
      guildId: 'g',
      channelId: 'c',
      creatorId: 'creator',
      question: 'Lunch?',
      options: ['Pizza', 'Sushi', 'Tacos'],
      endsAt: NOW + 60_000,
    });

  it('allows one vote per user and lets them move it', () => {
    const poll = createPoll();
    const repo = env.ctx.polls.repo;
    expect(repo.vote(poll.id, 'u1', 0)).toEqual({ status: 'added', optionIndex: 0 });
    expect(repo.vote(poll.id, 'u2', 0)).toEqual({ status: 'added', optionIndex: 0 });
    expect(repo.vote(poll.id, 'u1', 2)).toEqual({ status: 'changed', optionIndex: 2, previousIndex: 0 });
    expect(repo.tally(poll)).toEqual([1, 0, 1]);
  });

  it('withdraws the vote when the same option is clicked again', () => {
    const poll = createPoll();
    env.ctx.polls.repo.vote(poll.id, 'u1', 1);
    expect(env.ctx.polls.repo.vote(poll.id, 'u1', 1)).toEqual({ status: 'removed', optionIndex: 1 });
    expect(env.ctx.polls.repo.tally(poll)).toEqual([0, 0, 0]);
  });

  it('rejects invalid options, unknown polls and votes after the end time', () => {
    const poll = createPoll();
    expect(env.ctx.polls.repo.vote(poll.id, 'u1', 7)).toEqual({ status: 'invalid-option' });
    expect(env.ctx.polls.repo.vote(9999, 'u1', 0)).toEqual({ status: 'not-found' });
    clock = NOW + 60_000;
    expect(env.ctx.polls.repo.vote(poll.id, 'u1', 0)).toEqual({ status: 'closed' });
  });

  it('renders live counts and final results', () => {
    const poll = createPoll();
    env.ctx.polls.repo.vote(poll.id, 'u1', 1);
    env.ctx.polls.repo.vote(poll.id, 'u2', 1);
    env.ctx.polls.repo.vote(poll.id, 'u3', 0);
    const open = buildPollMessage(poll, env.ctx.polls.repo.tally(poll));
    const openJson = (open.components as any[]).map((row) => row.toJSON());
    expect(openJson[0].components.map((b: any) => b.label)).toEqual(['Pizza (1)', 'Sushi (2)', 'Tacos (0)']);
    expect(openJson[1].components[0].custom_id).toBe(`poll:${poll.id}:end`);
    expect((open.embeds as any[])[0].data.description).toContain('67%');

    env.ctx.polls.repo.close(poll.id);
    const closed = buildPollMessage(env.ctx.polls.repo.get(poll.id)!, env.ctx.polls.repo.tally(poll));
    const closedRows = (closed.components as any[]).map((row) => row.toJSON());
    expect(closedRows).toHaveLength(1);
    expect(closedRows[0].components.every((b: any) => b.disabled)).toBe(true);
    expect((closed.embeds as any[])[0].data.description).toContain('Sushi** 🏆');
  });
});

describe('/poll command and buttons', () => {
  afterEach(() => vi.useRealTimers());

  it('creates a poll, stores the message id and closes it when time is up', async () => {
    vi.useFakeTimers({ now: NOW });
    const env = makeContext({ now: () => Date.now() });
    const onClosed = vi.fn(async () => {});
    env.ctx.polls.setClosedHook(onClosed);
    const member = makeMember({ id: 'creator' });
    const interaction = makeCommandInteraction({
      guild: makeGuild({ me: makeMember({ id: 'bot' }) }),
      member,
      strings: { question: 'Best editor?', option1: 'Vim', option2: 'Emacs', option3: 'VS Code', duration: '10m' },
    });
    await pollCommand.execute(asAny(interaction), env.ctx);

    const [poll] = env.ctx.polls.repo.open();
    expect(poll).toMatchObject({ question: 'Best editor?', options: ['Vim', 'Emacs', 'VS Code'], messageId: '777000000000000777', endsAt: NOW + 600_000 });
    expect(env.ctx.scheduler.has(`poll:${poll!.id}`)).toBe(true);

    await vi.advanceTimersByTimeAsync(600_000);
    expect(env.ctx.polls.repo.get(poll!.id)!.closed).toBe(true);
    expect(onClosed).toHaveBeenCalledWith(expect.objectContaining({ id: poll!.id, closed: true }), [0, 0, 0]);
  });

  it('rejects invalid durations and duplicate options', async () => {
    const env = makeContext();
    const guild = makeGuild({ me: makeMember({ id: 'bot' }) });
    const member = makeMember({ id: 'creator' });
    const dup = makeCommandInteraction({ guild, member, strings: { question: 'Q', option1: 'A', option2: 'a' } });
    await pollCommand.execute(asAny(dup), env.ctx);
    expect(replyText(dup.reply)).toContain('different');
    const long = makeCommandInteraction({ guild, member, strings: { question: 'Q', option1: 'A', option2: 'B', duration: '60d' } });
    await pollCommand.execute(asAny(long), env.ctx);
    expect(replyText(long.reply)).toContain('at most');
    expect(env.ctx.polls.repo.open()).toHaveLength(0);
  });

  it('vote buttons update the message and confirm privately', async () => {
    const env = makeContext();
    const poll = env.ctx.polls.repo.create({ guildId: 'g', channelId: 'c', creatorId: 'creator', question: 'Q', options: ['A', 'B'], endsAt: NOW + 1000 });
    const voter = makeMember({ id: 'voter' });
    const click = makeButtonInteraction({ customId: `poll:${poll.id}:1`, member: voter });
    await pollButtons.handle(asAny(click), env.ctx);
    expect(click.update).toHaveBeenCalledOnce();
    expect((click.followUp.mock.calls[0]![0] as any).content).toBe('Vote recorded for **B**.');
    expect(env.ctx.polls.repo.tally(poll)).toEqual([0, 1]);
  });

  it('only the creator or a moderator can end a poll early', async () => {
    const env = makeContext();
    const guild = makeGuild({ me: makeMember({ id: 'bot' }) });
    const poll = env.ctx.polls.repo.create({ guildId: guild.id, channelId: 'c', creatorId: 'creator', question: 'Q', options: ['A', 'B'], endsAt: NOW + 1000 });

    const stranger = makeButtonInteraction({ customId: `poll:${poll.id}:end`, member: makeMember({ id: 'stranger' }), guild });
    await pollButtons.handle(asAny(stranger), env.ctx);
    expect(replyText(stranger.reply)).toContain('Only the poll creator');
    expect(env.ctx.polls.repo.get(poll.id)!.closed).toBe(false);

    const mod = makeButtonInteraction({ customId: `poll:${poll.id}:end`, member: makeMember({ id: 'mod', permissions: [PermissionFlagsBits.ManageMessages] }), guild });
    await pollButtons.handle(asAny(mod), env.ctx);
    expect(env.ctx.polls.repo.get(poll.id)!.closed).toBe(true);

    const late = makeButtonInteraction({ customId: `poll:${poll.id}:0`, member: makeMember({ id: 'late' }), guild });
    await pollButtons.handle(asAny(late), env.ctx);
    expect(replyText(late.reply)).toContain('has ended');
  });

  it('restores open poll timers after a restart', () => {
    const env = makeContext();
    env.ctx.polls.repo.create({ guildId: 'g', channelId: 'c', creatorId: 'x', question: 'Q', options: ['A', 'B'], endsAt: NOW + 5000 });
    env.ctx.polls.repo.create({ guildId: 'g', channelId: 'c', creatorId: 'x', question: 'Q2', options: ['A', 'B'], endsAt: NOW + 9000 });
    expect(env.ctx.polls.restore()).toBe(2);
    expect(env.ctx.scheduler.size).toBe(2);
    env.ctx.scheduler.clear();
  });
});
