import type { DatabaseSync } from 'node:sqlite';

export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 5;

export interface Poll {
  id: number;
  guildId: string;
  channelId: string;
  messageId: string | null;
  creatorId: string;
  question: string;
  options: string[];
  endsAt: number;
  closed: boolean;
  createdAt: number;
}

interface Row {
  id: number;
  guild_id: string;
  channel_id: string;
  message_id: string | null;
  creator_id: string;
  question: string;
  options: string;
  ends_at: number;
  closed: number;
  created_at: number;
}

const toPoll = (row: Row): Poll => ({
  id: row.id,
  guildId: row.guild_id,
  channelId: row.channel_id,
  messageId: row.message_id,
  creatorId: row.creator_id,
  question: row.question,
  options: JSON.parse(row.options) as string[],
  endsAt: row.ends_at,
  closed: row.closed === 1,
  createdAt: row.created_at,
});

export type VoteOutcome =
  | { status: 'added'; optionIndex: number }
  | { status: 'changed'; optionIndex: number; previousIndex: number }
  | { status: 'removed'; optionIndex: number }
  | { status: 'closed' }
  | { status: 'invalid-option' }
  | { status: 'not-found' };

/** Normalise and validate poll options: trimmed, non-empty, unique (case-insensitive), 2..5 of them. */
export function normalizeOptions(raw: (string | null | undefined)[]): string[] | string {
  const options = raw.map((o) => o?.trim() ?? '').filter((o) => o.length > 0);
  if (options.length < MIN_POLL_OPTIONS) return `A poll needs at least ${MIN_POLL_OPTIONS} options.`;
  if (options.length > MAX_POLL_OPTIONS) return `A poll can have at most ${MAX_POLL_OPTIONS} options.`;
  const seen = new Set(options.map((o) => o.toLowerCase()));
  if (seen.size !== options.length) return 'Poll options must be different from each other.';
  const tooLong = options.find((o) => o.length > 80);
  if (tooLong) return 'Each poll option must be 80 characters or less.';
  return options;
}

export class PollRepository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number = Date.now,
  ) {}

  create(input: Pick<Poll, 'guildId' | 'channelId' | 'creatorId' | 'question' | 'options' | 'endsAt'>): Poll {
    const result = this.db
      .prepare(
        `INSERT INTO polls (guild_id, channel_id, creator_id, question, options, ends_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.guildId, input.channelId, input.creatorId, input.question, JSON.stringify(input.options), input.endsAt, this.now());
    return this.get(Number(result.lastInsertRowid))!;
  }

  get(id: number): Poll | undefined {
    const row = this.db.prepare('SELECT * FROM polls WHERE id = ?').get(id) as Row | undefined;
    return row ? toPoll(row) : undefined;
  }

  setMessageId(id: number, messageId: string): void {
    this.db.prepare('UPDATE polls SET message_id = ? WHERE id = ?').run(messageId, id);
  }

  open(): Poll[] {
    const rows = this.db.prepare('SELECT * FROM polls WHERE closed = 0 ORDER BY ends_at').all() as unknown as Row[];
    return rows.map(toPoll);
  }

  close(id: number): boolean {
    const result = this.db.prepare('UPDATE polls SET closed = 1 WHERE id = ? AND closed = 0').run(id);
    return Number(result.changes) > 0;
  }

  /**
   * One vote per user. Clicking a different option moves the vote; clicking your current option
   * again withdraws it.
   */
  vote(pollId: number, userId: string, optionIndex: number): VoteOutcome {
    const poll = this.get(pollId);
    if (!poll) return { status: 'not-found' };
    if (poll.closed || poll.endsAt <= this.now()) return { status: 'closed' };
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= poll.options.length) {
      return { status: 'invalid-option' };
    }

    const existing = this.db
      .prepare('SELECT option_index FROM poll_votes WHERE poll_id = ? AND user_id = ?')
      .get(pollId, userId) as { option_index: number } | undefined;

    if (existing?.option_index === optionIndex) {
      this.db.prepare('DELETE FROM poll_votes WHERE poll_id = ? AND user_id = ?').run(pollId, userId);
      return { status: 'removed', optionIndex };
    }
    this.db
      .prepare(
        `INSERT INTO poll_votes (poll_id, user_id, option_index, voted_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (poll_id, user_id) DO UPDATE SET option_index = excluded.option_index, voted_at = excluded.voted_at`,
      )
      .run(pollId, userId, optionIndex, this.now());
    return existing
      ? { status: 'changed', optionIndex, previousIndex: existing.option_index }
      : { status: 'added', optionIndex };
  }

  /** Vote count per option, in option order. */
  tally(poll: Poll): number[] {
    const counts = poll.options.map(() => 0);
    const rows = this.db
      .prepare('SELECT option_index, COUNT(*) AS n FROM poll_votes WHERE poll_id = ? GROUP BY option_index')
      .all(poll.id) as { option_index: number; n: number }[];
    for (const { option_index, n } of rows) {
      if (option_index < counts.length) counts[option_index] = n;
    }
    return counts;
  }
}

/** Text progress bar used in the poll embed, e.g. `██████░░░░`. */
export function progressBar(fraction: number, width = 12): string {
  const filled = Math.round(Math.min(1, Math.max(0, fraction)) * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

/** Indexes of the option(s) with the most votes; empty when nobody voted. */
export function winners(counts: number[]): number[] {
  const max = Math.max(0, ...counts);
  if (max === 0) return [];
  return counts.flatMap((count, index) => (count === max ? [index] : []));
}
