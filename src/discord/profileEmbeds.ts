import fs from 'node:fs';
import path from 'node:path';
import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { calculateAverageRating } from '../engine/matchStats.js';
import { getOrderedUnlockedBadgeIds } from '../engine/hiddenBadges.js';
import { computeUnlockedMilestoneBadgeIds } from '../engine/shopCatalog.js';
import { renderModernProfileCard } from '../renderers/profileCardCanvas.js';
import type { CareerStatsRow, PlayerProfileData, ProfilePreset } from '../storage/types.js';
import { computeBadges, computeSeasonRank, computeSeasonRankTier, computeTournamentRankTier } from './profileRanks.js';

const DEFAULT_BIO = 'I love playing Blitz Football!';
const PROFILE_ASSETS_DIR = path.resolve(process.cwd(), 'assets', 'profiles');
const SHOP_ASSETS_DIR = path.resolve(process.cwd(), 'assets', 'shop');
const DEFAULT_BANNER_DISK_PATH = path.resolve(process.cwd(), 'assets', 'match', 'profile_banner_default.png');

function emptyStats(guildId: string, userId: string, username: string): CareerStatsRow {
  return {
    userId,
    guildId,
    username,
    matchesPlayed: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    goals: 0,
    assists: 0,
    shotsTaken: 0,
    successfulDribbles: 0,
    passesCompleted: 0,
    possessionWon: 0,
    possessionLost: 0,
    saves: 0,
    interceptions: 0,
    tacklesWon: 0,
    foulsCommitted: 0,
    foulsEarned: 0,
    impactPoints: 0,
    mvps: 0,
    penaltiesWon: 0,
    penaltiesLost: 0,
    penaltyGoals: 0,
    penaltySaves: 0,
    tournamentMatches: 0,
    tournamentGoals: 0,
    tournamentAssists: 0,
    tournamentSaves: 0,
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

function formatDisplayedBadges(stats: CareerStatsRow, badgeIds: string[], limit: number, sep: string): string {
  const safeLimit = Math.max(0, Math.min(8, limit));
  if (safeLimit === 0) return '*Hidden (limit set to 0)*';
  const all = computeBadges(stats, badgeIds);
  const shown = all.slice(0, safeLimit);
  const extra = all.length - shown.length;
  return extra > 0 ? `${shown.join(sep)}${sep}*+${extra} more (/badges)*` : shown.join(sep);
}

function formatProfileStatBlocks(s: CareerStatsRow, bold = false) {
  const f = (v: string | number) => (bold ? `**${v}**` : String(v));
  return {
    classicLines: [
      `Matches Played : ${f(s.matchesPlayed)}`,
      `Record (W-D-L) : ${f(`${s.wins}W - ${s.draws}D - ${s.losses}L`)}`,
      `Avg Rating : ${f(calculateAverageRating(s.impactPoints, s.matchesPlayed))}`,
      `Goals : ${f(s.goals)}`,
      `Assists : ${f(s.assists)}`,
      `G/A : ${f(s.goals + s.assists)}`,
      `Dribbles / Passes : ${f(`${s.successfulDribbles} / ${s.passesCompleted}`)}`,
      `Possession Won : ${f(s.possessionWon)}`,
      `Interceptions / Tackles : ${f(`${s.interceptions} / ${s.tacklesWon}`)}`,
      `Saves Made : ${f(s.saves)}`,
      `MVPs : ${f(s.mvps)}`,
    ].join('\n'),
    penaltyLines: [
      `Penalty Goals : ${f(s.penaltyGoals)}`,
      `Penalty Saves : ${f(s.penaltySaves)}`,
    ].join('\n'),
    tournamentLines: [
      `Matches Played : ${f(s.tournamentMatches)}`,
      `Goals : ${f(s.tournamentGoals)}`,
      `Assists : ${f(s.tournamentAssists)}`,
      `Saves Made : ${f(s.tournamentSaves)}`,
    ].join('\n'),
  };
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
  const badgeLimit = params.profile.badgeLimit ?? 5;
  const blocks = formatProfileStatBlocks(s, false);

  const embed = new EmbedBuilder()
    .setColor(0xffffff)
    .setTitle(`${params.username}'s Profile`)
    .setDescription(params.profile.bio || DEFAULT_BIO)
    .setThumbnail(avatarUrl)
    .addFields(
      { name: '**Classic Stats**', value: blocks.classicLines, inline: false },
      { name: '**Penalty Stats**', value: blocks.penaltyLines, inline: false },
      { name: '**Tournament Stats**', value: blocks.tournamentLines, inline: false },
      { name: '**Season Rank**', value: computeSeasonRank(s), inline: false },
      { name: '**Badges**', value: formatDisplayedBadges(s, params.badgeIds ?? [], badgeLimit, '\n'), inline: false },
    )
    .setFooter({ text: 'Blitz Football • Classic 3v3', iconURL: params.botIconUrl })
    .setTimestamp();

  if (bannerUrl) embed.setImage(bannerUrl);
  return { embeds: [embed], files };
}

export function buildRichProfileEmbed(params: ProfileEmbedParams): EmbedBuilder {
  return buildRichProfilePayload(params).embeds[0];
}

export async function buildProfileDisplayPayload(params: ProfileEmbedParams): Promise<{
  embeds: [EmbedBuilder];
  files: AttachmentBuilder[];
}> {
  if (params.profile.profileDesign === 'legacy') {
    return buildRichProfilePayload(params);
  }

  const s = params.stats ?? emptyStats(params.guildId, params.userId, params.username);
  const files: AttachmentBuilder[] = [];
  const rankTier = computeSeasonRankTier(s);
  const tourneyTier = computeTournamentRankTier(s);
  const rankLabel = rankTier.label;
  const badgeLimit = params.profile.badgeLimit ?? 5;
  const unlockedSet = new Set([...(params.badgeIds ?? []), ...computeUnlockedMilestoneBadgeIds(s)]);
  const allBadgeIds = getOrderedUnlockedBadgeIds(unlockedSet);
  const badges = formatDisplayedBadges(s, allBadgeIds, badgeLimit, ' • ');

  const cardBuf = await renderModernProfileCard({
    username: params.username,
    avatarSrc: params.profile.avatarUrl || params.discordAvatarUrl,
    bannerSrc: params.profile.bannerUrl || params.defaultBannerUrl || null,
    rankLabel,
    rankId: rankTier.id,
    stats: s,
    badgeIds: allBadgeIds,
    badgeLimit,
  });

  files.push(new AttachmentBuilder(cardBuf, { name: 'profile_card.webp' }));
  const embed = new EmbedBuilder()
    .setColor(0xfacc15)
    .setTitle(`⚡ ${params.username}'s Neon Blitz Profile`)
    .setDescription(params.profile.bio || DEFAULT_BIO)
    .addFields(
      { name: 'Global Division', value: rankLabel, inline: true },
      { name: 'Champions Division', value: tourneyTier.label, inline: true },
      { name: 'Badges', value: badges, inline: false },
      {
        name: '🏆 Tournament Stats',
        value: `Matches: **${s.tournamentMatches}** • Goals: **${s.tournamentGoals}** • Assists: **${s.tournamentAssists}** • Saves: **${s.tournamentSaves}**`,
        inline: false,
      },
    )
    .setImage('attachment://profile_card.webp')
    .setFooter({ text: 'Blitz Football • Design: Modern (Neon Blitz)', iconURL: params.botIconUrl })
    .setTimestamp();

  return { embeds: [embed], files };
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
    .setColor(isLegacy ? 0xfee75c : 0xfacc15)
    .setTitle(`🏆 ${params.username}'s Tournament Profile`)
    .setDescription(params.profile.bio || DEFAULT_BIO)
    .setThumbnail(avatarUrl)
    .addFields(
      { name: '⚽ Tournament Goals', value: `**${s.tournamentGoals}**`, inline: true },
      { name: '🎯 Tournament Assists', value: `**${s.tournamentAssists}**`, inline: true },
      { name: '🧤 Tournament Saves', value: `**${s.tournamentSaves}**`, inline: true },
      { name: '🏟️ Matches Played', value: `**${s.tournamentMatches}**`, inline: true },
      { name: '📊 G/A Contribution', value: `**${s.tournamentGoals + s.tournamentAssists}**`, inline: true },
    )
    .setFooter({ text: 'Blitz Football • Tournament Record', iconURL: params.botIconUrl })
    .setTimestamp();
  return { embeds: [embed], files };
}

export function buildPresetsEmbed(presets: ProfilePreset[]): EmbedBuilder {
  const avatars = presets.filter((p) => p.kind === 'avatar').map((p) => `• \`${p.name}\``);
  const banners = presets.filter((p) => p.kind === 'banner').map((p) => `• \`${p.name}\``);

  return new EmbedBuilder()
    .setColor(0xffffff)
    .setTitle('🖼️ Avatars & Banners Gallery')
    .setDescription(
      'Buy avatars & banners in `/shop`, then equip from your inventory with `/profile equip`!\n' +
        '📐 **Fixed Template Sizes:** Banners `16:9` (`1600×900` / `1920×1080` → card frame `852×479`) • Avatars `1:1` (`512×512`)',
    )
    .addFields(
      { name: 'Avatars', value: avatars.join('\n') || '*None added yet*', inline: true },
      { name: 'Banners', value: banners.join('\n') || '*None added yet*', inline: true },
    );
}
