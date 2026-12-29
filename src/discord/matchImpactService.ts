import {
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
  type ButtonInteraction,
  type Message,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { calculateImpactPoints, calculateMatchRating } from '../engine/matchStats.js';
import { computeMatchRankDelta } from '../engine/rankSystem.js';
import { renderLegacyRatingBox } from '../renderers/profileCardCanvas.js';
import { resolveSafeDisplayName } from '../renderers/avatarCache.js';
import type { IMatchStore } from '../storage/types.js';
import type { PlayerMatchStats } from '../types/match.js';
import { attachImageOverrideOrLocal, getOptionalImage } from './imageHelper.js';

const RAW_STATS_HEADER = 'Raw statistics for the match :';
const RAW_LINE_RE = /^\*?([a-zA-Z0-9_-]+)\s+(-?\d+)\s+(-?\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)$/;
const MATCH_ID_RE = /Match ID:\s*`?([a-zA-Z0-9_-]+)`?/i;

export function parseRawStatsBlock(text: string): { matchId: string | null; statsByUser: Map<string, PlayerMatchStats> } {
  const statsByUser = new Map<string, PlayerMatchStats>();
  const idMatch = text.match(MATCH_ID_RE);
  const matchId = idMatch?.[1] ?? null;

  for (const rawLine of text.split(/\r?\n/)) {
    const m = rawLine.trim().match(RAW_LINE_RE);
    if (!m) continue;
    const userId = m[1]!;
    statsByUser.set(userId, {
      userId,
      username: userId,
      team: 1,
      goals: Number(m[2]),
      assists: Number(m[3]),
      shotsTaken: Number(m[4]),
      successfulDribbles: Number(m[5]),
      passesCompleted: Number(m[6]),
      possessionWon: Number(m[7]),
      possessionLost: Number(m[8]),
      foulsCommitted: Number(m[9]),
      foulsEarned: Number(m[10]),
      saves: Number(m[11]),
      interceptions: 0,
      tacklesWon: 0,
      penaltiesWon: 0,
      penaltiesLost: 0,
      penaltyGoals: 0,
      penaltySaves: 0,
    });
  }
  return { matchId, statsByUser };
}

export function buildMatchImpactPayload(params: {
  stats: PlayerMatchStats;
  displayName: string;
  avatarUrl?: string | null;
  matchId?: string | null;
  impactBannerUrl?: string | null;
}) {
  const s = params.stats;
  const impact = calculateImpactPoints(s);
  const rating = calculateMatchRating(impact);
  const rpDelta = computeMatchRankDelta(impact);
  const rpText = rpDelta >= 0 ? `+${rpDelta}` : `${rpDelta}`;
  const mark = (v: number) => (v > 0 ? '✅' : '❌');

  const files: AttachmentBuilder[] = [
    new AttachmentBuilder(renderLegacyRatingBox(rating), { name: `impact_${s.userId}.png` }),
  ];

  const embed = new EmbedBuilder()
    .setColor(rating >= 7 ? 0x22c55e : rating >= 6 ? 0xf59e0b : 0xef4444)
    .setAuthor({ name: `${params.displayName}'s Impact!`, iconURL: params.avatarUrl || undefined })
    .setThumbnail(`attachment://impact_${s.userId}.png`)
    .setDescription(
      [
        '# Match Performance',
        '',
        `Goals Scored : ${s.goals} ${mark(s.goals)}`,
        '',
        `Assists Delivered : ${s.assists} ${mark(s.assists)}`,
        '',
        `Shots Taken : ${s.shotsTaken} ${mark(s.shotsTaken)}`,
        '',
        `Successful Dribbles : ${s.successfulDribbles} ${mark(s.successfulDribbles)}`,
        '',
        `Passes : ${s.passesCompleted} ${mark(s.passesCompleted)}`,
        '',
        `Possession Won : ${s.possessionWon} ${mark(s.possessionWon)}`,
        '',
        `Possession Lost : ${s.possessionLost} ${mark(s.possessionLost)}`,
        '',
        `Fouls Committed : ${s.foulsCommitted} ${mark(s.foulsCommitted)}`,
        '',
        `Fouls Earned : ${s.foulsEarned} ${mark(s.foulsEarned)}`,
        '',
        `Saves Made : ${s.saves} ${mark(s.saves)}`,
        '',
        '────────────────────',
        '',
        '# Ratings & Fantasy Points',
        '',
        `Rating : ${rpText}`,
        '',
        `Fantasy Points : ${impact.toFixed(1)} 🔺`,
      ].join('\n'),
    )
    .setFooter({ text: `Blitz Football${params.matchId ? ` • Match ${params.matchId}` : ''}` })
    .setTimestamp();

  files.push(...attachImageOverrideOrLocal(embed, 'match_impact_cover', params.impactBannerUrl, false));
  return { embeds: [embed], files };
}

async function resolveImpactStats(
  store: IMatchStore,
  guildId: string,
  matchId: string | null,
  targetUserId: string,
  rawText: string,
): Promise<PlayerMatchStats | null> {
  if (matchId && store.getMatchStatsById) {
    const dbMap = await store.getMatchStatsById(guildId, matchId).catch(() => null);
    if (dbMap && dbMap[targetUserId]) return dbMap[targetUserId]!;
  }
  const parsed = parseRawStatsBlock(rawText);
  return parsed.statsByUser.get(targetUserId) ?? null;
}

async function resolveDisplayTarget(
  guild: ButtonInteraction['guild'] | StringSelectMenuInteraction['guild'] | Message['guild'],
  client: ButtonInteraction['client'] | StringSelectMenuInteraction['client'] | Message['client'],
  userId: string,
  fallbackName: string,
): Promise<{ displayName: string; avatarUrl: string | null }> {
  const member = guild ? await guild.members.fetch(userId).catch(() => null) : null;
  if (member) {
    return {
      displayName: resolveSafeDisplayName(member.displayName || member.user.globalName, member.user.username),
      avatarUrl: member.user.displayAvatarURL({ size: 256 }),
    };
  }
  const user = await client.users.fetch(userId).catch(() => null);
  if (user) {
    return {
      displayName: resolveSafeDisplayName(user.displayName || user.globalName, user.username),
      avatarUrl: user.displayAvatarURL({ size: 256 }),
    };
  }
  return { displayName: fallbackName, avatarUrl: null };
}

export async function handleImpactButton(
  interaction: ButtonInteraction,
  store: IMatchStore,
): Promise<void> {
  const parts = interaction.customId.split(':');
  if (parts[0] !== 'blitz_impact' || !parts[1]) return;
  const matchId = parts[1];
  const guildId = interaction.guildId;
  if (!guildId) return;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
  const stats = await resolveImpactStats(store, guildId, matchId, interaction.user.id, interaction.message.content ?? '');
  if (!stats) {
    await interaction.editReply('❌ Your stats were not found in this match. Use the player dropdown below to inspect a participant.');
    return;
  }
  const impactBannerUrl = await getOptionalImage(store, guildId, 'match_impact_cover');
  const displayName = resolveSafeDisplayName(interaction.user.displayName || interaction.user.globalName, interaction.user.username);
  const payload = buildMatchImpactPayload({
    stats,
    displayName,
    avatarUrl: interaction.user.displayAvatarURL({ size: 256 }),
    matchId,
    impactBannerUrl,
  });
  await interaction.editReply(payload);
}

export async function handleImpactSelectMenu(
  interaction: StringSelectMenuInteraction,
  store: IMatchStore,
): Promise<void> {
  const parts = interaction.customId.split(':');
  if (parts[0] !== 'blitz_impact' || !parts[1]) return;
  const matchId = parts[1];
  const targetId = interaction.values[0];
  const guildId = interaction.guildId;
  if (!guildId || !targetId) return;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
  const stats = await resolveImpactStats(store, guildId, matchId, targetId, interaction.message.content ?? '');
  if (!stats) {
    await interaction.editReply('❌ Could not load stats for that player.');
    return;
  }
  const [impactBannerUrl, targetMeta] = await Promise.all([
    getOptionalImage(store, guildId, 'match_impact_cover'),
    resolveDisplayTarget(interaction.guild, interaction.client, targetId, stats.username),
  ]);
  const payload = buildMatchImpactPayload({
    stats,
    displayName: targetMeta.displayName,
    avatarUrl: targetMeta.avatarUrl,
    matchId,
    impactBannerUrl,
  });
  await interaction.editReply(payload);
}

export async function handleImpactMessageReply(
  message: Message,
  store: IMatchStore,
): Promise<boolean> {
  if (message.author.bot || !message.guildId || !message.reference?.messageId) return false;
  const cleanText = message.content.trim().toLowerCase();
  if (!/^(?:<@!?\d+>\s+)?!?(?:impact|match\s*impact)(?:\s+<@!?\d+>)?$/i.test(cleanText)) return false;

  const refMsg = await message.channel.messages.fetch(message.reference.messageId).catch(() => null);
  if (!refMsg || !refMsg.content.includes(RAW_STATS_HEADER)) return false;

  const parsed = parseRawStatsBlock(refMsg.content);
  const firstRow = refMsg.components[0];
  const firstComp = firstRow && 'components' in firstRow && Array.isArray(firstRow.components) ? firstRow.components[0] : undefined;
  const compId = firstComp && 'customId' in firstComp && typeof firstComp.customId === 'string' ? firstComp.customId : undefined;
  const compMatchId = compId?.startsWith('blitz_impact:') ? compId.split(':')[1] ?? null : null;
  const matchId = parsed.matchId ?? compMatchId;

  const explicitTargetId = message.content.match(/<@!?(\d+)>/)?.[1];
  const botId = message.client.user?.id;
  const targetUserId = explicitTargetId && explicitTargetId !== botId ? explicitTargetId : message.author.id;
  const targetDisplayFallback =
    targetUserId === message.author.id
      ? resolveSafeDisplayName(message.author.displayName || message.author.globalName, message.author.username)
      : (message.mentions.users.get(targetUserId)?.username ?? targetUserId);
  const stats = await resolveImpactStats(store, message.guildId, matchId, targetUserId, refMsg.content);
  if (!stats) {
    await message.reply({ content: `❌ **${targetDisplayFallback}**'s stats were not found in that raw statistics message.` }).catch(() => {});
    return true;
  }

  const impactBannerUrl = await getOptionalImage(store, message.guildId, 'match_impact_cover');
  const targetMeta = await resolveDisplayTarget(message.guild, message.client, targetUserId, stats.username);
  const payload = buildMatchImpactPayload({
    stats,
    displayName: targetMeta.displayName,
    avatarUrl: targetMeta.avatarUrl,
    matchId,
    impactBannerUrl,
  });
  await message.reply(payload).catch(() => {});
  return true;
}
