import { PermissionFlagsBits } from 'discord.js';

/** Everything guildkit needs, nothing more (no Administrator). */
export const REQUIRED_BOT_PERMISSIONS = {
  ViewChannel: PermissionFlagsBits.ViewChannel,
  SendMessages: PermissionFlagsBits.SendMessages,
  EmbedLinks: PermissionFlagsBits.EmbedLinks,
  AttachFiles: PermissionFlagsBits.AttachFiles,
  ReadMessageHistory: PermissionFlagsBits.ReadMessageHistory,
  AddReactions: PermissionFlagsBits.AddReactions,
  UseExternalEmojis: PermissionFlagsBits.UseExternalEmojis,
  ManageRoles: PermissionFlagsBits.ManageRoles,
  KickMembers: PermissionFlagsBits.KickMembers,
  BanMembers: PermissionFlagsBits.BanMembers,
  ModerateMembers: PermissionFlagsBits.ModerateMembers,
} as const;

export const INVITE_PERMISSIONS = Object.values(REQUIRED_BOT_PERMISSIONS).reduce((all, bit) => all | bit, 0n);

export function inviteUrl(clientId: string): string {
  const params = new URLSearchParams({ client_id: clientId, scope: 'bot applications.commands', permissions: INVITE_PERMISSIONS.toString() });
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}
