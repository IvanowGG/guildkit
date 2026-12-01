import { EmbedBuilder, MessageFlags } from 'discord.js';
import type { InteractionReplyOptions } from 'discord.js';

export const COLORS = {
  brand: 0x5865f2,
  success: 0x23a55a,
  warning: 0xf0b232,
  danger: 0xda373c,
  info: 0x00a8fc,
  muted: 0x80848e,
} as const;

/** Ephemeral error reply: only the person who ran the command sees it. */
export function errorReply(message: string): InteractionReplyOptions & { flags: MessageFlags.Ephemeral } {
  return {
    embeds: [new EmbedBuilder().setColor(COLORS.danger).setDescription(`✖ ${message}`)],
    flags: MessageFlags.Ephemeral,
  };
}

export function successReply(message: string, ephemeral = true): InteractionReplyOptions {
  return {
    embeds: [new EmbedBuilder().setColor(COLORS.success).setDescription(`✔ ${message}`)],
    ...(ephemeral ? { flags: MessageFlags.Ephemeral } : {}),
  };
}

/** Discord timestamp markup, rendered in each viewer's timezone. */
export function timestamp(ms: number, style: 'R' | 'f' | 'F' | 'd' | 't' = 'f'): string {
  return `<t:${Math.floor(ms / 1000)}:${style}>`;
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
