import fs from 'node:fs';
import path from 'node:path';
import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { calculateAverageRating } from '../engine/matchStats.js';
import { getOrderedUnlockedBadgeIds } from '../engine/hiddenBadges.js';
import { getChampionsRankPoints, getGlobalRankPoints, resolveRankTier } from '../engine/rankSystem.js';
import { computeUnlockedMilestoneBadgeIds } from '../engine/shopCatalog.js';
import { UI_THEME } from '../renderers/broadcastTheme.js';
import { renderModernProfileCard } from '../renderers/profileCardCanvas.js';
import type { CareerStatsRow, PlayerProfileData, ProfilePreset } from '../storage/types.js';
import { buildProfileTabRow } from './minigameProfileEmbeds.js';
import { computeBadges, computeSeasonRankTier } from './profileRanks.js';

const DEFAULT_BIO = 'I love playing Blitz Football!';
const PROFILE_ASSETS_DIR = path.resolve(process.cwd(), 'assets', 'profiles');
const SHOP_ASSETS_DIR = path.resolve(process.cwd(), 'assets', 'shop');
const DEFAULT_BANNER_DISK_PATH = path.resolve(process.cwd(), 'assets', 'match', 'profile_banner_default.png');

function emptyStats(guildId: string, userId: string, username: string): CareerStatsRow {
  return {
    userId, guildId, username, matchesPlayed: 0, wins: 0, draws: 0, losses: 0,
    goals: 0, assists: 0, shotsTaken: 0, successfulDribbles: 0, passesCompleted: 0,
    possessionWon: 0, possessionLost: 0, saves: 0, interceptions: 0, tacklesWon: 0,
    foulsCommitted: 0, foulsEarned: 0, impactPoints: 0, mvps: 0,
    penaltiesWon: 0, penaltiesLost: 0, penaltyGoals: 0, penaltySaves: 0,
    tournamentMatches: 0, tournamentGoals: 0, tournamentAssists: 0, tournamentSaves: 0,
  };
}

export function resolveProfileMedia(
  value: string | null,
  fallback: string | null,
  files: AttachmentBuilder[],
): string | null {
  const chosen = value || fallback;
  if (!chosen) return null;
  if (chosen.startsWith('asset://')) {
    const fileName = path.basename(chosen.slice('asset://'.length));
    const diskPath = path.join(PROFILE_ASSETS_DIR, fileName);
    if (fs.existsSync(diskPath)) {
      files.push(new AttachmentBuilder(diskPath, { name: fileName }));
      return `attachment://${fileName}`;
    }
    return fallback;
  }
  if (chosen.startsWith('shop://')) {
    const fileName = path.basename(chosen.slice('shop://'.length));
    const diskPath = path.join(SHOP_ASSETS_DIR, fileName);
    if (fs.existsSync(diskPath)) {
      files.push(new AttachmentBuilder(diskPath, { name: fileName }));
      return `attachment://${fileName}`;
    }
    return fallback;
  }
  return chosen;
}

export interface ProfileEmbedParams {
  guildId: string;
  userId: string;
  username: string;
  discordAvatarUrl: string;
  botIconUrl?: string;
  stats: CareerStatsRow | null;
  profile: PlayerProfileData;
  badgeIds?: string[];
  defaultBannerUrl?: string | null;
}

export function buildRichProfilePayload(params: ProfileEmbedParams): {
  embeds: [EmbedBuilder];
  files: AttachmentBuilder[];
} {
  const s = params.stats ?? emptyStats(params.guildId, params.userId, params.username);
  const files: AttachmentBuilder[] = [];
  const avatarUrl = resolveProfileMedia(params.profile.avatarUrl, params.discordAvatarUrl, files);
  let bannerUrl = resolveProfileMedia(params.profile.bannerUrl, params.defaultBannerUrl ?? null, files);
  if (!bannerUrl && fs.existsSync(DEFAULT_BANNER_DISK_PATH)) {
    files.push(new AttachmentBuilder(DEFAULT_BANNER_DISK_PATH, { name: 'profile_banner_default.png' }));
    bannerUrl = 'attachment://profile_banner_default.png';
  }

  const badgeLimit = Math.max(0, Math.min(8, params.profile.badgeLimit ?? 5));
  const avg = calculateAverageRating(s.impactPoints, s.matchesPlayed);
  const gRp = getGlobalRankPoints(s);
  const cRp = getChampionsRankPoints(s);
  const gTier = resolveRankTier(gRp, 'global');
  const cTier = resolveRankTier(cRp, 'champions');
  const allBadges = computeBadges(s, params.badgeIds ?? []);
  const shown = allBadges.slice(0, badgeLimit);
  const extra = allBadges.length - shown.length;
  const badgesText = badgeLimit === 0
    ? '*Hidden (/profile badge_limit)*'
    : extra > 0
      ? `${shown.join(' · ')} *+${extra} more (/badges)*`
      : shown.join(' · ');

  const embed = new EmbedBuilder()
    .setColor(UI_THEME.embedBrand)
    .setAuthor({ name: `${params.username} · Player Profile` })
    .setDescription(params.profile.bio || DEFAULT_BIO)
    .addFields(
      {
        name: 'Season',
        value: `Matches: **${s.matchesPlayed}**\nRecord: **${s.wins}W-${s.draws}D-${s.losses}L**\nAvg Rating: **${avg}** · MVPs: **${s.mvps}**`,
        inline: true,
      },
      {
        name: 'Attacking',
        value: `Goals: **${s.goals}**\nAssists: **${s.assists}**\nDribbles / Pass: **${s.successfulDribbles} / ${s.passesCompleted}**`,
        inline: true,
      },
      {
        name: 'Defense & Tourney',
        value: `Saves: **${s.saves}** · PW: **${s.possessionWon}**\nPenalties: **${s.penaltyGoals}G / ${s.penaltySaves}S**\nTourney: **${s.tournamentGoals}G ${s.tournamentAssists}A ${s.tournamentSaves}S**`,
        inline: true,
      },
      {
        name: 'Divisions',
        value: `${gTier.emoji} **${gTier.name}** (${gRp} RP)  ·  ${cTier.emoji} **${cTier.name}** (${cRp} RP)`,
        inline: false,
      },
      {
        name: `Badges (${allBadges.length})`,
        value: badgesText,
        inline: false,
      },
    )
    .setFooter({ text: 'Blitz Football · Legacy Profile · /profile equip', iconURL: params.botIconUrl })
    .setTimestamp();

  if (avatarUrl) embed.setThumbnail(avatarUrl);
  if (bannerUrl) embed.setImage(bannerUrl);
  return { embeds: [embed], files };
}

export function buildRichProfileEmbed(params: ProfileEmbedParams): EmbedBuilder {
  return buildRichProfilePayload(params).embeds[0];
}

export async function buildProfileDisplayPayload(params: ProfileEmbedParams): Promise<{
  embeds: [EmbedBuilder];
  files: AttachmentBuilder[];
  components: ReturnType<typeof buildProfileTabRow>[];
}> {
  if (params.profile.profileDesign === 'legacy') {
    const legacy = buildRichProfilePayload(params);
    return { ...legacy, components: [buildProfileTabRow(params.userId, 'main')] };
  }

  const s = params.stats ?? emptyStats(params.guildId, params.userId, params.username);
  const rankTier = computeSeasonRankTier(s);
  const badgeLimit = params.profile.badgeLimit ?? 5;
  const unlockedSet = new Set([...(params.badgeIds ?? []), ...computeUnlockedMilestoneBadgeIds(s)]);
  const allBadgeIds = getOrderedUnlockedBadgeIds(unlockedSet);

  const cardBuf = await renderModernProfileCard({
    username: params.username,
    bio: params.profile.bio || DEFAULT_BIO,
    avatarSrc: params.profile.avatarUrl || params.discordAvatarUrl,
    bannerSrc: params.profile.bannerUrl || params.defaultBannerUrl || null,
    rankLabel: rankTier.label,
    rankId: rankTier.id,
    stats: s,
    badgeIds: allBadgeIds,
    badgeLimit,
  });

  const files = [new AttachmentBuilder(cardBuf, { name: 'profile_card.webp' })];
  const embed = new EmbedBuilder()
    .setColor(UI_THEME.embedBrand)
    .setAuthor({ name: `${params.username} · Player Profile` })
    .setImage('attachment://profile_card.webp')
    .setFooter({ text: 'Blitz Football', iconURL: params.botIconUrl });

  return { embeds: [embed], files, components: [buildProfileTabRow(params.userId, 'main')] };
}

export function buildTournamentProfilePayload(params: ProfileEmbedParams): {
  embeds: [EmbedBuilder];
  files: AttachmentBuilder[];
} {
  const s = params.stats ?? emptyStats(params.guildId, params.userId, params.username);
  const files: AttachmentBuilder[] = [];
  const avatarUrl = resolveProfileMedia(params.profile.avatarUrl, params.discordAvatarUrl, files);
  const isLegacy = params.profile.profileDesign === 'legacy';
  const embed = new EmbedBuilder()
    .setColor(isLegacy ? UI_THEME.embedBrand : UI_THEME.embedWarning)
    .setTitle(`🏆 ${params.username}'s Tournament Profile`)
    .setDescription(params.profile.bio || DEFAULT_BIO)
    .addFields(
      { name: '⚽ Tournament Goals', value: `**${s.tournamentGoals}**`, inline: true },
      { name: '🎯 Tournament Assists', value: `**${s.tournamentAssists}**`, inline: true },
      { name: '🧤 Tournament Saves', value: `**${s.tournamentSaves}**`, inline: true },
      { name: '🏟️ Matches Played', value: `**${s.tournamentMatches}**`, inline: true },
      { name: '📊 G/A Contribution', value: `**${s.tournamentGoals + s.tournamentAssists}**`, inline: true },
    )
    .setFooter({ text: 'Blitz Football • Tournament Record', iconURL: params.botIconUrl })
    .setTimestamp();
  if (avatarUrl) embed.setThumbnail(avatarUrl);
  return { embeds: [embed], files };
}

export function buildPresetsEmbed(presets: ProfilePreset[]): EmbedBuilder {
  const avatars = presets.filter((p) => p.kind === 'avatar').map((p) => `• \`${p.name}\``);
  const banners = presets.filter((p) => p.kind === 'banner').map((p) => `• \`${p.name}\``);

  return new EmbedBuilder()
    .setColor(UI_THEME.embedBrand)
    .setTitle('🖼️ Avatars & Banners Gallery')
    .setDescription(
      'Buy avatars & banners in `/shop`, then equip from your inventory with `/profile equip`!\n' +
        '📐 **Fixed Template Sizes:** Banners `16:9` (`1600×900` / `1920×1080`) • Avatars `1:1` (`512×512`)',
    )
    .addFields(
      { name: 'Avatars', value: avatars.join('\n') || '*None added yet*', inline: true },
      { name: 'Banners', value: banners.join('\n') || '*None added yet*', inline: true },
    );
}
