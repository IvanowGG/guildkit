import type { DatabaseSync } from 'node:sqlite';

export interface GuildSettings {
  guildId: string;
  modLogChannelId: string | null;
  welcomeEnabled: boolean;
  welcomeChannelId: string | null;
  welcomeMessage: string | null;
  welcomeColorFrom: string;
  welcomeColorTo: string;
}

interface Row {
  guild_id: string;
  mod_log_channel_id: string | null;
  welcome_enabled: number;
  welcome_channel_id: string | null;
  welcome_message: string | null;
  welcome_color_from: string;
  welcome_color_to: string;
}

export const DEFAULT_WELCOME_MESSAGE = 'Welcome to **{server}**, {user}! You are member #{count}.';

const toSettings = (row: Row): GuildSettings => ({
  guildId: row.guild_id,
  modLogChannelId: row.mod_log_channel_id,
  welcomeEnabled: row.welcome_enabled === 1,
  welcomeChannelId: row.welcome_channel_id,
  welcomeMessage: row.welcome_message,
  welcomeColorFrom: row.welcome_color_from,
  welcomeColorTo: row.welcome_color_to,
});

export class GuildSettingsRepository {
  constructor(private readonly db: DatabaseSync) {}

  get(guildId: string): GuildSettings {
    this.db.prepare('INSERT OR IGNORE INTO guild_settings (guild_id) VALUES (?)').run(guildId);
    const row = this.db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(guildId) as unknown as Row;
    return toSettings(row);
  }

  setModLogChannel(guildId: string, channelId: string | null): void {
    this.get(guildId);
    this.db.prepare('UPDATE guild_settings SET mod_log_channel_id = ? WHERE guild_id = ?').run(channelId, guildId);
  }

  setWelcome(
    guildId: string,
    welcome: { channelId: string; message: string | null; colorFrom: string; colorTo: string },
  ): void {
    this.get(guildId);
    this.db
      .prepare(
        `UPDATE guild_settings
           SET welcome_enabled = 1, welcome_channel_id = ?, welcome_message = ?,
               welcome_color_from = ?, welcome_color_to = ?
         WHERE guild_id = ?`,
      )
      .run(welcome.channelId, welcome.message, welcome.colorFrom, welcome.colorTo, guildId);
  }

  disableWelcome(guildId: string): void {
    this.get(guildId);
    this.db.prepare('UPDATE guild_settings SET welcome_enabled = 0 WHERE guild_id = ?').run(guildId);
  }
}
