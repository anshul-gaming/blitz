import {
  ActionRowBuilder, EmbedBuilder, StringSelectMenuBuilder,
  type AttachmentBuilder, type Client, type StringSelectMenuInteraction,
} from 'discord.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import { UI_THEME } from '../renderers/broadcastTheme.js';
import type { IMatchStore, PlayerProfileData } from '../storage/types.js';
import type { MinigameStatsRow } from '../types/minigame.js';
import { getOptionalImage } from './imageHelper.js';
import { buildProfileDisplayPayload, resolveProfileMedia } from './profileEmbeds.js';

export function buildProfileTabRow(userId: string, active: 'main' | 'minigame') {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`blitz_profile:tab:${userId}`)
    .setPlaceholder(active === 'minigame' ? '🎮 Viewing: Minigame Stats' : '⚽ Viewing: Main Games')
    .addOptions(
      { label: 'Main Games', emoji: '⚽', value: 'main', description: 'Ranked & Classic/Tournament 3v3/5v5 career stats', default: active === 'main' },
      { label: 'Minigame Stats', emoji: '🎮', value: 'minigame', description: 'Arcade 1v1, 1v1 Full Match, Penalty & BFC wager stats', default: active === 'minigame' },
    );
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

function emptyMinigameRow(guildId: string, userId: string, username: string): MinigameStatsRow {
  return {
    guildId, userId, username,
    arcadeWins: 0, arcadeLosses: 0, arcadeGoals: 0,
    full1v1Wins: 0, full1v1Draws: 0, full1v1Losses: 0, full1v1Goals: 0, full1v1Saves: 0,
    penWins: 0, penLosses: 0, penGoals: 0, penSaves: 0,
    wagersWon: 0, wagersTotal: 0, wagerNetBfc: 0,
  };
}

export function buildMinigameProfilePayload(params: {
  guildId: string;
  userId: string;
  username: string;
  discordAvatarUrl: string;
  botIconUrl?: string;
  profile: PlayerProfileData;
  minigameStats: MinigameStatsRow | null;
}) {
  const s = params.minigameStats ?? emptyMinigameRow(params.guildId, params.userId, params.username);
  const files: AttachmentBuilder[] = [];
  const avatarUrl = resolveProfileMedia(params.profile.avatarUrl, params.discordAvatarUrl, files);

  const arcPlayed = s.arcadeWins + s.arcadeLosses;
  const arcWr = arcPlayed > 0 ? `${Math.round((s.arcadeWins / arcPlayed) * 100)}%` : '0%';
  const penPlayed = s.penWins + s.penLosses;
  const penWr = penPlayed > 0 ? `${Math.round((s.penWins / penPlayed) * 100)}%` : '0%';
  const netStr = s.wagerNetBfc > 0 ? `+${s.wagerNetBfc.toLocaleString()}` : s.wagerNetBfc.toLocaleString();

  const embed = new EmbedBuilder()
    .setColor(0xf97316)
    .setAuthor({ name: `${params.username} · Minigame Profile` })
    .setDescription(params.profile.bio || 'I love playing Blitz Football!')
    .addFields(
      { name: '⚡ Arcade 1v1', value: `W/L: **${s.arcadeWins}** / **${s.arcadeLosses}** (${arcWr})\nGoals: **${s.arcadeGoals}**`, inline: true },
      { name: '⚔️ 1v1 Full Match', value: `W/D/L: **${s.full1v1Wins}**/**${s.full1v1Draws}**/**${s.full1v1Losses}**\nGoals: **${s.full1v1Goals}** · Saves: **${s.full1v1Saves}**`, inline: true },
      { name: '🥅 Penalty 1v1', value: `W/L: **${s.penWins}** / **${s.penLosses}** (${penWr})\nGoals: **${s.penGoals}** · Saves: **${s.penSaves}**`, inline: true },
      { name: '💰 BFC Wagers', value: `Wagers Won: **${s.wagersWon}/${s.wagersTotal}** · Net: **${netStr}** BFC`, inline: false },
    )
    .setFooter(params.botIconUrl ? { text: 'Blitz Football · Separate from Ranked 3v3/5v5 RP', iconURL: params.botIconUrl } : { text: 'Blitz Football · Separate from Ranked 3v3/5v5 RP' });

  if (avatarUrl) embed.setThumbnail(avatarUrl);
  return {
    embeds: [embed],
    files,
    components: [buildProfileTabRow(params.userId, 'minigame')],
  };
}

export async function handleProfileTabSelect(
  interaction: StringSelectMenuInteraction,
  store: IMatchStore,
  client: Client,
): Promise<void> {
  const targetUserId = interaction.customId.split(':')[2];
  const selected = interaction.values[0];
  if (!targetUserId || !selected || !interaction.guildId) return;
  await interaction.deferUpdate().catch(() => {});

  const guildId = interaction.guildId;
  const user = await client.users.fetch(targetUserId).catch(() => null);
  const username = resolveSafeDisplayName(user?.displayName || user?.globalName, user?.username || targetUserId);
  const discordAvatarUrl = user?.displayAvatarURL({ size: 512 }) ?? '';
  const botIconUrl = client.user?.displayAvatarURL({ size: 256 });

  if (selected === 'minigame') {
    const [profile, minigameStats] = await Promise.all([
      store.getProfile(guildId, targetUserId),
      store.economy.getMinigameStats(guildId, targetUserId),
    ]);
    await interaction.editReply(buildMinigameProfilePayload({
      guildId, userId: targetUserId, username, discordAvatarUrl, botIconUrl, profile, minigameStats,
    }));
    return;
  }

  const [stats, profile, badgeIds, defaultBannerUrl] = await Promise.all([
    store.getPlayerStats(guildId, targetUserId),
    store.getProfile(guildId, targetUserId),
    store.economy.getBadges(guildId, targetUserId),
    getOptionalImage(store, guildId, 'default_profile_banner'),
  ]);
  const payload = await buildProfileDisplayPayload({
    guildId, userId: targetUserId, username, discordAvatarUrl, botIconUrl, stats, profile, badgeIds, defaultBannerUrl,
  });
  await interaction.editReply(payload);
}
