import { MessageFlags, type ChatInputCommandInteraction } from 'discord.js';

export type SafeResponsePayload = Parameters<ChatInputCommandInteraction['reply']>[0];

/** Defer a slash interaction immediately before DB/network work, supporting unit-test mocks without deferReply. */
export async function safeDefer(
  interaction: ChatInputCommandInteraction,
  ephemeral = false,
): Promise<boolean> {
  if (interaction.replied) return false;
  if (interaction.deferred) return true;
  if (typeof interaction.deferReply !== 'function') return false;
  await interaction.deferReply(ephemeral ? { flags: MessageFlags.Ephemeral } : undefined);
  return true;
}

/** Reply or editReply transparently whether the interaction was deferred or handled by a plain mock. */
export async function safeRespond(
  interaction: ChatInputCommandInteraction,
  payload: SafeResponsePayload,
  didDefer = Boolean(interaction.deferred),
): Promise<unknown> {
  if ((didDefer || interaction.deferred) && typeof interaction.editReply === 'function') {
    if (typeof payload === 'object' && payload !== null && 'flags' in payload) {
      const clean = { ...payload } as Record<string, unknown>;
      delete clean.flags;
      return interaction.editReply(clean as Parameters<ChatInputCommandInteraction['editReply']>[0]);
    }
    return interaction.editReply(payload as Parameters<ChatInputCommandInteraction['editReply']>[0]);
  }
  return interaction.reply(payload);
}
