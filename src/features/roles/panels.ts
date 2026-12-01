import type { DatabaseSync } from 'node:sqlite';

export type RoleEntryKind = 'button' | 'reaction';

export interface RolePanel {
  id: number;
  guildId: string;
  channelId: string;
  messageId: string;
  title: string;
  description: string | null;
  createdAt: number;
}

export interface RoleEntry {
  id: number;
  panelId: number;
  kind: RoleEntryKind;
  roleId: string;
  label: string;
  /** Unicode emoji (e.g. `🎮`) or custom emoji ID. */
  emoji: string | null;
}

interface PanelRow {
  id: number;
  guild_id: string;
  channel_id: string;
  message_id: string;
  title: string;
  description: string | null;
  created_at: number;
}

interface EntryRow {
  id: number;
  panel_id: number;
  kind: RoleEntryKind;
  role_id: string;
  label: string;
  emoji: string | null;
}

const toPanel = (r: PanelRow): RolePanel => ({
  id: r.id,
  guildId: r.guild_id,
  channelId: r.channel_id,
  messageId: r.message_id,
  title: r.title,
  description: r.description,
  createdAt: r.created_at,
});

const toEntry = (r: EntryRow): RoleEntry => ({
  id: r.id,
  panelId: r.panel_id,
  kind: r.kind,
  roleId: r.role_id,
  label: r.label,
  emoji: r.emoji,
});

/** Discord allows 5 rows x 5 buttons per message and 20 reactions. */
export const MAX_BUTTONS_PER_PANEL = 25;
export const MAX_REACTIONS_PER_PANEL = 20;

export class RolePanelRepository {
  constructor(private readonly db: DatabaseSync) {}

  createPanel(input: Omit<RolePanel, 'id' | 'createdAt'>): RolePanel {
    const result = this.db
      .prepare('INSERT INTO role_panels (guild_id, channel_id, message_id, title, description, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(input.guildId, input.channelId, input.messageId, input.title, input.description, Date.now());
    return this.panel(Number(result.lastInsertRowid))!;
  }

  panel(id: number): RolePanel | undefined {
    const row = this.db.prepare('SELECT * FROM role_panels WHERE id = ?').get(id) as PanelRow | undefined;
    return row ? toPanel(row) : undefined;
  }

  panelByMessage(messageId: string): RolePanel | undefined {
    const row = this.db.prepare('SELECT * FROM role_panels WHERE message_id = ?').get(messageId) as PanelRow | undefined;
    return row ? toPanel(row) : undefined;
  }

  panelsForGuild(guildId: string): RolePanel[] {
    const rows = this.db.prepare('SELECT * FROM role_panels WHERE guild_id = ? ORDER BY id').all(guildId) as unknown as PanelRow[];
    return rows.map(toPanel);
  }

  deletePanel(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM role_panels WHERE id = ?').run(id).changes) > 0;
  }

  entries(panelId: number, kind?: RoleEntryKind): RoleEntry[] {
    const rows = (
      kind
        ? this.db.prepare('SELECT * FROM role_panel_entries WHERE panel_id = ? AND kind = ? ORDER BY id').all(panelId, kind)
        : this.db.prepare('SELECT * FROM role_panel_entries WHERE panel_id = ? ORDER BY id').all(panelId)
    ) as unknown as EntryRow[];
    return rows.map(toEntry);
  }

  /**
   * Add (or relabel) a role on a panel. Returns an error message when the panel is full.
   */
  addEntry(input: Omit<RoleEntry, 'id'>): RoleEntry | string {
    const existing = this.entries(input.panelId, input.kind);
    const alreadyThere = existing.some((e) => e.roleId === input.roleId);
    const limit = input.kind === 'button' ? MAX_BUTTONS_PER_PANEL : MAX_REACTIONS_PER_PANEL;
    if (!alreadyThere && existing.length >= limit) return `This panel already has the maximum of ${limit} ${input.kind} roles.`;
    if (input.kind === 'reaction' && existing.some((e) => e.emoji === input.emoji && e.roleId !== input.roleId)) {
      return 'That emoji is already used for another role on this panel.';
    }
    this.db
      .prepare(
        `INSERT INTO role_panel_entries (panel_id, kind, role_id, label, emoji) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (panel_id, role_id) DO UPDATE SET kind = excluded.kind, label = excluded.label, emoji = excluded.emoji`,
      )
      .run(input.panelId, input.kind, input.roleId, input.label, input.emoji);
    const row = this.db
      .prepare('SELECT * FROM role_panel_entries WHERE panel_id = ? AND role_id = ?')
      .get(input.panelId, input.roleId) as unknown as EntryRow;
    return toEntry(row);
  }

  removeEntry(panelId: number, roleId: string): boolean {
    return Number(this.db.prepare('DELETE FROM role_panel_entries WHERE panel_id = ? AND role_id = ?').run(panelId, roleId).changes) > 0;
  }

  /** Find the reaction-role entry for a reaction on a panel message. */
  reactionEntry(messageId: string, emojiKey: string): RoleEntry | undefined {
    const row = this.db
      .prepare(
        `SELECT e.* FROM role_panel_entries e JOIN role_panels p ON p.id = e.panel_id
          WHERE p.message_id = ? AND e.kind = 'reaction' AND e.emoji = ?`,
      )
      .get(messageId, emojiKey) as EntryRow | undefined;
    return row ? toEntry(row) : undefined;
  }
}
