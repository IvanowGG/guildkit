import type { DatabaseSync } from 'node:sqlite';
import type { Logger } from '../../lib/logger.js';
import type { TimerScheduler } from '../../lib/scheduler.js';

export interface Reminder {
  id: number;
  userId: string;
  guildId: string | null;
  channelId: string;
  text: string;
  dueAt: number;
  createdAt: number;
  delivered: boolean;
}

interface Row {
  id: number;
  user_id: string;
  guild_id: string | null;
  channel_id: string;
  text: string;
  due_at: number;
  created_at: number;
  delivered: number;
}

const toReminder = (row: Row): Reminder => ({
  id: row.id,
  userId: row.user_id,
  guildId: row.guild_id,
  channelId: row.channel_id,
  text: row.text,
  dueAt: row.due_at,
  createdAt: row.created_at,
  delivered: row.delivered === 1,
});

/** Per-user cap so one person can't fill the database. */
export const MAX_PENDING_PER_USER = 25;

export class ReminderRepository {
  constructor(private readonly db: DatabaseSync) {}

  create(input: Omit<Reminder, 'id' | 'delivered'>): Reminder {
    const result = this.db
      .prepare('INSERT INTO reminders (user_id, guild_id, channel_id, text, due_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(input.userId, input.guildId, input.channelId, input.text, input.dueAt, input.createdAt);
    return this.byId(Number(result.lastInsertRowid))!;
  }

  byId(id: number): Reminder | undefined {
    const row = this.db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as Row | undefined;
    return row ? toReminder(row) : undefined;
  }

  pending(): Reminder[] {
    const rows = this.db.prepare('SELECT * FROM reminders WHERE delivered = 0 ORDER BY due_at').all() as unknown as Row[];
    return rows.map(toReminder);
  }

  pendingForUser(userId: string): Reminder[] {
    const rows = this.db
      .prepare('SELECT * FROM reminders WHERE delivered = 0 AND user_id = ? ORDER BY due_at')
      .all(userId) as unknown as Row[];
    return rows.map(toReminder);
  }

  markDelivered(id: number): void {
    this.db.prepare('UPDATE reminders SET delivered = 1 WHERE id = ?').run(id);
  }

  /** Delete a pending reminder, but only if it belongs to `userId`. */
  cancel(id: number, userId: string): boolean {
    const result = this.db.prepare('DELETE FROM reminders WHERE id = ? AND user_id = ? AND delivered = 0').run(id, userId);
    return Number(result.changes) > 0;
  }
}

export type DeliverReminder = (reminder: Reminder) => Promise<void>;

/** Persists reminders and keeps an in-memory timer for each pending one. */
export class ReminderService {
  constructor(
    private readonly repo: ReminderRepository,
    private readonly scheduler: TimerScheduler,
    private readonly deliver: DeliverReminder,
    private readonly logger: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  private key(id: number): string {
    return `reminder:${id}`;
  }

  create(input: { userId: string; guildId: string | null; channelId: string; text: string; delayMs: number }): Reminder {
    const createdAt = this.now();
    const reminder = this.repo.create({
      userId: input.userId,
      guildId: input.guildId,
      channelId: input.channelId,
      text: input.text,
      dueAt: createdAt + input.delayMs,
      createdAt,
    });
    this.arm(reminder);
    return reminder;
  }

  list(userId: string): Reminder[] {
    return this.repo.pendingForUser(userId);
  }

  cancel(id: number, userId: string): boolean {
    const removed = this.repo.cancel(id, userId);
    if (removed) this.scheduler.cancel(this.key(id));
    return removed;
  }

  /** Re-arm every pending reminder after a restart. Overdue ones fire right away. */
  restore(): number {
    const pending = this.repo.pending();
    for (const reminder of pending) this.arm(reminder);
    return pending.length;
  }

  private arm(reminder: Reminder): void {
    this.scheduler.schedule(this.key(reminder.id), reminder.dueAt, () => this.fire(reminder.id));
  }

  async fire(id: number): Promise<void> {
    const reminder = this.repo.byId(id);
    if (!reminder || reminder.delivered) return;
    try {
      await this.deliver(reminder);
    } catch (error) {
      // Undeliverable (channel deleted, DMs closed...). Don't retry forever.
      this.logger.warn(`Could not deliver reminder #${id}`, error);
    }
    this.repo.markDelivered(id);
  }
}
