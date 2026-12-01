import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Ordered, append-only schema migrations. The index + 1 is stored in `PRAGMA user_version`,
 * so never edit a migration that has shipped; add a new one instead.
 */
export const MIGRATIONS: readonly string[] = [
  // 1: initial schema
  `
  CREATE TABLE guild_settings (
    guild_id            TEXT PRIMARY KEY,
    mod_log_channel_id  TEXT,
    welcome_enabled     INTEGER NOT NULL DEFAULT 0,
    welcome_channel_id  TEXT,
    welcome_message     TEXT,
    welcome_color_from  TEXT NOT NULL DEFAULT '#5865F2',
    welcome_color_to    TEXT NOT NULL DEFAULT '#EB459E'
  );

  CREATE TABLE mod_cases (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id      TEXT NOT NULL,
    case_number   INTEGER NOT NULL,
    action        TEXT NOT NULL CHECK (action IN ('warn', 'timeout', 'kick', 'ban')),
    target_id     TEXT NOT NULL,
    target_tag    TEXT NOT NULL,
    moderator_id  TEXT NOT NULL,
    reason        TEXT NOT NULL,
    duration_ms   INTEGER,
    created_at    INTEGER NOT NULL,
    cleared       INTEGER NOT NULL DEFAULT 0,
    UNIQUE (guild_id, case_number)
  );
  CREATE INDEX idx_mod_cases_target ON mod_cases (guild_id, target_id);

  CREATE TABLE role_panels (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id     TEXT NOT NULL,
    channel_id   TEXT NOT NULL,
    message_id   TEXT NOT NULL UNIQUE,
    title        TEXT NOT NULL,
    description  TEXT,
    created_at   INTEGER NOT NULL
  );

  CREATE TABLE role_panel_entries (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    panel_id   INTEGER NOT NULL REFERENCES role_panels (id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('button', 'reaction')),
    role_id    TEXT NOT NULL,
    label      TEXT NOT NULL,
    emoji      TEXT,
    UNIQUE (panel_id, role_id)
  );

  CREATE TABLE polls (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id    TEXT NOT NULL,
    channel_id  TEXT NOT NULL,
    message_id  TEXT,
    creator_id  TEXT NOT NULL,
    question    TEXT NOT NULL,
    options     TEXT NOT NULL,
    ends_at     INTEGER NOT NULL,
    closed      INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL
  );

  CREATE TABLE poll_votes (
    poll_id       INTEGER NOT NULL REFERENCES polls (id) ON DELETE CASCADE,
    user_id       TEXT NOT NULL,
    option_index  INTEGER NOT NULL,
    voted_at      INTEGER NOT NULL,
    PRIMARY KEY (poll_id, user_id)
  );

  CREATE TABLE reminders (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     TEXT NOT NULL,
    guild_id    TEXT,
    channel_id  TEXT NOT NULL,
    text        TEXT NOT NULL,
    due_at      INTEGER NOT NULL,
    created_at  INTEGER NOT NULL,
    delivered   INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_reminders_pending ON reminders (delivered, due_at);
  `,
  // 2: allow 'untimeout' and 'unban' cases. SQLite can't alter a CHECK constraint, so rebuild the table.
  `
  CREATE TABLE mod_cases_v2 (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id      TEXT NOT NULL,
    case_number   INTEGER NOT NULL,
    action        TEXT NOT NULL CHECK (action IN ('warn', 'timeout', 'kick', 'ban', 'untimeout', 'unban')),
    target_id     TEXT NOT NULL,
    target_tag    TEXT NOT NULL,
    moderator_id  TEXT NOT NULL,
    reason        TEXT NOT NULL,
    duration_ms   INTEGER,
    created_at    INTEGER NOT NULL,
    cleared       INTEGER NOT NULL DEFAULT 0,
    UNIQUE (guild_id, case_number)
  );
  INSERT INTO mod_cases_v2 SELECT * FROM mod_cases;
  DROP TABLE mod_cases;
  ALTER TABLE mod_cases_v2 RENAME TO mod_cases;
  CREATE INDEX idx_mod_cases_target ON mod_cases (guild_id, target_id);
  `,
];

export function migrate(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  let version = row.user_version;
  while (version < MIGRATIONS.length) {
    const sql = MIGRATIONS[version]!;
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    version += 1;
  }
  return version;
}

/** Open (or create) the SQLite database and bring the schema up to date. Pass `:memory:` for tests. */
export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  migrate(db);
  return db;
}
