import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { remindCommand, reminderMessage } from '../src/features/reminders/commands.js';
import { MAX_TIMER_DELAY_MS, TimerScheduler } from '../src/lib/scheduler.js';
import { NOW, asAny, makeCommandInteraction, makeContext, makeGuild, makeMember, replyText } from './helpers.js';

beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

describe('TimerScheduler', () => {
  it('fires once at the due time and replaces timers with the same key', async () => {
    const scheduler = new TimerScheduler();
    const first = vi.fn();
    const second = vi.fn();
    scheduler.schedule('k', NOW + 1000, first);
    scheduler.schedule('k', NOW + 2000, second);
    await vi.advanceTimersByTimeAsync(1500);
    expect(first).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(second).toHaveBeenCalledOnce();
    expect(scheduler.size).toBe(0);
  });

  it('handles delays longer than the 24.8-day setTimeout limit', async () => {
    const scheduler = new TimerScheduler();
    const task = vi.fn();
    scheduler.schedule('far', NOW + MAX_TIMER_DELAY_MS + 60_000, task);
    await vi.advanceTimersByTimeAsync(MAX_TIMER_DELAY_MS);
    expect(task).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(task).toHaveBeenCalledOnce();
  });

  it('reports task errors instead of crashing', async () => {
    const onError = vi.fn();
    const scheduler = new TimerScheduler(onError);
    scheduler.schedule('boom', NOW, () => {
      throw new Error('nope');
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenCalledWith('boom', expect.any(Error));
  });

  it('cancel and clear stop pending timers', async () => {
    const scheduler = new TimerScheduler();
    const task = vi.fn();
    scheduler.schedule('a', NOW + 10, task);
    scheduler.schedule('b', NOW + 10, task);
    expect(scheduler.cancel('a')).toBe(true);
    expect(scheduler.cancel('a')).toBe(false);
    scheduler.clear();
    await vi.advanceTimersByTimeAsync(100);
    expect(task).not.toHaveBeenCalled();
  });
});

describe('ReminderService', () => {
  it('delivers a reminder when due and marks it delivered', async () => {
    const deliver = vi.fn(async (..._args: any[]) => {});
    const { ctx } = makeContext({ deliverReminder: deliver, now: () => Date.now() });
    const reminder = ctx.reminders.create({ userId: 'u1', guildId: 'g', channelId: 'c', text: 'stretch', delayMs: 600_000 });
    expect(reminder.dueAt).toBe(NOW + 600_000);

    await vi.advanceTimersByTimeAsync(599_999);
    expect(deliver).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(deliver).toHaveBeenCalledWith(expect.objectContaining({ id: reminder.id, text: 'stretch' }));
    expect(ctx.reminders.list('u1')).toHaveLength(0);
  });

  it('reschedules pending reminders after a restart and fires overdue ones immediately', async () => {
    // "Before the restart": two reminders stored, process dies, timers are lost.
    const before = makeContext({ now: () => Date.now() });
    before.ctx.reminders.create({ userId: 'u1', guildId: 'g', channelId: 'c', text: 'overdue', delayMs: 60_000 });
    before.ctx.reminders.create({ userId: 'u1', guildId: 'g', channelId: 'c', text: 'later', delayMs: 3_600_000 });
    before.ctx.scheduler.clear();

    // "After the restart": same database, fresh service, clock moved past the first reminder.
    vi.setSystemTime(NOW + 120_000);
    const deliver = vi.fn(async (..._args: any[]) => {});
    const { createContext } = await import('../src/context.js');
    const { silentLogger } = await import('../src/lib/logger.js');
    const after = createContext(before.db, { logger: silentLogger, deliverReminder: deliver, now: () => Date.now() });

    expect(after.reminders.restore()).toBe(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0]![0]).toMatchObject({ text: 'overdue' });

    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(after.reminders.restore()).toBe(0);
  });

  it('marks undeliverable reminders as delivered so they do not loop', async () => {
    const deliver = vi.fn(async () => {
      throw new Error('Unknown Channel');
    });
    const { ctx } = makeContext({ deliverReminder: deliver, now: () => Date.now() });
    ctx.reminders.create({ userId: 'u1', guildId: null, channelId: 'gone', text: 'x', delayMs: 10_000 });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(deliver).toHaveBeenCalledOnce();
    expect(ctx.reminders.list('u1')).toHaveLength(0);
  });

  it('cancel only works for the owner and stops the timer', async () => {
    const deliver = vi.fn(async (..._args: any[]) => {});
    const { ctx } = makeContext({ deliverReminder: deliver, now: () => Date.now() });
    const reminder = ctx.reminders.create({ userId: 'u1', guildId: 'g', channelId: 'c', text: 'x', delayMs: 10_000 });
    expect(ctx.reminders.cancel(reminder.id, 'someone-else')).toBe(false);
    expect(ctx.reminders.cancel(reminder.id, 'u1')).toBe(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(deliver).not.toHaveBeenCalled();
  });
});

describe('/remind command', () => {
  const setup = () => {
    const env = makeContext({ now: () => Date.now() });
    const guild = makeGuild({ me: makeMember({ id: 'bot' }) });
    const member = makeMember({ id: '600000000000000060' });
    const run = async (subcommand: string, strings: Record<string, string> = {}, integers: Record<string, number> = {}) => {
      const interaction = makeCommandInteraction({ guild, member, subcommand, strings, integers });
      await remindCommand.execute(asAny(interaction), env.ctx);
      return interaction;
    };
    return { env, member, run };
  };

  it('sets, lists and cancels reminders', async () => {
    const { env, member, run } = setup();
    const set = await run('set', { in: '2h', text: 'Deploy the release' });
    expect(replyText(set.reply)).toMatch(/Reminder \*\*#1\*\* set for <t:\d+:f>/);
    expect(env.ctx.reminders.list(member.id)[0]).toMatchObject({ text: 'Deploy the release', dueAt: NOW + 7_200_000, channelId: '300000000000000003' });

    const list = await run('list');
    expect(replyText(list.reply)).toContain('**#1**');

    const cancel = await run('cancel', {}, { id: 1 });
    expect(replyText(cancel.reply)).toContain('Reminder #1 cancelled');
    expect(env.ctx.reminders.list(member.id)).toHaveLength(0);
    env.ctx.scheduler.clear();
  });

  it('rejects invalid, too short and too long durations', async () => {
    const { run } = setup();
    expect(replyText((await run('set', { in: 'tomorrow', text: 'x' })).reply)).toContain('is not a duration');
    expect(replyText((await run('set', { in: '5s', text: 'x' })).reply)).toContain('at least 10 seconds');
    expect(replyText((await run('set', { in: '400d', text: 'x' })).reply)).toContain('at most');
  });

  it('builds a delivery message that only pings the owner', () => {
    const message = reminderMessage({ id: 3, userId: '42', guildId: 'g', channelId: 'c', text: 'hi', dueAt: NOW, createdAt: NOW, delivered: false });
    expect(message.content).toContain('<@42>');
    expect(message.allowedMentions).toEqual({ users: ['42'] });
  });
});
