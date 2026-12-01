import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS, migrate, openDatabase } from '../src/db/database.js';
import { CaseRepository } from '../src/features/moderation/cases.js';

const version = (db: DatabaseSync) => (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;

describe('migrations', () => {
  it('brings a fresh database to the latest version and is idempotent', () => {
    const db = openDatabase(':memory:');
    expect(version(db)).toBe(MIGRATIONS.length);
    expect(migrate(db)).toBe(MIGRATIONS.length);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    expect(tables).toEqual(expect.arrayContaining(['guild_settings', 'mod_cases', 'polls', 'poll_votes', 'reminders', 'role_panels', 'role_panel_entries']));
  });

  it('upgrades a v1 database in place, keeping existing cases', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(MIGRATIONS[0]!);
    db.exec('PRAGMA user_version = 1');
    db.prepare(
      `INSERT INTO mod_cases (guild_id, case_number, action, target_id, target_tag, moderator_id, reason, created_at)
       VALUES ('g', 1, 'ban', 't', 'target', 'm', 'old case', 1)`,
    ).run();
    expect(() => db.prepare(`INSERT INTO mod_cases (guild_id, case_number, action, target_id, target_tag, moderator_id, reason, created_at) VALUES ('g', 2, 'unban', 't', 'target', 'm', 'x', 2)`).run()).toThrow(/CHECK/);

    migrate(db);
    expect(version(db)).toBe(MIGRATIONS.length);
    const cases = new CaseRepository(db);
    expect(cases.forTarget('g', 't')).toEqual([expect.objectContaining({ caseNumber: 1, action: 'ban', reason: 'old case' })]);
    expect(cases.create({ guildId: 'g', action: 'unban', targetId: 't', targetTag: 'target', moderatorId: 'm', reason: 'appeal', durationMs: null }).caseNumber).toBe(2);
  });

  it('rolls back a failing migration', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE mod_cases (id INTEGER)'); // conflicts with migration 1
    expect(() => migrate(db)).toThrow();
    expect(version(db)).toBe(0);
  });

  it('creates the parent folder for file databases and persists data', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'guildkit-db-')), 'nested', 'bot.db');
    const first = openDatabase(path);
    new CaseRepository(first).create({ guildId: 'g', action: 'warn', targetId: 't', targetTag: 't', moderatorId: 'm', reason: 'r', durationMs: null });
    first.close();
    const second = openDatabase(path);
    expect(new CaseRepository(second).forTarget('g', 't')).toHaveLength(1);
    second.close();
  });
});

describe('CaseRepository', () => {
  it('numbers cases independently per guild', () => {
    const cases = new CaseRepository(openDatabase(':memory:'));
    const add = (guildId: string) =>
      cases.create({ guildId, action: 'warn', targetId: 't', targetTag: 't', moderatorId: 'm', reason: 'r', durationMs: null }).caseNumber;
    expect([add('a'), add('a'), add('b'), add('a'), add('b')]).toEqual([1, 2, 1, 3, 2]);
  });
});
