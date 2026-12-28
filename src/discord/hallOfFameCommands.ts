import {
  ChannelType,
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type PermissionsBitField,
} from 'discord.js';
import type { IMatchStore } from '../storage/types.js';
import { resolveHallOfFameChannel } from './hallOfFameService.js';
import { hasAnyBotPermission } from './permissionHelper.js';

export const hallOfFameCommandBuilder = new SlashCommandBuilder()
  .setName('halloffame')
  .setDescription('Configure the #hall-of-fame channel for achievement & rank promotion announcements')
  .addSubcommand((s) =>
    s
      .setName('set_channel')
      .setDescription('Set the target #hall-of-fame text/announcement channel (Mods / Bot Owner)')
      .addChannelOption((o) =>
        o
          .setName('channel')
          .setDescription('Channel to publish achievement & rank promotions')
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    s.setName('clear_channel').setDescription('Clear manual override and auto-detect #hall-of-fame (Mods / Bot Owner)'),
  )
  .addSubcommand((s) => s.setName('status').setDescription('Check which channel receives #hall-of-fame announcements'));

async function hasHallOfFamePermission(
  guildId: string,
  userId: string,
  perms: Readonly<PermissionsBitField> | null | undefined,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<boolean> {
  if (ownerIds.has(userId)) return true;
  if (perms?.has('Administrator') || perms?.has('ManageGuild') || perms?.has('ManageChannels')) return true;
  return hasAnyBotPermission(guildId, userId, ['moderation', 'community'], store, ownerIds);
}

export async function handleHallOfFameCommand(
  interaction: ChatInputCommandInteraction,
  store: IMatchStore,
  ownerIds: Set<string>,
): Promise<void> {
  const guildId = interaction.guildId!;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const sub = interaction.options.getSubcommand(true);
  if (sub === 'status') {
    const gs = await store.economy.getGuildSettings(guildId);
    const resolved = await resolveHallOfFameChannel(interaction.guild, store, guildId);
    const modeText = gs.hallOfFameChannelId
      ? `Manual: <#${gs.hallOfFameChannelId}>`
      : resolved
        ? `Auto-detected: <#${resolved.id}>`
        : '*No `#hall-of-fame` channel found — set one with `/halloffame set_channel`.*';
    await interaction.editReply(`🏅 **Hall of Fame Channel:** ${modeText}`);
    return;
  }

  const allowed = await hasHallOfFamePermission(guildId, interaction.user.id, interaction.memberPermissions, store, ownerIds);
  if (!allowed) {
    await interaction.editReply('❌ Only **Server Moderators**, **Bot Owner**, or **Staff** can configure `/halloffame`.');
    return;
  }

  if (sub === 'set_channel') {
    const ch = interaction.options.getChannel('channel', true);
    await store.economy.updateGuildSettings(guildId, { hallOfFameChannelId: ch.id });
    await interaction.editReply(`✅ Hall of Fame announcements will now be posted to <#${ch.id}>!`);
    return;
  }

  await store.economy.updateGuildSettings(guildId, { hallOfFameChannelId: null });
  const autoCh = await resolveHallOfFameChannel(interaction.guild, store, guildId);
  await interaction.editReply(
    autoCh
      ? `🗑️ Cleared override. Auto-detecting <#${autoCh.id}> for Hall of Fame announcements.`
      : '🗑️ Cleared Hall of Fame channel override.',
  );
}
