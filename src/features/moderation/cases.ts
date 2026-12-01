import type { DatabaseSync } from 'node:sqlite';

export type ModAction = 'warn' | 'timeout' | 'kick' | 'ban' | 'untimeout' | 'unban';

export interface ModCase {
  id: number;
  guildId: string;
  caseNumber: number;
  action: ModAction;
  targetId: string;
  targetTag: string;
  moderatorId: string;
  reason: string;
  durationMs: number | null;
  createdAt: number;
  cleared: boolean;
}

export type NewModCase = Omit<ModCase, 'id' | 'caseNumber' | 'cleared' | 'createdAt'> & { createdAt?: number };

interface Row {
  id: number;
  guild_id: string;
  case_number: number;
  action: ModAction;
  target_id: string;
  target_tag: string;
  moderator_id: string;
  reason: string;
  duration_ms: number | null;
  created_at: number;
  cleared: number;
}

const toCase = (row: Row): ModCase => ({
  id: row.id,
  guildId: row.guild_id,
  caseNumber: row.case_number,
  action: row.action,
  targetId: row.target_id,
  targetTag: row.target_tag,
  moderatorId: row.moderator_id,
  reason: row.reason,
  durationMs: row.duration_ms,
  createdAt: row.created_at,
  cleared: row.cleared === 1,
});

/** Moderation cases. Case numbers are sequential per guild (#1, #2, ...), like most mod bots. */
export class CaseRepository {
  constructor(private readonly db: DatabaseSync) {}

  create(input: NewModCase): ModCase {
    const createdAt = input.createdAt ?? Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const { next } = this.db
        .prepare('SELECT COALESCE(MAX(case_number), 0) + 1 AS next FROM mod_cases WHERE guild_id = ?')
        .get(input.guildId) as { next: number };
      const result = this.db
        .prepare(
          `INSERT INTO mod_cases
             (guild_id, case_number, action, target_id, target_tag, moderator_id, reason, duration_ms, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.guildId,
          next,
          input.action,
          input.targetId,
          input.targetTag,
          input.moderatorId,
          input.reason,
          input.durationMs,
          createdAt,
        );
      this.db.exec('COMMIT');
      return this.byId(Number(result.lastInsertRowid))!;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  byId(id: number): ModCase | undefined {
    const row = this.db.prepare('SELECT * FROM mod_cases WHERE id = ?').get(id) as Row | undefined;
    return row ? toCase(row) : undefined;
  }

  /** All cases for a member, newest first. Cleared warnings are hidden unless asked for. */
  forTarget(guildId: string, targetId: string, { includeCleared = false } = {}): ModCase[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM mod_cases
          WHERE guild_id = ? AND target_id = ? ${includeCleared ? '' : 'AND cleared = 0'}
          ORDER BY case_number DESC`,
      )
      .all(guildId, targetId) as unknown as Row[];
    return rows.map(toCase);
  }

  activeWarningCount(guildId: string, targetId: string): number {
    const { n } = this.db
      .prepare(`SELECT COUNT(*) AS n FROM mod_cases WHERE guild_id = ? AND target_id = ? AND action = 'warn' AND cleared = 0`)
      .get(guildId, targetId) as { n: number };
    return n;
  }

  /** Mark a member's warnings as cleared (they stay in the audit history). Returns how many changed. */
  clearWarnings(guildId: string, targetId: string): number {
    const result = this.db
      .prepare(`UPDATE mod_cases SET cleared = 1 WHERE guild_id = ? AND target_id = ? AND action = 'warn' AND cleared = 0`)
      .run(guildId, targetId);
    return Number(result.changes);
  }
}
